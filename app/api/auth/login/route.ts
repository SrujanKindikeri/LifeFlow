import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { dummyPasswordCompare, verifyPasswordHash } from '@/lib/auth/password'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import {
  getSession,
  initializeAuthenticatedSession,
  isMobileClientRequest,
  saveSessionWithPolicy,
  sealSessionData,
  setPendingTwoFactorSession,
} from '@/lib/session'
import {
  createAuthSession,
  detectClientPlatform,
  setRefreshCookie,
} from '@/lib/auth/refresh-sessions'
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
import { writeAuditLog } from '@/lib/admin-auth'

async function issueMandatoryLoginOtpChallenge(params: {
  userId: string
  accountType: 'user' | 'admin'
  name: string
  email: string
  rememberMe?: boolean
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
    rememberMe: Boolean(params.rememberMe),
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
  const requestId = randomUUID()
  const startedAt = Date.now()
  logger.info('[login:trace]', { requestId, stage: '1_request_received' })
  const ip = getClientIp(req)
  const _ipResult = resolveClientIp(req)
  const _securityIp = isValidIp(_ipResult.ip) ? _ipResult.ip : null
  const _securityIpSource = _ipResult.source
  const _rawUa = req.headers.get('user-agent')
  const _parsedUa = parseUserAgent(_rawUa)

  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      logger.info('[login:trace]', {
        requestId,
        stage: '1b_body_parse_failed',
        reason: 'invalid_json',
      })
      return NextResponse.json(
        { error: 'Invalid request body', code: 'BAD_REQUEST' },
        { status: 400 }
      )
    }

    const bodyObj = body as Record<string, unknown>
    const rawIdentifier = typeof bodyObj?.email === 'string' ? bodyObj.email.trim() : ''
    const isStaffLoginId = /^LF-[A-Z0-9-]+$/i.test(rawIdentifier)

    let normalizedEmail = ''
    let password = ''

    if (isStaffLoginId) {
      if (typeof bodyObj?.password !== 'string' || (bodyObj.password as string).length < 1) {
        return NextResponse.json({ error: 'Password is required' }, { status: 400 })
      }
      normalizedEmail = rawIdentifier.toLowerCase()
      password = bodyObj.password as string
    } else {
      const parsed = loginSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0].message },
          { status: 400 }
        )
      }
      normalizedEmail = parsed.data.email.toLowerCase()
      password = parsed.data.password
    }
    const rememberMe = Boolean(bodyObj?.rememberMe === true)
    const emailDomain = normalizedEmail.includes('@')
      ? normalizedEmail.split('@')[1]
      : 'staff_id'
    logger.info('[login:trace]', {
      requestId,
      stage: '2_email_normalized',
      isStaffLoginId,
      emailDomain,
      rememberMe,
    })

    // ── Rate limiting by IP and account ──────────────────────────────────────
    const rateResult = checkLoginLimit(ip, normalizedEmail)
    if (!rateResult.allowed) {
      logger.info('[login:trace]', {
        requestId,
        stage: '10_response_generated',
        status: 429,
        reason: 'rate_limited',
        durationMs: Date.now() - startedAt,
      })
      return NextResponse.json(
        { error: 'Too many login attempts. Please try again later.' },
        { status: 429 }
      )
    }

    await connectDB({ verifySocket: true })
    logger.info('[login:trace]', {
      requestId,
      stage: '3_db_connected',
      durationMs: Date.now() - startedAt,
    })

    // ── Admin & Staff credential check (mandatory Gmail OTP before admin session) ──
    try {
      const AdminUser = (await import('@/models/AdminUser')).default
      const adminQuery = isStaffLoginId
        ? { loginId: rawIdentifier.toUpperCase() }
        : { email: normalizedEmail }
      const adminCandidate = await AdminUser.findOne(adminQuery)
        .select('+passwordHash')
        .maxTimeMS(6_000)
        .lean<{
          _id: unknown
          name: string
          email: string
          loginId?: string
          passwordHash?: string
          role: string
          status?: string
          isActive: boolean
        } | null>()

      if (adminCandidate) {
        const actorSnap = {
          adminId: String(adminCandidate._id),
          name: adminCandidate.name,
          email: adminCandidate.email,
          role: adminCandidate.role,
        }

        if (adminCandidate.status === 'pending_activation') {
          await writeAuditLog({
            actor: actorSnap,
            action: 'admin_login_failed',
            module: 'auth',
            ipAddress: _securityIp,
            result: 'failure',
            metadata: { reason: 'pending_activation' },
          })
          return NextResponse.json(
            {
              error: 'Your staff account is pending activation. Please complete setup using your activation email.',
              code: 'ACCOUNT_PENDING_ACTIVATION',
            },
            { status: 403 }
          )
        }

        if (!adminCandidate.isActive || (adminCandidate.status && adminCandidate.status !== 'active')) {
          await writeAuditLog({
            actor: actorSnap,
            action: 'admin_login_failed',
            module: 'auth',
            ipAddress: _securityIp,
            result: 'failure',
            metadata: { reason: `account_${adminCandidate.status ?? 'inactive'}` },
          })
          return NextResponse.json(
            {
              error: 'Your staff account has been suspended or revoked. Please contact Super Admin.',
              code: 'ACCOUNT_SUSPENDED',
            },
            { status: 403 }
          )
        }

        const adminValid = Boolean(adminCandidate.passwordHash) && (await verifyPasswordHash(password, adminCandidate.passwordHash!))
        if (!adminValid) {
          void AdminUser.findByIdAndUpdate(adminCandidate._id, { lastFailedLoginAt: new Date() }).exec()
          await writeAuditLog({
            actor: actorSnap,
            action: 'admin_login_failed',
            module: 'auth',
            ipAddress: _securityIp,
            result: 'failure',
            metadata: { reason: 'bad_password' },
          })
          return NextResponse.json(
            { error: 'Invalid email or password' },
            { status: 401 }
          )
        }

        await writeAuditLog({
          actor: actorSnap,
          action: 'admin_otp_requested',
          module: 'auth',
          ipAddress: _securityIp,
          result: 'success',
          metadata: { role: adminCandidate.role },
        })

        return await issueMandatoryLoginOtpChallenge({
          userId: String(adminCandidate._id),
          accountType: 'admin',
          name: adminCandidate.name,
          email: adminCandidate.email,
          rememberMe,
          req,
        })
      }
      if (isStaffLoginId) {
        return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 })
      }
    } catch (adminErr) {
      if (isDatabaseUnavailableError(adminErr)) {
        throw adminErr
      }
      logger.warn('[login] Admin check skipped', {
        errorMessage: adminErr instanceof Error ? adminErr.message : String(adminErr),
      })
    }

    // ── User lookup & password check ─────────────────────────────────────────
    const user = await User.findOne({ email: normalizedEmail })
      .select('publicId name email passwordHash accountStatus deletedAt scheduledPermanentDeletionAt suspendedAt emailVerified emailOtpEnabled twoFactorEnabled')
      .maxTimeMS(6_000)
      .lean<{
        _id: { toString(): string }
        publicId: string
        name: string
        email: string
        passwordHash: string
        accountStatus?: string
        deletedAt?: Date | null
        scheduledPermanentDeletionAt?: Date | null
        suspendedAt?: Date | null
        emailVerified?: boolean
        emailOtpEnabled?: boolean
        twoFactorEnabled?: boolean
      } | null>()
    logger.info('[login:trace]', {
      requestId,
      stage: '4_user_lookup_completed',
      durationMs: Date.now() - startedAt,
    })
    if (!user) {
      logger.info('[login:trace]', {
        requestId,
        stage: '5_user_record_presence',
        found: false,
      })
      await dummyPasswordCompare(password)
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
      logger.info('[login:trace]', {
        requestId,
        stage: '10_response_generated',
        status: 401,
        reason: 'account_not_found',
        durationMs: Date.now() - startedAt,
      })
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      )
    }

    logger.info('[login:trace]', {
      requestId,
      stage: '5_user_record_presence',
      found: true,
      hasPasswordHash: typeof user.passwordHash === 'string' && user.passwordHash.length > 0,
      hashPrefix: typeof user.passwordHash === 'string' ? user.passwordHash.slice(0, 4) : 'none',
    })
    logger.info('[login:trace]', {
      requestId,
      stage: '7_password_verification_started',
    })
    const isValid = await verifyPasswordHash(password, user.passwordHash)
    logger.info('[login:trace]', {
      requestId,
      stage: '8_password_verification_result',
      matched: isValid,
    })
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
      logger.info('[login:trace]', {
        requestId,
        stage: '10_response_generated',
        status: 401,
        reason: 'bad_password',
        durationMs: Date.now() - startedAt,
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
      logger.info('[login:trace]', {
        requestId,
        stage: '6_account_status_validated',
        passed: false,
        reason: 'email_not_verified',
      })
      logger.info('[login:trace]', {
        requestId,
        stage: '10_response_generated',
        status: 403,
        reason: 'email_not_verified',
        durationMs: Date.now() - startedAt,
      })
      return NextResponse.json(
        {
          error: 'Please verify your email before logging in.',
          code: 'EMAIL_NOT_VERIFIED',
        },
        { status: 403 }
      )
    }

    logger.info('[login:trace]', {
      requestId,
      stage: '6_account_status_validated',
      passed: true,
      accountStatus: user.accountStatus ?? 'active',
      emailVerified: Boolean(user.emailVerified),
    })

    // ── Optional Email OTP for normal users ──────────────────────────────────
    if (user.emailOtpEnabled || user.twoFactorEnabled) {
      return await issueMandatoryLoginOtpChallenge({
        userId: user._id.toString(),
        accountType: 'user',
        name: user.name,
        email: user.email,
        rememberMe,
        req,
      })
    }

    logger.info('[login:trace]', {
      requestId,
      stage: '9a_session_creation_started',
    })
    const { authSession, refreshToken, familyId } = await createAuthSession({
      userId: user._id.toString(),
      publicId: user.publicId,
      persistent: rememberMe,
      reqHeaders: req.headers,
      ipAddress: _securityIp,
    })

    const session = await getSession()
    initializeAuthenticatedSession(session, {
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      emailVerified: true,
      rememberMe,
      authFamilyId: familyId,
    })
    await saveSessionWithPolicy(session, req.headers)
    logger.info('[login:trace]', {
      requestId,
      stage: '9_session_creation_completed',
      persistent: rememberMe,
    })

    void recordSecurityEvent({
      userId: user._id.toString(),
      publicId: user.publicId,
      eventType: 'login_success',
      outcome: 'success',
      ip: _securityIp,
      ipSource: _securityIpSource,
      deviceCategory: _parsedUa.deviceCategory,
      browser: _parsedUa.browser,
      metadata: { method: 'password', persistent: rememberMe },
    })

    const clientPlatform = detectClientPlatform(req.headers)
    const isNativeClient = isMobileClientRequest(req.headers) || clientPlatform === 'desktop'
    const sessionToken = isMobileClientRequest(req.headers)
      ? await sealSessionData(session, req.headers)
      : undefined

    const res = NextResponse.json({
      twoFactorRequired: false,
      redirectTo: '/app/dashboard',
      user: { name: user.name, email: user.email },
      persistent: rememberMe,
      sessionId: String(authSession._id),
      ...(sessionToken ? { sessionToken } : {}),
      ...(isNativeClient ? { refreshToken } : {}),
    })
    setRefreshCookie(res, refreshToken, rememberMe, authSession.expiresAt, req.headers)
    logger.info('[login:trace]', {
      requestId,
      stage: '10_response_generated',
      status: 200,
      durationMs: Date.now() - startedAt,
    })
    return res
  } catch (error) {
    const dbUnavailable = isDatabaseUnavailableError(error)
    if (dbUnavailable) {
      await Promise.resolve(invalidateDBCache()).catch(() => {})
    }
    logger.error('[login]', {
      requestId,
      errorMessage: error instanceof Error ? error.message : String(error),
      category: dbUnavailable ? 'database_unavailable' : 'internal_error',
    })
    if (dbUnavailable) {
      logger.info('[login:trace]', {
        requestId,
        stage: '10_response_generated',
        status: 503,
        reason: 'database_unavailable',
        durationMs: Date.now() - startedAt,
      })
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
