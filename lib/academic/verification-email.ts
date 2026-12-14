/**
 * lib/academic/verification-email.ts
 *
 * Service for sending and tracking academic verification emails.
 * Uses LifeFlow's existing getNotificationService() — no new provider.
 *
 * DELIVERY CONFIRMATION
 * ─────────────────────
 * SMTP: provider acceptance only → status stays 'sent', never 'delivered'.
 * Resend/SendGrid: webhook-based confirmation moves to 'delivered'/'bounced'
 *   when POST /api/webhooks/email-delivery is called by the provider.
 *
 * EMAIL FAILURE SAFETY
 * ────────────────────
 * Email failure NEVER aborts the correction request or status update.
 * The caller must handle the email result independently.
 */

'server-only'

import { connectDB }              from '@/lib/db'
import { getNotificationService } from '@/lib/notifications'
import AcademicEmailDelivery, {
  maskEmail,
  type AcademicNotificationType,
} from '@/models/AcademicEmailDelivery'
import User                       from '@/models/User'
import logger                     from '@/lib/logger'
import type mongoose              from 'mongoose'

// Exponential backoff delays (ms) for transient failures
const BACKOFF_MS = [0, 30_000, 120_000, 600_000, 3_600_000] // 0s, 30s, 2m, 10m, 1h

export interface SendCorrectionEmailInput {
  userId: mongoose.Types.ObjectId | string
  profileId: mongoose.Types.ObjectId | string
  correctionId: mongoose.Types.ObjectId | string
  adminName: string
  correctionMessage: string
  correctionItems: Array<{ field: string; issue: string; suggestion?: string }>
  /** Idempotency key — prevents duplicate sends */
  idempotencyKey: string
}

export interface SendEmailResult {
  deliveryId: string | null
  ok: boolean
  status: string
  error?: string
}

/**
 * Queue + immediately send a correction request email to the student.
 * Creates an AcademicEmailDelivery record regardless of send outcome.
 *
 * Returns a result that the caller can display but MUST NOT use to gate
 * saving the correction request.
 */
export async function sendCorrectionRequestEmail(
  input: SendCorrectionEmailInput,
): Promise<SendEmailResult> {
  await connectDB()

  const userId = String(input.userId)

  // Resolve student email from DB (never from client input)
  const user = await User.findById(userId)
    .select('email name accountStatus')
    .lean<{ email: string; name: string; accountStatus?: string } | null>()

  if (!user || !user.email) {
    logger.warn('[verification-email] User not found, skipping email', { userId })
    return { deliveryId: null, ok: false, status: 'failed', error: 'User not found' }
  }

  const subject = `Action Required: Corrections Needed for Your Academic Profile`
  const maskedEmail = maskEmail(user.email)

  // Check idempotency — if this key already exists, return existing record
  const existing = await AcademicEmailDelivery.findOne({
    idempotencyKey: input.idempotencyKey,
  }).select('_id status').lean<{ _id: mongoose.Types.ObjectId; status: string } | null>()

  if (existing) {
    logger.info('[verification-email] Idempotent: delivery record already exists', {
      idempotencyKey: input.idempotencyKey,
      status: existing.status,
    })
    return {
      deliveryId: String(existing._id),
      ok: existing.status === 'sent' || existing.status === 'delivered',
      status: existing.status,
    }
  }

  // Create delivery record in queued state
  const deliveryDoc = await AcademicEmailDelivery.create({
    userId:               input.userId,
    profileId:            input.profileId,
    correctionId:         input.correctionId,
    notificationType:     'academic_correction_request' as AcademicNotificationType,
    recipientEmailMasked: maskedEmail,
    emailSubject:         subject,
    idempotencyKey:       input.idempotencyKey,
    status:               'queued',
    queuedAt:             new Date(),
    maxAttempts:          5,
  })

  const deliveryId = String(deliveryDoc._id)

  // Build email body
  const itemsText = input.correctionItems
    .map((item, i) => {
      const suggestion = item.suggestion ? `\n  Suggested correction: ${item.suggestion}` : ''
      return `${i + 1}. ${item.field}: ${item.issue}${suggestion}`
    })
    .join('\n\n')

  const text = [
    `Dear ${user.name},`,
    '',
    `An administrator has reviewed your academic profile and found items that need correction.`,
    '',
    input.correctionMessage,
    '',
    'Items requiring attention:',
    '',
    itemsText,
    '',
    'Please log in to LifeFlow and update your academic profile accordingly.',
    '',
    'If you believe this is an error, please contact support.',
    '',
    '— LifeFlow Team',
  ].join('\n')

  // Transition to sending
  await AcademicEmailDelivery.updateOne(
    { _id: deliveryDoc._id },
    { $set: { status: 'sending', lastAttemptAt: new Date(), attemptCount: 1 } },
  )

  try {
    const provider = await getNotificationService()
    const result = await provider.send({
      to:      user.email,
      subject: subject,
      text:    text,
    })

    if (result.ok) {
      // SMTP/provider accepted — mark sent.
      // 'delivered' requires a webhook from managed providers (Resend/SendGrid).
      await AcademicEmailDelivery.updateOne(
        { _id: deliveryDoc._id },
        {
          $set: {
            status:            'sent',
            sentAt:            new Date(),
            providerMessageId: result.messageId ?? null,
            lastError:         null,
          },
          $push: {
            attemptHistory: {
              attemptNumber:     1,
              timestamp:         new Date(),
              status:            'sent',
              providerMessageId: result.messageId ?? null,
              errorMessage:      null,
            },
          },
        },
      )

      return { deliveryId, ok: true, status: 'sent' }
    } else {
      const safeError = sanitizeError(result.error ?? 'Unknown error')
      const isPermanent = result.errorCategory === 'permanent' || result.errorCategory === 'validation' || result.errorCategory === 'auth'
      const nextRetry = isPermanent ? null : computeNextRetry(1)

      await AcademicEmailDelivery.updateOne(
        { _id: deliveryDoc._id },
        {
          $set: {
            status:        isPermanent ? 'failed' : 'retrying',
            lastError:     safeError,
            nextRetryAt:   nextRetry,
          },
          $push: {
            attemptHistory: {
              attemptNumber: 1,
              timestamp:     new Date(),
              status:        isPermanent ? 'failed' : 'retrying',
              errorMessage:  safeError,
            },
          },
        },
      )

      logger.warn('[verification-email] Send failed', {
        deliveryId,
        errorCategory: result.errorCategory,
        safeError,
      })

      return { deliveryId, ok: false, status: isPermanent ? 'failed' : 'retrying', error: safeError }
    }
  } catch (err) {
    const safeError = sanitizeError(err instanceof Error ? err.message : String(err))
    await AcademicEmailDelivery.updateOne(
      { _id: deliveryDoc._id },
      {
        $set: {
          status:    'retrying',
          lastError: safeError,
          nextRetryAt: computeNextRetry(1),
        },
        $push: {
          attemptHistory: {
            attemptNumber: 1,
            timestamp:     new Date(),
            status:        'retrying',
            errorMessage:  safeError,
          },
        },
      },
    )

    logger.error('[verification-email] Unexpected error', { deliveryId, error: safeError })
    return { deliveryId, ok: false, status: 'retrying', error: safeError }
  }
}

/**
 * Retry a failed or retrying delivery record.
 * Returns the updated delivery status.
 */
export async function retryDelivery(
  deliveryId: string,
  adminId: string,
): Promise<SendEmailResult> {
  await connectDB()

  const delivery = await AcademicEmailDelivery.findById(deliveryId)
  if (!delivery) {
    return { deliveryId, ok: false, status: 'failed', error: 'Delivery record not found' }
  }

  if (delivery.status !== 'failed' && delivery.status !== 'retrying') {
    return { deliveryId, ok: false, status: delivery.status, error: `Cannot retry: status is '${delivery.status}'` }
  }

  if (delivery.attemptCount >= delivery.maxAttempts) {
    await AcademicEmailDelivery.updateOne(
      { _id: delivery._id },
      { $set: { status: 'failed', lastError: 'Maximum retry attempts reached' } },
    )
    return { deliveryId, ok: false, status: 'failed', error: 'Maximum retry attempts reached' }
  }

  // Resolve user email
  const user = await User.findById(delivery.userId)
    .select('email name accountStatus')
    .lean<{ email: string; name: string; accountStatus?: string } | null>()

  if (!user?.email) {
    return { deliveryId, ok: false, status: 'failed', error: 'User not found' }
  }

  const attemptNumber = (delivery.attemptCount ?? 0) + 1

  // Mark as sending
  await AcademicEmailDelivery.updateOne(
    { _id: delivery._id },
    {
      $set: {
        status:         'sending',
        attemptCount:   attemptNumber,
        lastAttemptAt:  new Date(),
        isResend:       true,
        resentByAdminId: adminId,
        nextRetryAt:    null,
      },
    },
  )

  try {
    const provider = await getNotificationService()
    const result = await provider.send({
      to:      user.email,
      subject: delivery.emailSubject,
      text:    `This is a resent notification: ${delivery.emailSubject}\n\nPlease log in to LifeFlow for details.`,
    })

    if (result.ok) {
      await AcademicEmailDelivery.updateOne(
        { _id: delivery._id },
        {
          $set: {
            status:            'sent',
            sentAt:            new Date(),
            providerMessageId: result.messageId ?? null,
            lastError:         null,
          },
          $push: {
            attemptHistory: {
              attemptNumber,
              timestamp:         new Date(),
              status:            'sent',
              providerMessageId: result.messageId ?? null,
              errorMessage:      null,
            },
          },
        },
      )
      return { deliveryId, ok: true, status: 'sent' }
    } else {
      const safeError = sanitizeError(result.error ?? 'Unknown error')
      const isPermanent = result.errorCategory === 'permanent' || result.errorCategory === 'validation' || result.errorCategory === 'auth'
      const nextRetry = isPermanent || attemptNumber >= delivery.maxAttempts ? null : computeNextRetry(attemptNumber)

      await AcademicEmailDelivery.updateOne(
        { _id: delivery._id },
        {
          $set: {
            status:      isPermanent || attemptNumber >= delivery.maxAttempts ? 'failed' : 'retrying',
            lastError:   safeError,
            nextRetryAt: nextRetry,
          },
          $push: {
            attemptHistory: {
              attemptNumber,
              timestamp:    new Date(),
              status:       isPermanent ? 'failed' : 'retrying',
              errorMessage: safeError,
            },
          },
        },
      )
      return {
        deliveryId,
        ok:     false,
        status: isPermanent ? 'failed' : 'retrying',
        error:  safeError,
      }
    }
  } catch (err) {
    const safeError = sanitizeError(err instanceof Error ? err.message : String(err))
    await AcademicEmailDelivery.updateOne(
      { _id: delivery._id },
      {
        $set: {
          status:      'retrying',
          lastError:   safeError,
          nextRetryAt: computeNextRetry(attemptNumber),
        },
        $push: {
          attemptHistory: {
            attemptNumber,
            timestamp:    new Date(),
            status:       'retrying',
            errorMessage: safeError,
          },
        },
      },
    )
    return { deliveryId, ok: false, status: 'retrying', error: safeError }
  }
}

export interface SendReuploadEmailInput {
  userId: mongoose.Types.ObjectId | string
  profileId: mongoose.Types.ObjectId | string
  adminName: string
  reason: string
  requiredDocuments: string[]
  idempotencyKey: string
}

export async function sendReuploadRequestEmail(
  input: SendReuploadEmailInput,
): Promise<SendEmailResult> {
  await connectDB()

  const userId = String(input.userId)
  const user = await User.findById(userId)
    .select('email name emailVerified accountStatus')
    .lean<{ email: string; name: string; emailVerified?: boolean; accountStatus?: string } | null>()

  if (!user || !user.email) {
    logger.warn('[verification-email] User not found, skipping re-upload email', { userId })
    return { deliveryId: null, ok: false, status: 'failed', error: 'User not found' }
  }

  const subject = 'Action Required – Re-upload Your Academic Documents'
  const maskedEmail = maskEmail(user.email)

  const existing = await AcademicEmailDelivery.findOne({
    idempotencyKey: input.idempotencyKey,
  })
    .select('_id status lastError')
    .lean<{ _id: mongoose.Types.ObjectId; status: string; lastError?: string } | null>()

  if (existing) {
    return {
      deliveryId: String(existing._id),
      ok: existing.status === 'sent' || existing.status === 'delivered',
      status: existing.status,
      ...(existing.lastError ? { error: existing.lastError } : {}),
    }
  }

  const deliveryDoc = await AcademicEmailDelivery.create({
    userId: input.userId,
    profileId: input.profileId,
    notificationType: 'academic_reupload_request' as AcademicNotificationType,
    recipientEmailMasked: maskedEmail,
    emailSubject: subject,
    idempotencyKey: input.idempotencyKey,
    status: 'queued',
    queuedAt: new Date(),
    maxAttempts: 5,
  })

  const deliveryId = String(deliveryDoc._id)

  if (!user.emailVerified) {
    const errMsg = 'Student email address is not verified.'
    await AcademicEmailDelivery.updateOne(
      { _id: deliveryDoc._id },
      {
        $set: {
          status: 'failed',
          lastAttemptAt: new Date(),
          attemptCount: 1,
          lastError: errMsg,
        },
        $push: {
          attemptHistory: {
            attemptNumber: 1,
            timestamp: new Date(),
            status: 'failed',
            errorMessage: errMsg,
          },
        },
      },
    )
    return { deliveryId, ok: false, status: 'failed', error: errMsg }
  }

  const appBase = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/$/, '')
  const uploadUrl = `${appBase}/app/academic?tab=profile#academic-verification`
  const docsListText =
    input.requiredDocuments.length > 0
      ? input.requiredDocuments.map((d, i) => `${i + 1}. ${d}`).join('\n')
      : 'All required academic verification documents'

  const text = [
    `Hello ${user.name || 'Student'},`,
    '',
    'Your academic verification documents need to be uploaded again.',
    '',
    'Our verification team has requested a fresh submission of your academic documents.',
    '',
    'Reason:',
    input.reason,
    '',
    'Documents required:',
    docsListText,
    '',
    'Please sign in to your LifeFlow account and open Academic Hub → Profile / Academic Verification to upload the requested documents:',
    uploadUrl,
    '',
    'Please complete the submission as soon as possible.',
    '',
    'Regards,',
    'LifeFlow Academic Verification Team',
  ].join('\n')

  await AcademicEmailDelivery.updateOne(
    { _id: deliveryDoc._id },
    { $set: { status: 'sending', lastAttemptAt: new Date(), attemptCount: 1 } },
  )

  try {
    const provider = await getNotificationService()
    const result = await provider.send({
      to: user.email,
      subject,
      text,
    })

    if (result.ok) {
      await AcademicEmailDelivery.updateOne(
        { _id: deliveryDoc._id },
        {
          $set: {
            status: 'sent',
            sentAt: new Date(),
            providerMessageId: result.messageId ?? null,
            lastError: null,
          },
          $push: {
            attemptHistory: {
              attemptNumber: 1,
              timestamp: new Date(),
              status: 'sent',
              providerMessageId: result.messageId ?? null,
              errorMessage: null,
            },
          },
        },
      )
      return { deliveryId, ok: true, status: 'sent' }
    } else {
      const safeError = sanitizeError(result.error ?? 'Unknown error')
      const isPermanent =
        result.errorCategory === 'permanent' ||
        result.errorCategory === 'validation' ||
        result.errorCategory === 'auth'
      const nextRetry = isPermanent ? null : computeNextRetry(1)
      await AcademicEmailDelivery.updateOne(
        { _id: deliveryDoc._id },
        {
          $set: {
            status: isPermanent ? 'failed' : 'retrying',
            lastError: safeError,
            nextRetryAt: nextRetry,
          },
          $push: {
            attemptHistory: {
              attemptNumber: 1,
              timestamp: new Date(),
              status: isPermanent ? 'failed' : 'retrying',
              errorMessage: safeError,
            },
          },
        },
      )
      return { deliveryId, ok: false, status: isPermanent ? 'failed' : 'retrying', error: safeError }
    }
  } catch (err) {
    const safeError = sanitizeError(err instanceof Error ? err.message : String(err))
    await AcademicEmailDelivery.updateOne(
      { _id: deliveryDoc._id },
      {
        $set: {
          status: 'retrying',
          lastError: safeError,
          nextRetryAt: computeNextRetry(1),
        },
        $push: {
          attemptHistory: {
            attemptNumber: 1,
            timestamp: new Date(),
            status: 'retrying',
            errorMessage: safeError,
          },
        },
      },
    )
    return { deliveryId, ok: false, status: 'retrying', error: safeError }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function computeNextRetry(attemptNumber: number): Date {
  const delayMs = BACKOFF_MS[Math.min(attemptNumber, BACKOFF_MS.length - 1)] ?? 3_600_000
  return new Date(Date.now() + delayMs)
}

/**
 * Remove any values that could be credentials, tokens, or server internals.
 * Returns a short string safe to store in the database and display to admins.
 */
export function sanitizeError(raw: string): string {
  return raw
    .replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
    .replace(/token[=:\s]+\S+/gi, '[REDACTED]')
    .replace(/key[=:\s]+\S+/gi, '[REDACTED]')
    .replace(/secret[=:\s]+\S+/gi, '[REDACTED]')
    .replace(/auth[=:\s]+\S+(\s+\S+)?/gi, '[REDACTED]')
    .slice(0, 400)
}
