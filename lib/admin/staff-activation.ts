import crypto from 'crypto'
import { getNotificationService } from '@/lib/notifications'
import { buildStaffActivationEmail } from '@/lib/email/templates/account'
import logger from '@/lib/logger'
import StaffActivationToken from '@/models/StaffActivationToken'
import StaffEmailDelivery from '@/models/StaffEmailDelivery'
import type { StaffNotificationType } from '@/models/StaffEmailDelivery'

export const STAFF_ACTIVATION_TTL_HOURS = 24

export function generateStaffLoginId(): string {
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase()
  return `LF-STF-${suffix}`
}

export function hashActivationToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

function buildIdempotencyKey(adminId: string, notificationType: string): string {
  const dayBucket = Math.floor(Date.now() / 86_400_000)
  return crypto
    .createHash('sha256')
    .update(`${adminId}:${notificationType}:${dayBucket}`)
    .digest('hex')
}

export async function createAndSendStaffActivation(params: {
  adminId: string
  name: string
  email: string
  loginId: string
  role: string
  createdByAdminId: string
  origin?: string
  notificationType?: StaffNotificationType
}): Promise<{ ok: boolean; error?: string; expiresAt: Date; deliveryId?: string }> {
  const notificationType: StaffNotificationType = params.notificationType ?? 'activation'
  const now = new Date()
  const expiresAt = new Date(now.getTime() + STAFF_ACTIVATION_TTL_HOURS * 60 * 60 * 1000)

  // Invalidate any prior unused tokens for this staff account
  await StaffActivationToken.updateMany(
    { adminId: params.adminId, used: false },
    { $set: { used: true, consumedAt: now } },
  )

  const rawToken = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashActivationToken(rawToken)

  await StaffActivationToken.create({
    adminId: params.adminId,
    email: params.email.toLowerCase(),
    loginId: params.loginId,
    tokenHash,
    expiresAt,
    used: false,
    createdByAdminId: params.createdByAdminId,
  })

  // Build idempotency key: sha256(adminId + ":" + notificationType + ":" + floor(Date.now()/86400000))
  const idempotencyKey = buildIdempotencyKey(params.adminId, notificationType)

  // Upsert a StaffEmailDelivery document with status 'sending'
  const deliveryDoc = await StaffEmailDelivery.findOneAndUpdate(
    { idempotencyKey },
    {
      $setOnInsert: {
        adminId: params.adminId,
        email: params.email.toLowerCase(),
        notificationType,
        idempotencyKey,
      },
      $set: {
        status: 'sending',
        lastAttemptAt: now,
      },
      $inc: { attemptCount: 1 },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const deliveryId = String(deliveryDoc._id)

  const baseUrl =
    params.origin ||
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
    'http://localhost:3000'
  const activationUrl = `${baseUrl}/admin/activate?token=${encodeURIComponent(rawToken)}`

  const { subject, text, html } = buildStaffActivationEmail({
    name: params.name,
    role: params.role,
    loginId: params.loginId,
    email: params.email,
    activationUrl,
    ttlHours: STAFF_ACTIVATION_TTL_HOURS,
  })

  try {
    const notifier = await getNotificationService()
    const res = await notifier.send({
      to: params.email,
      subject,
      text,
      html,
    })

    if (!res.ok) {
      const errorCategory = res.errorCategory ?? 'transient'
      const isDeadLetter = errorCategory === 'auth' || errorCategory === 'permanent'

      await StaffEmailDelivery.findByIdAndUpdate(deliveryDoc._id, {
        $set: {
          status: isDeadLetter ? 'dead_letter' : 'failed',
          errorCategory,
          errorMessage: res.error ?? 'Email delivery failed',
          nextRetryAt: isDeadLetter ? null : new Date(Date.now() + 5 * 60 * 1000),
        },
      })

      logger.warn('[staff-activation] Email delivery failed', {
        adminId: params.adminId,
        deliveryId,
        errorCategory,
      })

      return { ok: false, error: res.error || 'Email delivery failed', expiresAt, deliveryId }
    }

    await StaffEmailDelivery.findByIdAndUpdate(deliveryDoc._id, {
      $set: {
        status: 'sent',
        errorCategory: null,
        errorMessage: null,
        nextRetryAt: null,
      },
    })

    return { ok: true, expiresAt, deliveryId }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Email delivery error'

    await StaffEmailDelivery.findByIdAndUpdate(deliveryDoc._id, {
      $set: {
        status: 'failed',
        errorCategory: 'transient',
        errorMessage: msg.slice(0, 500),
        nextRetryAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    })

    logger.warn('[staff-activation] Email delivery exception', {
      adminId: params.adminId,
      deliveryId,
      errorCategory: 'transient',
    })

    return { ok: false, error: msg, expiresAt, deliveryId }
  }
}
