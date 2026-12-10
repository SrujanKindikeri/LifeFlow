/**
 * PATCH /api/admin/academic-verification/[profileId]/status
 *
 * Update a student's academic profile verification status.
 * Atomically updates AcademicProfile.verificationStatus and writes an audit log.
 *
 * Body: { status: VerificationStatus, note?: string }
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }              from 'next/server'
import mongoose                                    from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                  from '@/lib/admin-auth'
import { connectDB }                               from '@/lib/db'
import AcademicProfile                             from '@/models/AcademicProfile'
import { VERIFICATION_STATUSES }                   from '@/lib/academic/verification-status'
import logger                                      from '@/lib/logger'

export const dynamic = 'force-dynamic'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to update verification status.' } },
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
    const status = body.status as string
    const note   = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null

    if (!status || !(VERIFICATION_STATUSES as readonly string[]).includes(status)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: `status must be one of: ${VERIFICATION_STATUSES.join(', ')}` } },
        { status: 400 },
      )
    }

    await connectDB()

    const now = new Date()
    const updated = await AcademicProfile.findByIdAndUpdate(
      profileId,
      {
        $set: {
          verificationStatus:          status,
          verificationStatusUpdatedAt: now,
          verificationReviewedBy:      admin.adminId,
          verificationNote:            note,
          ...(status !== 'not_submitted' && { submittedAt: now }),
        },
      },
      { new: true },
    ).select('userId verificationStatus verificationStatusUpdatedAt')

    if (!updated) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } },
        { status: 404 },
      )
    }

    await writeAuditLog({
      actor:    admin,
      action:   'academic_verification_status_changed' as never,
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: { newStatus: status, userId: String(updated.userId), note: note ?? undefined },
    })

    logger.info('[academic-verification] Status updated', {
      profileId,
      status,
      adminId: admin.adminId,
    })

    return NextResponse.json({
      ok:                 true,
      profileId,
      verificationStatus: updated.verificationStatus,
      updatedAt:          updated.verificationStatusUpdatedAt?.toISOString(),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
