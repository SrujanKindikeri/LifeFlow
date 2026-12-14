/**
 * GET  /api/admin/academic-verification/[profileId]/verification-request
 *   — Return all VerificationRequest documents for this profile, sorted by
 *     createdAt descending.
 *
 * POST /api/admin/academic-verification/[profileId]/verification-request
 *   — Create a new verification request, generate a token, and send the
 *     verification email to the student.
 *
 * POST body:
 *   {
 *     requiredDocuments:    string[],
 *     requiredProfileFields: string[],
 *     adminInstructions:    string,
 *   }
 *
 * Returns:
 *   201 { requestId, tokenExpiresAt, emailStatus }
 *   409 { code: 'ACTIVE_REQUEST_EXISTS', existingRequestId } when a live
 *       request already exists for this profile.
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }              from 'next/server'
import mongoose                                    from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                  from '@/lib/admin-auth'
import { connectDB }                               from '@/lib/db'
import AcademicProfile                             from '@/models/AcademicProfile'
import VerificationRequest,
       { type VerificationRequestStatus }          from '@/models/VerificationRequest'
import VerificationToken                           from '@/models/VerificationToken'
import User                                        from '@/models/User'
import { generateVerificationRequestToken,
         computeTokenExpiry }                      from '@/lib/academic/verification-token'
import { sendVerificationRequestEmail }            from '@/lib/academic/verification-request-email'
import { createNotificationForUser }               from '@/lib/createNotification'
import { filterSafeProfileFields }                 from '@/lib/academic/verification-profile-fields'
import { syncVerificationRequestEmailStatus }      from '@/lib/academic/verification-request-status'
import logger                                      from '@/lib/logger'

export const dynamic = 'force-dynamic'

// Statuses that mean "there is already an open invitation link waiting for student submission"
const ALLOWED_REQUEST_DOCS = new Set([
  'resume_cv',
  'profile_photo',
  'student_id_front',
  'student_id_back',
  'marksheet_10th',
  'marksheet_12th',
  'marksheet_semester',
  'marksheet_latest',
  'marksheet_all',
  'bonafide_certificate',
  'degree_certificate',
  'other',
])

const ACTIVE_STATUSES: VerificationRequestStatus[] = [
  'request_sent',
  'email_delivery_unconfirmed',
  'email_delivered',
  'link_opened',
  'in_progress',
]

// ── GET — list all verification requests for a profile ────────────────────────

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    await requireAdmin()

    const { profileId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // Auto-expire any active requests whose expiresAt has passed (keeps profile status unchanged)
    const now = new Date()
    await VerificationRequest.updateMany(
      {
        profileId,
        status: { $in: ACTIVE_STATUSES },
        expiresAt: { $ne: null, $lte: now },
      },
      { $set: { status: 'expired', expiredAt: now } },
    )

    // ── a) Sync request statuses with recorded email delivery outcomes ─────
    // Requests parked at request_sent / email_delivery_unconfirmed move to
    // email_delivered only when a provider-recorded 'delivered' event exists.
    const staleIds = await VerificationRequest.find({ profileId })
      .select('_id')
      .lean<{ _id: mongoose.Types.ObjectId }[]>()
    await Promise.all(staleIds.map((r) => syncVerificationRequestEmailStatus(r._id)))

    const requests = await VerificationRequest.find({ profileId })
      .sort({ createdAt: -1 })
      .select('-__v')
      .lean()

    return NextResponse.json({ requests })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

// ── POST — create a verification request ─────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to send verification requests.' } },
        { status: 403 },
      )
    }

    const { profileId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } },
        { status: 400 },
      )
    }

    const body = await req.json().catch(() => ({}))
    const requiredDocuments     = Array.isArray(body.requiredDocuments)     ? (body.requiredDocuments as unknown[])    : []
    const requiredProfileFields = Array.isArray(body.requiredProfileFields) ? (body.requiredProfileFields as unknown[]) : []
    const adminInstructions     = typeof body.adminInstructions === 'string'
      ? body.adminInstructions.trim().slice(0, 2000)
      : ''
    const replaceExisting = Boolean(body.replaceExisting)

    if (body.expiryHours !== undefined) {
      const parsedHours = Number(body.expiryHours)
      if (!Number.isFinite(parsedHours) || parsedHours < 0.5 || parsedHours > 168) {
        return NextResponse.json(
          { error: { code: 'INVALID_EXPIRY', message: 'Expiry duration must be between 0.5 and 168 hours.' } },
          { status: 400 },
        )
      }
    }
    const rawExpiryHours = Number(body.expiryHours ?? 6)
    const expiryHours = Number.isFinite(rawExpiryHours) ? Math.min(168, Math.max(0.5, rawExpiryHours)) : 6
    const linkMode = body.linkMode === 'reverify' ? 'reverify' : 'verify'

    const cleanDocs = requiredDocuments.slice(0, 20).map((d) => String(d).trim()).filter(Boolean)
    const invalidDocs = cleanDocs.filter((d) => !ALLOWED_REQUEST_DOCS.has(d))
    if (invalidDocs.length > 0) {
      return NextResponse.json(
        { error: { code: 'INVALID_DOCUMENTS', message: `Invalid document selection: ${invalidDocs.join(', ')}` } },
        { status: 400 },
      )
    }
    const cleanFields = filterSafeProfileFields(requiredProfileFields)
    if (cleanDocs.length === 0 && cleanFields.length === 0) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Select at least one document or academic profile field.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // Auto-expire any stale active requests whose expiresAt has passed
    const now = new Date()
    await VerificationRequest.updateMany(
      {
        profileId: new mongoose.Types.ObjectId(profileId),
        status: { $in: ACTIVE_STATUSES },
        expiresAt: { $ne: null, $lte: now },
      },
      { $set: { status: 'expired', expiredAt: now } },
    )

    // ── a) Load profile ────────────────────────────────────────────────────
    const profile = await AcademicProfile.findById(profileId)
      .select('userId fullName universityName degree')
      .lean<{
        userId:         mongoose.Types.ObjectId
        fullName:       string
        universityName: string
        degree:         string
      } | null>()

    if (!profile) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } },
        { status: 404 },
      )
    }

    const userDoc = await User.findById(profile.userId).select('name email').lean<{ name?: string; email?: string } | null>()
    if (!userDoc?.email?.trim()) {
      return NextResponse.json(
        { error: { code: 'STUDENT_EMAIL_MISSING', message: 'Student email address is missing.' } },
        { status: 400 },
      )
    }

    // ── b) Check for existing active request ──────────────────────────────
    const existingActive = await VerificationRequest.findOne({
      profileId: new mongoose.Types.ObjectId(profileId),
      status:    { $in: ACTIVE_STATUSES },
    }).select('_id status').lean<{ _id: mongoose.Types.ObjectId; status: string } | null>()

    if (existingActive) {
      if (replaceExisting) {
        await VerificationRequest.updateMany(
          { profileId: new mongoose.Types.ObjectId(profileId), status: { $in: ACTIVE_STATUSES } },
          { $set: { status: 'revoked', revokedAt: now, revokedByAdminId: admin.adminId } },
        )
        await VerificationToken.updateMany(
          { requestId: existingActive._id, consumed: false, revoked: false },
          { $set: { revoked: true, revokedAt: now } },
        )
      } else {
        return NextResponse.json(
          {
            code:              'ACTIVE_REQUEST_EXISTS',
            existingRequestId: String(existingActive._id),
            status:            existingActive.status,
            error: {
              code: 'ACTIVE_REQUEST_EXISTS',
              message: 'An active verification request already exists for this student. Revoke it or replace it to send a new link.',
            },
          },
          { status: 409 },
        )
      }
    }

    // ── c) Create VerificationRequest ─────────────────────────────────────
    // requiredProfileFields is replayed onto AcademicProfile by the PUBLIC
    // submit route — only allow-listed field names may ever be stored here.

    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry(undefined, expiryHours)

    const verRequest = await VerificationRequest.create({
      userId:               profile.userId,
      profileId:            new mongoose.Types.ObjectId(profileId),
      requiredDocuments:    cleanDocs,
      requiredProfileFields: cleanFields,
      adminInstructions,
      status:               'request_sent',
      assignedAdminId:      admin.adminId,
      attemptCount:         1,
      expiresAt,
    })

    await VerificationToken.create({
      requestId: verRequest._id,
      userId:    profile.userId,
      tokenHash,
      expiresAt,
    })

    // ── e) Send verification email (non-fatal) ─────────────────────────────
    const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.lifeflow.in'

    // Resolve student name from User if profile.fullName is empty
    const studentName = profile.fullName || userDoc.name || ''

    let emailResult: { ok: boolean; status: string; errorCode?: string; error?: string } = {
      ok: false, status: 'not_attempted',
    }
    try {
      emailResult = await sendVerificationRequestEmail({
        userId:               profile.userId,
        profileId:            new mongoose.Types.ObjectId(profileId),
        requestId:            verRequest._id,
        rawToken,             // used to build URL only — never logged
        studentName,
        universityName:       profile.universityName,
        degree:               profile.degree,
        requiredDocuments:    cleanDocs,
        requiredProfileFields: cleanFields,
        adminInstructions,
        appBaseUrl,
        expiresAt,
        linkMode,
      })
    } catch (emailErr) {
      logger.error('[verification-request] Email send threw unexpectedly', {
        requestId: String(verRequest._id),
        error:     emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    // ── f) Update emailSentAt timestamp + reflect the delivery outcome ────
    // The request stays at request_sent while delivery is only provider-
    // acknowledged; a recorded 'failed' event parks it at
    // email_delivery_unconfirmed so admins can see the unconfirmed send.
    if (emailResult.ok) {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { emailSentAt: new Date() } },
      )
      await syncVerificationRequestEmailStatus(verRequest._id)
    } else {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { status: 'email_delivery_unconfirmed' } },
      )
      await VerificationToken.updateOne(
        { requestId: verRequest._id },
        { $set: { revoked: true, revokedAt: new Date() } },
      )
      return NextResponse.json(
        {
          error: {
            code: emailResult.errorCode || 'EMAIL_DELIVERY_FAILED',
            message: emailResult.error || 'Email delivery failed; please retry.',
          },
          requestId: String(verRequest._id),
          emailStatus: 'failed',
        },
        { status: 502 },
      )
    }

    // Keep AcademicProfile.verificationStatus unchanged until the student actually submits!
    // ── h) In-app notification for student (non-fatal) ────────────────────
    try {
      await createNotificationForUser({
        userId:  String(profile.userId),
        title:   'Academic Verification Required',
        message: 'An administrator has requested you to complete your academic verification. Please check your email for the verification link.',
        type:    'general',
      })
    } catch (notifErr) {
      logger.warn('[verification-request] In-app notification failed', {
        requestId: String(verRequest._id),
        error:     notifErr instanceof Error ? notifErr.message : String(notifErr),
      })
    }

    // ── i) Audit log ───────────────────────────────────────────────────────
    await writeAuditLog({
      actor:    admin,
      action:   'verification_request_sent',
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: {
        requestId:   String(verRequest._id),
        userId:      String(profile.userId),
        emailStatus: emailResult.status,
      },
    })

    logger.info('[verification-request] Verification request created', {
      requestId:   String(verRequest._id),
      profileId,
      adminId:     admin.adminId,
      emailStatus: emailResult.status,
    })

    return NextResponse.json(
      {
        requestId:      String(verRequest._id),
        tokenExpiresAt: expiresAt.toISOString(),
        emailStatus:    emailResult.status,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
