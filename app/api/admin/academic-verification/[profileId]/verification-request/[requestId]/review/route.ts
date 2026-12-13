/**
 * POST /api/admin/academic-verification/[profileId]/verification-request/[requestId]/review
 *
 * Admin review actions: approve, reject, or request corrections.
 *
 * Body: { action: 'approve' | 'reject' | 'request_corrections', note?: string }
 *
 * approve and reject require a VerificationSubmission on file for the request
 * (409 SUBMISSION_REQUIRED otherwise).  Every review of an existing submission
 * additionally records the verification_submission_reviewed audit action;
 * requesting corrections remains valid without a submission.
 *
 * approve:
 *   - VerificationSubmission.status   → 'approved'
 *   - VerificationRequest.status      → 'verified'
 *   - AcademicProfile.verificationStatus → 'verified'
 *   - In-app notification for student
 *   - Audit: verification_approved
 *
 * reject:
 *   - VerificationSubmission.status   → 'rejected'
 *   - VerificationRequest.status      → 'rejected'
 *   - AcademicProfile.verificationStatus → 'rejected'
 *   - In-app notification for student
 *   - Audit: verification_rejected
 *
 * request_corrections:
 *   - Revoke active tokens, generate new token, send new email
 *   - VerificationRequest.status      → 'changes_requested'
 *   - VerificationSubmission.status   → 'changes_requested'
 *   - AcademicProfile.verificationStatus → 'changes_requested'
 *   - In-app notification for student
 *   - Audit: verification_changes_requested
 *
 * Returns 200 { ok: true, newTokenExpiresAt? }
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }                       from 'next/server'
import mongoose                                             from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                           from '@/lib/admin-auth'
import { connectDB }                                        from '@/lib/db'
import AcademicProfile                                      from '@/models/AcademicProfile'
import VerificationRequest                                  from '@/models/VerificationRequest'
import VerificationSubmission                               from '@/models/VerificationSubmission'
import VerificationToken                                    from '@/models/VerificationToken'
import User                                                 from '@/models/User'
import { generateVerificationRequestToken,
         computeTokenExpiry }                               from '@/lib/academic/verification-token'
import { sendVerificationRequestEmail }                     from '@/lib/academic/verification-request-email'
import {
  syncVerificationRequestEmailStatus,
}                                                          from '@/lib/academic/verification-request-status'
import { createNotificationForUser }                        from '@/lib/createNotification'
import type { AuditAction }                                 from '@/models/AuditLog'
import type { VerificationStatus }                          from '@/lib/academic/verification-status'
import logger                                               from '@/lib/logger'

export const dynamic = 'force-dynamic'

type ReviewAction = 'approve' | 'reject' | 'request_corrections'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string; requestId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to review verification submissions.' } },
        { status: 403 },
      )
    }

    const { profileId, requestId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } },
        { status: 400 },
      )
    }
    if (!mongoose.Types.ObjectId.isValid(requestId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid requestId.' } },
        { status: 400 },
      )
    }

    const body   = await req.json().catch(() => ({}))
    const action = body.action as ReviewAction
    const note   = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null

    if (!['approve', 'reject', 'request_corrections'].includes(action)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'action must be approve, reject, or request_corrections.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // ── a) Load VerificationRequest ────────────────────────────────────────
    const verRequest = await VerificationRequest.findOne({
      _id:       new mongoose.Types.ObjectId(requestId),
      profileId: new mongoose.Types.ObjectId(profileId),
    }).lean<{
      _id:                  mongoose.Types.ObjectId
      userId:               mongoose.Types.ObjectId
      profileId:            mongoose.Types.ObjectId
      requiredDocuments:    string[]
      requiredProfileFields: string[]
      adminInstructions:    string
    } | null>()

    if (!verRequest) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Verification request not found.' } },
        { status: 404 },
      )
    }

    const userId = verRequest.userId

    // ── b) Load VerificationSubmission ────────────────────────────────────
    const submission = await VerificationSubmission.findOne({
      requestId: verRequest._id,
    }).lean<{ _id: mongoose.Types.ObjectId } | null>()

    // A verdict requires a submission on file — an admin must never be able to
    // mark a profile verified or rejected with no documents ever uploaded.
    // Requesting corrections stays valid without a submission so an admin can
    // bounce a request back to the student at any point.
    if ((action === 'approve' || action === 'reject') && !submission) {
      return NextResponse.json(
        {
          error: {
            code:    'SUBMISSION_REQUIRED',
            message: 'This request has no verification submission on file; it cannot be approved or rejected.',
          },
        },
        { status: 409 },
      )
    }

    // Record that the submission was reviewed — the outcome-specific audit
    // entries are written by each action branch below.
    if (submission) {
      await writeAuditLog({
        actor:    admin,
        action:   'verification_submission_reviewed' as AuditAction,
        result:   'success',
        target:   { type: 'academic_profile', id: profileId },
        metadata: {
          requestId:   requestId,
          reviewAction: action,
          submissionId: String(submission._id),
          userId:      String(userId),
          note:        note ?? undefined,
        },
      })
    }

    const now = new Date()

    if (action === 'approve') {
      // Update submission
      if (submission) {
        await VerificationSubmission.updateOne(
          { _id: submission._id },
          { $set: { status: 'approved', reviewedAt: now, reviewedByAdminId: admin.adminId, reviewNote: note } },
        )
      }

      // Update request
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { status: 'verified' } },
      )

      // Update profile
      await AcademicProfile.findByIdAndUpdate(profileId, {
        $set: {
          verificationStatus:          'verified' as VerificationStatus,
          verificationStatusUpdatedAt: now,
          verificationReviewedBy:      admin.adminId,
          verificationNote:            note,
          reviewedAt:                  now,
          reviewedByAdminId:           admin.adminId,
          assignedReviewerId:          admin.adminId,
          assignedReviewerName:        admin.name,
          verificationReason:          note || 'Verified by LifeFlow Administration',
        },
      })

      // In-app notification
      try {
        await createNotificationForUser({
          userId:  String(userId),
          title:   'Academic Profile Verified',
          message: 'Your academic profile has been verified. You now have full access to academic features.',
          type:    'general',
        })
      } catch { /* non-fatal */ }

      // Audit
      await writeAuditLog({
        actor:    admin,
        action:   'verification_approved' as AuditAction,
        result:   'success',
        target:   { type: 'academic_profile', id: profileId },
        metadata: { requestId, userId: String(userId), note: note ?? undefined },
      })

      logger.info('[review] Verification approved', { requestId, profileId, adminId: admin.adminId })

      return NextResponse.json({ ok: true })
    }

    if (action === 'reject') {
      // Update submission
      if (submission) {
        await VerificationSubmission.updateOne(
          { _id: submission._id },
          { $set: { status: 'rejected', reviewedAt: now, reviewedByAdminId: admin.adminId, reviewNote: note } },
        )
      }

      // Update request
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { status: 'rejected' } },
      )

      // Update profile
      await AcademicProfile.findByIdAndUpdate(profileId, {
        $set: {
          verificationStatus:          'rejected' as VerificationStatus,
          verificationStatusUpdatedAt: now,
          verificationReviewedBy:      admin.adminId,
          verificationNote:            note,
        },
      })

      // In-app notification
      try {
        await createNotificationForUser({
          userId:  String(userId),
          title:   'Academic Verification Rejected',
          message: note
            ? `Your academic verification was not approved. Admin note: ${note}`
            : 'Your academic verification was not approved. Please contact support for more information.',
          type:    'general',
        })
      } catch { /* non-fatal */ }

      // Audit
      await writeAuditLog({
        actor:    admin,
        action:   'verification_rejected' as AuditAction,
        result:   'success',
        target:   { type: 'academic_profile', id: profileId },
        metadata: { requestId, userId: String(userId), note: note ?? undefined },
      })

      logger.info('[review] Verification rejected', { requestId, profileId, adminId: admin.adminId })

      return NextResponse.json({ ok: true })
    }

    // action === 'request_corrections'

    // Revoke active tokens
    await VerificationToken.updateMany(
      { requestId: verRequest._id, revoked: false },
      { $set: { revoked: true } },
    )

    // Generate new token
    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry()

    await VerificationToken.create({
      requestId: verRequest._id,
      userId,
      tokenHash,
      expiresAt,
    })

    // Update request
    await VerificationRequest.updateOne(
      { _id: verRequest._id },
      {
        $set: { status: 'changes_requested' },
        $inc: { attemptCount: 1 },
      },
    )

    // Update submission
    if (submission) {
      await VerificationSubmission.updateOne(
        { _id: submission._id },
        {
          $set: {
            status:              'changes_requested',
            reviewedAt:          now,
            reviewedByAdminId:   admin.adminId,
            reviewNote:          note,
          },
        },
      )
    }

    // Update profile
    await AcademicProfile.findByIdAndUpdate(profileId, {
      $set: {
        verificationStatus:          'changes_requested' as VerificationStatus,
        verificationStatusUpdatedAt: now,
        verificationReviewedBy:      admin.adminId,
        verificationNote:            note,
      },
    })

    // Load profile details for email
    const profile = await AcademicProfile.findById(profileId)
      .select('fullName universityName degree')
      .lean<{ fullName: string; universityName: string; degree: string } | null>()

    let studentName = profile?.fullName ?? ''
    if (!studentName) {
      const userDoc = await User.findById(userId).select('name').lean<{ name: string } | null>()
      studentName = userDoc?.name ?? ''
    }

    const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.lifeflow.in'

    // Send new verification email (non-fatal)
    let emailResult: { ok: boolean; status: string; error?: string } = {
      ok: false, status: 'not_attempted',
    }
    try {
      emailResult = await sendVerificationRequestEmail({
        userId,
        profileId:            verRequest.profileId,
        requestId:            verRequest._id,
        rawToken,
        studentName,
        universityName:       profile?.universityName ?? '',
        degree:               profile?.degree ?? '',
        requiredDocuments:    verRequest.requiredDocuments,
        requiredProfileFields: verRequest.requiredProfileFields,
        adminInstructions:    note ?? verRequest.adminInstructions,
        appBaseUrl,
      })
    } catch (emailErr) {
      logger.error('[review] request_corrections email threw', {
        requestId,
        error: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    if (emailResult.ok) {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { emailSentAt: new Date() } },
      )
    }
    await syncVerificationRequestEmailStatus(verRequest._id)

    // In-app notification
    try {
      await createNotificationForUser({
        userId:  String(userId),
        title:   'Academic Verification: Changes Requested',
        message: note
          ? `An administrator has requested changes to your verification submission. Note: ${note}`
          : 'An administrator has requested changes to your verification submission. Please check your email for a new verification link.',
        type:    'general',
      })
    } catch { /* non-fatal */ }

    // Audit
    await writeAuditLog({
      actor:    admin,
      action:   'verification_changes_requested' as AuditAction,
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: {
        requestId,
        userId:      String(userId),
        emailStatus: emailResult.status,
        note:        note ?? undefined,
      },
    })

    logger.info('[review] Corrections requested', {
      requestId,
      profileId,
      adminId:     admin.adminId,
      emailStatus: emailResult.status,
    })

    return NextResponse.json({
      ok:               true,
      newTokenExpiresAt: expiresAt.toISOString(),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
