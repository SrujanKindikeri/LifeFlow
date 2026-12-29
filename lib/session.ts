import { cache } from 'react'
import { getIronSession, IronSession, SessionOptions, sealData, unsealData } from 'iron-session'
import { cookies, headers } from 'next/headers'
import { getServerEnv, getSessionSecret, serverEnv } from '@/lib/env'
import { connectDB } from '@/lib/db'
import logger from '@/lib/logger'

// ─── Absolute session lifetime ────────────────────────────────────────────────

/**
 * Hard maximum lifetime of a session measured from login time (loginAt).
 * No amount of activity can extend this deadline.
 * Reads SESSION_ABSOLUTE_TIMEOUT_HOURS at runtime; defaults to 24 hours.
 * A value of 0 disables the absolute check entirely (not recommended).
 */
export const REMEMBER_ME_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000
export const REMEMBER_ME_ABSOLUTE_TIMEOUT_MS = 30 * 24 * 60 * 60 * 1000
export const REMEMBER_ME_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export function getAbsoluteTimeoutMs(rememberMe = false): number {
  if (rememberMe) return REMEMBER_ME_ABSOLUTE_TIMEOUT_MS
  const hours = serverEnv.SESSION_ABSOLUTE_TIMEOUT_HOURS
  return hours > 0 ? hours * 60 * 60 * 1000 : 0
}

// ─── Inactivity timeout constants ─────────────────────────────────────────────

/**
 * How long a session may be idle before it is rejected by the server.
 * Reads SESSION_IDLE_TIMEOUT_MINUTES at runtime; defaults to 60 minutes.
 * A value of 0 disables the inactivity check entirely.
 */
export function getIdleTimeoutMs(rememberMe = false): number {
  if (rememberMe) return REMEMBER_ME_IDLE_TIMEOUT_MS
  const minutes = serverEnv.SESSION_IDLE_TIMEOUT_MINUTES
  return minutes > 0 ? minutes * 60 * 1000 : 0
}

// ─── Pure expiry-check helpers (injectable clock for tests) ──────────────────

/**
 * Check whether the session data represents an absolutely-expired session.
 *
 * This is a pure function extracted from requireAuth() so it can be unit-tested
 * without iron-session's cookie machinery or the Next.js request context.
 *
 * @param loginAt          - session.loginAt (ms timestamp or undefined)
 * @param absoluteTimeoutMs - result of getAbsoluteTimeoutMs()
 * @param now              - current time in ms (injectable for tests; defaults to Date.now())
 * @returns true if the session has exceeded the absolute lifetime
 */
/**
 * Normalize a session timestamp (seconds or milliseconds) into a valid
 * positive Unix millisecond timestamp, or `undefined` if missing/corrupted.
 */
export function normalizeSessionTimestampMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined
  }
  // Guard against Unix-seconds timestamps (< 1e12, i.e., before year 2001 in ms)
  return value < 1_000_000_000_000 ? Math.round(value * 1000) : value
}

export function isAbsolutelyExpired(
  loginAt:            number | undefined,
  absoluteTimeoutMs:  number,
  now = Date.now(),
): boolean {
  if (absoluteTimeoutMs <= 0) return false
  const normalized = normalizeSessionTimestampMs(loginAt)
  if (!normalized) return false
  return (now - normalized) > absoluteTimeoutMs
}

export function isIdleExpired(
  lastActiveAt:   number | undefined,
  idleTimeoutMs:  number,
  now = Date.now(),
): boolean {
  if (idleTimeoutMs <= 0) return false
  const normalized = normalizeSessionTimestampMs(lastActiveAt)
  if (!normalized) return false
  return (now - normalized) > idleTimeoutMs
}



// ─── Activity update throttle ────────────────────────────────────────────────

/**
 * Activity update throttle: only write a refreshed lastActiveAt cookie when the
 * previous value is older than this threshold. Scaling with the configured idle
 * timeout ensures short test/production timeouts still refresh reliably before
 * expiration while avoiding redundant Set-Cookie writes on every request.
 */
const DEFAULT_ACTIVITY_UPDATE_THRESHOLD_MS = 60 * 1000 // 1 minute

export function getActivityUpdateThresholdMs(idleTimeoutMs = getIdleTimeoutMs()): number {
  if (idleTimeoutMs <= 0) return 5 * 60 * 1000
  return Math.min(DEFAULT_ACTIVITY_UPDATE_THRESHOLD_MS, Math.max(5_000, Math.floor(idleTimeoutMs / 4)))
}

// ─── Session data shape ───────────────────────────────────────────────────────

export interface SessionData {
  userId: string
  name: string
  email: string
  isLoggedIn: boolean

  /**
   * Whether the user's email address has been verified.
   * Set to true at login time — only users who have verified their email
   * reach the session-creation code in the login route.
   * The proxy uses this to redirect unverified users to /verify-email
   * without hitting the database on every request.
   */
  emailVerified?: boolean

  /**
   * Set to true after password is verified but BEFORE the TOTP step is
   * completed.  Guards the /api/auth/verify-2fa endpoint.
   * Must be false (or absent) for a fully-authenticated session.
   */
  twoFactorPending?: boolean
  /**
   * Holds the userId during the 2FA challenge window so we know which
   * account to complete the login for.  Only valid when twoFactorPending=true.
   */
  pendingUserId?: string
  /** Unique challengeId for the active Email OTP login challenge. */
  challengeId?: string
  /** Account store for the active Email OTP login challenge ('user' | 'admin'). */
  pendingAccountType?: 'user' | 'admin'
  /**
   * Unix timestamp (ms) when the 2FA challenge was issued.
   * Allows us to expire the pending session after a short window.
   */
  twoFactorPendingAt?: number
  /** Server-side session tracking identifier (used for revocation & Bearer idle tracking). */
  sessionId?: string
  /** Server-side AuthSession familyId for refresh-token binding & revocation. */
  authFamilyId?: string
  /** Internal marker indicating the session was loaded from a Bearer token. */
  isBearer?: boolean
  /** True when user selected "Keep me signed in". */
  rememberMe?: boolean
  /** Preserved across 2FA step before full session issuance. */
  pendingRememberMe?: boolean

  /**
   * Unix timestamp (ms) of the last meaningful authenticated request.
   *
   * Set when a full session is established (login / 2FA completion) and
   * refreshed on every authenticated API request, subject to the
   * ACTIVITY_UPDATE_THRESHOLD_MS throttle to avoid unnecessary writes.
   *
   * The server uses this to enforce the SESSION_IDLE_TIMEOUT_MINUTES limit.
   * Background polling routes (e.g. /api/notifications) intentionally bypass
   * activity updates so they cannot keep an otherwise-idle session alive.
   */
  lastActiveAt?: number

  /**
   * Unix timestamp (ms) when the session was first established — i.e. the
   * moment the user successfully authenticated (password + any 2FA step).
   *
   * This value is set once at login time and is NEVER updated thereafter.
   * The server uses it to enforce the SESSION_ABSOLUTE_TIMEOUT_HOURS limit:
   * once (Date.now() - loginAt) exceeds that limit the session is rejected
   * regardless of how recently the user was active.
   *
   * Do NOT update this field on activity refresh — that would defeat the
   * purpose of an absolute (non-sliding) deadline.
   */
  loginAt?: number
}

// ─── AuthUser shape ───────────────────────────────────────────────────────────

/**
 * The shape returned by requireAuth().
 * Always server-derived — never trust lifeFlowId from client input.
 */
export interface AuthUser {
  userId: string
  name: string
  email: string
  isLoggedIn: boolean
  /**
   * The authenticated user's LifeFlow ID (LF-XXXXXXXX).
   * Sourced from User.publicId in the database.
   * NEVER trust a lifeFlowId supplied by the client — always use this value.
   */
  lifeFlowId: string
}

// ─── Reverse-proxy protocol & origin helpers ──────────────────────────────────

const WILDCARD_BIND_HOSTS = new Set(['0.0.0.0', '::', '[::]'])
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])
const SAFE_PUBLIC_HOST_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i

function extractHostname(hostWithOptionalPort: string): string {
  if (hostWithOptionalPort.startsWith('[')) {
    const endIdx = hostWithOptionalPort.indexOf(']')
    return (endIdx >= 0 ? hostWithOptionalPort.slice(0, endIdx + 1) : hostWithOptionalPort).toLowerCase()
  }
  return hostWithOptionalPort.split(':')[0].toLowerCase()
}

function isWildcardBindHost(host: string): boolean {
  return WILDCARD_BIND_HOSTS.has(extractHostname(host))
}

function isValidPublicHost(host: string): boolean {
  const trimmed = host.trim()
  if (!trimmed || trimmed.length > 255) return false
  if (!SAFE_PUBLIC_HOST_RE.test(trimmed)) return false
  return !isWildcardBindHost(trimmed)
}

function shouldTrustForwardedHeaders(requestHeaders?: Pick<Headers, 'get'>): boolean {
  if (!requestHeaders) return false
  const setting = process.env.TRUST_PROXY?.trim().toLowerCase()
  if (setting === 'false' || setting === '0') return false

  // Require proxy forwarding chain or explicit TRUST_PROXY opt-in so direct
  // clients without a proxy cannot spoof X-Forwarded-* headers alone.
  const hasProxyHeader =
    Boolean(requestHeaders.get('x-real-ip')?.trim()) ||
    Boolean(requestHeaders.get('x-forwarded-for')?.trim()) ||
    Boolean(requestHeaders.get('forwarded')?.trim())

  if (setting === 'true' || setting === '1') {
    return hasProxyHeader || Boolean(requestHeaders.get('x-forwarded-proto') || requestHeaders.get('x-forwarded-host'))
  }

  return hasProxyHeader
}

function isPrivateLanOrTunnelInDev(hostname: string): boolean {
  if (process.env.NODE_ENV === 'production') return false
  if (hostname.endsWith('.devtunnels.ms')) return true
  if (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname)
  ) {
    return true
  }
  return false
}

function isAllowedRedirectHost(candidateHost: string): boolean {
  if (!isValidPublicHost(candidateHost)) return false

  const candidateHostname = extractHostname(candidateHost)
  if (LOOPBACK_HOSTNAMES.has(candidateHostname)) return true
  if (isPrivateLanOrTunnelInDev(candidateHostname)) return true

  const extraAllowed = (process.env.ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => extractHostname(h.trim()))
    .filter(Boolean)
  if (extraAllowed.includes(candidateHostname)) return true

  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (!configuredUrl) return true

  try {
    const configuredHostname = extractHostname(new URL(configuredUrl).host)
    // When NEXT_PUBLIC_APP_URL is still on default localhost during temporary
    // IP/domain bring-up, allow valid public Host headers cleanly; once set to
    // a real IP or domain, reject arbitrary spoofed hosts.
    if (LOOPBACK_HOSTNAMES.has(configuredHostname)) return true
    return candidateHostname === configuredHostname
  } catch {
    return true
  }
}

function parseForwardedProto(requestHeaders?: Pick<Headers, 'get'>): 'http' | 'https' | null {
  if (!requestHeaders || !shouldTrustForwardedHeaders(requestHeaders)) return null

  const xForwardedProto = requestHeaders
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase()
  if (xForwardedProto === 'https' || xForwardedProto === 'http') {
    return xForwardedProto
  }

  const forwarded = requestHeaders.get('forwarded')
  if (forwarded) {
    const match = forwarded.match(/proto=(https?)/i)
    if (match) {
      return match[1].toLowerCase() as 'http' | 'https'
    }
  }

  if (requestHeaders.get('x-forwarded-ssl')?.trim().toLowerCase() === 'on') {
    return 'https'
  }

  return null
}

/**
 * Determine whether the session cookie should set the `Secure` attribute.
 *
 * Behind a trusted TLS-terminating reverse proxy (NGINX, Caddy, Traefik, Cloudflare),
 * the Node server itself receives plain HTTP while `X-Forwarded-Proto: https`
 * indicates the client-facing connection is HTTPS. Conversely, local HTTP
 * Docker runs or temporary IP HTTP testing must not emit `Secure` cookies or
 * browsers will silently discard `Set-Cookie`.
 */
export function shouldUseSecureCookie(requestHeaders?: Pick<Headers, 'get'>): boolean {
  const hostHeader = requestHeaders?.get('host')?.trim() ?? ''
  const hostOk = !hostHeader || isAllowedRedirectHost(hostHeader)

  const forwardedProto = hostOk ? parseForwardedProto(requestHeaders) : null
  if (forwardedProto === 'https') return true
  if (forwardedProto === 'http') return false

  const origin = requestHeaders?.get('origin')?.trim().toLowerCase()
  if (origin?.startsWith('http://')) return false

  const host = hostHeader.toLowerCase()
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().toLowerCase() ?? ''
  if (
    (host === 'localhost' ||
      host.startsWith('localhost:') ||
      host === '127.0.0.1' ||
      host.startsWith('127.0.0.1:') ||
      host === '[::1]' ||
      host.startsWith('[::1]:')) &&
    !appUrl.startsWith('https://localhost') &&
    !appUrl.startsWith('https://127.0.0.1')
  ) {
    return false
  }

  return (
    process.env.NODE_ENV === 'production' &&
    appUrl.startsWith('https://')
  )
}

/**
 * Resolve the external origin for redirects behind trusted reverse proxies
 * (NGINX) or inside Docker containers where `req.url` may contain `0.0.0.0`.
 * Rejects malformed or spoofed `Host` / `X-Forwarded-Host` values when a
 * canonical public `NEXT_PUBLIC_APP_URL` is configured.
 */
export function resolvePublicOrigin(req: Pick<Request, 'url' | 'headers'>): string {
  const trustForwarded = shouldTrustForwardedHeaders(req.headers)
  const forwardedHost = trustForwarded
    ? req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ?? ''
    : ''
  const hostHeader = req.headers.get('host')?.trim() ?? ''

  const candidateHost =
    forwardedHost && isAllowedRedirectHost(forwardedHost)
      ? forwardedHost
      : hostHeader && isAllowedRedirectHost(hostHeader)
        ? hostHeader
        : ''

  const urlOrigin = (() => {
    try {
      return new URL(req.url)
    } catch {
      return null
    }
  })()

  const proto =
    parseForwardedProto(req.headers) ??
    (urlOrigin?.protocol ? urlOrigin.protocol.replace(/:$/, '') : null) ??
    (process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://') ? 'https' : 'http')

  if (candidateHost) {
    return `${proto}://${candidateHost}`
  }

  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '')
  if (configuredUrl) {
    try {
      return new URL(configuredUrl).origin
    } catch {
      // Fall through to request URL origin
    }
  }

  return urlOrigin?.origin ?? 'http://localhost:3000'
}

// ─── Session options ──────────────────────────────────────────────────────────

/**
 * Returns an IronSession options object with SESSION_SECRET validated at
 * call time (runtime), not at module load time.
 *
 * Exported so middleware (proxy.ts) and other server utilities can use it
 * without triggering eager module-level validation.
 *
 * This keeps `next build` working in Docker / CI where SESSION_SECRET is
 * intentionally absent during the build stage.
 */
export function getSessionOptions(
  requestHeaders?: Pick<Headers, 'get'>,
  options?: { rememberMe?: boolean },
): SessionOptions {
  const absHours = serverEnv.SESSION_ABSOLUTE_TIMEOUT_HOURS
  const defaultMaxAge = absHours > 0 ? absHours * 60 * 60 : 7 * 24 * 60 * 60
  const maxAge =
    options?.rememberMe === true
      ? REMEMBER_ME_COOKIE_MAX_AGE_SECONDS
      : options?.rememberMe === false
        ? undefined
        : Math.max(defaultMaxAge, REMEMBER_ME_COOKIE_MAX_AGE_SECONDS)

  return {
    password: getSessionSecret(),
    cookieName: 'lifeflow_session',
    cookieOptions: {
      path: '/',
      secure: shouldUseSecureCookie(requestHeaders),
      httpOnly: true,
      sameSite: 'lax',
      maxAge,
    },
  }
}

// ─── Low-level session accessor ───────────────────────────────────────────────

export function isMobileClientRequest(requestHeaders?: Pick<Headers, 'get'>): boolean {
  return requestHeaders?.get('x-lifeflow-client')?.trim().toLowerCase() === 'mobile'
}

export async function sealSessionData(
  sessionData: Partial<SessionData>,
  requestHeaders?: Pick<Headers, 'get'>,
): Promise<string> {
  const opts = getSessionOptions(requestHeaders)
  const payload: Partial<SessionData> = {
    userId: sessionData.userId ?? '',
    name: sessionData.name ?? '',
    email: sessionData.email ?? '',
    isLoggedIn: Boolean(sessionData.isLoggedIn),
    ...(sessionData.emailVerified !== undefined ? { emailVerified: sessionData.emailVerified } : {}),
    ...(sessionData.twoFactorPending !== undefined ? { twoFactorPending: sessionData.twoFactorPending } : {}),
    ...(sessionData.pendingUserId !== undefined ? { pendingUserId: sessionData.pendingUserId } : {}),
    ...(sessionData.challengeId !== undefined ? { challengeId: sessionData.challengeId } : {}),
    ...(sessionData.pendingAccountType !== undefined ? { pendingAccountType: sessionData.pendingAccountType } : {}),
    ...(sessionData.twoFactorPendingAt !== undefined ? { twoFactorPendingAt: sessionData.twoFactorPendingAt } : {}),
    ...(sessionData.sessionId !== undefined ? { sessionId: sessionData.sessionId } : {}),
    ...(sessionData.rememberMe !== undefined ? { rememberMe: sessionData.rememberMe } : {}),
    ...(sessionData.pendingRememberMe !== undefined ? { pendingRememberMe: sessionData.pendingRememberMe } : {}),
    ...(sessionData.lastActiveAt !== undefined ? { lastActiveAt: sessionData.lastActiveAt } : {}),
    ...(sessionData.loginAt !== undefined ? { loginAt: sessionData.loginAt } : {}),
  }
  const ttl = sessionData.rememberMe ? REMEMBER_ME_COOKIE_MAX_AGE_SECONDS : opts.cookieOptions?.maxAge
  return sealData(payload, {
    password: opts.password,
    ttl,
  })
}

export async function unsealSessionToken(
  token: string,
  requestHeaders?: Pick<Headers, 'get'>,
): Promise<Partial<SessionData> | null> {
  try {
    const trimmed = token.trim()
    if (!trimmed) return null
    const opts = getSessionOptions(requestHeaders)
    const data = await unsealData<Partial<SessionData>>(trimmed, {
      password: opts.password,
      ttl: opts.cookieOptions?.maxAge,
    })
    if (!data || typeof data !== 'object' || (!data.userId && !data.pendingUserId)) return null
    return data
  } catch {
    return null
  }
}

export async function getSession(): Promise<IronSession<SessionData>> {
  const { isDesktopShellMode, getDesktopBridgeSession } = await import('@/lib/desktopBridge')
  if (isDesktopShellMode()) {
    const deskSess = await getDesktopBridgeSession()
    return {
      userId: deskSess.userId ?? '',
      name: deskSess.name ?? '',
      email: deskSess.email ?? '',
      isLoggedIn: deskSess.isLoggedIn,
      emailVerified: deskSess.isLoggedIn ? true : undefined,
      save: async () => {},
      destroy: () => {},
      updateConfig: () => {},
    } as unknown as IronSession<SessionData>
  }

  const cookieStore = await cookies()
  let requestHeaders: Headers | undefined
  try {
    if (typeof headers === 'function') {
      requestHeaders = await headers()
    }
  } catch {
    requestHeaders = undefined
  }

  const session = await getIronSession<SessionData>(cookieStore, getSessionOptions(requestHeaders))

  // Mobile React Native clients pass their sealed iron-session token in
  // Authorization: Bearer <token> (stored in Expo SecureStore) cleanly
  // reusing the exact same server-side encryption and expiry rules.
  if (!session.isLoggedIn && !session.twoFactorPending) {
    const authHeader = requestHeaders?.get('authorization') ?? ''
    if (authHeader.startsWith('Bearer ')) {
      const bearerToken = authHeader.slice(7).trim()
      const unsealed = await unsealSessionToken(bearerToken, requestHeaders)
      if (unsealed && (unsealed.isLoggedIn || unsealed.twoFactorPending)) {
        const bearerSession: Partial<SessionData> & {
          save: () => Promise<void>
          destroy: () => void
          updateConfig: () => void
        } = {
          userId: unsealed.userId ?? '',
          name: unsealed.name ?? '',
          email: unsealed.email ?? '',
          isLoggedIn: Boolean(unsealed.isLoggedIn),
          emailVerified: unsealed.emailVerified,
          twoFactorPending: unsealed.twoFactorPending,
          pendingUserId: unsealed.pendingUserId,
          challengeId: unsealed.challengeId,
          pendingAccountType: unsealed.pendingAccountType,
          twoFactorPendingAt: unsealed.twoFactorPendingAt,
          lastActiveAt: unsealed.lastActiveAt,
          loginAt: unsealed.loginAt,
          sessionId: unsealed.sessionId,
          rememberMe: unsealed.rememberMe,
          isBearer: true,
          save: async () => {},
          destroy: () => {
            bearerSession.userId = ''
            bearerSession.name = ''
            bearerSession.email = ''
            bearerSession.isLoggedIn = false
            bearerSession.emailVerified = undefined
            bearerSession.twoFactorPending = false
            bearerSession.pendingUserId = undefined
            bearerSession.twoFactorPendingAt = undefined
            bearerSession.lastActiveAt = undefined
            bearerSession.loginAt = undefined
          },
          updateConfig: () => {},
        }
        return bearerSession as unknown as IronSession<SessionData>
      }
    }
  }

  return session
}

// ─── Session lifecycle & activity helpers ─────────────────────────────────────

/**
 * Populate a clean authenticated session after password / 2FA / email-verify /
 * account-restoration completes, wiping any stale pending or old timestamps.
 */
export function initializeAuthenticatedSession(
  session: Partial<SessionData>,
  user: {
    userId: string
    name: string
    email: string
    emailVerified?: boolean
    rememberMe?: boolean
    authFamilyId?: string
  },
  now = Date.now(),
): void {
  session.userId = user.userId
  session.name = user.name
  session.email = user.email
  session.isLoggedIn = true
  session.emailVerified = user.emailVerified ?? true
  session.twoFactorPending = false
  session.pendingUserId = undefined
  session.challengeId = undefined
  session.pendingAccountType = undefined
  session.twoFactorPendingAt = undefined
  session.rememberMe = Boolean(user.rememberMe)
  session.pendingRememberMe = undefined
  session.authFamilyId = user.authFamilyId
  session.lastActiveAt = now
  session.loginAt = now
  if (!session.sessionId) {
    session.sessionId = typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${user.userId}-${now}`
  }
}

export async function saveSessionWithPolicy(
  session: IronSession<SessionData>,
  requestHeaders?: Pick<Headers, 'get'>,
): Promise<void> {
  const remember = Boolean(session.rememberMe)
  const opts = getSessionOptions(requestHeaders, { rememberMe: remember })
  if (typeof session.updateConfig === 'function') {
    session.updateConfig(opts)
  }
  await session.save()
}

/**
 * Mark a session as pending second-factor verification and clear any previous
 * authenticated timestamps so a completed challenge starts with a fresh window.
 */
export function setPendingTwoFactorSession(
  session: Partial<SessionData>,
  pendingUserId: string,
  now = Date.now(),
  extra?: { challengeId?: string; accountType?: 'user' | 'admin'; rememberMe?: boolean },
): void {
  session.userId = pendingUserId
  session.name = ''
  session.email = ''
  session.isLoggedIn = false
  session.emailVerified = undefined
  session.twoFactorPending = true
  session.pendingUserId = pendingUserId
  session.challengeId = extra?.challengeId
  session.pendingAccountType = extra?.accountType
  session.twoFactorPendingAt = now
  session.pendingRememberMe = Boolean(extra?.rememberMe)
  session.rememberMe = undefined
  session.lastActiveAt = undefined
  session.loginAt = undefined
}

/**
 * Refresh lastActiveAt in the session cookie when the previous value is older
 * than getActivityUpdateThresholdMs() (or when `force: true` is passed by an
 * explicit user-activity refresh). Never touches loginAt.
 */
export async function updateSessionActivity(
  session: IronSession<SessionData>,
  options?: { force?: boolean; requestHeaders?: Pick<Headers, 'get'> },
): Promise<boolean> {
  if (!session.isLoggedIn || !session.userId) return false

  const now = Date.now()
  const lastActive = normalizeSessionTimestampMs(session.lastActiveAt) ?? 0
  if (lastActive > now) {
    // Never overwrite a newer timestamp in case of minor clock skew
    return false
  }
  const idleTimeoutMs = getIdleTimeoutMs(Boolean(session.rememberMe))
  const thresholdMs = getActivityUpdateThresholdMs(idleTimeoutMs)

  if (options?.force || now - lastActive >= thresholdMs) {
    session.lastActiveAt = now
    if (session.isBearer && session.sessionId) {
      try {
        const { default: UserSession } = await import('@/models/UserSession')
        await UserSession.updateOne(
          { sessionId: session.sessionId, userId: session.userId, status: 'active' },
          { $set: { lastActiveAt: new Date(now) } },
        )
      } catch {
        // Non-fatal
      }
    }
    if (session.isBearer) {
      await session.save()
    } else {
      let reqHeaders = options?.requestHeaders
      if (!reqHeaders) {
        try {
          if (typeof headers === 'function') {
            reqHeaders = await headers()
          }
        } catch {
          reqHeaders = undefined
        }
      }
      await saveSessionWithPolicy(session, reqHeaders)
    }
    return true
  }

  return false
}

// ─── Main auth guard ──────────────────────────────────────────────────────────

/**
 * Verify the session is authenticated and return the authenticated user's
 * identity, including their server-derived lifeFlowId.
 *
 * The lifeFlowId is read from the User document in MongoDB — it is NEVER
 * taken from the request body, query string, or any client-supplied value.
 *
 * Inactivity check:
 *   If SESSION_IDLE_TIMEOUT_MINUTES > 0 and the session's lastActiveAt is
 *   older than the configured timeout, the session is destroyed and
 *   Error('SessionExpired') is thrown.  Callers should redirect to
 *   /api/auth/clear-session (same as UserNotFound) so the stale cookie is
 *   cleared before the /login redirect.
 *
 *   This function also refreshes lastActiveAt (throttled) so that genuine
 *   user activity continuously resets the inactivity window.
 *
 * Throws Error('Unauthorized')      — session cookie missing or invalid.
 * Throws Error('SessionExpired')    — session valid but idle > timeout.
 * Throws Error('UserNotFound')      — session valid but user no longer exists.
 * Throws Error('AccountDeleted')    — account is soft-deleted.
 * Re-throws infrastructure errors   — MongoDB unreachable etc.
 *
 * @param options.skipActivityUpdate  Pass true for background/polling routes
 *   that should NOT reset the inactivity timer (e.g. /api/notifications).
 */
const getCachedSkipActivityAuth = cache(async (allowMissingConsent: boolean): Promise<AuthUser> => {
  return requireAuthImpl({ skipActivityUpdate: true, allowMissingConsent })
})

export async function requireAuth(
  options?: { skipActivityUpdate?: boolean; allowMissingConsent?: boolean }
): Promise<AuthUser> {
  if (options?.skipActivityUpdate) {
    return getCachedSkipActivityAuth(Boolean(options.allowMissingConsent))
  }
  return requireAuthImpl(options)
}

async function requireAuthImpl(
  options?: { skipActivityUpdate?: boolean; allowMissingConsent?: boolean }
): Promise<AuthUser> {
  const { isDesktopShellMode, requireDesktopBridgeAuth } = await import('@/lib/desktopBridge')
  if (isDesktopShellMode()) {
    return requireDesktopBridgeAuth()
  }

  const session = await getSession()

  if (!session.isLoggedIn || !session.userId) {
    throw new Error('Unauthorized')
  }

  if (session.isBearer && session.sessionId) {
    try {
      await connectDB()
      const { default: UserSession } = await import('@/models/UserSession')
      const tracked = await UserSession.findOne({
        sessionId: session.sessionId,
        userId: session.userId,
      })
        .select('status lastActiveAt')
        .lean<{ status?: string; lastActiveAt?: Date } | null>()
      if (tracked && tracked.status !== 'active') {
        throw new Error('SessionExpired')
      }
      if (tracked?.lastActiveAt && (!session.lastActiveAt || tracked.lastActiveAt.getTime() > session.lastActiveAt)) {
        session.lastActiveAt = tracked.lastActiveAt.getTime()
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'SessionExpired') throw err
    }
  }

  // ── Inactivity check ────────────────────────────────────────────────────────
  const rememberMe = Boolean(session.rememberMe)
  const idleTimeoutMs = getIdleTimeoutMs(rememberMe)

  if (idleTimeoutMs > 0) {
    const lastActive = normalizeSessionTimestampMs(session.lastActiveAt)

    if (!lastActive) {
      // lastActiveAt absent means this is an old session issued before the
      // inactivity feature was deployed.  Treat it as active now.
      //
      // IMPORTANT: do NOT call session.save() here.  requireAuth() is called
      // from Server Component render functions (page.tsx), and Next.js 16
      // throws "Cookies can only be modified in a Server Action or Route Handler"
      // if cookies are written during the RSC render phase.
      //
      // Old sessions without lastActiveAt are treated as active and given a
      // grace period.  The timestamp will be stamped on the next Route Handler
      // call (e.g. any /api/* request from the page) via updateSessionActivity().
    } else if (Date.now() - lastActive > idleTimeoutMs) {
      // Session has been idle longer than the allowed window.
      //
      // IMPORTANT: do NOT call session.destroy() here — same reason as above.
      // Callers (page.tsx) catch 'SessionExpired' and redirect to
      // /api/auth/clear-session, a Route Handler that runs in a context where
      // Set-Cookie headers ARE emitted, so the cookie is correctly cleared there.
      const idleMinutes = Math.round((Date.now() - lastActive) / 60_000)
      logger.info('[AUTH] session expired due to inactivity', {
        userId:       session.userId,
        idleMinutes,
        timeoutMinutes: idleTimeoutMs / 60_000,
      })
      throw new Error('SessionExpired')
    }
  }

  // ── Absolute expiry check ────────────────────────────────────────────────────
  // Enforces a hard deadline from the moment of login regardless of activity.
  // loginAt is stamped at login / 2FA completion and NEVER updated.
  // IMPORTANT: same cookie-write constraint as inactivity — only throw here,
  // never call session.destroy(). Callers redirect to /api/auth/clear-session.
  const absoluteTimeoutMs = getAbsoluteTimeoutMs(rememberMe)

  if (absoluteTimeoutMs > 0) {
    const loginAt = normalizeSessionTimestampMs(session.loginAt)

    if (loginAt && Date.now() - loginAt > absoluteTimeoutMs) {
      const ageHours = ((Date.now() - loginAt) / (60 * 60 * 1000)).toFixed(2)
      logger.info('[AUTH] session expired — absolute lifetime exceeded', {
        userId:          session.userId,
        ageHours,
        limitHours:      absoluteTimeoutMs / (60 * 60 * 1000),
      })
      throw new Error('SessionExpired')
    }
    // loginAt absent means this is an old session issued before this feature
    // was deployed.  Treat it as active now — it will be stamped with loginAt
    // on the next Route Handler that creates a fresh session.
    // (Unlike lastActiveAt, we cannot back-fill loginAt for existing sessions
    // without knowing the real login time, so we grant a grace period.)
  }

  const [{ default: User }, { default: mongoose }] = await Promise.all([
    import('@/models/User'),
    import('mongoose'),
  ])

  // Guard: session.userId must be a valid 24-char hex MongoDB ObjectId.
  if (!mongoose.Types.ObjectId.isValid(session.userId)) {
    throw new Error('UserNotFound')
  }

  // NOTE: connectDB() and User.findById() are intentionally NOT wrapped in a
  // try/catch here. If MongoDB is unreachable the error propagates to the
  // caller so it can be distinguished from a genuine auth failure and logged
  // with its real message.
  await connectDB()

  // Parallelize User lookup with AuthSession / UserSession checks to avoid
  // 2-3 sequential MongoDB roundtrips on every authenticated request.
  const [user, authSess, trackedSess] = await Promise.all([
    User.findById(session.userId)
      .select('publicId name email accountStatus sessionsInvalidBefore acceptedTermsVersion acceptedPrivacyVersion')
      .lean<{
        publicId: string
        name: string
        email: string
        accountStatus?: string
        sessionsInvalidBefore?: Date | null
        acceptedTermsVersion?: string | null
        acceptedPrivacyVersion?: string | null
      } | null>(),
    session.authFamilyId
      ? import('@/models/AuthSession').then(({ default: AuthSession }) =>
          AuthSession.findOne({
            familyId: session.authFamilyId,
            userId: session.userId,
          })
            .select('revokedAt absoluteExpiresAt')
            .lean<{ revokedAt?: Date | null; absoluteExpiresAt?: Date } | null>(),
        )
      : Promise.resolve(null),
    session.sessionId
      ? import('@/models/UserSession').then(({ default: UserSession }) =>
          UserSession.findOne({
            sessionId: session.sessionId,
            userId: session.userId,
          })
            .select('status lastActiveAt')
            .lean<{ status?: string; lastActiveAt?: Date } | null>(),
        )
      : Promise.resolve(null),
  ])

  if (!user) {
    // Session refers to a deleted or non-existent account (stale cookie).
    //
    // IMPORTANT: do NOT call session.destroy() here. requireAuth() is called
    // from Server Component render functions (page.tsx), and Next.js forbids
    // cookies().set() / cookies().delete() during the render phase — the call
    // silently succeeds without emitting a Set-Cookie header, so the browser
    // cookie is never actually cleared. The redirect loop then persists forever.
    //
    // Instead, pages must redirect to /api/auth/clear-session, a Route Handler
    // that runs in a context where Set-Cookie headers ARE sent to the browser.
    if (process.env.NODE_ENV === 'development') {
      try {
        const totalUsers = await User.countDocuments()
        const uid  = session.userId
        const hint = uid.length >= 8 ? `${uid.slice(0, 4)}…${uid.slice(-4)}` : '(short)'
        logger.warn('[AUTH] stale session — userId not found in DB', {
          database_name:          mongoose.connection.db?.databaseName ?? '(unknown)',
          users_collection_count: totalUsers,
          userId_hint:            hint,
        })
      } catch {
        // Non-fatal — count failure must not block the auth flow
      }
    }

    throw new Error('UserNotFound')
  }

  // ── Soft-delete & server-side session revocation gates ──────────────────
  if ((user.accountStatus ?? 'active') !== 'active') {
    throw new Error('AccountDeleted')
  }

  if (user.sessionsInvalidBefore && session.loginAt && session.loginAt < user.sessionsInvalidBefore.getTime()) {
    throw new Error('SessionExpired')
  }

  if (!options?.allowMissingConsent) {
    const { computeNeedsReacceptance } = await import('@/lib/legal/consent')
    if (computeNeedsReacceptance(user.acceptedTermsVersion ?? null, user.acceptedPrivacyVersion ?? null)) {
      throw new Error('ConsentRequired')
    }
  }

  if (authSess && (authSess.revokedAt || (authSess.absoluteExpiresAt && Date.now() > authSess.absoluteExpiresAt.getTime()))) {
    throw new Error('SessionExpired')
  }

  if (trackedSess) {
    if (trackedSess.status !== 'active') {
      throw new Error('SessionExpired')
    }
    if (session.isBearer && trackedSess.lastActiveAt && (!session.lastActiveAt || trackedSess.lastActiveAt.getTime() > session.lastActiveAt)) {
      session.lastActiveAt = trackedSess.lastActiveAt.getTime()
    }
  }

  // ── Refresh activity timestamp (throttled) ────────────────────────────────
  // Skip for Server Component render callers — cookie writes are forbidden
  // during the RSC render phase in Next.js 16 and throw a hard error.
  // All page.tsx callers MUST pass { skipActivityUpdate: true }.
  // Activity is refreshed instead by Route Handlers (API routes) which run
  // in a context where Set-Cookie headers are permitted.
  if (!options?.skipActivityUpdate) {
    await updateSessionActivity(session)
  }

  return {
    userId:     session.userId,
    name:       session.name!,
    email:      session.email!,
    isLoggedIn: session.isLoggedIn,
    lifeFlowId: user.publicId,
  }
}
