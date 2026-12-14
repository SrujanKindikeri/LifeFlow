/**
 * POST /api/verify/[token]/submit
 *
 * Public endpoint — no authentication required.
 * Final submission of the student's completed academic verification form.
 *
 * SECURITY RULES
 * ──────────────
 * - Token re-validated on every request.
 * - Raw token is NEVER logged.
 * - Only requiredProfileFields values are written to AcademicProfile — never
 *   the full request body — and only after intersecting the stored field list
 *   with the SAFE_PROFILE_FIELDS allow-list.
 * - Rate-limited: 10 submissions per token-hash per 15 min + 20/hr per IP.
 * - Token is atomically marked consumed=true after successful submission.
 * - Duplicate submissions return 409 — the unique index on VerificationSubmission
 *   is the ultimate guard.
 */

import { NextRequest, NextResponse }  from 'next/server'
import mongoose                        from 'mongoose'
import { connectDB }                   from '@/lib/db'
import VerificationToken               from '@/models/VerificationToken'
import VerificationRequest             from '@/models/VerificationRequest'
import VerificationUpload              from '@/models/VerificationUpload'
import VerificationSubmission          from '@/models/VerificationSubmission'
import AcademicProfile                 from '@/models/AcademicProfile'
import { createSubmissionRecordFromProfile } from '@/lib/academic/submission-records'
import { getNotificationService }      from '@/lib/notifications'
import { createNotificationForUser }   from '@/lib/createNotification'
import EmailDeliveryEvent              from '@/models/EmailDeliveryEvent'
import {
  hashVerificationToken,
  isTokenValid,
}                                      from '@/lib/academic/verification-token'
import {
  checkVerificationSubmitLimit,
  getClientIp,
}                                      from '@/lib/auth/rate-limit'
import { isSafeProfileField }           from '@/lib/academic/verification-profile-fields'
import logger                          from '@/lib/logger'

export const dynamic = 'force-dynamic'

const MAX_FIELD_VALUE_LENGTH = 500

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token: rawToken } = await params

  // Hash before any use — raw token never logged
  const tokenHash = hashVerificationToken(rawToken)
  if (!tokenHash) {
    return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
  }

  // Rate limiting — the submit endpoint writes profile fields, consumes the
  // token, and fires emails and notifications, so it needs the same flood
  // guard as the validate and upload endpoints.
  const ip = getClientIp(req)
  const rateLimitResult = checkVerificationSubmitLimit(ip, tokenHash)
  if (!rateLimitResult.allowed) {
    return NextResponse.json({ code: 'RATE_LIMITED' }, { status: 429 })
  }

  try {
    await connectDB()

    // Re-validate token
    const tokenDoc = await VerificationToken.findOne({ tokenHash })
      .select('requestId userId expiresAt consumed revoked')
      .lean<{
        _id:       mongoose.Types.ObjectId
        requestId: mongoose.Types.ObjectId
        userId:    mongoose.Types.ObjectId
        expiresAt: Date
        consumed:  boolean
        revoked:   boolean
      } | null>()

    if (!tokenDoc || !isTokenValid(tokenDoc)) {
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
    }

    // Load the VerificationRequest
    const verRequest = await VerificationRequest.findById(tokenDoc.requestId)
      .select('profileId userId requiredProfileFields requiredDocuments adminInstructions status assignedAdminId')
      .lean<{
        _id:                   mongoose.Types.ObjectId
        profileId:             mongoose.Types.ObjectId
        userId:                mongoose.Types.ObjectId
        requiredProfileFields: string[]
        requiredDocuments:     string[]
        adminInstructions:     string
        status:                string
        assignedAdminId:       string | null
      } | null>()

    if (!verRequest) {
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
    }

    // Parse JSON body
    let body: Record<string, unknown> = {}
    try {
      body = await req.json()
    } catch {
      // empty body is handled by validation below
    }

    // ── Validate all requiredDocuments have at least one upload ──────────────

    const uploads = await VerificationUpload.find({ requestId: verRequest._id })
      .select('documentType')
      .lean<{ documentType: string }[]>()

    const uploadedDocTypes = new Set(uploads.map((u) => u.documentType))

    const missingDocuments = verRequest.requiredDocuments.filter(
      (doc) => !uploadedDocTypes.has(doc),
    )

    // ── Validate requiredProfileFields present in body ───────────────────────
    // Only allow-listed field names are ever considered — a crafted request
    // whose requiredProfileFields names verificationStatus or any other
    // profile field outside SAFE_PROFILE_FIELDS can neither block submission
    // nor reach the AcademicProfile $set below.

    const safeRequiredFields = verRequest.requiredProfileFields.filter(isSafeProfileField)

    const missingFields: string[] = []
    const fieldValues: Record<string, string> = {}

    for (const field of safeRequiredFields) {
      const rawValue = body[field]
      if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
        missingFields.push(field)
      } else {
        fieldValues[field] = String(rawValue).trim().slice(0, MAX_FIELD_VALUE_LENGTH)
      }
    }

    if (missingDocuments.length > 0 || missingFields.length > 0) {
      return NextResponse.json(
        {
          code:             'INCOMPLETE_SUBMISSION',
          missingDocuments,
          missingFields,
        },
        { status: 422 },
      )
    }

    // ── Check for duplicate submission ────────────────────────────────────────

    const existingSubmission = await VerificationSubmission.findOne({
      requestId: verRequest._id,
    }).select('_id').lean<{ _id: mongoose.Types.ObjectId } | null>()

    if (existingSubmission) {
      return NextResponse.json({ code: 'ALREADY_SUBMITTED' }, { status: 409 })
    }

    // ── Create VerificationSubmission ─────────────────────────────────────────

    const submission = await VerificationSubmission.create({
      requestId:   verRequest._id,
      userId:      verRequest.userId,
      status:      'pending_review',
      submittedAt: new Date(),
    })

    // ── Mark token consumed (atomic) ──────────────────────────────────────────

    await VerificationToken.findOneAndUpdate(
      { tokenHash, consumed: false },
      { $set: { consumed: true } },
    )

    const now = new Date()

    // ── Update VerificationRequest ────────────────────────────────────────────

    await VerificationRequest.findByIdAndUpdate(verRequest._id, {
      $set: {
        status:               'submitted_pending_review',
        submissionCompletedAt: now,
      },
    })

    // ── Update AcademicProfile with submitted field values & new submission version ──
    const existingProfile = await AcademicProfile.findById(verRequest.profileId)
    if (existingProfile) {
      const prevStatus = existingProfile.verificationStatus
      const nextStatus = prevStatus === 'not_submitted' ? 'pending' : 'resubmitted'
      const nextVersion = (existingProfile.submissionVersion || 0) + 1

      for (const [field, value] of Object.entries(fieldValues)) {
        ;(existingProfile as unknown as Record<string, unknown>)[field] = value
      }
      existingProfile.verificationStatus = nextStatus
      existingProfile.submittedAt = now
      existingProfile.submissionVersion = nextVersion
      existingProfile.correctionsRequired = undefined
      existingProfile.profileLocked = true
      existingProfile.profileLockedAt = now
      existingProfile.profileLockReason = 'Automatically re-locked after temporary link submission'
      existingProfile.verificationHistory = [
        ...(existingProfile.verificationHistory ?? []),
        {
          status: nextStatus,
          previousStatus: prevStatus,
          profileVersion: nextVersion,
          actionByRole: 'student',
          actorId: String(verRequest.userId),
          actorName: existingProfile.fullName || 'Student',
          reason: `Submitted ${uploads.length} document(s) via time-limited verification invitation`,
          at: now,
        },
      ]
      existingProfile.serverRevision += 1
      await existingProfile.save()

      await createSubmissionRecordFromProfile({
        profile: existingProfile,
        actorId: String(verRequest.userId),
        statusAtSubmission: nextStatus,
        now,
      }).catch(() => undefined)
    }

    // ── In-app notification for assigned admin (non-fatal) ────────────────────

    if (verRequest.assignedAdminId) {
      try {
        await createNotificationForUser({
          userId:  verRequest.assignedAdminId,
          title:   'New Academic Verification Submission',
          message: `A student has submitted their academic verification. Please review the submission.`,
          type:    'general',
        })
      } catch (notifErr) {
        logger.warn('[verify/submit] Admin in-app notification failed', {
          requestId:    String(verRequest._id),
          errorMessage: notifErr instanceof Error ? notifErr.message : String(notifErr),
        })
      }
    }

    // ── Send admin email notification (non-fatal) ─────────────────────────────

    try {
      const provider   = await getNotificationService()
      const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.lifeflow.in'
      const adminEmail = process.env.ADMIN_NOTIFICATION_EMAIL ?? process.env.SMTP_FROM ?? ''

      if (adminEmail) {
        const emailResult = await provider.send({
          to:      adminEmail,
          subject: `New Academic Verification Submission`,
          text: [
            `A student has submitted their academic verification for review.`,
            '',
            `Submission ID: ${String(submission._id)}`,
            `Request ID:    ${String(verRequest._id)}`,
            `Submitted at:  ${now.toISOString()}`,
            `Documents:     ${uploads.length}`,
            '',
            `Review at: ${appBaseUrl}/admin/academic-verification`,
          ].join('\n'),
        })

        // Record EmailDeliveryEvent for admin notification
        await EmailDeliveryEvent.create({
          requestId:         verRequest._id,
          userId:            verRequest.userId,
          eventType:         emailResult.ok ? 'sent' : 'failed',
          timestamp:         now,
          providerReference: emailResult.messageId ?? null,
        }).catch((createErr) => {
          logger.warn('[verify/submit] Failed to create admin EmailDeliveryEvent', {
            requestId:    String(verRequest._id),
            errorMessage: createErr instanceof Error ? createErr.message : String(createErr),
          })
        })
      }
    } catch (emailErr) {
      logger.warn('[verify/submit] Admin email notification failed', {
        requestId:    String(verRequest._id),
        errorMessage: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
      // Non-fatal — do not roll back submission
    }

    logger.info('[verify/submit] Submission completed', {
      requestId:    String(verRequest._id),
      submissionId: String(submission._id),
    })

    return NextResponse.json({
      ok:           true,
      submissionId: String(submission._id),
    })
  } catch (err) {
    logger.error('[verify/submit] Unexpected error', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json(
      { code: 'SERVER_ERROR' },
      { status: 500 },
    )
  }
}
