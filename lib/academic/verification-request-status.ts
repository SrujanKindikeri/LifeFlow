/**
 * lib/academic/verification-request-status.ts
 *
 * Lifecycle helpers for VerificationRequest status transitions that must be
 * applied consistently across the admin and public routes.
 *
 * - Terminal states (verified / rejected) are closed to regenerate and revoke.
 * - Email delivery outcome is reflected in request status strictly from
 *   EmailDeliveryEvent records: a provider-recorded 'failed' send parks the
 *   request at email_delivery_unconfirmed, and only a provider-recorded
 *   'delivered' event may set email_delivered — the flow never claims
 *   delivery without that confirmation.  A bare 'sent' event leaves the
 *   request at request_sent (sent but unconfirmed).
 * - under_review is set when an admin opens a submitted request for review.
 *
 * SERVER-ONLY — never import from client components.
 */

import 'server-only'

import mongoose from 'mongoose'
import VerificationRequest from '@/models/VerificationRequest'
import EmailDeliveryEvent from '@/models/EmailDeliveryEvent'
import logger from '@/lib/logger'

/** Statuses from which no further link lifecycle action may be taken. */
export const TERMINAL_VERIFICATION_REQUEST_STATUSES = [
  'verified',
  'rejected',
] as const

export function isTerminalVerificationRequestStatus(status: unknown): boolean {
  return (
    typeof status === 'string' &&
    (TERMINAL_VERIFICATION_REQUEST_STATUSES as readonly string[]).includes(status)
  )
}

/**
 * Reflect the latest EmailDeliveryEvent outcome for a request in its status.
 *
 * Only pre-delivery statuses are rewritten, so a request the student has
 * already opened, started, submitted, or that has reached a verdict keeps its
 * more advanced status.  Best-effort: failures are logged, never thrown.
 */
export async function syncVerificationRequestEmailStatus(
  requestId: mongoose.Types.ObjectId | string,
): Promise<void> {
  try {
    const verRequest = await VerificationRequest.findById(requestId)
      .select('status')
      .lean<{ _id: mongoose.Types.ObjectId; status: string } | null>()
    if (!verRequest) return

    const preDeliveryStatuses = ['request_sent', 'email_delivery_unconfirmed', 'email_delivered']
    if (!preDeliveryStatuses.includes(verRequest.status)) return

    const latestEvent = await EmailDeliveryEvent.findOne({ requestId: verRequest._id })
      .sort({ timestamp: -1, createdAt: -1, _id: -1 })
      .lean<{ eventType: string; timestamp: Date } | null>()
    if (!latestEvent) return

    if (latestEvent.eventType === 'failed') {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        { $set: { status: 'email_delivery_unconfirmed' } },
      )
      return
    }

    if (latestEvent.eventType === 'delivered') {
      await VerificationRequest.updateOne(
        { _id: verRequest._id },
        {
          $set: {
            status:          'email_delivered',
            emailDeliveredAt: latestEvent.timestamp ?? new Date(),
          },
        },
      )
    }

    // 'sent' / 'bounced' leave the current pre-delivery status untouched —
    // a sent email is delivery-unconfirmed until the provider confirms it.
  } catch (err) {
    logger.warn('[verification-request-status] Failed to sync email delivery status', {
      requestId: String(requestId),
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * Move a submitted request into under_review when an admin starts reviewing
 * its submission.  Only transitions from submitted_pending_review.
 */
export async function markVerificationRequestUnderReview(
  requestId: mongoose.Types.ObjectId | string,
): Promise<'under_review' | null> {
  try {
    const updated = await VerificationRequest.findOneAndUpdate(
      { _id: requestId, status: 'submitted_pending_review' },
      { $set: { status: 'under_review' } },
      { new: true },
    ).select('status').lean<{ status: string } | null>()
    return updated?.status === 'under_review' ? 'under_review' : null
  } catch (err) {
    logger.warn('[verification-request-status] Failed to mark request under review', {
      requestId: String(requestId),
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}
