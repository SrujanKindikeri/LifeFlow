import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { getSession } from '@/lib/session'
import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import {
  generateEmailOtp,
  EMAIL_OTP_VALID_MINUTES,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
  EMAIL_OTP_MAX_RESENDS_15M,
  EMAIL_OTP_RESEND_WINDOW_MINUTES,
} from '@/lib/auth/otp'
import { checkEmailOtpRequestLimit, getClientIp } from '@/lib/auth/rate-limit'
import { getNotificationService } from '@/lib/notifications'
import {
  buildTwoFaEnableOtpEmail,
  buildTwoFaLoginOtpEmail,
  buildTwoFaDisableOtpEmail,
  maskEmail,
} from '@/lib/auth/email-templates'
import logger from '@/lib/logger'

type OtpPurpose = '2fa_enable' | '2fa_disable' | '2fa_login'

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)

  try {
    let body: { purpose?: string; challengeId?: string }
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const purpose = body.purpose as OtpPurpose | undefined
    if (!purpose || !['2fa_enable', '2fa_disable', '2fa_login'].includes(purpose)) {
      return NextResponse.json(
        { error: 'Invalid or missing purpose.', code: 'INVALID_PURPOSE' },
        { status: 400 }
      )
    }

    const session = await getSession()

    // ── Login OTP Challenge Resend ───────────────────────────────────────────
    if (purpose === '2fa_login') {
      if (!session.twoFactorPending || !session.pendingUserId) {
        return NextResponse.json(
          { error: 'No active login challenge. Please log in again.' },
          { status: 401 }
        )
      }

      const challengeId = session.challengeId || body.challengeId
      if (!challengeId) {
        return NextResponse.json(
          { error: 'No active login challenge. Please log in again.' },
          { status: 401 }
        )
      }

      await connectDB()
      const challenge = await AuthOtpChallenge.findOne({
        challengeId,
        userId: session.pendingUserId,
        purpose: 'login',
        used: false,
      })

      if (!challenge) {
        return NextResponse.json(
          { error: 'Login challenge not found or expired. Please log in again.' },
          { status: 401 }
        )
      }

      const now = new Date()
      const cooldownMs = EMAIL_OTP_RESEND_COOLDOWN_SECONDS * 1000
      const msSinceLast = now.getTime() - challenge.lastSentAt.getTime()
      if (msSinceLast < cooldownMs) {
        const waitSeconds = Math.ceil((cooldownMs - msSinceLast) / 1000)
        return NextResponse.json(
          {
            error: `Please wait ${waitSeconds}s before requesting another verification code.`,
            code: 'OTP_COOLDOWN',
            retryAfterSeconds: waitSeconds,
          },
          { status: 429 }
        )
      }

      // Enforce max 3 resends within 15 minutes
      const windowMs = EMAIL_OTP_RESEND_WINDOW_MINUTES * 60 * 1000
      const inSameWindow = now.getTime() - challenge.resendWindowStart.getTime() < windowMs
      const nextResendCount = inSameWindow ? challenge.resendCount + 1 : 1
      const nextWindowStart = inSameWindow ? challenge.resendWindowStart : now

      if (inSameWindow && challenge.resendCount >= EMAIL_OTP_MAX_RESENDS_15M) {
        return NextResponse.json(
          {
            error: 'Maximum resend attempts reached. Please wait 15 minutes or log in again.',
            code: 'OTP_RESEND_LIMIT',
          },
          { status: 429 }
        )
      }

      let accountName = 'User'
      let accountEmail = challenge.email
      if (challenge.accountType === 'admin') {
        const admin = await AdminUser.findById(challenge.userId).select('name email isActive').lean<{ name: string; email: string; isActive: boolean } | null>()
        if (!admin || !admin.isActive) {
          return NextResponse.json({ error: 'Account not found.' }, { status: 404 })
        }
        accountName = admin.name
        accountEmail = admin.email
      } else {
        const user = await User.findById(challenge.userId).select('name email accountStatus').lean<{ name: string; email: string; accountStatus?: string } | null>()
        if (!user || (user.accountStatus ?? 'active') !== 'active') {
          return NextResponse.json({ error: 'Account not found.' }, { status: 404 })
        }
        accountName = user.name
        accountEmail = user.email
      }

      const { otp, otpHash } = generateEmailOtp()
      const otpExpiresAt = new Date(now.getTime() + EMAIL_OTP_VALID_MINUTES * 60 * 1000)

      // Replace previous OTP hash atomically -> invalidates old code immediately
      await AuthOtpChallenge.updateOne(
        { _id: challenge._id },
        {
          $set: {
            otpHash,
            expiresAt: otpExpiresAt,
            attemptCount: 0,
            lastSentAt: now,
            resendCount: nextResendCount,
            resendWindowStart: nextWindowStart,
          },
        }
      )

      // Keep pending session TTL fresh with the new challenge window
      session.twoFactorPendingAt = now.getTime()
      await session.save()

      try {
        const notifier = await getNotificationService()
        const { subject, html, text } = buildTwoFaLoginOtpEmail({
          toName: accountName,
          toEmail: accountEmail,
          otp,
          validMinutes: EMAIL_OTP_VALID_MINUTES,
        })
        const result = await notifier.send({ to: accountEmail, subject, html, text })
        if (!result.ok) {
          logger.error('[2FA resend] Email delivery failed', {
            challengeId,
            errorCategory: result.errorCategory,
          })
          return NextResponse.json(
            { error: 'Unable to send verification code right now. Please try again.', code: 'EMAIL_DELIVERY_FAILED' },
            { status: 503 }
          )
        }
      } catch (emailErr) {
        logger.error('[2FA resend] Email delivery error', {
          challengeId,
          errorMessage: emailErr instanceof Error ? emailErr.message : String(emailErr),
        })
        return NextResponse.json(
          { error: 'Unable to send verification code right now. Please try again.', code: 'EMAIL_DELIVERY_FAILED' },
          { status: 503 }
        )
      }

      return NextResponse.json({
        maskedEmail: maskEmail(accountEmail),
        otpExpiresAt: otpExpiresAt.toISOString(),
        resendCooldownSeconds: EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
        message: 'A new verification code has been sent to your email.',
      })
    }

    // ── Profile 2FA Enable / Disable Resend ──────────────────────────────────
    if (!session.isLoggedIn || !session.userId) {
      return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
    }

    const rateResult = checkEmailOtpRequestLimit(ip, session.userId)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { error: 'Please wait before requesting another verification code.', code: 'OTP_COOLDOWN' },
        { status: 429 }
      )
    }

    await connectDB()
    const user = await User.findById(session.userId).select('email name emailOtpEnabled accountStatus')
    if (!user || user.accountStatus !== 'active') {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 })
    }

    if (purpose === '2fa_enable' && user.emailOtpEnabled) {
      return NextResponse.json({ error: 'Email 2FA is already enabled.', code: 'ALREADY_ENABLED' }, { status: 409 })
    }
    if (purpose === '2fa_disable' && !user.emailOtpEnabled) {
      return NextResponse.json({ error: 'Email 2FA is not currently enabled.', code: 'NOT_ENABLED' }, { status: 409 })
    }

    const { otp, otpHash } = generateEmailOtp()
    const now = new Date()
    const otpExpiresAt = new Date(now.getTime() + EMAIL_OTP_VALID_MINUTES * 60 * 1000)

    await User.findByIdAndUpdate(user._id, {
      $set: {
        emailOtpHash: otpHash,
        emailOtpExpiresAt: otpExpiresAt,
        emailOtpAttempts: 0,
        emailOtpMaxAttempts: EMAIL_OTP_MAX_ATTEMPTS,
        emailOtpSentAt: now,
        emailOtpPurpose: purpose,
      },
    })

    const emailOpts = {
      toName: user.name,
      toEmail: user.email,
      otp,
      validMinutes: EMAIL_OTP_VALID_MINUTES,
    }
    const { subject, html, text } =
      purpose === '2fa_enable'
        ? buildTwoFaEnableOtpEmail(emailOpts)
        : buildTwoFaDisableOtpEmail(emailOpts)

    const notifier = await getNotificationService()
    const result = await notifier.send({ to: user.email, subject, html, text })
    if (!result.ok) {
      return NextResponse.json(
        { error: 'Unable to send verification code. Please try again.', code: 'EMAIL_DELIVERY_FAILED' },
        { status: 503 }
      )
    }

    return NextResponse.json({
      maskedEmail: maskEmail(user.email),
      otpExpiresAt: otpExpiresAt.toISOString(),
    })
  } catch (error) {
    logger.error('[2FA resend]', {
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
