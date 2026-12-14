import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import {
  decryptVaultBuffer,
  encryptVaultBuffer,
  generateDocumentDek,
  unwrapDocumentDek,
  wrapDocumentDek,
} from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'
import { readEncryptedVaultBlob, writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { sniffVerificationMimeType } from '@/lib/academic/verification-file-sniff'
import { assertStudentUploadAllowed } from '@/lib/academic/submission-lock'
import AcademicProfile, { type AcademicDocType } from '@/models/AcademicProfile'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const MAX_DOC_BYTES = 10 * 1024 * 1024 // 10 MB
const ALLOWED_EXT = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx'])
const ALLOWED_DOC_TYPES = new Set<AcademicDocType>([
  'identity_document',
  'marksheet_10th',
  'marksheet_12th',
  'marksheet_semester',
  'diploma_certificate',
  'degree_certificate',
  'internship_certificate',
  'course_certificate',
  'other',
])

const DEFAULT_LABELS: Record<string, string> = {
  identity_document: 'Identity Document',
  marksheet_10th: '10th Marksheet',
  marksheet_12th: '12th Marksheet',
  marksheet_semester: 'Semester Marksheet',
  diploma_certificate: 'Diploma Document',
  degree_certificate: 'Degree / Provisional Certificate',
  internship_certificate: 'Internship Certificate',
  course_certificate: 'Course Completion Certificate',
  other: 'Supporting Academic Document',
}

async function getOrCreateVerificationFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({
    userId: uid,
    name: 'Academic Verification Documents',
    deleted: false,
  })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Verification Documents',
      parentId: null,
      color: '#6366F1',
    })
  }
  return folder
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select('supportingDocuments')
      .lean()

    const docId = req.nextUrl.searchParams.get('docId')
    if (docId) {
      const entry = (profile?.supportingDocuments ?? []).find((d) => String(d.vaultDocumentId) === docId || d.id === docId)
      if (!entry) {
        return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      }
      const doc = await VaultDocument.findOne({
        _id: entry.vaultDocumentId,
        userId: new mongoose.Types.ObjectId(auth.userId),
        deleted: false,
      }).select('+wrappedDek')
      if (!doc || !doc.wrappedDek) {
        return NextResponse.json({ error: 'Vault document not found' }, { status: 404 })
      }
      const envelope = await readEncryptedVaultBlob({
        userId: auth.userId,
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      })
      const dek = unwrapDocumentDek(doc.wrappedDek)
      const plaintext = decryptVaultBuffer(envelope, dek)
      const isDownload = req.nextUrl.searchParams.get('download') === '1'
      const mode = isDownload ? 'attachment' : 'inline'
      void recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        action: isDownload ? 'download' : 'preview',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
        documentId: String(doc._id),
        sizeBytes: plaintext.length,
      })
      return new NextResponse(new Uint8Array(plaintext), {
        status: 200,
        headers: {
          'Content-Type': doc.mimeType,
          'Content-Disposition': `${mode}; filename="${encodeURIComponent(doc.originalFilename)}"`,
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }

    return NextResponse.json({
      documents: (profile?.supportingDocuments ?? []).map((d) => ({
        ...d,
        vaultDocumentId: String(d.vaultDocumentId),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const ip = resolveClientIp(req).ip
    const limit = checkVaultUploadLimit(ip, auth.userId)
    if (!limit.allowed) {
      return NextResponse.json({ error: 'Upload rate limit reached. Try again later.' }, { status: 429 })
    }

    const formData = await req.formData()
    const file = formData.get('file')
    const docTypeRaw = String(formData.get('docType') ?? 'other') as AcademicDocType
    const customLabel = String(formData.get('label') ?? '').trim().slice(0, 160)
    const replaceId = String(formData.get('replaceId') ?? '').trim()
    const isMandatory = formData.get('isMandatory') === 'true'

    if (!ALLOWED_DOC_TYPES.has(docTypeRaw)) {
      return NextResponse.json({ error: 'Unsupported academic document type.' }, { status: 400 })
    }
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'Please select a file to upload.' }, { status: 400 })
    }
    if (file.size > MAX_DOC_BYTES) {
      return NextResponse.json({ error: 'File must be 10 MB or smaller.' }, { status: 400 })
    }

    const ext = (file.name.split('.').pop() || '').toLowerCase()
    if (!ALLOWED_EXT.has(ext)) {
      return NextResponse.json({ error: 'Supported formats: PDF, JPG, PNG, WEBP, DOC, DOCX.' }, { status: 400 })
    }

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId: auth.userId })
    if (!profile) {
      return NextResponse.json({ error: 'Create your Academic Profile before uploading documents.' }, { status: 404 })
    }
    const lock = await assertStudentUploadAllowed(profile)
    if (!lock.allowed) {
      return NextResponse.json({ error: lock.reason, code: 'SUBMISSION_LOCKED' }, { status: 403 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    let verifiedMimeType = file.type || (ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`)
    if (ext === 'pdf' || ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp') {
      const sniffed = sniffVerificationMimeType(buffer)
      if (!sniffed) {
        return NextResponse.json(
          { error: 'File content does not match a valid PDF, JPG, PNG, or WEBP document.' },
          { status: 400 },
        )
      }
      if (ext === 'pdf' && sniffed !== 'application/pdf') {
        return NextResponse.json({ error: 'PDF file signature mismatch.' }, { status: 400 })
      }
      if ((ext === 'jpg' || ext === 'jpeg') && sniffed !== 'image/jpeg') {
        return NextResponse.json({ error: 'JPEG file signature mismatch.' }, { status: 400 })
      }
      if (ext === 'png' && sniffed !== 'image/png') {
        return NextResponse.json({ error: 'PNG file signature mismatch.' }, { status: 400 })
      }
      verifiedMimeType = sniffed
    }
    const dek = generateDocumentDek()
    const encryptedEnvelope = encryptVaultBuffer(buffer, dek)
    const wrappedDek = wrapDocumentDek(dek)
    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex')
    const folder = await getOrCreateVerificationFolder(auth.userId, auth.lifeFlowId)
    const storageKey = `academic-docs/${auth.userId}/${crypto.randomUUID()}`

    const storageProvider = await writeEncryptedVaultBlob({
      userId: auth.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const label = customLabel || DEFAULT_LABELS[docTypeRaw] || 'Academic Document'
    const mimeType = verifiedMimeType

    const vaultDoc = await VaultDocument.create({
      userId: new mongoose.Types.ObjectId(auth.userId),
      lifeFlowId: auth.lifeFlowId,
      folderId: folder._id,
      title: label,
      description: `Academic Verification Document (${label})`,
      tags: ['academic-verification', docTypeRaw],
      originalFilename: file.name.slice(0, 240),
      mimeType,
      extension: ext,
      sizeBytes: buffer.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      storageKey,
      storageProvider,
      checksumSha256,
      wrappedDek,
      deleted: false,
    })

    void recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      action: 'upload',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
      documentId: String(vaultDoc._id),
      folderId: String(folder._id),
    })

    const now = new Date()
    const existingList = profile.supportingDocuments ?? []
    const existingIdx = replaceId ? existingList.findIndex((d) => d.id === replaceId) : -1
    let docKey: string

    if (existingIdx >= 0) {
      const prev = existingList[existingIdx]
      const nextVersion = (prev.version ?? 1) + 1
      const prevHistory = Array.isArray(prev.versionHistory) ? prev.versionHistory : []
      existingList[existingIdx] = {
        id: prev.id,
        docType: docTypeRaw,
        label,
        vaultDocumentId: vaultDoc._id,
        originalFilename: vaultDoc.originalFilename,
        mimeType: vaultDoc.mimeType,
        sizeBytes: vaultDoc.sizeBytes,
        uploadedAt: now,
        isMandatory: prev.isMandatory || isMandatory,
        version: nextVersion,
        versionHistory: [
          ...prevHistory,
          {
            vaultDocumentId: prev.vaultDocumentId,
            originalFilename: prev.originalFilename,
            uploadedAt: prev.uploadedAt,
            version: prev.version ?? 1,
          },
        ],
      }
      docKey = `supporting:${prev.id}`
    } else {
      const newId = `doc_${crypto.randomUUID().slice(0, 8)}`
      existingList.push({
        id: newId,
        docType: docTypeRaw,
        label,
        vaultDocumentId: vaultDoc._id,
        originalFilename: vaultDoc.originalFilename,
        mimeType: vaultDoc.mimeType,
        sizeBytes: vaultDoc.sizeBytes,
        uploadedAt: now,
        isMandatory,
        version: 1,
        versionHistory: [],
      })
      docKey = `supporting:${newId}`
    }

    profile.supportingDocuments = existingList

    // Reset document review status to awaiting review on new/replacement upload
    const reviews = profile.documentReviews ?? []
    const revIdx = reviews.findIndex((r) => r.docKey === docKey)
    if (revIdx >= 0) {
      reviews[revIdx].status = 'not_reviewed'
      reviews[revIdx].vaultDocumentId = String(vaultDoc._id)
      reviews[revIdx].reason = undefined
    } else {
      reviews.push({
        docKey,
        docType: docTypeRaw,
        label,
        vaultDocumentId: String(vaultDoc._id),
        status: 'not_reviewed',
      })
    }
    profile.documentReviews = reviews
    profile.serverRevision += 1
    await profile.save()

    const savedEntry = existingList.find((d) => `supporting:${d.id}` === docKey)
    return NextResponse.json(
      {
        document: {
          id: savedEntry?.id ?? docKey.replace('supporting:', ''),
          docKey,
          docType: docTypeRaw,
          label,
          vaultDocumentId: String(vaultDoc._id),
          originalFilename: vaultDoc.originalFilename,
          mimeType: vaultDoc.mimeType,
          sizeBytes: vaultDoc.sizeBytes,
          uploadedAt: now.toISOString(),
          version: savedEntry?.version ?? 1,
          versionHistory: savedEntry?.versionHistory ?? [],
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
