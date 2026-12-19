import { NextRequest, NextResponse } from 'next/server'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import User from '@/models/User'
import {
  getSession,
  initializeAuthenticatedSession,
  isMobileClientRequest,
  saveSessionWithPolicy,
  sealSessionData,
} from '@/lib/session'
import {
  clearRefreshCookie,
  detectClientPlatform,
  extractRefreshTokenFromRequest,
  revokeAuthSessionByFamilyId,
  rotateAuthSession,
  setRefreshCookie,
} from '@/lib/auth/refresh-sessions'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { parseUserAgent } from '@/lib/useragent'
import { recordSecurityEvent } from '@/models/SecurityEvent'
import logger from '@/lib/logger'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    const rawToken = extractRefreshTokenFromRequest(req, body?.refreshToken)

    if (!rawToken) {
      return NextResponse.json(
        { error: 'Refresh token missing', code: 'REFRESH_MISSING' },
        { status: 401 },
      )
    }

    await connectDB({ verifySocket: true })
    const ipResult = resolveClientIp(req)
    const ipAddress = isValidIp(ipResult.ip) ? ipResult.ip : null
    const parsedUa = parseUserAgent(req.headers.get('user-agent'))

    const result = await rotateAuthSession(rawToken, req.headers, ipAddress)

    if (!result.ok) {
      if (result.reason === 'reuse_detected' && result.userId) {
        void recordSecurityEvent({
          userId: result.userId,
          eventType: 'login_failure',
          outcome: 'failure',
          ip: ipAddress,
          ipSource: ipResult.source,
          deviceCategory: parsedUa.deviceCategory,
          browser: parsedUa.browser,
          metadata: {
            reason: 'refresh_token_reuse_detected',
            familyId: result.familyId ?? null,
          },
        })
      }

      try {
        const session = await getSession()
        session.destroy()
      } catch {
        // non-fatal
      }

      const res = NextResponse.json(
        {
          error: 'Session expired. Please sign in again.',
          code: 'REFRESH_INVALID',
          reason: result.reason,
        },
        { status: 401 },
      )
      clearRefreshCookie(res, req.headers)
      return res
    }

    const { authSession, refreshToken: nextRefreshToken } = result
    const user = await User.findById(authSession.userId)
      .select('name email publicId accountStatus emailVerified')
      .lean<{
        _id: unknown
        name: string
        email: string
        publicId?: string
        accountStatus?: string
        emailVerified?: boolean
      } | null>()

    if (!user || (user.accountStatus ?? 'active') !== 'active' || user.emailVerified === false) {
      await revokeAuthSessionByFamilyId(authSession.familyId, authSession.userId, 'account_invalid')
      const res = NextResponse.json(
        { error: 'Account unavailable. Please sign in again.', code: 'ACCOUNT_UNAVAILABLE' },
        { status: 401 },
      )
      clearRefreshCookie(res, req.headers)
      return res
    }

    const session = await getSession()
    initializeAuthenticatedSession(session, {
      userId: String(user._id),
      name: user.name,
      email: user.email,
      emailVerified: true,
      rememberMe: authSession.persistent,
      authFamilyId: authSession.familyId,
    })
    await saveSessionWithPolicy(session, req.headers)

    const clientPlatform = detectClientPlatform(req.headers)
    const isNativeClient = isMobileClientRequest(req.headers) || clientPlatform === 'desktop'
    const sessionToken = isMobileClientRequest(req.headers)
      ? await sealSessionData(session, req.headers)
      : undefined

    const res = NextResponse.json({
      ok: true,
      persistent: authSession.persistent,
      expiresAt: authSession.expiresAt.toISOString(),
      absoluteExpiresAt: authSession.absoluteExpiresAt.toISOString(),
      sessionId: String(authSession._id),
      user: { name: user.name, email: user.email },
      ...(sessionToken ? { sessionToken } : {}),
      ...(isNativeClient && nextRefreshToken ? { refreshToken: nextRefreshToken } : {}),
    })

    if (nextRefreshToken) {
      setRefreshCookie(res, nextRefreshToken, authSession.persistent, authSession.expiresAt, req.headers)
    }

    return res
  } catch (error) {
    const dbUnavailable = isDatabaseUnavailableError(error)
    if (dbUnavailable) {
      await Promise.resolve(invalidateDBCache()).catch(() => {})
    }
    logger.error('[auth/refresh]', {
      errorMessage: error instanceof Error ? error.message : String(error),
      category: dbUnavailable ? 'database_unavailable' : 'internal_error',
    })
    if (dbUnavailable) {
      return NextResponse.json(
        {
          error: 'Database connection is temporarily unavailable. Please try again.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        },
        { status: 503 },
      )
    }
    return NextResponse.json(
      { error: 'Unable to refresh session' },
      { status: 500 },
    )
  }
}
