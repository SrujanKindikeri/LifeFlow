import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { sendReuploadRequestEmail } from '@/lib/academic/verification-email'
import AcademicProfile, { type AcademicDocType } from '@/models/AcademicProfile'
import Notification from '@/models/Notification'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'edit')
    const { profileId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } },
        { status: 400 },
      )
    }

    const body = await req.json().catch(() => ({}))
    const mode: 'full' | 'selected' = body?.mode === 'selected' ? 'selected' : 'full'
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) : ''
    const selectedDocKeys: string[] = Array.isArray(body?.selectedDocKeys)
      ? body.selectedDocKeys.map((x: unknown) => String(x).trim()).filter(Boolean)
      : []
    const clientIdemKey =
      typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 120)
        : null

    if (!reason) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'A clear reason for requesting re-upload is required.' } },
        { status: 400 },
      )
    }
    if (mode === 'selected' && selectedDocKeys.length === 0) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Select at least one document to request re-upload.' } },
        { status: 400 },
      )
    }

    await connectDB()
    const profile = await AcademicProfile.findById(profileId)
    if (!profile) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } },
        { status: 404 },
      )
    }

    const now = new Date()
    const prevStatus = profile.verificationStatus || 'not_submitted'

    // Build list of existing active documents
    const activeDocs: Array<{ key: string; docType: string; label: string; vaultDocumentId: string }> = []
    if (profile.profilePhotoDocId) {
      activeDocs.push({
        key: 'photo',
        docType: 'photo',
        label: 'Profile Photograph',
        vaultDocumentId: String(profile.profilePhotoDocId),
      })
    }
    if (profile.cvVaultDocId) {
      activeDocs.push({
        key: 'resume',
        docType: 'resume',
        label: 'CV / Resume',
        vaultDocumentId: String(profile.cvVaultDocId),
      })
    }
    if (profile.idCardFrontDocId) {
      activeDocs.push({
        key: 'id_front',
        docType: 'id_front',
        label: 'Student ID Card (Front)',
        vaultDocumentId: String(profile.idCardFrontDocId),
      })
    }
    if (profile.idCardBackDocId) {
      activeDocs.push({
        key: 'id_back',
        docType: 'id_back',
        label: 'Student ID Card (Back)',
        vaultDocumentId: String(profile.idCardBackDocId),
      })
    }
    for (const sd of profile.supportingDocuments ?? []) {
      activeDocs.push({
        key: `supporting:${sd.id}`,
        docType: sd.docType,
        label: sd.label || sd.originalFilename,
        vaultDocumentId: String(sd.vaultDocumentId),
      })
    }

    const targetDocs =
      mode === 'full'
        ? activeDocs
        : activeDocs.filter((d) => selectedDocKeys.includes(d.key))

    const requiredDocKeys =
      mode === 'full'
        ? Array.from(new Set(['photo', 'resume', 'id_front', ...targetDocs.map((d) => d.key)]))
        : selectedDocKeys

    const requiredDocuments =
      targetDocs.length > 0
        ? targetDocs.map((d) => d.label)
        : mode === 'full'
          ? ['Profile Photograph', 'CV / Resume', 'Student ID Card', 'Academic Certificates / Marksheets']
          : selectedDocKeys

    // Preserve current photo/CV in versionHistory if not already recorded, then clear active pointers
    if (requiredDocKeys.includes('photo') && profile.profilePhotoDocId) {
      const pid = String(profile.profilePhotoDocId)
      const alreadyInHist = (profile.profilePhotoVersionHistory ?? []).some(
        (v) => String(v.vaultDocumentId) === pid,
      )
      if (!alreadyInHist) {
        const meta = await VaultDocument.findById(pid).select('originalFilename createdAt').lean()
        profile.profilePhotoVersionHistory = [
          ...(profile.profilePhotoVersionHistory ?? []),
          {
            vaultDocumentId: profile.profilePhotoDocId,
            filename: meta?.originalFilename || 'profile-photo',
            uploadedAt: meta?.createdAt || now,
          },
        ]
      }
      profile.profilePhotoDocId = null
    }

    if (requiredDocKeys.includes('resume') && profile.cvVaultDocId) {
      const cid = String(profile.cvVaultDocId)
      const alreadyInHist = (profile.cvVersionHistory ?? []).some(
        (v) => String(v.vaultDocumentId) === cid,
      )
      if (!alreadyInHist) {
        const meta = await VaultDocument.findById(cid).select('originalFilename createdAt').lean()
        profile.cvVersionHistory = [
          ...(profile.cvVersionHistory ?? []),
          {
            vaultDocumentId: profile.cvVaultDocId,
            filename: meta?.originalFilename || 'cv-resume',
            uploadedAt: meta?.createdAt || now,
          },
        ]
      }
      profile.cvVaultDocId = null
    }

    if (requiredDocKeys.includes('id_front')) {
      profile.idCardFrontDocId = null
    }
    if (requiredDocKeys.includes('id_back')) {
      profile.idCardBackDocId = null
    }

    // Remove requested supporting documents from the active submission list
    // (their VaultDocument records & AcademicSubmissionRecord snapshots remain preserved)
    if (mode === 'full') {
      profile.supportingDocuments = []
    } else {
      const removedIds = new Set(
        requiredDocKeys
          .filter((k) => k.startsWith('supporting:'))
          .map((k) => k.slice('supporting:'.length)),
      )
      if (removedIds.size > 0) {
        profile.supportingDocuments = (profile.supportingDocuments ?? []).filter(
          (sd) => !removedIds.has(sd.id),
        )
      }
    }

    // Mark documentReviews as replacement_required
    const reviews = [...(profile.documentReviews ?? [])]
    for (const td of targetDocs) {
      const idx = reviews.findIndex((r) => r.docKey === td.key)
      const entry = {
        docKey: td.key,
        docType: td.docType as AcademicDocType,
        label: td.label,
        vaultDocumentId: td.vaultDocumentId,
        status: 'replacement_required' as const,
        reason,
        reviewedByAdminId: admin.adminId,
        reviewedByAdminName: admin.name,
        reviewedAt: now,
      }
      if (idx >= 0) reviews[idx] = entry
      else reviews.push(entry)
    }
    profile.documentReviews = reviews

    profile.verificationStatus = 'changes_requested'
    profile.verificationStatusUpdatedAt = now
    profile.reviewedAt = now
    profile.reviewedByAdminId = admin.adminId
    profile.verificationReviewedBy = admin.adminId
    profile.correctionsRequired = reason
    profile.verificationNote = reason.slice(0, 500)
    profile.reuploadRequest = {
      mode,
      reason,
      requiredDocuments,
      requiredDocKeys,
      requestedAt: now,
      requestedByAdminId: admin.adminId,
      requestedByAdminName: admin.name,
      fulfilledAt: null,
    }

    profile.verificationHistory = [
      ...(profile.verificationHistory ?? []),
      {
        status: 'changes_requested',
        previousStatus: prevStatus,
        profileVersion: profile.submissionVersion || 1,
        actionByRole: 'admin',
        actorId: admin.adminId,
        actorName: admin.name,
        reason,
        correctionsRequired: `Re-upload requested (${mode}): ${requiredDocuments.join(', ')}`,
        at: now,
      },
    ]

    await profile.save()

    // Send email using idempotency key (prevents duplicate emails on repeated clicks)
    const idempotencyKey =
      clientIdemKey ||
      `reupload:${profileId}:${now.toISOString().slice(0, 16)}`
    let emailDelivery: { deliveryId: string | null; ok: boolean; status: string; error?: string } = {
      deliveryId: null,
      ok: false,
      status: 'failed',
      error: 'Not attempted',
    }
    try {
      emailDelivery = await sendReuploadRequestEmail({
        userId: profile.userId,
        profileId: profile._id,
        adminName: admin.name,
        reason,
        requiredDocuments,
        idempotencyKey,
      })
    } catch (err) {
      emailDelivery = {
        deliveryId: null,
        ok: false,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Email send failed',
      }
    }

    // In-app notification for student
    const user = await User.findById(profile.userId).select('publicId accountStatus').lean<{ publicId?: string; accountStatus?: string } | null>()
    if (user && (user.accountStatus ?? 'active') === 'active') {
      await Notification.create({
        userId: profile.userId,
        lifeFlowId: user.publicId || profile.lifeFlowId,
        title: 'Action Required: Re-upload Your Academic Documents',
        message: `Reason: ${reason}. Required: ${requiredDocuments.join(', ')}.`,
        type: 'general',
        relatedEntityId: profileId,
      }).catch(() => undefined)
    }

    await writeAuditLog({
      actor: admin,
      action: 'academic_document_reupload_requested',
      module: 'academic_verification',
      result: 'success',
      target: { type: 'academic_profile', id: profileId },
      metadata: {
        mode,
        reason,
        requiredDocuments,
        previousStatus: prevStatus,
        emailStatus: emailDelivery.status,
        deliveryId: emailDelivery.deliveryId,
      },
    })

    return NextResponse.json({
      ok: true,
      verificationStatus: profile.verificationStatus,
      mode,
      requiredDocuments,
      requiredDocKeys,
      emailDelivery,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
