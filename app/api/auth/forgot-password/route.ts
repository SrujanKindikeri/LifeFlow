import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { forgotPasswordSchema } from '@/lib/validations'
import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import {
  generateEmailOtp,
  generateChallengeId,
  EMAIL_OTP_VALID_MINUTES,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_MAX_RESENDS_15M,
} from '@/lib/auth/otp'
import { buildPasswordResetOtpEmail } from '@/lib/auth/email-templates'
import { getNotificationService } from '@/lib/notifications'
import { checkPasswordResetRequestLimit, getClientIp } from '@/lib/auth/rate-limit'
import logger from '@/lib/logger'

const GENERIC_RESPONSE = NextResponse.json({
  message: "If an account exists for this email, we've sent a password reset verification code.",
})

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)

  try {
    const body = await req.json().catch(() => ({}))
    const parsed = forgotPasswordSchema.safeParse(body)
    if (!parsed.success) {
      return GENERIC_RESPONSE
    }

    const email = parsed.data.email.toLowerCase().trim()

    const rateResult = checkPasswordResetRequestLimit(ip, email)
    if (!rateResult.allowed) {
      return GENERIC_RESPONSE
    }

    await connectDB({ verifySocket: true })

    let accountId: string | null = null
    let accountType: 'user' | 'admin' = 'user'
    let accountName = 'User'
    let accountEmail = email

    const admin = await AdminUser.findOne({ email, isActive: true })
      .select('name email isActive')
      .maxTimeMS(6_000)
      .lean<{ _id: unknown; name: string; email: string } | null>()

    if (admin) {
      accountId = String(admin._id)
      accountType = 'admin'
      accountName = admin.name
      accountEmail = admin.email
    } else {
      const user = await User.findOne({ email })
        .select('name email accountStatus')
        .maxTimeMS(6_000)
        .lean<{ _id: unknown; name: string; email: string; accountStatus?: string } | null>()

      if (user && (user.accountStatus ?? 'active') === 'active') {
        accountId = String(user._id)
        accountType = 'user'
        accountName = user.name
        accountEmail = user.email
      }
    }

    if (!accountId) {
      return GENERIC_RESPONSE
    }

    // Invalidate any previous unused password_reset OTP challenges for this email
    await AuthOtpChallenge.updateMany(
      { email: accountEmail.toLowerCase(), purpose: 'password_reset', used: false },
      { $set: { used: true } }
    )

    const { otp, otpHash } = generateEmailOtp()
    const challengeId = generateChallengeId()
    const now = new Date()
    const expiresAt = new Date(now.getTime() + EMAIL_OTP_VALID_MINUTES * 60 * 1000)

    await AuthOtpChallenge.create({
      challengeId,
      userId: accountId,
      accountType,
      email: accountEmail.toLowerCase(),
      purpose: 'password_reset',
      otpHash,
      expiresAt,
      attemptCount: 0,
      maxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
      resendCount: 0,
      maxResends: EMAIL_OTP_MAX_RESENDS_15M,
      resendWindowStart: now,
      lastSentAt: now,
      used: false,
    })

    try {
      const notifier = await getNotificationService()
      const { subject, html, text } = buildPasswordResetOtpEmail({
        toName: accountName,
        toEmail: accountEmail,
        otp,
        validMinutes: EMAIL_OTP_VALID_MINUTES,
      })
      const result = await notifier.send({ to: accountEmail, subject, html, text })
      if (!result.ok) {
        await AuthOtpChallenge.updateOne({ challengeId }, { $set: { used: true } })
        logger.error('[forgot-password] OTP email delivery failed', {
          accountId,
          accountType,
          errorCategory: result.errorCategory,
        })
      }
    } catch (emailErr) {
      await AuthOtpChallenge.updateOne({ challengeId }, { $set: { used: true } })
      logger.error('[forgot-password] OTP email delivery error', {
        accountId,
        accountType,
        errorMessage: emailErr instanceof Error ? emailErr.message : String(emailErr),
      })
    }

    return GENERIC_RESPONSE
  } catch (err) {
    logger.error('[forgot-password]', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return GENERIC_RESPONSE
  }
}
