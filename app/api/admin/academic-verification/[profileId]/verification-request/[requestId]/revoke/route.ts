/**
 * POST /api/admin/academic-verification/[profileId]/verification-request/[requestId]/revoke
 *
 * Revoke all active VerificationToken records for a request and mark the
 * VerificationRequest as 'expired'.
 *
 * Returns 200 { ok: true }
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }                from 'next/server'
import mongoose                                      from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                    from '@/lib/admin-auth'
import { connectDB }                                 from '@/lib/db'
import VerificationRequest                           from '@/models/VerificationRequest'
import VerificationToken                             from '@/models/VerificationToken'
import logger                                        from '@/lib/logger'

export const dynamic = 'force-dynamic'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string; requestId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to revoke verification links.' } },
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

    // Verify the request belongs to this profile
    const verRequest = await VerificationRequest.findOne({
      _id:       new mongoose.Types.ObjectId(requestId),
      profileId: new mongoose.Types.ObjectId(profileId),
    }).select('_id userId').lean<{ _id: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId } | null>()

    if (!verRequest) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Verification request not found.' } },
        { status: 404 },
      )
    }

    // Revoke all active tokens
    await VerificationToken.updateMany(
      { requestId: verRequest._id, revoked: false },
      { $set: { revoked: true } },
    )

    // Mark request as expired
    await VerificationRequest.updateOne(
      { _id: verRequest._id },
      { $set: { status: 'expired', expiredAt: new Date() } },
    )

    // Audit log
    await writeAuditLog({
      actor:    admin,
      action:   'verification_link_revoked',
      result:   'success',
      target:   { type: 'academic_profile', id: profileId },
      metadata: {
        requestId: requestId,
        userId:    String(verRequest.userId),
      },
    })

    logger.info('[revoke] Verification link revoked', {
      requestId,
      profileId,
      adminId: admin.adminId,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
