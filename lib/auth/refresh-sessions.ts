import crypto from 'crypto'
import type { NextRequest, NextResponse } from 'next/server'
import AuthSession, { type AuthPlatform, type IAuthSession } from '@/models/AuthSession'
import { parseUserAgent } from '@/lib/useragent'
import { shouldUseSecureCookie } from '@/lib/session'

export const REFRESH_COOKIE_NAME = 'lifeflow_refresh'

/** Sliding refresh lifetime when "Keep me signed in" is enabled (30 days). */
export const PERSISTENT_SLIDING_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Hard absolute lifetime when "Keep me signed in" is enabled (90 days). */
export const PERSISTENT_ABSOLUTE_TTL_MS = 90 * 24 * 60 * 60 * 1000
/** Standard (non-persistent) session lifetime (24 hours). */
export const STANDARD_SESSION_TTL_MS = 24 * 60 * 60 * 1000
/** Grace window for concurrent refresh requests presenting the just-rotated token. */
export const CONCURRENT_ROTATION_GRACE_MS = 15 * 1000

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url')
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex')
}

export function detectClientPlatform(headers?: Pick<Headers, 'get'>): AuthPlatform {
  const clientHeader = (headers?.get('x-lifeflow-client') ?? '').trim().toLowerCase()
  const desktopHeader = (headers?.get('x-desktop-client') ?? '').trim().toLowerCase()
  const ua = (headers?.get('user-agent') ?? '').toLowerCase()

  if (clientHeader === 'desktop' || desktopHeader === '1' || desktopHeader === 'true' || ua.includes('electron')) {
    return 'desktop'
  }
  if (clientHeader === 'mobile' || clientHeader === 'android' || ua.includes('okhttp') || ua.includes('lifeflow-android')) {
    return 'android'
  }
  return 'web'
}

export function buildDeviceInfo(headers?: Pick<Headers, 'get'>): {
  platform: AuthPlatform
  deviceName: string
  browser: string
  os: string
  userAgent: string | null
} {
  const platform = detectClientPlatform(headers)
  const rawUa = headers?.get('user-agent') ?? null
  const parsed = parseUserAgent(rawUa)
  const customDeviceName = headers?.get('x-device-name')?.trim()

  const os = (() => {
    const ua = (rawUa ?? '').toLowerCase()
    if (ua.includes('windows')) return 'Windows'
    if (ua.includes('android')) return 'Android'
    if (ua.includes('mac os') || ua.includes('macintosh')) return 'macOS'
    if (ua.includes('iphone') || ua.includes('ipad')) return 'iOS'
    if (ua.includes('linux')) return 'Linux'
    return platform === 'desktop' ? 'Windows' : platform === 'android' ? 'Android' : 'Unknown'
  })()

  const deviceName = customDeviceName
    ? customDeviceName.slice(0, 120)
    : platform === 'desktop'
      ? `LifeFlow Desktop (${os})`
      : platform === 'android'
        ? `LifeFlow Android`
        : `${parsed.browser || 'Browser'} on ${os}`

  return {
    platform,
    deviceName,
    browser: parsed.browser || 'Unknown',
    os,
    userAgent: rawUa ? rawUa.slice(0, 512) : null,
  }
}

export interface CreateAuthSessionInput {
  userId: string
  publicId?: string | null
  persistent: boolean
  familyId?: string
  reqHeaders?: Pick<Headers, 'get'>
  ipAddress?: string | null
}

export async function createAuthSession(input: CreateAuthSessionInput): Promise<{
  authSession: IAuthSession
  refreshToken: string
  familyId: string
}> {
  const now = new Date()
  const refreshToken = generateRefreshToken()
  const refreshTokenHash = hashRefreshToken(refreshToken)
  const familyId = input.familyId || crypto.randomUUID()

  const slidingMs = input.persistent ? PERSISTENT_SLIDING_TTL_MS : STANDARD_SESSION_TTL_MS
  const absoluteMs = input.persistent ? PERSISTENT_ABSOLUTE_TTL_MS : STANDARD_SESSION_TTL_MS

  const expiresAt = new Date(now.getTime() + slidingMs)
  const absoluteExpiresAt = new Date(now.getTime() + absoluteMs)
  const info = buildDeviceInfo(input.reqHeaders)

  const authSession = await AuthSession.create({
    userId: input.userId,
    publicId: input.publicId ?? null,
    familyId,
    refreshTokenHash,
    previousRefreshTokenHash: null,
    rotatedAt: null,
    persistent: Boolean(input.persistent),
    platform: info.platform,
    deviceName: info.deviceName,
    browser: info.browser,
    os: info.os,
    ipAddress: input.ipAddress ?? null,
    userAgent: info.userAgent,
    lastActiveAt: now,
    expiresAt,
    absoluteExpiresAt,
    revokedAt: null,
    revokeReason: null,
  })

  return { authSession, refreshToken, familyId }
}

export type RotateAuthSessionResult =
  | {
      ok: true
      authSession: IAuthSession
      refreshToken: string | null
      concurrentGrace: boolean
    }
  | {
      ok: false
      reason: 'invalid' | 'expired' | 'revoked' | 'reuse_detected'
      userId?: string
      familyId?: string
    }

export async function rotateAuthSession(
  rawRefreshToken: string,
  reqHeaders?: Pick<Headers, 'get'>,
  ipAddress?: string | null,
): Promise<RotateAuthSessionResult> {
  if (!rawRefreshToken || typeof rawRefreshToken !== 'string' || rawRefreshToken.length < 24) {
    return { ok: false, reason: 'invalid' }
  }

  const presentedHash = hashRefreshToken(rawRefreshToken)
  const now = new Date()

  // 1. Check current active token hash
  const existing = await AuthSession.findOne({ refreshTokenHash: presentedHash })
  if (existing) {
    if (existing.revokedAt) {
      return {
        ok: false,
        reason: 'revoked',
        userId: existing.userId,
        familyId: existing.familyId,
      }
    }
    if (now > existing.expiresAt || now > existing.absoluteExpiresAt) {
      await AuthSession.updateOne(
        { _id: existing._id, revokedAt: null },
        { $set: { revokedAt: now, revokeReason: 'expired' } },
      )
      return {
        ok: false,
        reason: 'expired',
        userId: existing.userId,
        familyId: existing.familyId,
      }
    }

    const nextRefreshToken = generateRefreshToken()
    const nextRefreshTokenHash = hashRefreshToken(nextRefreshToken)
    const slidingMs = existing.persistent ? PERSISTENT_SLIDING_TTL_MS : STANDARD_SESSION_TTL_MS
    const candidateExpires = new Date(now.getTime() + slidingMs)
    const nextExpiresAt =
      candidateExpires > existing.absoluteExpiresAt ? existing.absoluteExpiresAt : candidateExpires

    const info = buildDeviceInfo(reqHeaders)
    const rotated = await AuthSession.findOneAndUpdate(
      {
        _id: existing._id,
        refreshTokenHash: presentedHash,
        revokedAt: null,
      },
      {
        $set: {
          previousRefreshTokenHash: presentedHash,
          refreshTokenHash: nextRefreshTokenHash,
          rotatedAt: now,
          lastActiveAt: now,
          expiresAt: nextExpiresAt,
          ...(ipAddress ? { ipAddress } : {}),
          ...(info.userAgent ? { userAgent: info.userAgent } : {}),
        },
      },
      { new: true },
    )

    if (rotated) {
      return {
        ok: true,
        authSession: rotated,
        refreshToken: nextRefreshToken,
        concurrentGrace: false,
      }
    }

    // Atomic update lost a race to a concurrent request — fall through to grace check
  }

  // 2. Check previous token hash (either concurrent race or token reuse attack)
  const previousMatch = await AuthSession.findOne({ previousRefreshTokenHash: presentedHash })
  if (!previousMatch) {
    return { ok: false, reason: 'invalid' }
  }

  if (previousMatch.revokedAt) {
    return {
      ok: false,
      reason: 'revoked',
      userId: previousMatch.userId,
      familyId: previousMatch.familyId,
    }
  }

  if (now > previousMatch.expiresAt || now > previousMatch.absoluteExpiresAt) {
    await AuthSession.updateOne(
      { _id: previousMatch._id, revokedAt: null },
      { $set: { revokedAt: now, revokeReason: 'expired' } },
    )
    return {
      ok: false,
      reason: 'expired',
      userId: previousMatch.userId,
      familyId: previousMatch.familyId,
    }
  }

  const rotatedAtMs = previousMatch.rotatedAt ? previousMatch.rotatedAt.getTime() : 0
  if (rotatedAtMs > 0 && now.getTime() - rotatedAtMs <= CONCURRENT_ROTATION_GRACE_MS) {
    // Concurrent parallel refresh within grace window: allow without rotating again
    return {
      ok: true,
      authSession: previousMatch,
      refreshToken: null,
      concurrentGrace: true,
    }
  }

  // Outside grace window: refresh token reuse detected! Revoke entire session family.
  await AuthSession.updateMany(
    { familyId: previousMatch.familyId, revokedAt: null },
    { $set: { revokedAt: now, revokeReason: 'reuse_detected' } },
  )

  return {
    ok: false,
    reason: 'reuse_detected',
    userId: previousMatch.userId,
    familyId: previousMatch.familyId,
  }
}

export async function revokeAuthSessionByToken(
  rawRefreshToken: string,
  reason = 'logout',
): Promise<boolean> {
  if (!rawRefreshToken) return false
  const hash = hashRefreshToken(rawRefreshToken)
  const now = new Date()
  const result = await AuthSession.updateMany(
    {
      $or: [{ refreshTokenHash: hash }, { previousRefreshTokenHash: hash }],
      revokedAt: null,
    },
    { $set: { revokedAt: now, revokeReason: reason } },
  )
  return (result.modifiedCount ?? 0) > 0
}

export async function revokeAuthSessionByFamilyId(
  familyId: string,
  userId?: string,
  reason = 'logout',
): Promise<boolean> {
  if (!familyId) return false
  const filter: Record<string, unknown> = { familyId, revokedAt: null }
  if (userId) filter.userId = userId
  const result = await AuthSession.updateMany(filter, {
    $set: { revokedAt: new Date(), revokeReason: reason },
  })
  return (result.modifiedCount ?? 0) > 0
}

export async function revokeAuthSessionById(
  sessionRecordId: string,
  userId: string,
  reason = 'user_revoked',
): Promise<IAuthSession | null> {
  return AuthSession.findOneAndUpdate(
    { _id: sessionRecordId, userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: reason } },
    { new: true },
  )
}

export async function revokeAllUserAuthSessions(
  userId: string,
  reason = 'logout_all',
  exceptFamilyId?: string,
): Promise<number> {
  const filter: Record<string, unknown> = { userId, revokedAt: null }
  if (exceptFamilyId) {
    filter.familyId = { $ne: exceptFamilyId }
  }
  const result = await AuthSession.updateMany(filter, {
    $set: { revokedAt: new Date(), revokeReason: reason },
  })
  return result.modifiedCount ?? 0
}

export function extractRefreshTokenFromRequest(
  req: NextRequest,
  bodyToken?: unknown,
): string | null {
  if (typeof bodyToken === 'string' && bodyToken.trim().length > 0) {
    return bodyToken.trim()
  }
  const headerToken = req.headers.get('x-refresh-token')?.trim()
  if (headerToken) return headerToken
  const cookieToken = req.cookies.get(REFRESH_COOKIE_NAME)?.value?.trim()
  return cookieToken || null
}

export function setRefreshCookie(
  res: NextResponse,
  refreshToken: string,
  persistent: boolean,
  expiresAt: Date,
  reqHeaders?: Pick<Headers, 'get'>,
): void {
  const secure = shouldUseSecureCookie(reqHeaders)
  const maxAgeSeconds = Math.max(60, Math.floor((expiresAt.getTime() - Date.now()) / 1000))
  res.cookies.set(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...(persistent ? { maxAge: maxAgeSeconds, expires: expiresAt } : {}),
  })
}

export function clearRefreshCookie(
  res: NextResponse,
  reqHeaders?: Pick<Headers, 'get'>,
): void {
  const secure = shouldUseSecureCookie(reqHeaders)
  res.cookies.set(REFRESH_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  })
}
