import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { connectDB } from '@/lib/db'
import {
  getSession,
  isMobileClientRequest,
  sealSessionData,
  setPendingTwoFactorSession,
} from '@/lib/session'
import { loginSchema } from '@/lib/validations'
import User from '@/models/User'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { checkLoginLimit, getClientIp } from '@/lib/auth/rate-limit'
import {
  generateEmailOtp,
  generateChallengeId,
  EMAIL_OTP_VALID_MINUTES,
  EMAIL_OTP_MAX_ATTEMPTS,
  EMAIL_OTP_MAX_RESENDS_15M,
  EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
} from '@/lib/auth/otp'
import { getNotificationService } from '@/lib/notifications'
import { buildTwoFaLoginOtpEmail, maskEmail } from '@/lib/auth/email-templates'
import logger from '@/lib/logger'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { parseUserAgent } from '@/lib/useragent'
import { recordSecurityEvent } from '@/models/SecurityEvent'

async function issueMandatoryLoginOtpChallenge(params: {
  userId: string
  accountType: 'user' | 'admin'
  name: string
  email: string
  req: NextRequest
}): Promise<NextResponse> {
  const { userId, accountType, name, email, req } = params
  const { otp, otpHash } = generateEmailOtp()
  const challengeId = generateChallengeId()
  const now = new Date()
  const otpExpiresAt = new Date(now.getTime() + EMAIL_OTP_VALID_MINUTES * 60 * 1000)

  await AuthOtpChallenge.create({
    challengeId,
    userId,
    accountType,
    email: email.toLowerCase(),
    purpose: 'login',
    otpHash,
    expiresAt: otpExpiresAt,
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
    const { subject, html, text } = buildTwoFaLoginOtpEmail({
      toName: name,
      toEmail: email,
      otp,
      validMinutes: EMAIL_OTP_VALID_MINUTES,
    })
    const result = await notifier.send({ to: email, subject, html, text })
    if (!result.ok) {
      await AuthOtpChallenge.updateOne({ challengeId }, { $set: { used: true } })
      logger.error('[login] OTP email delivery failed', {
        userId,
        accountType,
        challengeId,
        errorCategory: result.errorCategory,
      })
      return NextResponse.json(
        {
          error: 'Unable to send verification code to your email. Please try again.',
          code: 'EMAIL_DELIVERY_FAILED',
          retryable: true,
        },
        { status: 503 }
      )
    }
  } catch (emailErr) {
    await AuthOtpChallenge.updateOne({ challengeId }, { $set: { used: true } })
    logger.error('[login] OTP email delivery error', {
      userId,
      accountType,
      challengeId,
      errorMessage: emailErr instanceof Error ? emailErr.message : String(emailErr),
    })
    return NextResponse.json(
      {
        error: 'Unable to send verification code to your email. Please try again.',
        code: 'EMAIL_DELIVERY_FAILED',
        retryable: true,
      },
      { status: 503 }
    )
  }

  const session = await getSession()
  setPendingTwoFactorSession(session, userId, now.getTime(), {
    challengeId,
    accountType,
  })
  await session.save()

  const sessionToken = isMobileClientRequest(req.headers)
    ? await sealSessionData(session, req.headers)
    : undefined

  logger.info('[login] Mandatory Email OTP challenge issued', {
    userId,
    accountType,
    challengeId,
  })

  return NextResponse.json(
    {
      twoFactorRequired: true,
      twoFactorMethod: 'email_otp',
      challengeId,
      maskedEmail: maskEmail(email),
      otpExpiresAt: otpExpiresAt.toISOString(),
      resendCooldownSeconds: EMAIL_OTP_RESEND_COOLDOWN_SECONDS,
      message: 'Please enter the verification code sent to your email.',
      ...(sessionToken ? { sessionToken } : {}),
    },
    { status: 200 }
  )
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)
  const _ipResult = resolveClientIp(req)
  const _securityIp = isValidIp(_ipResult.ip) ? _ipResult.ip : null
  const _securityIpSource = _ipResult.source
  const _rawUa = req.headers.get('user-agent')
  const _parsedUa = parseUserAgent(_rawUa)

  try {
    const body = await req.json()

    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      )
    }

    const { email, password } = parsed.data
    const normalizedEmail = email.toLowerCase()

    // ── Rate limiting by IP and account ──────────────────────────────────────
    const rateResult = checkLoginLimit(ip, normalizedEmail)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { error: 'Too many login attempts. Please try again later.' },
        { status: 429 }
      )
    }

    await connectDB()

    // ── Admin credential check (mandatory Email OTP before admin session) ────
    try {
      const AdminUser = (await import('@/models/AdminUser')).default
      const adminCandidate = await AdminUser.findOne({ email: normalizedEmail })
        .select('+passwordHash')
        .lean<{ _id: unknown; name: string; email: string; passwordHash: string; role: string; isActive: boolean } | null>()

      if (adminCandidate) {
        const adminValid = await bcrypt.compare(password, adminCandidate.passwordHash)
        if (adminValid && adminCandidate.isActive) {
          return await issueMandatoryLoginOtpChallenge({
            userId: String(adminCandidate._id),
            accountType: 'admin',
            name: adminCandidate.name,
            email: adminCandidate.email,
            req,
          })
        }
      }
    } catch (adminErr) {
      logger.warn('[login] Admin check skipped', {
        errorMessage: adminErr instanceof Error ? adminErr.message : String(adminErr),
      })
    }

    // ── User lookup & password check ─────────────────────────────────────────
    const user = await User.findOne({ email: normalizedEmail })
    if (!user) {
      await bcrypt.compare(password, '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234')
      void recordSecurityEvent({
        userId: null,
        publicId: null,
        eventType: 'login_failure',
        outcome: 'failure',
        ip: _securityIp,
        ipSource: _securityIpSource,
        deviceCategory: _parsedUa.deviceCategory,
        browser: _parsedUa.browser,
        metadata: { reason: 'account_not_found' },
      })
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      )
    }

    const isValid = await bcrypt.compare(password, user.passwordHash)
    if (!isValid) {
      void recordSecurityEvent({
        userId: user._id.toString(),
        publicId: user.publicId,
        eventType: 'login_failure',
        outcome: 'failure',
        ip: _securityIp,
        ipSource: _securityIpSource,
        deviceCategory: _parsedUa.deviceCategory,
        browser: _parsedUa.browser,
        metadata: { reason: 'bad_password' },
      })
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      )
    }

    // ── Soft-deleted account gate ────────────────────────────────────────────
    if ((user.accountStatus ?? 'active') === 'deleted') {
      const now = new Date()
      const scheduledDeletion = user.scheduledPermanentDeletionAt
      if (!scheduledDeletion || now >= scheduledDeletion) {
        return NextResponse.json(
          { error: 'Invalid email or password' },
          { status: 401 }
        )
      }
      return NextResponse.json(
        {
          code: 'ACCOUNT_DELETED',
          deletedAt: user.deletedAt?.toISOString() ?? null,
          scheduledPermanentDeletionAt: scheduledDeletion.toISOString(),
        },
        { status: 403 }
      )
    }

    if ((user.accountStatus ?? 'active') === 'suspended') {
      void recordSecurityEvent({
        userId: user._id.toString(),
        publicId: user.publicId,
        eventType: 'login_failure',
        outcome: 'failure',
        ip: _securityIp,
        ipSource: _securityIpSource,
        deviceCategory: _parsedUa.deviceCategory,
        browser: _parsedUa.browser,
        metadata: { reason: 'account_suspended' },
      })
      return NextResponse.json(
        {
          error: 'Your account has been suspended. Please contact support.',
          code: 'ACCOUNT_SUSPENDED',
          suspendedAt: user.suspendedAt?.toISOString() ?? null,
        },
        { status: 403 }
      )
    }

    if (user.emailVerified === false) {
      return NextResponse.json(
        {
          error: 'Please verify your email before logging in.',
          code: 'EMAIL_NOT_VERIFIED',
        },
        { status: 403 }
      )
    }

    // ── Mandatory Email OTP for all normal users ─────────────────────────────
    return await issueMandatoryLoginOtpChallenge({
      userId: user._id.toString(),
      accountType: 'user',
      name: user.name,
      email: user.email,
      req,
    })
  } catch (error) {
    logger.error('[login]', {
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
