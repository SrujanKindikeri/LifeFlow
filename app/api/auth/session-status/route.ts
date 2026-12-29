import { NextRequest, NextResponse } from 'next/server'
import {
  getSession,
  getIdleTimeoutMs,
  getAbsoluteTimeoutMs,
  getActivityUpdateThresholdMs,
  isIdleExpired,
  isAbsolutelyExpired,
  isMobileClientRequest,
  normalizeSessionTimestampMs,
  sealSessionData,
  updateSessionActivity,
  type SessionData,
} from '@/lib/session'

export const dynamic = 'force-dynamic'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
}

function buildSessionStatusPayload(
  session: Partial<SessionData>,
  now = Date.now(),
) {
  const rememberMe = Boolean(session.rememberMe)
  const idleTimeout = getIdleTimeoutMs(rememberMe)
  const absoluteTimeout = getAbsoluteTimeoutMs(rememberMe)

  if (!session.isLoggedIn || !session.userId) {
    return {
      active: false as const,
      reason: 'unauthenticated' as const,
      serverNow: now,
    }
  }

  if (isAbsolutelyExpired(session.loginAt, absoluteTimeout, now)) {
    return {
      active: false as const,
      reason: 'absolute_expired' as const,
      serverNow: now,
    }
  }

  if (isIdleExpired(session.lastActiveAt, idleTimeout, now)) {
    return {
      active: false as const,
      reason: 'idle_expired' as const,
      serverNow: now,
    }
  }

  let msUntilIdleExpiry: number | null = null
  const normalizedLastActive = normalizeSessionTimestampMs(session.lastActiveAt)
  if (idleTimeout > 0) {
    msUntilIdleExpiry = normalizedLastActive
      ? Math.max(0, idleTimeout - (now - normalizedLastActive))
      : idleTimeout
  }

  let msUntilAbsoluteExpiry: number | null = null
  const normalizedLoginAt = normalizeSessionTimestampMs(session.loginAt)
  if (absoluteTimeout > 0 && normalizedLoginAt) {
    msUntilAbsoluteExpiry = Math.max(0, absoluteTimeout - (now - normalizedLoginAt))
  }

  let msUntilExpiry: number | null = null
  if (msUntilIdleExpiry !== null && msUntilAbsoluteExpiry !== null) {
    msUntilExpiry = Math.min(msUntilIdleExpiry, msUntilAbsoluteExpiry)
  } else {
    msUntilExpiry = msUntilIdleExpiry ?? msUntilAbsoluteExpiry
  }

  return {
    active: true as const,
    rememberMe,
    serverNow: now,
    idleTimeoutMs: idleTimeout,
    absoluteTimeoutMs: absoluteTimeout,
    activityThresholdMs: getActivityUpdateThresholdMs(idleTimeout),
    msUntilIdleExpiry,
    msUntilAbsoluteExpiry,
    msUntilExpiry,
  }
}

/**
 * GET /api/auth/session-status
 *
 * Read-only check returning current session validity and remaining idle /
 * absolute lifetimes. Never extends lastActiveAt so passive polling cannot
 * keep an idle session alive.
 */
export async function GET() {
  const session = await getSession()
  const payload = buildSessionStatusPayload(session)
  return NextResponse.json(payload, { headers: NO_STORE_HEADERS })
}

/**
 * POST /api/auth/session-status
 *
 * Called by client activity monitors (throttled) when a genuine user
 * interaction occurs anywhere in /app/*. Validates that the session has not
 * already expired (no resurrection after idle/absolute expiry), then refreshes
 * `lastActiveAt` in the session cookie if past the server threshold.
 */
export async function POST(req: NextRequest) {
  const session = await getSession()
  const statusBefore = buildSessionStatusPayload(session)

  if (!statusBefore.active) {
    return NextResponse.json(statusBefore, { headers: NO_STORE_HEADERS })
  }

  let userActive = false
  try {
    const body = await req.json()
    userActive = body?.userActive === true
  } catch {
    userActive = false
  }

  let updated = false
  if (userActive) {
    updated = await updateSessionActivity(session, { requestHeaders: req.headers })
  }

  const payload = buildSessionStatusPayload(session)
  if (payload.active && isMobileClientRequest(req.headers) && (updated || userActive)) {
    const refreshedToken = await sealSessionData(session, req.headers)
    return NextResponse.json({ ...payload, sessionToken: refreshedToken }, { headers: NO_STORE_HEADERS })
  }
  return NextResponse.json(payload, { headers: NO_STORE_HEADERS })
}
