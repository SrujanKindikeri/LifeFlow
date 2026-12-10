/**
 * POST /api/admin/academic-verification/[profileId]/email-delivery/[deliveryId]/resend
 *
 * Manually resend a failed or retrying email delivery.
 * Records the resend in the delivery audit history.
 * Does NOT create a new correction request — only resends the notification.
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }              from 'next/server'
import mongoose                                    from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         writeAuditLog, hasRole }                  from '@/lib/admin-auth'
import { connectDB }                               from '@/lib/db'
import { retryDelivery }                           from '@/lib/academic/verification-email'

export const dynamic = 'force-dynamic'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string; deliveryId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to resend notifications.' } },
        { status: 403 },
      )
    }

    const { profileId, deliveryId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId) || !mongoose.Types.ObjectId.isValid(deliveryId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId or deliveryId.' } },
        { status: 400 },
      )
    }

    await connectDB()

    const result = await retryDelivery(deliveryId, admin.adminId)

    await writeAuditLog({
      actor:    admin,
      action:   'academic_email_resent' as never,
      result:   result.ok ? 'success' : 'failure',
      target:   { type: 'academic_email_delivery', id: deliveryId },
      metadata: {
        profileId,
        newStatus:     result.status,
        emailError:    result.error ?? null,
      },
    })

    if (!result.ok) {
      return NextResponse.json(
        {
          ok:    false,
          deliveryId,
          status: result.status,
          error:  result.error,
          warning: `Resend attempted. The email ${result.status === 'retrying' ? 'will be retried automatically' : 'failed permanently'}.`,
        },
        { status: result.status === 'retrying' ? 202 : 500 },
      )
    }

    return NextResponse.json({
      ok:        true,
      deliveryId,
      status:    result.status,
      message:   'Email queued for delivery.',
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
