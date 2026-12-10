/**
 * GET /api/admin/academic-verification/[profileId]/email-delivery
 *
 * Returns all AcademicEmailDelivery records for this profile.
 * Restricted to admin and super_admin.
 *
 * Returns masked recipient email — full address is never exposed here.
 */

import { NextRequest, NextResponse }              from 'next/server'
import mongoose                                    from 'mongoose'
import { requireAdmin, handleAdminAuthError,
         hasRole }                                 from '@/lib/admin-auth'
import { connectDB }                               from '@/lib/db'
import AcademicEmailDelivery                       from '@/models/AcademicEmailDelivery'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required.' } },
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

    await connectDB()

    const deliveries = await AcademicEmailDelivery.find({ profileId })
      .sort({ createdAt: -1 })
      .select('-__v')
      .lean()

    // Map to display-safe format
    const result = deliveries.map((d) => ({
      deliveryId:           String(d._id),
      correctionId:         d.correctionId ? String(d.correctionId) : null,
      notificationType:     d.notificationType,
      recipientEmailMasked: d.recipientEmailMasked,
      emailSubject:         d.emailSubject,
      status:               d.status,
      displayStatus:        resolveDisplayStatus(d.status),
      isResend:             d.isResend,
      attemptCount:         d.attemptCount,
      maxAttempts:          d.maxAttempts,
      lastError:            d.lastError,
      queuedAt:             d.queuedAt?.toISOString() ?? null,
      sentAt:               d.sentAt?.toISOString() ?? null,
      deliveredAt:          d.deliveredAt?.toISOString() ?? null,
      bouncedAt:            d.bouncedAt?.toISOString() ?? null,
      lastAttemptAt:        d.lastAttemptAt?.toISOString() ?? null,
      createdAt:            d.createdAt.toISOString(),
      attemptHistory:       (d.attemptHistory ?? []).map((a) => ({
        attemptNumber:     a.attemptNumber,
        timestamp:         a.timestamp.toISOString(),
        status:            a.status,
        providerMessageId: a.providerMessageId,
        errorMessage:      a.errorMessage,
      })),
    }))

    return NextResponse.json({ deliveries: result })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

/**
 * Map internal status to a human-readable display status.
 * 'sent' maps to "Sent — Delivery Unconfirmed" unless confirmed by webhook.
 */
function resolveDisplayStatus(status: string): string {
  const map: Record<string, string> = {
    queued:    'Queued',
    sending:   'Sending',
    sent:      'Sent — Delivery Unconfirmed',
    delivered: 'Delivered',
    bounced:   'Bounced',
    failed:    'Failed',
    retrying:  'Retrying',
  }
  return map[status] ?? status
}
