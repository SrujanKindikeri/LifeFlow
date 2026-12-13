import crypto from 'crypto'
import { getNotificationService } from '@/lib/notifications'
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

  const subject = 'LifeFlow Staff Account Activation'
  const text = [
    `Hello ${params.name},`,
    '',
    `A LifeFlow staff account (${params.role}) has been created for you.`,
    `Your Login ID: ${params.loginId}`,
    `Your Registered Email: ${params.email}`,
    '',
    `Complete your account setup and create your password using this single-use link (valid for ${STAFF_ACTIVATION_TTL_HOURS} hours):`,
    activationUrl,
    '',
    'After activation, Gmail OTP verification is mandatory on every sign-in.',
    'If you did not expect this invitation, please contact your LifeFlow Super Admin.',
  ].join('\n')

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:540px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 12px;font-size:20px">LifeFlow Staff Account Activation</h2>
      <p style="margin:0 0 12px;font-size:14px;color:#334155">Hello <strong>${params.name}</strong>,</p>
      <p style="margin:0 0 16px;font-size:14px;color:#334155">
        A LifeFlow staff account (<strong>${params.role}</strong>) has been provisioned for you.
      </p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:18px;font-size:13px">
        <div><strong>Login ID:</strong> ${params.loginId}</div>
        <div style="margin-top:4px"><strong>Email:</strong> ${params.email}</div>
      </div>
      <a href="${activationUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px">
        Set Password &amp; Activate Account
      </a>
      <p style="margin:18px 0 0;font-size:12px;color:#64748b">
        This single-use link expires in ${STAFF_ACTIVATION_TTL_HOURS} hours. Gmail OTP verification will be required every time you sign in.
      </p>
    </div>
  `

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
