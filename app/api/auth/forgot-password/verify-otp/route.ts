import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { hashSubmittedOtp } from '@/lib/auth/otp'
import { checkEmailOtpVerifyLimit, getClientIp } from '@/lib/auth/rate-limit'
import logger from '@/lib/logger'

const RESET_TOKEN_TTL_MS = 10 * 60 * 1000

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)

  try {
    const body = (await req.json().catch(() => ({}))) as { email?: string; otp?: string }
    const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : ''
    const rawOtp = typeof body.otp === 'string' ? body.otp.trim() : ''

    if (!email || !/^\d{6}$/.test(rawOtp)) {
      return NextResponse.json(
        { error: 'Please provide your email and a 6-digit verification code.', code: 'OTP_INVALID' },
        { status: 400 }
      )
    }

    const rateResult = checkEmailOtpVerifyLimit(ip, `pwreset:${email}`)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { error: 'Too many attempts. Please try again later.' },
        { status: 429 }
      )
    }

    const submittedHash = hashSubmittedOtp(rawOtp)
    if (!submittedHash) {
      return NextResponse.json(
        { error: 'Invalid verification code.', code: 'OTP_INVALID' },
        { status: 400 }
      )
    }

    await connectDB({ verifySocket: true })
    const now = new Date()

    const latest = await AuthOtpChallenge.findOne({
      email,
      purpose: 'password_reset',
      used: false,
    })
      .sort({ createdAt: -1 })
      .maxTimeMS(6_000)

    if (!latest) {
      return NextResponse.json(
        { error: 'Verification code is invalid or has expired.', code: 'OTP_NOT_FOUND' },
        { status: 400 }
      )
    }

    if (latest.expiresAt <= now) {
      await AuthOtpChallenge.updateOne({ _id: latest._id }, { $set: { used: true } })
      return NextResponse.json(
        { error: 'Verification code has expired. Please request a new one.', code: 'OTP_EXPIRED' },
        { status: 400 }
      )
    }

    if (latest.attemptCount >= latest.maxAttempts) {
      await AuthOtpChallenge.updateOne({ _id: latest._id }, { $set: { used: true } })
      return NextResponse.json(
        { error: 'Too many incorrect attempts. Please request a new code.', code: 'OTP_MAX_ATTEMPTS' },
        { status: 400 }
      )
    }

    const rawResetToken = crypto.randomBytes(32).toString('base64url')
    const verifiedTokenHash = crypto.createHash('sha256').update(rawResetToken, 'utf8').digest('hex')
    const verifiedTokenExpiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MS)

    // Atomic single-use OTP consumption -> mint short-lived reset token
    const consumed = await AuthOtpChallenge.findOneAndUpdate(
      {
        _id: latest._id,
        purpose: 'password_reset',
        used: false,
        otpHash: submittedHash,
        expiresAt: { $gt: now },
        attemptCount: { $lt: latest.maxAttempts },
      },
      {
        $set: {
          used: true,
          consumedAt: now,
          verifiedTokenHash,
          verifiedTokenExpiresAt,
        },
      },
      { new: true }
    )

    if (!consumed) {
      const inc = await AuthOtpChallenge.findOneAndUpdate(
        {
          _id: latest._id,
          used: false,
          expiresAt: { $gt: now },
          attemptCount: { $lt: latest.maxAttempts },
        },
        { $inc: { attemptCount: 1 } },
        { new: true }
      )

      if (inc && inc.attemptCount >= inc.maxAttempts) {
        await AuthOtpChallenge.updateOne({ _id: inc._id }, { $set: { used: true } })
        return NextResponse.json(
          { error: 'Too many incorrect attempts. Please request a new code.', code: 'OTP_MAX_ATTEMPTS' },
          { status: 400 }
        )
      }

      const attemptsLeft = inc ? Math.max(0, inc.maxAttempts - inc.attemptCount) : 0
      return NextResponse.json(
        {
          error:
            attemptsLeft === 1
              ? 'Incorrect code. 1 attempt remaining.'
              : `Incorrect code. ${attemptsLeft} attempts remaining.`,
          code: 'OTP_INVALID',
          attemptsLeft,
        },
        { status: 400 }
      )
    }

    logger.info('[forgot-password/verify-otp] Password reset OTP verified', {
      challengeId: consumed.challengeId,
    })

    return NextResponse.json({
      verified: true,
      resetToken: rawResetToken,
    })
  } catch (err) {
    const dbUnavailable = isDatabaseUnavailableError(err)
    if (dbUnavailable) {
      await Promise.resolve(invalidateDBCache()).catch(() => {})
    }
    logger.error('[forgot-password/verify-otp]', {
      errorMessage: err instanceof Error ? err.message : String(err),
      category: dbUnavailable ? 'database_unavailable' : 'internal_error',
    })
    if (dbUnavailable) {
      return NextResponse.json(
        {
          error: 'Database connection timed out or is unavailable. Please try again.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        },
        { status: 503 }
      )
    }
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
