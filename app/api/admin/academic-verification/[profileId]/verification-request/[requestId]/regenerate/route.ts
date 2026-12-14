/**
 * POST /api/admin/academic-verification/[profileId]/verification-request/[requestId]/regenerate
 *
 * Revoke all active tokens for the request, generate a fresh token, and
 * resend the verification email.  Used when the previous link expired or the
 * student reports not receiving it.
 *
 * Regenerate is allowed while the request is still live — expired,
 * changes-requested, and any pending state — but rejected once the request is
 * terminal (verified / rejected).
 *
 * Returns 200 { requestId, tokenExpiresAt, emailStatus }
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
import VerificationToken                                    from '@/models/VerificationToken'
import User                                                 from '@/models/User'
import { generateVerificationRequestToken,
         computeTokenExpiry }                               from '@/lib/academic/verification-token'
import { sendVerificationRequestEmail }                     from '@/lib/academic/verification-request-email'
import {
  isTerminalVerificationRequestStatus,
  syncVerificationRequestEmailStatus,
}                                                          from '@/lib/academic/verification-request-status'
import logger                                               from '@/lib/logger'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string; requestId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to regenerate verification links.' } },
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

    await connectDB()

    // ── a) Load + verify the VerificationRequest ───────────────────────────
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
      attemptCount:         number
      status:              string
    } | null>()

    if (!verRequest) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Verification request not found.' } },
        { status: 404 },
      )
    }

    // ── a2) Terminal-state guard ───────────────────────────────────────────
    // A verified or rejected request is closed: regenerating its link would
    // reset the request to request_sent while the profile keeps its verdict.
    if (isTerminalVerificationRequestStatus(verRequest.status)) {
      return NextResponse.json(
        {
          error: {
            code:    'REQUEST_TERMINAL',
            message: `This verification request is already ${verRequest.status}; its link cannot be regenerated. Create a new request instead.`,
          },
        },
        { status: 409 },
      )
    }

    // ── b) Revoke all active tokens for this request ───────────────────────
    await VerificationToken.updateMany(
      { requestId: verRequest._id, revoked: false },
      { $set: { revoked: true } },
    )

    const body = await req.json().catch(() => ({}))
    const rawExpiryHours = Number(body?.expiryHours ?? 6)
    const expiryHours = Number.isFinite(rawExpiryHours) ? Math.min(168, Math.max(0.5, rawExpiryHours)) : 6

    // ── c) Generate a new token ────────────────────────────────────────────
    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry(undefined, expiryHours)

    await VerificationToken.create({
      requestId: verRequest._id,
      userId:    verRequest.userId,
      tokenHash,
      expiresAt,
    })

    // ── d) Update VerificationRequest ─────────────────────────────────────
    await VerificationRequest.updateOne(
      { _id: verRequest._id },
      {
        $set: {
          status:              'request_sent',
          linkOpenedAt:        null,
          submissionStartedAt: null,
          expiresAt,
          expiredAt:           null,
          revokedAt:           null,
        },
        $inc: { attemptCount: 1 },
      },
    )

    // ── e) Load profile details for the email ─────────────────────────────
    const profile = await AcademicProfile.findById(profileId)
      .select('fullName universityName degree')
      .lean<{ fullName: string; universityName: string; degree: string } | null>()

    let studentName = profile?.fullName ?? ''
    if (!studentName) {
      const userDoc = await User.findById(verRequest.userId).select('name').lean<{ name: string } | null>()
      studentName = userDoc?.name ?? ''
    }

    const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.lifeflow.in'

    // ── f) Send verification email (non-fatal) ─────────────────────────────
    let emailResult: { ok: boolean; status: string; error?: string } = {
      ok: false, status: 'not_attempted',
    }
    try {
      emailResult = await sendVerificationRequestEmail({
        userId:               verRequest.userId,
        profileId:            verRequest.profileId,
        requestId:            verRequest._id,
        rawToken,
        studentName,
        universityName:       profile?.universityName ?? '',
        degree:               profile?.degree ?? '',
        requiredDocuments:    verRequest.requiredDocuments,
        requiredProfileFields: verRequest.requiredProfileFields,
        adminInstructions:    verRequest.adminInstructions,
        appBaseUrl,
        expiresAt,
      })
    } catch (emailErr) {
      logger.error('[regenerate] Email send threw unexpectedly', {
        requestId: requestId,
        error:     emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    // Update emailSentAt if send succeeded, then reflect the delivery outcome
    if (emailResult.ok) {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { emailSentAt: new Date() } },
      )
    }
    await syncVerificationRequestEmailStatus(verRequest._id)

    // ── g) Audit log ───────────────────────────────────────────────────────
    await writeAuditLog({
      actor:    admin,
      action:   'verification_link_regenerated',
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: {
        requestId:   requestId,
        userId:      String(verRequest.userId),
        emailStatus: emailResult.status,
      },
    })

    logger.info('[regenerate] Verification link regenerated', {
      requestId,
      profileId,
      adminId:     admin.adminId,
      emailStatus: emailResult.status,
    })

    return NextResponse.json({
      requestId:      requestId,
      tokenExpiresAt: expiresAt.toISOString(),
      emailStatus:    emailResult.status,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
