import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { encryptVaultBuffer, generateDocumentDek, wrapDocumentDek } from '@/lib/vault/crypto'
import { detectVaultPlatform, getUserVaultUsage, recordVaultAccess } from '@/lib/vault/service'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { validateVaultUploadFile } from '@/lib/vault/validation'
import { inspectPdfBuffer } from '@/lib/academic/document-intelligence/extractor'
import { callPaddleOcrService, isPaddleOcrConfigured } from '@/lib/academic/document-intelligence/ocr-client'
import { extractExamsFromText } from '@/lib/academic/exam-ai'
import AcademicExam from '@/models/AcademicExam'
import AcademicSubject from '@/models/AcademicSubject'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

async function getOrCreateExamFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({ userId: uid, name: 'Academic Exam Schedules', deleted: false })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Exam Schedules',
      parentId: null,
      color: '#4F46E5',
    })
  }
  return folder
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const contentType = req.headers.get('content-type') || ''

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    let rawText = ''
    let semesterId = ''
    let sourcePdfVaultDocumentId: string | null = null
    let sourceFilename = ''
    const warnings: string[] = []

    if (contentType.includes('multipart/form-data')) {
      const rate = checkVaultUploadLimit(resolveClientIp(req).ip, auth.userId)
      if (!rate.allowed) {
        return NextResponse.json({ error: 'Too many uploads. Please try again shortly.' }, { status: 429 })
      }
      const fd = await req.formData()
      const file = fd.get('file')
      semesterId = String(fd.get('semesterId') ?? '').trim()
      if (!(file instanceof File) || file.size <= 0) {
        return NextResponse.json({ error: 'Please select a PDF exam schedule file.' }, { status: 400 })
      }

      const buf = Buffer.from(await file.arrayBuffer())
      let validated
      try {
        validated = validateVaultUploadFile(file.name || 'exam-schedule.pdf', buf, file.type)
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : 'Invalid PDF file' },
          { status: 400 },
        )
      }

      if (validated.extension !== 'pdf') {
        return NextResponse.json({ error: 'Only PDF files are accepted for PDF upload.' }, { status: 400 })
      }

      const pdfCheck = inspectPdfBuffer(buf)
      if (!pdfCheck.valid) {
        return NextResponse.json({ error: pdfCheck.error || 'Invalid or encrypted PDF' }, { status: 400 })
      }

      const uid = new mongoose.Types.ObjectId(auth.userId)
      const usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
      if (usage.usedBytes + buf.length > usage.quotaBytes) {
        return NextResponse.json({ error: 'Document Vault storage quota exceeded.' }, { status: 400 })
      }

      const folder = await getOrCreateExamFolder(auth.userId, auth.lifeFlowId)
      const dek = generateDocumentDek()
      const encryptedEnvelope = encryptVaultBuffer(buf, dek)
      const wrappedDek = wrapDocumentDek(dek)
      const storageKey = `vf_${crypto.randomBytes(18).toString('hex')}`
      const backend = await writeEncryptedVaultBlob({
        userId: auth.userId,
        storageKey,
        encryptedBuffer: encryptedEnvelope,
      })

      const vaultDoc = await VaultDocument.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        folderId: folder._id,
        title: `Exam Schedule: ${validated.filename}`,
        originalFilename: validated.filename,
        mimeType: validated.mimeType,
        extension: validated.extension,
        sizeBytes: buf.length,
        encryptedSizeBytes: encryptedEnvelope.length,
        checksumSha256: validated.checksumSha256,
        storageProvider: backend,
        storageKey,
        wrappedDek,
        tags: ['exam-schedule', 'academic-manager'],
        deleted: false,
      })

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(vaultDoc._id),
        action: 'upload',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
      })

      sourcePdfVaultDocumentId = String(vaultDoc._id)
      sourceFilename = validated.filename
      rawText = pdfCheck.text

      if (rawText.trim().length < 25 && isPaddleOcrConfigured()) {
        try {
          const ocr = await callPaddleOcrService({
            documentId: String(vaultDoc._id),
            filename: validated.filename,
            mimeType: validated.mimeType,
            buffer: buf,
          })
          if (ocr.ok && ocr.payload?.fullText) {
            rawText = ocr.payload.fullText
          }
        } catch {
          warnings.push('OCR pass unavailable for scanned PDF.')
        }
      }
    } else {
      const body = (await req.json().catch(() => ({}))) as { rawText?: unknown; semesterId?: unknown }
      rawText = typeof body.rawText === 'string' ? body.rawText.trim() : ''
      semesterId = typeof body.semesterId === 'string' ? body.semesterId.trim() : ''
      if (rawText.length < 10 || rawText.length > 24_000) {
        return NextResponse.json(
          { error: 'Paste between 10 and 24,000 characters of exam schedule text.' },
          { status: 400 },
        )
      }
    }

    const extracted = await extractExamsFromText({ userId: auth.userId, rawText })

    const [subjects, existingExams] = await Promise.all([
      AcademicSubject.find(
        semesterId && mongoose.isValidObjectId(semesterId)
          ? { userId: auth.userId, semesterId }
          : { userId: auth.userId },
      ).lean(),
      AcademicExam.find({ userId: auth.userId }).lean(),
    ])

    const subjectByCode = new Map(subjects.map((s) => [s.code.trim().toUpperCase(), s]))

    const enriched = extracted.exams.map((ex) => {
      const matchedSubject = ex.subjectCode ? subjectByCode.get(ex.subjectCode.toUpperCase()) : undefined
      const dup = existingExams.find(
        (existing) =>
          existing.date === ex.date &&
          ((ex.subjectCode && existing.subjectCode?.toUpperCase() === ex.subjectCode.toUpperCase()) ||
            existing.examName.toLowerCase() === ex.examName.toLowerCase()) &&
          (existing.startTime || '') === (ex.startTime || ''),
      )
      return {
        ...ex,
        subjectId: matchedSubject ? String(matchedSubject._id) : null,
        subjectName: ex.subjectName || matchedSubject?.name || '',
        duplicateOfId: dup ? String(dup._id) : null,
      }
    })

    return NextResponse.json({
      exams: enriched,
      warnings: [...warnings, ...extracted.warnings],
      provider: extracted.provider,
      sourcePdfVaultDocumentId,
      sourceFilename,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
