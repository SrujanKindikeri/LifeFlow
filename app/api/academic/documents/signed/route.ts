/**
 * GET /api/academic/documents/signed?token=...
 *
 * Serves an authenticated, time-limited preview or download of a private
 * academic verification document (photo, CV, ID card, supporting doc, or
 * email attachment).
 *
 * SECURITY CHECKS
 * ───────────────
 * 1. Verifies HMAC-SHA256 signature and expiration timestamp.
 * 2. Requires an active authenticated session matching viewerRole & viewerId.
 * 3. Verifies the document belongs to the target AcademicProfile (no IDOR).
 * 4. Decrypts from private Vault storage and streams with no-store headers.
 * 5. Records AuditLog / VaultAccessLog.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { verifySignedDocumentToken } from '@/lib/academic/document-links'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import VaultDocument from '@/models/VaultDocument'
import VerificationUpload from '@/models/VerificationUpload'
import { getStorageService } from '@/lib/storage'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get('token') ?? ''
  const payload = verifySignedDocumentToken(token)
  if (!payload) {
    return NextResponse.json(
      { error: 'Download link is invalid or has expired.' },
      { status: 403 },
    )
  }

  if (
    !mongoose.Types.ObjectId.isValid(payload.docId) ||
    !mongoose.Types.ObjectId.isValid(payload.profileId)
  ) {
    return NextResponse.json({ error: 'Invalid document reference.' }, { status: 400 })
  }

  try {
    await connectDB()

    let adminActor: Awaited<ReturnType<typeof requirePermission>> | null = null
    let studentUserId: string | null = null
    let studentLifeFlowId: string | null = null

    if (payload.viewerRole === 'admin') {
      try {
        adminActor = await requirePermission('academic_verification', 'view', {
          skipActivityUpdate: true,
        })
      } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      if (adminActor.adminId !== payload.viewerId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    } else {
      try {
        const auth = await requireAuth()
        studentUserId = auth.userId
        studentLifeFlowId = auth.lifeFlowId
      } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      if (studentUserId !== payload.viewerId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }

    const profile = await AcademicProfile.findById(payload.profileId)
      .select(
        'userId lifeFlowId profilePhotoDocId profilePhotoVersionHistory cvVaultDocId idCardFrontDocId idCardBackDocId cvVersionHistory supportingDocuments submittedSnapshot',
      )
      .lean()

    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
    }

    if (payload.viewerRole === 'student' && String(profile.userId) !== studentUserId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if (payload.source === 'verification_upload') {
      const upload = await VerificationUpload.findOne({
        _id: payload.docId,
        userId: profile.userId,
      }).lean()

      if (!upload) {
        return NextResponse.json({ error: 'Verification upload not found.' }, { status: 404 })
      }

      const storage = await getStorageService()
      const fileResult = await storage.download(upload.storagePath)
      const ext = upload.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
      const filename = fileResult.filename || `${upload.documentType || 'document'}-v${upload.versionNumber ?? 1}.${ext}`

      if (adminActor) {
        await writeAuditLog({
          actor: adminActor,
          action: payload.mode === 'download' ? 'academic_document_downloaded' : 'academic_document_viewed',
          module: 'academic_verification',
          result: 'success',
          target: { type: 'verification_upload', id: payload.docId },
          metadata: {
            lifeFlowId: profile.lifeFlowId,
            profileId: String(profile._id),
            mode: payload.mode,
            source: 'verification_upload',
            signedLink: true,
          },
        })
      }

      return new NextResponse(new Uint8Array(fileResult.buffer), {
        status: 200,
        headers: {
          'Content-Type': upload.mimeType || 'application/octet-stream',
          'Content-Disposition': `${payload.mode === 'download' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(filename)}"`,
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

    // Also allow attachments from this profile's verification messages or historical submissions
    if (!allowedIds.has(payload.docId)) {
      const [msgWithAttachment, submissionWithDoc] = await Promise.all([
        AcademicVerificationMessage.findOne({
          profileId: profile._id,
          'attachments.vaultDocumentId': new mongoose.Types.ObjectId(payload.docId),
        })
          .select('_id')
          .lean(),
        AcademicSubmissionRecord.findOne({
          profileId: profile._id,
          'documents.vaultDocumentId': new mongoose.Types.ObjectId(payload.docId),
        })
          .select('_id')
          .lean(),
      ])
      if (msgWithAttachment || submissionWithDoc) {
        allowedIds.add(payload.docId)
      }
    }

    if (!allowedIds.has(payload.docId)) {
      return NextResponse.json(
        { error: 'Document does not belong to this academic profile.' },
        { status: 403 },
      )
    }

    const doc = await VaultDocument.findOne({
      _id: payload.docId,
      userId: profile.userId,
      deleted: false,
    }).select('+wrappedDek')

    if (!doc || !doc.wrappedDek) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const encryptedEnvelope = await readEncryptedVaultBlob({
      userId: String(profile.userId),
      storageKey: doc.storageKey,
      provider: doc.storageProvider,
    })
    const dek = unwrapDocumentDek(doc.wrappedDek)
    const plaintext = decryptVaultBuffer(encryptedEnvelope, dek)

    if (adminActor) {
      await writeAuditLog({
        actor: adminActor,
        action: payload.mode === 'download' ? 'academic_document_downloaded' : 'academic_document_viewed',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'vault_document', id: payload.docId },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          profileId: String(profile._id),
          mode: payload.mode,
          signedLink: true,
        },
      })
    } else if (studentUserId && studentLifeFlowId) {
      await recordVaultAccess({
        userId: studentUserId,
        lifeFlowId: studentLifeFlowId,
        documentId: String(doc._id),
        action: payload.mode === 'download' ? 'download' : 'preview',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
        sizeBytes: plaintext.length,
      })
    }

    return new NextResponse(new Uint8Array(plaintext), {
      status: 200,
      headers: {
        'Content-Type': doc.mimeType,
        'Content-Disposition': `${payload.mode === 'download' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(doc.originalFilename)}"`,
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    console.error('[signed academic document GET]', err)
    return NextResponse.json({ error: 'Failed to serve document.' }, { status: 500 })
  }
}
