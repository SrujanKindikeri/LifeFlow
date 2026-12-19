import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { hashPassword } from '@/lib/auth/password'
import { z } from 'zod'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import UserSession from '@/models/UserSession'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { hashToken } from '@/lib/auth/crypto'
import { getSession } from '@/lib/session'
import { getAdminSession } from '@/lib/admin-auth'
import { checkPasswordResetAttemptLimit } from '@/lib/auth/rate-limit'
import { revokeAllUserAuthSessions } from '@/lib/auth/refresh-sessions'
import logger from '@/lib/logger'

const resetBodySchema = z
  .object({
    resetToken: z.string().min(1).optional(),
    token: z.string().min(1).optional(),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((d) => Boolean(d.resetToken || d.token), {
    message: 'Reset verification token is required.',
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

const INVALID_TOKEN_RESPONSE = NextResponse.json(
  {
    success: false,
    error: 'This password reset verification is invalid or has expired.',
    code: 'INVALID_TOKEN',
  },
  { status: 400 }
)

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body) {
      return NextResponse.json({ success: false, error: 'Invalid request.' }, { status: 400 })
    }

    const parsed = resetBodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? 'Validation failed.' },
        { status: 400 }
      )
    }

    const rawResetToken = parsed.data.resetToken
    const rawLegacyToken = parsed.data.token
    const password = parsed.data.password

    await connectDB({ verifySocket: true })
    const now = new Date()

    if (rawResetToken) {
      const verifiedTokenHash = crypto.createHash('sha256').update(rawResetToken, 'utf8').digest('hex')
      const rateResult = checkPasswordResetAttemptLimit(verifiedTokenHash)
      if (!rateResult.allowed) {
        return NextResponse.json(
          { success: false, error: 'Too many attempts. Please request a new reset code.', code: 'RATE_LIMITED' },
          { status: 429 }
        )
      }

      // Look up the verified challenge WITHOUT consuming it yet — if the DB
      // password write fails transiently, the user must still be able to retry.
      const challenge = await AuthOtpChallenge.findOne({
        verifiedTokenHash,
        purpose: 'password_reset',
        used: true,
      })
        .select('_id userId accountType verifiedTokenExpiresAt')
        .maxTimeMS(6_000)
        .lean<{
          _id: string
          userId: string
          accountType: 'user' | 'admin'
          verifiedTokenExpiresAt?: Date | null
        } | null>()

      if (!challenge) {
        return INVALID_TOKEN_RESPONSE
      }

      if (!challenge.verifiedTokenExpiresAt || challenge.verifiedTokenExpiresAt <= now) {
        await AuthOtpChallenge.updateOne(
          { _id: challenge._id },
          { $set: { verifiedTokenHash: null, verifiedTokenExpiresAt: null } },
        ).catch(() => {})
        return NextResponse.json(
          {
            success: false,
            error: 'Your password reset verification has expired. Please request a new code.',
            code: 'EXPIRED_TOKEN',
          },
          { status: 400 },
        )
      }

      const newPasswordHash = await hashPassword(password)

      if (challenge.accountType === 'admin') {
        const updateRes = await AdminUser.updateOne(
          { _id: challenge.userId },
          { $set: { passwordHash: newPasswordHash } },
        ).maxTimeMS(6_000)
        if (updateRes.matchedCount !== 1) {
          return INVALID_TOKEN_RESPONSE
        }
        try {
          const adminSession = await getAdminSession()
          adminSession.destroy()
        } catch {
          // non-fatal
        }
      } else {
        const updateRes = await User.updateOne(
          { _id: challenge.userId },
          {
            $set: {
              passwordHash: newPasswordHash,
              passwordResetTokenHash: null,
              passwordResetExpiresAt: null,
            },
          },
        ).maxTimeMS(6_000)
        if (updateRes.matchedCount !== 1) {
          return INVALID_TOKEN_RESPONSE
        }
        await UserSession.updateMany(
          { userId: challenge.userId, revokedAt: null },
          { $set: { revokedAt: now } }
        ).catch(() => null)
        await revokeAllUserAuthSessions(String(challenge.userId), 'password_reset').catch(() => 0)
      }

      // Consume the verified token ONLY AFTER the password hash committed to MongoDB
      await AuthOtpChallenge.updateOne(
        { _id: challenge._id, verifiedTokenHash },
        {
          $set: {
            verifiedTokenHash: null,
            verifiedTokenExpiresAt: null,
          },
        },
      ).maxTimeMS(6_000)

      try {
        const session = await getSession()
        session.destroy()
      } catch {
        // non-fatal
      }

      logger.info('[reset-password] Password updated via OTP flow', {
        accountId: challenge.userId,
        accountType: challenge.accountType,
      })

      return NextResponse.json({
        success: true,
        message: 'Your password has been reset. Please sign in with your new password.',
      })
    }

    // Legacy link-token fallback
    const tokenHash = hashToken(rawLegacyToken!)
    if (!tokenHash) return INVALID_TOKEN_RESPONSE

    const rateResult = checkPasswordResetAttemptLimit(tokenHash)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many attempts. Please request a new reset link.', code: 'RATE_LIMITED' },
        { status: 429 }
      )
    }

    const user = await User.findOne({ passwordResetTokenHash: tokenHash })
      .select('_id passwordResetExpiresAt')
      .maxTimeMS(6_000)
    if (!user || !user.passwordResetExpiresAt || now > user.passwordResetExpiresAt) {
      if (user) {
        await User.updateOne(
          { _id: user._id },
          { $set: { passwordResetTokenHash: null, passwordResetExpiresAt: null } }
        )
      }
      return INVALID_TOKEN_RESPONSE
    }

    const newPasswordHash = await hashPassword(password)
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordHash: newPasswordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
        },
      }
    )

    await UserSession.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: now } }
    ).catch(() => null)
    await revokeAllUserAuthSessions(String(user._id), 'password_reset').catch(() => 0)

    try {
      const session = await getSession()
      session.destroy()
    } catch {
      // non-fatal
    }

    return NextResponse.json({
      success: true,
      message: 'Your password has been reset. Please sign in with your new password.',
    })
  } catch (err) {
    const dbUnavailable = isDatabaseUnavailableError(err)
    if (dbUnavailable) {
      await Promise.resolve(invalidateDBCache()).catch(() => {})
    }
    logger.error('[reset-password]', {
      errorMessage: err instanceof Error ? err.message : String(err),
      category: dbUnavailable ? 'database_unavailable' : 'internal_error',
    })
    if (dbUnavailable) {
      return NextResponse.json(
        {
          success: false,
          error: 'Database connection timed out or is unavailable. Your verification is still valid—please try again.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        },
        { status: 503 }
      )
    }
    return NextResponse.json(
      { success: false, error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
