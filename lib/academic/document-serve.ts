import 'server-only'
import fs from 'node:fs/promises'
import path from 'node:path'
import mongoose from 'mongoose'
import { NextResponse } from 'next/server'
import { writeAuditLog } from '@/lib/admin-auth'
import { getStorageService } from '@/lib/storage'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import VaultDocument from '@/models/VaultDocument'
import VerificationUpload from '@/models/VerificationUpload'

const EXT_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

export function normalizeAcademicMimeType(rawMime?: string | null, filename?: string | null): string {
  const lower = (rawMime || '').trim().toLowerCase().split(';')[0]
  if (lower === 'image/jpg') return 'image/jpeg'
  if (lower && lower !== 'application/octet-stream' && lower !== 'binary/octet-stream') {
    return lower
  }
  const ext = path.extname(filename || '').toLowerCase()
  return EXT_TO_MIME[ext] || lower || 'application/octet-stream'
}

export function buildContentDisposition(mode: 'preview' | 'download', filename: string): string {
  const clean = (filename || 'document').replace(/[\r\n"]/g, '_')
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_')
  const encoded = encodeURIComponent(clean)
  const disposition = mode === 'download' ? 'attachment' : 'inline'
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
}

export async function serveAcademicDocument(params: {
  docId: string
  profileId: string
  mode: 'preview' | 'download'
  source: 'vault' | 'verification_upload'
  viewerRole: 'admin' | 'student'
  adminActor?: Parameters<typeof writeAuditLog>[0]['actor'] | null
  studentUserId?: string | null
  studentLifeFlowId?: string | null
  headers: Headers
}): Promise<NextResponse> {
  if (!mongoose.Types.ObjectId.isValid(params.docId) || !mongoose.Types.ObjectId.isValid(params.profileId)) {
    return NextResponse.json({ error: 'Invalid document reference.' }, { status: 400 })
  }

  const profile = await AcademicProfile.findById(params.profileId)
    .select(
      'userId lifeFlowId profilePhotoDocId profilePhotoVersionHistory cvVaultDocId idCardFrontDocId idCardBackDocId cvVersionHistory supportingDocuments submittedSnapshot',
    )
    .lean()

  if (!profile) {
    return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
  }

  if (params.viewerRole === 'student' && String(profile.userId) !== params.studentUserId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (params.source === 'verification_upload') {
    const upload = await VerificationUpload.findOne({
      _id: params.docId,
      userId: profile.userId,
    }).lean()

    if (!upload) {
      return NextResponse.json({ error: 'Verification upload not found.' }, { status: 404 })
    }

    const storage = await getStorageService()
    let fileResult: { buffer: Buffer; mimeType: string; filename: string } | null = null
    try {
      fileResult = await storage.download(upload.storagePath)
    } catch {
      // Fallback: check legacy local transaction-proofs directory if storage provider drifted
      try {
        const localBase = path.resolve(process.cwd(), 'uploads', 'transaction-proofs')
        const resolvedId =
          upload.storagePath.includes(path.sep) || upload.storagePath.includes('/')
            ? path.basename(path.dirname(upload.storagePath))
            : upload.storagePath
        const candidateDir = path.resolve(localBase, resolvedId)
        if (candidateDir.startsWith(`${localBase}${path.sep}`)) {
          const metaRaw = await fs.readFile(path.join(candidateDir, 'meta.json'), 'utf8')
          const meta = JSON.parse(metaRaw) as { filename: string; mimeType: string }
          const safe = meta.filename.replace(/[^a-zA-Z0-9._-]/g, '_')
          const buf = await fs.readFile(path.join(candidateDir, safe))
          fileResult = { buffer: buf, mimeType: meta.mimeType, filename: meta.filename }
        }
      } catch {
        fileResult = null
      }
    }

    if (!fileResult) {
      return NextResponse.json(
        { error: { code: 'DOCUMENT_STORAGE_MISSING', message: 'Uploaded verification file is missing or unreadable in storage.' } },
        { status: 404 },
      )
    }
    const ext = upload.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
    const filename =
      (upload as { originalFilename?: string }).originalFilename ||
      fileResult.filename ||
      `${upload.documentType || 'document'}-v${upload.versionNumber ?? 1}.${ext}`
    const mimeType = normalizeAcademicMimeType(upload.mimeType, filename)

    if (params.adminActor) {
      await writeAuditLog({
        actor: params.adminActor,
        action: params.mode === 'download' ? 'academic_document_downloaded' : 'academic_document_viewed',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'verification_upload', id: params.docId },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          profileId: String(profile._id),
          mode: params.mode,
          source: 'verification_upload',
        },
      })
    }

    return new NextResponse(new Uint8Array(fileResult.buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': buildContentDisposition(params.mode, filename),
        'Content-Length': String(fileResult.buffer.length),
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  // Collect all VaultDocument IDs legitimately linked to this profile
  const allowedIds = new Set<string>()
  const addId = (v: unknown) => {
    if (v) allowedIds.add(String(v))
  }
  addId(profile.profilePhotoDocId)
  addId(profile.cvVaultDocId)
  addId(profile.idCardFrontDocId)
  addId(profile.idCardBackDocId)
  for (const v of profile.profilePhotoVersionHistory ?? []) addId(v.vaultDocumentId)
  for (const v of profile.cvVersionHistory ?? []) addId(v.vaultDocumentId)
  for (const sd of profile.supportingDocuments ?? []) {
    addId(sd.vaultDocumentId)
    for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
  }
  if (profile.submittedSnapshot) {
    addId(profile.submittedSnapshot.profilePhotoDocId)
    addId(profile.submittedSnapshot.cvVaultDocId)
    addId(profile.submittedSnapshot.idCardFrontDocId)
    addId(profile.submittedSnapshot.idCardBackDocId)
    for (const sd of profile.submittedSnapshot.supportingDocuments ?? []) {
      addId(sd.vaultDocumentId)
      for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
    }
  }

  if (!allowedIds.has(params.docId)) {
    const [msgWithAttachment, submissionWithDoc] = await Promise.all([
      AcademicVerificationMessage.findOne({
        profileId: profile._id,
        'attachments.vaultDocumentId': new mongoose.Types.ObjectId(params.docId),
      })
        .select('_id')
        .lean(),
      AcademicSubmissionRecord.findOne({
        profileId: profile._id,
        'documents.vaultDocumentId': new mongoose.Types.ObjectId(params.docId),
      })
        .select('_id')
        .lean(),
    ])
    if (msgWithAttachment || submissionWithDoc) {
      allowedIds.add(params.docId)
    }
  }

  if (!allowedIds.has(params.docId)) {
    return NextResponse.json(
      { error: 'Document does not belong to this academic profile.' },
      { status: 403 },
    )
  }

  const docQuery: Record<string, unknown> = {
    _id: params.docId,
    userId: profile.userId,
  }
  if (params.viewerRole !== 'admin') {
    docQuery.deleted = false
  }

  const doc = await VaultDocument.findOne(docQuery).select('+wrappedDek')
  if (!doc || !doc.wrappedDek) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
  }

  let encryptedEnvelope: Buffer | null = null
  try {
    encryptedEnvelope = await readEncryptedVaultBlob({
      userId: String(profile.userId),
      storageKey: doc.storageKey,
      provider: doc.storageProvider,
    })
  } catch {
    // Fallback to mongodb-chunks or legacy per-user local directory if provider metadata drifted
    try {
      if (doc.storageProvider !== 'mongodb-chunks') {
        encryptedEnvelope = await readEncryptedVaultBlob({
          userId: String(profile.userId),
          storageKey: doc.storageKey,
          provider: 'mongodb-chunks',
        })
      }
    } catch {
      try {
        const legacyPath = path.join(
          process.cwd(),
          'storage',
          'vault',
          String(profile.userId),
          `${path.basename(doc.storageKey)}.enc`,
        )
        encryptedEnvelope = await fs.readFile(legacyPath)
      } catch {
        encryptedEnvelope = null
      }
    }
  }

  if (!encryptedEnvelope) {
    return NextResponse.json(
      { error: { code: 'DOCUMENT_STORAGE_MISSING', message: 'Stored document file is missing from storage.' } },
      { status: 404 },
    )
  }

  let plaintext: Buffer
  try {
    const dek = unwrapDocumentDek(doc.wrappedDek)
    plaintext = decryptVaultBuffer(encryptedEnvelope, dek)
  } catch {
    return NextResponse.json(
      { error: { code: 'DOCUMENT_DECRYPT_FAILED', message: 'Document could not be decrypted or is corrupted.' } },
      { status: 422 },
    )
  }
  const mimeType = normalizeAcademicMimeType(doc.mimeType, doc.originalFilename)

  if (params.adminActor) {
    await writeAuditLog({
      actor: params.adminActor,
      action: params.mode === 'download' ? 'academic_document_downloaded' : 'academic_document_viewed',
      module: 'academic_verification',
      result: 'success',
      target: { type: 'vault_document', id: params.docId },
      metadata: {
        lifeFlowId: profile.lifeFlowId,
        profileId: String(profile._id),
        mode: params.mode,
      },
    })
  } else if (params.studentUserId && params.studentLifeFlowId) {
    await recordVaultAccess({
      userId: params.studentUserId,
      lifeFlowId: params.studentLifeFlowId,
      documentId: String(doc._id),
      action: params.mode === 'download' ? 'download' : 'preview',
      outcome: 'success',
      platform: detectVaultPlatform(params.headers),
      sizeBytes: plaintext.length,
    })
  }

  return new NextResponse(new Uint8Array(plaintext), {
    status: 200,
    headers: {
      'Content-Type': mimeType,
      'Content-Disposition': buildContentDisposition(params.mode, doc.originalFilename),
      'Content-Length': String(plaintext.length),
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
