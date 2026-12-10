/**
 * GET  /api/admin/academic-verification/[profileId]/corrections
 *   — List all correction requests for this profile.
 *
 * POST /api/admin/academic-verification/[profileId]/corrections
 *   — Create a new correction request.
 *
 * POST body:
 *   {
 *     message: string,
 *     items: [{ field, issue, suggestion? }],
 *   }
 *
 * Side effects of POST:
 *   1. Create correction request document.
 *   2. Update AcademicProfile.verificationStatus → 'changes_requested'.
 *   3. Create AcademicEmailDelivery record and attempt send.
 *   4. Create in-app Notification for the student.
 *
 * Email failure does NOT prevent saving the correction request.
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }              from 'next/server'
import mongoose                                    from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                  from '@/lib/admin-auth'
import { connectDB }                               from '@/lib/db'
import AcademicProfile                             from '@/models/AcademicProfile'
import AcademicVerificationCorrection              from '@/models/AcademicVerificationCorrection'
import Notification                                from '@/models/Notification'
import User                                        from '@/models/User'
import { sendCorrectionRequestEmail }              from '@/lib/academic/verification-email'
import logger                                      from '@/lib/logger'

export const dynamic = 'force-dynamic'

// ── GET — list corrections ────────────────────────────────────────────────────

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

    const corrections = await AcademicVerificationCorrection.find({ profileId })
      .sort({ createdAt: -1 })
      .select('-__v')
      .lean()

    return NextResponse.json({ corrections })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

// ── POST — create correction request ─────────────────────────────────────────

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to request corrections.' } },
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

    const body    = await req.json().catch(() => ({}))
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    const items   = Array.isArray(body.items) ? body.items : []

    if (!message || message.length > 1000) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'message is required and must be ≤ 1000 chars.' } },
        { status: 400 },
      )
    }

    if (items.length === 0) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'At least one correction item is required.' } },
        { status: 400 },
      )
    }

    const cleanItems = items
      .slice(0, 20)
      .map((item: unknown) => {
        const i = item as Record<string, unknown>
        return {
          field:      String(i.field ?? '').trim().slice(0, 80),
          issue:      String(i.issue ?? '').trim().slice(0, 400),
          suggestion: typeof i.suggestion === 'string' ? i.suggestion.trim().slice(0, 400) : undefined,
        }
      })
      .filter((ci: { field: string; issue: string; suggestion?: string }) => ci.field && ci.issue)

    if (cleanItems.length === 0) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'All items must have field and issue.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // Verify profile exists and get userId
    const profile = await AcademicProfile.findById(profileId)
      .select('userId lifeFlowId')
      .lean<{ userId: mongoose.Types.ObjectId; lifeFlowId: string } | null>()

    if (!profile) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } },
        { status: 404 },
      )
    }

    const now = new Date()

    // ── Step 1: Create correction request ──────────────────────────────────
    const correction = await AcademicVerificationCorrection.create({
      userId:             profile.userId,
      lifeFlowId:         profile.lifeFlowId,
      profileId:          new mongoose.Types.ObjectId(profileId),
      createdByAdminId:   admin.adminId,
      createdByAdminName: admin.name,
      message,
      items:              cleanItems,
      status:             'open',
    })

    // ── Step 2: Update profile verificationStatus ──────────────────────────
    await AcademicProfile.findByIdAndUpdate(profileId, {
      $set: {
        verificationStatus:          'changes_requested',
        verificationStatusUpdatedAt: now,
        verificationReviewedBy:      admin.adminId,
        verificationNote:            message.slice(0, 500),
      },
    })

    // ── Step 3: Queue + send email (non-fatal) ─────────────────────────────
    const idempotencyKey = `correction:${String(correction._id)}`
    let emailResult: { deliveryId: string | null; ok: boolean; status: string; error?: string } = {
      deliveryId: null,
      ok: false,
      status: 'failed',
      error: 'Not attempted',
    }

    try {
      emailResult = await sendCorrectionRequestEmail({
        userId:            profile.userId,
        profileId:         new mongoose.Types.ObjectId(profileId),
        correctionId:      correction._id,
        adminName:         admin.name,
        correctionMessage: message,
        correctionItems:   cleanItems,
        idempotencyKey,
      })
    } catch (emailErr) {
      logger.error('[corrections] Email send threw unexpectedly', {
        correctionId: String(correction._id),
        error: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    // ── Step 4: Create in-app notification (non-fatal) ─────────────────────
    try {
      const user = await User.findById(profile.userId)
        .select('publicId accountStatus')
        .lean<{ publicId: string; accountStatus?: string } | null>()

      if (user && (user.accountStatus ?? 'active') === 'active') {
        await Notification.create({
          userId:         profile.userId,
          lifeFlowId:     user.publicId,
          title:          'Action Required: Corrections Needed',
          message:        `An admin has requested corrections to your academic profile. Please review and update the ${cleanItems.length} item(s) noted.`,
          type:           'general',
          relatedEntityId: String(correction._id),
        })
      }
    } catch (notifErr) {
      logger.warn('[corrections] In-app notification failed', {
        correctionId: String(correction._id),
        error: notifErr instanceof Error ? notifErr.message : String(notifErr),
      })
    }

    // ── Audit log ──────────────────────────────────────────────────────────
    await writeAuditLog({
      actor:    admin,
      action:   'academic_correction_requested' as never,
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: {
        correctionId: String(correction._id),
        itemCount:    cleanItems.length,
        emailSent:    emailResult.ok,
        userId:       String(profile.userId),
      },
    })

    logger.info('[corrections] Correction request created', {
      correctionId: String(correction._id),
      profileId,
      adminId: admin.adminId,
      emailStatus: emailResult.status,
    })

    return NextResponse.json(
      {
        ok:              true,
        correctionId:    String(correction._id),
        verificationStatus: 'changes_requested',
        emailDelivery: {
          deliveryId: emailResult.deliveryId,
          status:     emailResult.status,
          warning:    emailResult.ok ? null : `Email delivery issue: ${emailResult.error ?? 'unknown'}. The correction request has been saved and is visible to the student in-app.`,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
