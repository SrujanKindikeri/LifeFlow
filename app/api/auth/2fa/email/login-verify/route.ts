import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import {
  getSession,
  initializeAuthenticatedSession,
  isMobileClientRequest,
  saveSessionWithPolicy,
  sealSessionData,
} from '@/lib/session'
import {
  createAuthSession,
  detectClientPlatform,
  setRefreshCookie,
} from '@/lib/auth/refresh-sessions'
import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { hashSubmittedOtp, EMAIL_OTP_VALID_MINUTES } from '@/lib/auth/otp'
import { checkEmailOtpVerifyLimit, getClientIp } from '@/lib/auth/rate-limit'
import { getAdminSession, saveAdminSessionWithPolicy, sealAdminSessionData, writeAuditLog } from '@/lib/admin-auth'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { parseUserAgent } from '@/lib/useragent'
import { recordSecurityEvent } from '@/models/SecurityEvent'
import logger from '@/lib/logger'

const TWO_FA_PENDING_TTL_MS = EMAIL_OTP_VALID_MINUTES * 60 * 1000

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)
  const _ipResult = resolveClientIp(req)
  const _securityIp = isValidIp(_ipResult.ip) ? _ipResult.ip : null
  const _securityIpSource = _ipResult.source
  const _parsedUa = parseUserAgent(req.headers.get('user-agent'))

  try {
    const session = await getSession()
    if (!session.twoFactorPending || !session.pendingUserId || !session.twoFactorPendingAt) {
      return NextResponse.json(
        { error: 'No pending login session. Please log in again.' },
        { status: 401 }
      )
    }

    if (Date.now() - session.twoFactorPendingAt > TWO_FA_PENDING_TTL_MS) {
      session.twoFactorPending = false
      session.pendingUserId = undefined
      session.challengeId = undefined
      session.pendingAccountType = undefined
      session.twoFactorPendingAt = undefined
      await session.save()
      return NextResponse.json(
        { error: 'Authentication session expired. Please log in again.', code: 'OTP_EXPIRED' },
        { status: 401 }
      )
    }

    let body: { otp?: string; challengeId?: string }
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const rawOtp = body.otp
    if (!rawOtp || typeof rawOtp !== 'string' || !/^\d{6}$/.test(rawOtp.trim())) {
      return NextResponse.json(
        { error: 'Verification code must be exactly 6 digits.', code: 'OTP_INVALID' },
        { status: 400 }
      )
    }

    const submittedHash = hashSubmittedOtp(rawOtp)
    if (!submittedHash) {
      return NextResponse.json(
        { error: 'Verification code must be exactly 6 digits.', code: 'OTP_INVALID' },
        { status: 400 }
      )
    }

    const pendingUserId = session.pendingUserId
    const challengeId = session.challengeId || (typeof body.challengeId === 'string' ? body.challengeId : '')
    if (!challengeId) {
      return NextResponse.json(
        { error: 'No active login challenge. Please log in again.', code: 'OTP_NOT_FOUND' },
        { status: 400 }
      )
    }

    const rateResult = checkEmailOtpVerifyLimit(ip, pendingUserId)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { error: 'Too many attempts. Please try again later.' },
        { status: 429 }
      )
    }

    await connectDB()
    const now = new Date()

    const existing = await AuthOtpChallenge.findOne({
      challengeId,
      userId: pendingUserId,
      purpose: 'login',
    })

    if (!existing || existing.used) {
      return NextResponse.json(
        { error: 'Your verification code has expired or was already used. Please log in again.', code: 'OTP_NOT_FOUND' },
        { status: 400 }
      )
    }

    if (existing.expiresAt <= now) {
      await AuthOtpChallenge.updateOne({ _id: existing._id }, { $set: { used: true } })
      return NextResponse.json(
        { error: 'Your verification code has expired. Please request a new code.', code: 'OTP_EXPIRED' },
        { status: 400 }
      )
    }

    if (existing.attemptCount >= existing.maxAttempts) {
      await AuthOtpChallenge.updateOne({ _id: existing._id }, { $set: { used: true } })
      return NextResponse.json(
        { error: 'Too many incorrect attempts. Please log in again.', code: 'OTP_MAX_ATTEMPTS' },
        { status: 400 }
      )
    }

    // Atomic single-use OTP consumption
    const consumed = await AuthOtpChallenge.findOneAndUpdate(
      {
        challengeId,
        userId: pendingUserId,
        purpose: 'login',
        used: false,
        otpHash: submittedHash,
        expiresAt: { $gt: now },
        attemptCount: { $lt: existing.maxAttempts },
      },
      { $set: { used: true, consumedAt: now } },
      { new: true }
    )

    if (!consumed) {
      if (existing.accountType === 'admin') {
        const adm = await AdminUser.findById(existing.userId)
          .select('name email role')
          .lean<{ _id: unknown; name: string; email: string; role: string } | null>()
        if (adm) {
          await writeAuditLog({
            actor: { adminId: String(adm._id), name: adm.name, email: adm.email, role: adm.role },
            action: 'admin_otp_failed',
            module: 'auth',
            ipAddress: _securityIp,
            result: 'failure',
            metadata: { challengeId },
          })
        }
      }
      const incremented = await AuthOtpChallenge.findOneAndUpdate(
        {
          challengeId,
          userId: pendingUserId,
          purpose: 'login',
          used: false,
          expiresAt: { $gt: now },
          attemptCount: { $lt: existing.maxAttempts },
        },
        { $inc: { attemptCount: 1 } },
        { new: true }
      )

      if (!incremented) {
        return NextResponse.json(
          { error: 'Your verification code has expired or was already used. Please log in again.', code: 'OTP_NOT_FOUND' },
          { status: 400 }
        )
      }

      if (incremented.attemptCount >= incremented.maxAttempts) {
        await AuthOtpChallenge.updateOne({ _id: incremented._id }, { $set: { used: true } })
        return NextResponse.json(
          { error: 'Too many incorrect attempts. Please log in again.', code: 'OTP_MAX_ATTEMPTS' },
          { status: 400 }
        )
      }

      const attemptsLeft = Math.max(0, incremented.maxAttempts - incremented.attemptCount)
      return NextResponse.json(
        {
          error:
            attemptsLeft === 1
              ? 'Incorrect verification code. 1 attempt remaining.'
              : `Incorrect verification code. ${attemptsLeft} attempts remaining.`,
          code: 'OTP_INVALID',
          attemptsLeft,
        },
        { status: 400 }
      )
    }

    // ── Trusted DB role-based session issuance ───────────────────────────────
    if (consumed.accountType === 'admin') {
      const admin = await AdminUser.findById(consumed.userId)
        .select('-passwordHash')
        .lean<{
          _id: unknown
          name: string
          email: string
          role: string
          status?: string
          isActive: boolean
          sessionVersion?: number
        } | null>()

      if (!admin || !admin.isActive || (admin.status && admin.status !== 'active')) {
        session.destroy()
        return NextResponse.json({ error: 'Account unavailable.' }, { status: 401 })
      }

      const rememberMe = Boolean(session.pendingRememberMe)
      const adminSession = await getAdminSession()
      adminSession.adminId = String(admin._id)
      adminSession.adminName = admin.name
      adminSession.adminEmail = admin.email
      adminSession.adminRole = admin.role as never
      adminSession.isAdminLoggedIn = true
      adminSession.loginAt = Date.now()
      adminSession.lastActiveAt = Date.now()
      adminSession.sessionVersion = admin.sessionVersion ?? 1
      adminSession.rememberMe = rememberMe
      await saveAdminSessionWithPolicy(adminSession, req.headers)

      // Clear pending user session cookie
      session.destroy()

      void AdminUser.findByIdAndUpdate(admin._id, { lastLoginAt: new Date() }).exec()

      const actor = {
        adminId: String(admin._id),
        name: admin.name,
        email: admin.email,
        role: admin.role as never,
      }
      await writeAuditLog({
        actor,
        action: 'admin_otp_verified',
        module: 'auth',
        ipAddress: _securityIp,
        result: 'success',
        metadata: { challengeId },
      })
      await writeAuditLog({
        actor,
        action: 'admin_login',
        module: 'auth',
        ipAddress: _securityIp,
        result: 'success',
        metadata: {
          ip,
          via: isMobileClientRequest(req.headers) ? 'mobile_email_otp' : 'shared_login_email_otp',
        },
      })

      const adminSessionToken = isMobileClientRequest(req.headers)
        ? await sealAdminSessionData(adminSession)
        : undefined

      const redirectTo =
        admin.role === 'super_admin' ? '/admin/command-center' : '/admin/dashboard'

      logger.info('[login-verify] Admin authenticated via Email OTP', {
        adminId: String(admin._id),
        role: admin.role,
      })

      return NextResponse.json({
        message: 'Verified and signed in successfully',
        redirectTo,
        user: { name: admin.name, email: admin.email },
        ...(adminSessionToken
          ? {
              isAdminSession: true,
              adminSessionToken,
              admin: actor,
            }
          : {}),
      })
    }

    // Normal user
    const user = await User.findById(consumed.userId)
      .select('name email publicId emailVerified accountStatus')
      .lean<{ _id: unknown; name: string; email: string; publicId: string; emailVerified?: boolean; accountStatus?: string } | null>()

    if (!user || (user.accountStatus ?? 'active') !== 'active' || user.emailVerified === false) {
      session.destroy()
      return NextResponse.json({ error: 'Invalid session. Please log in again.' }, { status: 401 })
    }

    const rememberMe = Boolean(session.pendingRememberMe)

    const { authSession, refreshToken, familyId } = await createAuthSession({
      userId: String(user._id),
      publicId: user.publicId,
      persistent: rememberMe,
      reqHeaders: req.headers,
      ipAddress: _securityIp,
    })

    initializeAuthenticatedSession(session, {
      userId: String(user._id),
      name: user.name,
      email: user.email,
      emailVerified: true,
      rememberMe,
      authFamilyId: familyId,
    })
    await saveSessionWithPolicy(session, req.headers)

    void recordSecurityEvent({
      userId: String(user._id),
      publicId: user.publicId,
      eventType: 'login_success',
      outcome: 'success',
      ip: _securityIp,
      ipSource: _securityIpSource,
      deviceCategory: _parsedUa.deviceCategory,
      browser: _parsedUa.browser,
      metadata: { method: 'email_otp', persistent: rememberMe },
    })

    const clientPlatform = detectClientPlatform(req.headers)
    const isNativeClient = isMobileClientRequest(req.headers) || clientPlatform === 'desktop'
    const sessionToken = isMobileClientRequest(req.headers)
      ? await sealSessionData(session, req.headers)
      : undefined

    logger.info('[login-verify] User authenticated via Email OTP', {
      userId: String(user._id),
    })

    const res = NextResponse.json({
      message: 'Verified and signed in successfully',
      redirectTo: '/app/dashboard',
      user: { name: user.name, email: user.email },
      persistent: rememberMe,
      sessionId: String(authSession._id),
      ...(sessionToken ? { sessionToken } : {}),
      ...(isNativeClient ? { refreshToken } : {}),
    })
    setRefreshCookie(res, refreshToken, rememberMe, authSession.expiresAt, req.headers)
    return res
  } catch (error) {
    logger.error('[2FA login-verify]', {
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
