import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { serializeDoc } from '@/lib/academic/server'
import {
  encryptVaultBuffer,
  generateDocumentDek,
  wrapDocumentDek,
} from '@/lib/vault/crypto'
import { detectVaultPlatform, getUserVaultUsage, recordVaultAccess } from '@/lib/vault/service'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { validateVaultUploadFile } from '@/lib/vault/validation'
import { extractAcademicDocument, extractAcademicTextOnly } from '@/lib/academic/document-intelligence/extractor'
import { getDocumentAiProviderConfig } from '@/lib/academic/document-intelligence/provider'
import { validateExtractedBatchFields } from '@/lib/academic/document-intelligence/validator'
import AcademicImportBatch, {
  type IBatchDocumentEntry,
  type IExtractedAcademicField,
} from '@/models/AcademicImportBatch'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const ALLOWED_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png'])

async function getOrCreateInboxFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({ userId: uid, name: 'Academic Document Inbox', deleted: false })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Document Inbox',
      parentId: null,
      color: '#6366F1',
    })
  }
  return folder
}

export async function GET() {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const batches = await AcademicImportBatch.find({ userId: auth.userId })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()

    const provider = getDocumentAiProviderConfig()
    return NextResponse.json({
      batches: batches.map(serializeDoc),
      provider: {
        configured: provider.configured,
        providerKind: provider.providerKind,
        model: provider.model,
        message: provider.message,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkVaultUploadLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Too many uploads. Please try again shortly.' }, { status: 429 })
    }

    const contentType = req.headers.get('content-type') || ''
    if (contentType.includes('application/json')) {
      const jsonBody = (await req.json().catch(() => ({}))) as {
        rawText?: unknown
        title?: unknown
        semesterId?: unknown
      }
      const rawText = typeof jsonBody.rawText === 'string' ? jsonBody.rawText.trim() : ''
      if (rawText.length < 15 || rawText.length > 24000) {
        return NextResponse.json(
          { error: 'Enter between 15 and 24,000 characters of academic text to analyze.' },
          { status: 400 },
        )
      }
      const title =
        (typeof jsonBody.title === 'string' && jsonBody.title.trim().slice(0, 120)) ||
        `pasted-academic-text-${Date.now()}.txt`
      const requestedSemesterId = String(jsonBody.semesterId ?? '').trim()

      await connectDB()
      const uid = new mongoose.Types.ObjectId(auth.userId)
      const [profile, institution, activeSem] = await Promise.all([
        AcademicProfile.findOne({ userId: auth.userId }).lean(),
        AcademicInstitution.findOne({ userId: auth.userId, isCurrent: true }).lean(),
        requestedSemesterId && mongoose.isValidObjectId(requestedSemesterId)
          ? AcademicSemester.findOne({ _id: requestedSemesterId, userId: auth.userId }).lean()
          : AcademicSemester.findOne({ userId: auth.userId, isActive: true }).lean(),
      ])
      const existingSubjects = activeSem
        ? await AcademicSubject.find({ userId: auth.userId, semesterId: activeSem._id }).select('code').lean()
        : []
      const existingSubjectCodes = new Set(existingSubjects.map((s) => s.code.toUpperCase()))

      const docIdStr = `text_${crypto.randomBytes(8).toString('hex')}`
      const extracted = await extractAcademicTextOnly({
        userId: auth.userId,
        filename: title,
        text: rawText,
        institutionHint: profile?.universityName || institution?.name || 'University',
        ocrEngine: 'manual-text',
      })

      const docEntry: IBatchDocumentEntry = {
        documentId: docIdStr,
        filename: title,
        mimeType: 'text/plain',
        sizeBytes: Buffer.byteLength(rawText, 'utf8'),
        checksumSha256: crypto.createHash('sha256').update(rawText).digest('hex'),
        status: 'classified',
        classifications: extracted.classifications,
        classificationConfidence: extracted.classificationConfidence,
        pageCount: 1,
        ocrEngine: 'manual-text',
        ocrConfidenceAvg: null,
        ocrRegionsCount: 0,
        warnings: extracted.warnings,
        providerUsed: extracted.providerUsed,
        modelUsed: extracted.modelUsed,
        extractedText: extracted.extractedText,
        usedVisionFallback: false,
      }

      const rawFields: IExtractedAcademicField[] = extracted.fields.map((rf, i) => ({
        fieldId: `fld_${docIdStr.slice(-6)}_${i}_${Date.now()}`,
        documentId: docIdStr,
        sourceFilename: title,
        pageNumber: rf.pageNumber ?? 1,
        sourceText: rf.sourceText,
        targetModule: rf.targetModule,
        recordGroupKey: rf.recordGroupKey,
        fieldName: rf.fieldName,
        originalValue: rf.originalValue,
        confidence: rf.confidence,
        validationStatus: 'requires_review',
        approvalStatus: 'pending',
      }))

      const { fields: validatedFields, conflicts } = validateExtractedBatchFields(rawFields, {
        existingSubjectCodes,
        maxGpaScale: profile?.maxGpaScale ?? institution?.maxGpaScale ?? 10,
        minAttendanceTarget: profile?.attendanceTargetPercent ?? institution?.attendanceTargetPercent ?? 75,
      })

      const batch = await AcademicImportBatch.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        semesterId: activeSem?._id ?? null,
        status: 'in_review',
        cancelled: false,
        batchProgress: { totalDocuments: 1, processedDocuments: 1, failedDocuments: 0 },
        documents: [docEntry],
        fields: validatedFields,
        conflicts,
        auditTrail: [
          {
            at: new Date(),
            action: 'extracted',
            actorUserId: auth.userId,
            summary: `Analyzed manual text "${title}", extracted ${validatedFields.length} field(s).`,
          },
        ],
      })

      return NextResponse.json({ batch: serializeDoc(batch), rejectedFiles: [] }, { status: 201 })
    }

    const formData = await req.formData()
    const filesRaw = [...formData.getAll('files'), formData.get('file')].filter(
      (f): f is File => f instanceof File && f.size >= 0,
    )
    if (filesRaw.length === 0) {
      return NextResponse.json({ error: 'Please select at least one PDF, JPG, JPEG, or PNG file.' }, { status: 400 })
    }
    if (filesRaw.length > 15) {
      return NextResponse.json({ error: 'Maximum 15 files per batch upload.' }, { status: 400 })
    }

    const requestedSemesterId = String(formData.get('semesterId') ?? '').trim()

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const [folder, usage, profile, institution, activeSem, previousBatches] = await Promise.all([
      getOrCreateInboxFolder(auth.userId, auth.lifeFlowId),
      getUserVaultUsage(auth.userId, auth.lifeFlowId),
      AcademicProfile.findOne({ userId: auth.userId }).lean(),
      AcademicInstitution.findOne({ userId: auth.userId, isCurrent: true }).lean(),
      requestedSemesterId && mongoose.isValidObjectId(requestedSemesterId)
        ? AcademicSemester.findOne({ _id: requestedSemesterId, userId: auth.userId }).lean()
        : AcademicSemester.findOne({ userId: auth.userId, isActive: true }).lean(),
      AcademicImportBatch.find({ userId: auth.userId }).select('_id documents.checksumSha256').limit(50).lean(),
    ])

    const existingChecksums = new Map<string, string>()
    for (const b of previousBatches) {
      for (const d of b.documents ?? []) {
        if (d.checksumSha256) existingChecksums.set(d.checksumSha256, String(b._id))
      }
    }

    const existingSubjects = activeSem
      ? await AcademicSubject.find({ userId: auth.userId, semesterId: activeSem._id }).select('code').lean()
      : []
    const existingSubjectCodes = new Set(existingSubjects.map((s) => s.code.toUpperCase()))

    let runningBytes = usage.usedBytes
    const batchDocs: IBatchDocumentEntry[] = []
    const rawFields: IExtractedAcademicField[] = []
    const rejectedFiles: Array<{ filename: string; reason: string }> = []
    const seenInBatch = new Set<string>()
    const platform = detectVaultPlatform(req.headers)

    for (const file of filesRaw) {
      const buf = Buffer.from(await file.arrayBuffer())
      if (buf.length === 0) {
        rejectedFiles.push({ filename: file.name, reason: 'Empty file (0 bytes).' })
        continue
      }

      let validated
      try {
        validated = validateVaultUploadFile(file.name || 'document', buf, file.type)
      } catch (e) {
        rejectedFiles.push({ filename: file.name, reason: e instanceof Error ? e.message : 'Invalid file content' })
        continue
      }

      if (!ALLOWED_EXTS.has(validated.extension)) {
        rejectedFiles.push({
          filename: file.name,
          reason: `Unsupported format .${validated.extension}. Allowed: PDF, JPG, JPEG, PNG.`,
        })
        continue
      }

      if (runningBytes + buf.length > usage.quotaBytes) {
        rejectedFiles.push({ filename: file.name, reason: 'Document Vault storage quota exceeded.' })
        continue
      }

      if (seenInBatch.has(validated.checksumSha256)) {
        rejectedFiles.push({ filename: file.name, reason: 'Duplicate file in this upload batch.' })
        continue
      }
      seenInBatch.add(validated.checksumSha256)

      // Store privately in Secure Document Vault BEFORE extraction so failed files are preserved
      const dek = generateDocumentDek()
      const wrappedDek = wrapDocumentDek(dek)
      const encryptedEnvelope = encryptVaultBuffer(buf, dek)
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
        title: validated.filename,
        originalFilename: validated.filename,
        description: 'Academic Batch Intelligence upload',
        mimeType: validated.mimeType,
        extension: validated.extension,
        sizeBytes: buf.length,
        encryptedSizeBytes: encryptedEnvelope.length,
        checksumSha256: validated.checksumSha256,
        storageProvider: backend,
        storageKey,
        wrappedDek,
        tags: ['academic', 'batch-intelligence'],
        deleted: false,
      })
      runningBytes += buf.length

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(vaultDoc._id),
        folderId: String(folder._id),
        action: 'upload',
        outcome: 'success',
        platform,
        sizeBytes: buf.length,
      })

      const docIdStr = String(vaultDoc._id)
      const duplicateOfBatchId = existingChecksums.get(validated.checksumSha256)

      try {
        const extracted = await extractAcademicDocument({
          documentId: docIdStr,
          userId: auth.userId,
          filename: validated.filename,
          mimeType: validated.mimeType,
          buffer: buf,
          institutionHint: profile?.universityName || institution?.name || 'University',
        })

        batchDocs.push({
          documentId: docIdStr,
          filename: validated.filename,
          mimeType: validated.mimeType,
          sizeBytes: buf.length,
          checksumSha256: validated.checksumSha256,
          status: 'classified',
          classifications: extracted.classifications,
          classificationConfidence: extracted.classificationConfidence,
          pageCount: extracted.pageCount,
          ocrEngine: extracted.ocrEngine,
          ocrConfidenceAvg: extracted.ocrConfidenceAvg,
          ocrRegionsCount: extracted.ocrRegionsCount,
          warnings: extracted.warnings,
          providerUsed: extracted.providerUsed,
          modelUsed: extracted.modelUsed,
          extractedText: extracted.extractedText,
          usedVisionFallback: extracted.usedVisionFallback,
          duplicateOfBatchId,
        })

        for (let i = 0; i < extracted.fields.length; i++) {
          const rf = extracted.fields[i]
          rawFields.push({
            fieldId: `fld_${docIdStr.slice(-6)}_${i}_${Date.now()}`,
            documentId: docIdStr,
            sourceFilename: validated.filename,
            pageNumber: rf.pageNumber ?? 1,
            sourceText: rf.sourceText,
            targetModule: rf.targetModule,
            recordGroupKey: rf.recordGroupKey,
            fieldName: rf.fieldName,
            originalValue: rf.originalValue,
            confidence: rf.confidence,
            validationStatus: 'requires_review',
            approvalStatus: 'pending',
          })
        }
      } catch (extractErr) {
        batchDocs.push({
          documentId: docIdStr,
          filename: validated.filename,
          mimeType: validated.mimeType,
          sizeBytes: buf.length,
          checksumSha256: validated.checksumSha256,
          status: 'failed',
          errorMessage: extractErr instanceof Error ? extractErr.message : 'Extraction failed',
          classifications: ['unknown'],
          classificationConfidence: 0,
          pageCount: 0,
          duplicateOfBatchId,
        })
      }
    }

    if (batchDocs.length === 0) {
      return NextResponse.json(
        { error: rejectedFiles[0]?.reason || 'No valid files could be processed.', rejectedFiles },
        { status: 400 },
      )
    }

    const { fields: validatedFields, conflicts } = validateExtractedBatchFields(rawFields, {
      existingSubjectCodes,
      maxGpaScale: profile?.maxGpaScale ?? institution?.maxGpaScale ?? 10,
      minAttendanceTarget: profile?.attendanceTargetPercent ?? institution?.attendanceTargetPercent ?? 75,
    })

    const failedCount = batchDocs.filter((d) => d.status === 'failed').length
    const batch = await AcademicImportBatch.create({
      userId: uid,
      lifeFlowId: auth.lifeFlowId,
      semesterId: activeSem?._id ?? null,
      status: failedCount === batchDocs.length ? 'failed' : 'in_review',
      cancelled: false,
      batchProgress: {
        totalDocuments: batchDocs.length,
        processedDocuments: batchDocs.length,
        failedDocuments: failedCount,
      },
      documents: batchDocs,
      fields: validatedFields,
      conflicts,
      auditTrail: [
        {
          at: new Date(),
          action: 'extracted',
          actorUserId: auth.userId,
          summary: `Processed ${batchDocs.length} document(s), extracted ${validatedFields.length} field(s), detected ${conflicts.length} conflict(s).`,
        },
      ],
    })

    return NextResponse.json(
      {
        batch: serializeDoc(batch),
        rejectedFiles,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
