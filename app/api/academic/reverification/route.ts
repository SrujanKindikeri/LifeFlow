import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { hashVerificationToken, isTokenValid } from '@/lib/academic/verification-token'
import { isSafeProfileField } from '@/lib/academic/verification-profile-fields'
import { createSubmissionRecordFromProfile } from '@/lib/academic/submission-records'
import { sniffVerificationMimeType } from '@/lib/academic/verification-file-sniff'
import { encryptVaultBuffer, generateDocumentDek, wrapDocumentDek } from '@/lib/vault/crypto'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { createNotificationForUser } from '@/lib/createNotification'
import AcademicProfile, { type AcademicDocType } from '@/models/AcademicProfile'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationToken from '@/models/VerificationToken'

export const dynamic = 'force-dynamic'

const MAX_FILE_BYTES = 10 * 1024 * 1024 // 10 MB

async function getOrCreateReverifyFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({ userId: uid, name: 'Academic Verification Documents', deleted: false })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Verification Documents',
      parentId: null,
      color: '#2563EB',
    })
  }
  return folder
}

async function resolveAuthenticatedToken(rawToken: string, authUserId: string) {
  const tokenHash = hashVerificationToken(rawToken)
  if (!tokenHash) {
    return { ok: false as const, status: 404, code: 'TOKEN_INVALID', message: 'Invalid verification link.' }
  }

  const tokenDoc = await VerificationToken.findOne({ tokenHash })
    .select('_id requestId userId expiresAt consumed revoked')
    .lean<{
      _id: mongoose.Types.ObjectId
      requestId: mongoose.Types.ObjectId
      userId: mongoose.Types.ObjectId
      expiresAt: Date
      consumed: boolean
      revoked: boolean
    } | null>()

  if (!tokenDoc) {
    return { ok: false as const, status: 404, code: 'TOKEN_INVALID', message: 'Verification invitation not found.' }
  }

  if (String(tokenDoc.userId) !== authUserId) {
    return {
      ok: false as const,
      status: 403,
      code: 'FORBIDDEN',
      message: 'This verification invitation belongs to a different account.',
    }
  }

  if (tokenDoc.revoked) {
    return {
      ok: false as const,
      status: 403,
      code: 'TOKEN_REVOKED',
      message: 'This verification invitation was revoked by an administrator.',
    }
  }

  if (tokenDoc.consumed) {
    return {
      ok: false as const,
      status: 409,
      code: 'TOKEN_CONSUMED',
      message: 'This verification invitation has already been used.',
    }
  }

  if (tokenDoc.expiresAt <= new Date()) {
    await VerificationRequest.updateOne(
      {
        _id: tokenDoc.requestId,
        status: { $nin: ['submitted_pending_review', 'under_review', 'verified', 'rejected', 'revoked'] },
      },
      { $set: { status: 'expired', expiredAt: new Date() } },
    ).catch(() => undefined)
    return {
      ok: false as const,
      status: 410,
      code: 'TOKEN_EXPIRED',
      message: 'This verification invitation has expired. Please contact an administrator for a new invitation.',
    }
  }

  if (!isTokenValid(tokenDoc)) {
    return { ok: false as const, status: 403, code: 'TOKEN_INVALID', message: 'Verification link is no longer valid.' }
  }

  const verRequest = await VerificationRequest.findById(tokenDoc.requestId)
  if (!verRequest) {
    return { ok: false as const, status: 404, code: 'TOKEN_INVALID', message: 'Verification request not found.' }
  }

  return { ok: true as const, tokenHash, tokenDoc, verRequest }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const rawToken = req.nextUrl.searchParams.get('token') ?? ''
    await connectDB()

    const resolved = await resolveAuthenticatedToken(rawToken, auth.userId)
    if (!resolved.ok) {
      return NextResponse.json({ code: resolved.code, error: resolved.message }, { status: resolved.status })
    }

    const { verRequest, tokenDoc } = resolved
    if (!verRequest.linkOpenedAt) {
      verRequest.linkOpenedAt = new Date()
      if (['request_sent', 'email_delivery_unconfirmed', 'email_delivered'].includes(verRequest.status)) {
        verRequest.status = 'link_opened'
      }
      await verRequest.save()
    }

    const profile = await AcademicProfile.findById(verRequest.profileId).lean()
    const safeFields = verRequest.requiredProfileFields.filter(isSafeProfileField)
    const currentValues: Record<string, string> = {}
    if (profile) {
      const pRecord = profile as unknown as Record<string, unknown>
      for (const f of safeFields) {
        currentValues[f] = pRecord[f] !== undefined && pRecord[f] !== null ? String(pRecord[f]) : ''
      }
    }

    return NextResponse.json({
      ok: true,
      requestId: String(verRequest._id),
      requiredDocuments: verRequest.requiredDocuments,
      requiredProfileFields: safeFields,
      adminInstructions: verRequest.adminInstructions,
      expiresAt: tokenDoc.expiresAt.toISOString(),
      currentValues,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const formData = await req.formData()
    const rawToken = String(formData.get('token') ?? '')
    const rawFieldsJson = String(formData.get('profileFields') ?? '{}')

    await connectDB()
    const resolved = await resolveAuthenticatedToken(rawToken, auth.userId)
    if (!resolved.ok) {
      return NextResponse.json({ code: resolved.code, error: resolved.message }, { status: resolved.status })
    }

    const { tokenHash, verRequest } = resolved
    const profile = await AcademicProfile.findById(verRequest.profileId)
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
    }

    // Parse & validate requested profile fields
    let parsedFields: Record<string, unknown> = {}
    try {
      parsedFields = JSON.parse(rawFieldsJson) as Record<string, unknown>
    } catch {
      parsedFields = {}
    }

    const safeRequiredFields = verRequest.requiredProfileFields.filter(isSafeProfileField)
    const missingFields: string[] = []
    const fieldUpdates: Record<string, string | number> = {}

    for (const f of safeRequiredFields) {
      const val = parsedFields[f]
      if (val === undefined || val === null || String(val).trim() === '') {
        missingFields.push(f)
      } else if (f === 'cgpa') {
        const num = Number(val)
        if (!Number.isFinite(num) || num < 0 || num > 10) {
          return NextResponse.json({ error: 'CGPA must be between 0 and 10.' }, { status: 400 })
        }
        fieldUpdates[f] = num
      } else {
        fieldUpdates[f] = String(val).trim().slice(0, 300)
      }
    }

    if (missingFields.length > 0) {
      return NextResponse.json(
        { error: `Please fill all requested profile fields: ${missingFields.join(', ')}`, missingFields },
        { status: 400 },
      )
    }

    // Validate & store requested document uploads (preserving all previous versions!)
    const uploadedEntries: Array<{ docType: string; file: File }> = []
    for (const [key, value] of formData.entries()) {
      if (key.startsWith('doc_') && value instanceof File && value.size > 0) {
        const docType = key.slice('doc_'.length)
        if (!verRequest.requiredDocuments.includes(docType)) {
          return NextResponse.json(
            { error: `Document type "${docType}" was not requested in this invitation.` },
            { status: 403 },
          )
        }
        uploadedEntries.push({ docType, file: value })
      }
    }

    const missingDocs = verRequest.requiredDocuments.filter(
      (reqDoc) => !uploadedEntries.some((e) => e.docType === reqDoc),
    )
    if (missingDocs.length > 0) {
      return NextResponse.json(
        { error: `Please upload all requested documents: ${missingDocs.join(', ')}`, missingDocs },
        { status: 400 },
      )
    }

    const now = new Date()
    const folder = await getOrCreateReverifyFolder(auth.userId, profile.lifeFlowId)

    for (const { docType, file } of uploadedEntries) {
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: `${file.name} exceeds 10 MB limit.` }, { status: 400 })
      }
      const buffer = Buffer.from(await file.arrayBuffer())
      const ext = (file.name.split('.').pop() || 'pdf').toLowerCase()
      const sniffed = sniffVerificationMimeType(buffer)
      const mimeType = sniffed || file.type || 'application/pdf'

      const dek = generateDocumentDek()
      const encrypted = encryptVaultBuffer(buffer, dek)
      const wrappedDek = wrapDocumentDek(dek)
      const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex')
      const storageKey = `reverify-${crypto.randomUUID()}`
      const storageProvider = await writeEncryptedVaultBlob({
        userId: auth.userId,
        storageKey,
        encryptedBuffer: encrypted,
      })

      const safeFilename = (file.name || `${docType}.${ext}`).replace(/["\\\r\n]/g, '_').slice(0, 200)
      const vaultDoc = await VaultDocument.create({
        userId: profile.userId,
        lifeFlowId: profile.lifeFlowId,
        folderId: folder._id,
        title: `${docType} — ${safeFilename}`,
        originalFilename: safeFilename,
        extension: ext,
        mimeType,
        sizeBytes: buffer.length,
        encryptedSizeBytes: encrypted.length,
        checksumSha256,
        storageKey,
        storageProvider,
        wrappedDek,
        deleted: false,
      })

      // Preserve prior document version & attach new active document
      if (docType === 'profile_photo') {
        if (profile.profilePhotoDocId) {
          profile.profilePhotoVersionHistory = [
            ...(profile.profilePhotoVersionHistory ?? []),
            { vaultDocumentId: profile.profilePhotoDocId, filename: safeFilename, uploadedAt: now },
          ]
        }
        profile.profilePhotoDocId = vaultDoc._id
      } else if (docType === 'resume_cv' || docType === 'resume') {
        if (profile.cvVaultDocId) {
          profile.cvVersionHistory = [
            ...(profile.cvVersionHistory ?? []),
            { vaultDocumentId: profile.cvVaultDocId, filename: safeFilename, uploadedAt: now },
          ]
        }
        profile.cvVaultDocId = vaultDoc._id
      } else if (docType === 'student_id_front' || docType === 'id_card_front') {
        profile.idCardFrontDocId = vaultDoc._id
      } else if (docType === 'student_id_back' || docType === 'id_card_back') {
        profile.idCardBackDocId = vaultDoc._id
      } else {
        const mappedType = (
          ['marksheet_10th', 'marksheet_12th', 'marksheet_semester', 'identity_document', 'degree_certificate', 'diploma_certificate', 'internship_certificate', 'course_certificate', 'other'].includes(docType)
            ? docType
            : 'other'
        ) as AcademicDocType
        profile.supportingDocuments = [
          ...(profile.supportingDocuments ?? []),
          {
            id: crypto.randomUUID(),
            vaultDocumentId: vaultDoc._id,
            docType: mappedType,
            label: docType.replace(/_/g, ' '),
            originalFilename: safeFilename,
            mimeType,
            sizeBytes: buffer.length,
            uploadedAt: now,
            version: (profile.submissionVersion || 1) + 1,
            isMandatory: false,
            versionHistory: [],
          },
        ]
      }
    }

    // Apply requested profile fields
    for (const [k, v] of Object.entries(fieldUpdates)) {
      ;(profile as unknown as Record<string, unknown>)[k] = v
    }

    const prevStatus = profile.verificationStatus
    const nextVersion = (profile.submissionVersion || 0) + 1
    profile.verificationStatus = 'under_review'
    profile.submittedAt = now
    profile.submissionVersion = nextVersion
    profile.correctionsRequired = undefined
    profile.profileLocked = true
    profile.profileLockedAt = now
    profile.profileLockReason = 'Automatically re-locked after re-verification submission'
    profile.verificationHistory = [
      ...(profile.verificationHistory ?? []),
      {
        status: 'under_review',
        previousStatus: prevStatus,
        profileVersion: nextVersion,
        actionByRole: 'student',
        actorId: auth.userId,
        actorName: profile.fullName || 'Student',
        reason: `Submitted requested re-verification updates (v${nextVersion})`,
        at: now,
      },
    ]
    profile.serverRevision += 1
    await profile.save()

    // Consume token & close invitation atomically
    await VerificationToken.findOneAndUpdate(
      { tokenHash, consumed: false },
      { $set: { consumed: true } },
    )
    verRequest.status = 'submitted_pending_review'
    verRequest.submissionCompletedAt = now
    await verRequest.save()

    await VerificationSubmission.create({
      requestId: verRequest._id,
      userId: verRequest.userId,
      status: 'pending_review',
      submittedAt: now,
    }).catch(() => undefined)

    await createSubmissionRecordFromProfile({
      profile,
      actorId: auth.userId,
      statusAtSubmission: 'resubmitted',
      now,
    }).catch(() => undefined)

    if (verRequest.assignedAdminId) {
      await createNotificationForUser({
        userId: verRequest.assignedAdminId,
        title: 'Academic Re-verification Submitted',
        message: `${profile.fullName || 'A student'} submitted their requested re-verification updates (v${nextVersion}).`,
        type: 'general',
      }).catch(() => undefined)
    }

    return NextResponse.json({
      ok: true,
      verificationStatus: profile.verificationStatus,
      submissionVersion: profile.submissionVersion,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
