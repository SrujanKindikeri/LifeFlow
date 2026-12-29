/**
 * proxy.ts — Next.js 16 middleware for LifeFlow.
 *
 * Next.js 16 uses the file name "proxy.ts" (renamed from "middleware.ts").
 * The exported function must be named "proxy" or be a default export.
 *
 * Handles:
 *   - MAINTENANCE MODE: when enabled, non-admin user-facing routes return a
 *       maintenance page (HTML) or a 503 JSON response (API routes).
 *       Exempt routes: /maintenance, /admin/*, /api/admin/*,
 *       /api/health, /api/auth/*, /_next/*, /favicon.ico
 *   - Redirecting authenticated+verified users away from /login and /signup
 *   - Protecting all /app/* routes:
 *       unauthenticated            → /login
 *       authenticated + unverified → /verify-email
 *       authenticated + verified   → allowed through
 *   - Inactivity expiry: if lastActiveAt is present and older than
 *       SESSION_IDLE_TIMEOUT_MINUTES, redirect to /api/auth/clear-session
 *       (which destroys the cookie) then to /login.
 *   - Protecting all /admin/* routes (except /admin/login):
 *       no valid admin session      → /admin/login
 *       expired admin session       → /admin/login
 *       valid admin session         → allowed through
 *
 * One-rule-per-state design — no state can redirect to a page that redirects
 * back to it, which is what caused the ERR_TOO_MANY_REDIRECTS loop.
 *
 * MAINTENANCE MODE IMPLEMENTATION NOTES
 * ──────────────────────────────────────
 * The proxy reads maintenance_mode from MongoDB via the settings cache in
 * lib/settings.ts (30-second TTL).  The cache is process-local; a change
 * propagates within ≤30 s across all running Next.js processes.
 *
 * On DB failure the setting defaults to false (maintenance OFF) — normal
 * access is preserved during a DB outage rather than locking everyone out.
 * This is the documented fail-open policy for maintenance_mode.
 *
 * The proxy cannot use MongoDB-backed DB calls in development with turbopack
 * watch if the Edge runtime is selected.  We keep the runtime as Node.js
 * (the default for proxy.ts in Next.js 16) so the full Node.js API
 * (including Mongoose) is available.  Do NOT add `export const runtime='edge'`.
 *
 * Redirect loop prevention
 * ────────────────────────
 * /maintenance is excluded from the matcher entirely so the maintenance page
 * itself never gets intercepted.  API routes return JSON, not redirects.
 * Admin routes are exempt so admins can always reach the control panel.
 *
 * NOTE: The proxy performs a lightweight cookie-only check for /admin/*.
 * Every /admin/* page.tsx and /api/admin/* route additionally calls
 * requireAdmin() which performs a DB-backed verification — defense in depth.
 */

import { NextRequest, NextResponse } from 'next/server'
import { getIronSession } from 'iron-session'
import {
  SessionData,
  getSessionOptions,
  getIdleTimeoutMs,
  getAbsoluteTimeoutMs,
  isIdleExpired,
  isAbsolutelyExpired,
  resolvePublicOrigin,
  shouldUseSecureCookie,
  unsealSessionToken,
  updateSessionActivity,
} from '@/lib/session'
import { applyCorsHeaders, isAllowedCorsOrigin } from '@/lib/cors'
import type { AdminSessionData } from '@/lib/admin-auth'

// ── Routes where logged-in users should NOT be sent ───────────────────────────
const AUTH_ONLY_PATHS = ['/login', '/signup', '/check-email']

function isProtectedExperiencePath(pathname: string): boolean {
  return (
    pathname.startsWith('/app') ||
    pathname.startsWith('/experience') ||
    pathname.startsWith('/personal') ||
    pathname.startsWith('/entertainment') ||
    pathname.startsWith('/playflow')
  )
}

// ── Routes always exempt from maintenance mode ────────────────────────────────
// These must be reachable regardless of the maintenance_mode setting to avoid
// locking out administrators and breaking health checks / auth flows.
const MAINTENANCE_EXEMPT_PREFIXES = [
  '/maintenance',     // the maintenance page itself (prevents redirect loop)
  '/login',           // unified user & admin login page (admins must be able to sign in)
  '/forgot-password', // password recovery page
  '/reset-password',  // password reset page
  '/admin/activate',  // staff activation page — must be reachable before the staff member has credentials
  '/admin',           // entire admin area — admins must be able to manage settings
  '/api/admin',       // admin API routes
  '/api/health',      // load-balancer / Docker health checks
  '/api/auth',        // all auth routes: login, logout, clear-session, reset-password, etc.
  '/_next',           // Next.js static assets (JS, CSS, images)
  '/favicon.ico',     // browser tab icon
]

function isMaintenanceExempt(pathname: string): boolean {
  return MAINTENANCE_EXEMPT_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

// ── Maintenance mode check ────────────────────────────────────────────────────

/**
 * Read maintenance_mode from the settings cache.
 * Returns false on any error (fail-open: preserve normal access during DB outage).
 * Never throws.
 */
async function checkMaintenanceMode(): Promise<boolean> {
  try {
    const { isMaintenanceMode } = await import('@/lib/settings')
    return await isMaintenanceMode()
  } catch {
    // If settings module fails (e.g. DB unavailable at cold start), fail open.
    return false
  }
}

// ── Admin session helper ──────────────────────────────────────────────────────

function getAdminSessionOptions(req: NextRequest, _response: NextResponse) {
  return {
    password:   process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET || '',
    cookieName: 'lifeflow_admin_session',
    cookieOptions: {
      path:     '/',
      secure:   shouldUseSecureCookie(req.headers),
      httpOnly: true,
      sameSite: 'lax' as const,
    },
  }
}

async function hasValidAdminSession(req: NextRequest, response: NextResponse): Promise<boolean> {
  try {
    const opts = getAdminSessionOptions(req, response)
    if (opts.password.length < 32) return false
    const adminSession = await getIronSession<AdminSessionData>(req, response, opts)
    if (!adminSession.isAdminLoggedIn || !adminSession.adminId) return false

    const now           = Date.now()
    const IDLE_MS       = 30 * 60 * 1000
    const ABSOLUTE_MS   = 8  * 60 * 60 * 1000

    if (adminSession.lastActiveAt && (now - adminSession.lastActiveAt) > IDLE_MS)      return false
    if (adminSession.loginAt      && (now - adminSession.loginAt)      > ABSOLUTE_MS)  return false
    return true
  } catch {
    return false
  }
}

const CONSENT_EXEMPT_API_PREFIXES = [
  '/api/auth/',
  '/api/legal/',
  '/api/admin/auth/',
  '/api/admin/legal/',
  '/api/health',
  '/api/public/',
]

async function checkApiLegalConsent(req: NextRequest): Promise<NextResponse | null> {
  const { pathname } = req.nextUrl
  if (!pathname.startsWith('/api/') || CONSENT_EXEMPT_API_PREFIXES.some((p) => pathname.startsWith(p))) {
    return null
  }

  try {
    if (pathname.startsWith('/api/admin/')) {
      const probe = NextResponse.next()
      const opts = getAdminSessionOptions(req, probe)
      if (opts.password.length < 32) return null
      const adminSession = await getIronSession<AdminSessionData>(req, probe, opts)
      if (!adminSession.isAdminLoggedIn || !adminSession.adminId) return null

      const [{ connectDB }, { default: AdminUserModel }, { computeNeedsReacceptance }] = await Promise.all([
        import('@/lib/db'),
        import('@/models/AdminUser'),
        import('@/lib/legal/consent'),
      ])
      await connectDB()
      const admin = await AdminUserModel.findById(adminSession.adminId)
        .select('acceptedTermsVersion acceptedPrivacyVersion')
        .lean<{ acceptedTermsVersion?: string | null; acceptedPrivacyVersion?: string | null } | null>()
      if (admin && computeNeedsReacceptance(admin.acceptedTermsVersion ?? null, admin.acceptedPrivacyVersion ?? null)) {
        return applyCorsHeaders(
          req,
          NextResponse.json(
            {
              error: {
                code: 'LEGAL_CONSENT_REQUIRED',
                message: 'You must accept the current Terms & Conditions and Privacy Policy to continue.',
              },
            },
            { status: 403 },
          ),
        )
      }
      return null
    }

    let userId: string | undefined
    const authHeader = req.headers.get('authorization') ?? ''
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const token = authHeader.slice(7).trim()
      if (token) {
        const bearerData = await unsealSessionToken(token).catch(() => null)
        if (bearerData?.isLoggedIn && bearerData.userId) {
          userId = bearerData.userId
        }
      }
    }

    if (!userId) {
      const probe = NextResponse.next()
      const userSession = await getIronSession<SessionData>(req, probe, getSessionOptions(req.headers))
      if (userSession.isLoggedIn && userSession.userId) {
        userId = userSession.userId
      }
    }

    if (!userId) return null

    const [{ connectDB }, { default: UserModel }, { computeNeedsReacceptance }] = await Promise.all([
      import('@/lib/db'),
      import('@/models/User'),
      import('@/lib/legal/consent'),
    ])
    await connectDB()
    const user = await UserModel.findById(userId)
      .select('acceptedTermsVersion acceptedPrivacyVersion')
      .lean<{ acceptedTermsVersion?: string | null; acceptedPrivacyVersion?: string | null } | null>()
    if (user && computeNeedsReacceptance(user.acceptedTermsVersion ?? null, user.acceptedPrivacyVersion ?? null)) {
      return applyCorsHeaders(
        req,
        NextResponse.json(
          {
            error: 'You must accept the current Terms & Conditions and Privacy Policy to continue.',
            code: 'LEGAL_CONSENT_REQUIRED',
          },
          { status: 403 },
        ),
      )
    }
  } catch {
    // Non-fatal in proxy — route handler requireAuth/requireAdmin also enforces consent
  }

  return null
}

const LEGACY_WEB_API_MATCH_PREFIXES = [
  '/api/notifications',
  '/api/tasks',
  '/api/habits',
  '/api/expenses',
  '/api/notes',
  '/api/projects',
  '/api/goals',
  '/api/user',
  '/api/settings',
]

// ── Main proxy function ───────────────────────────────────────────────────────

function isPrivateOrLoopbackHost(hostHeader: string): boolean {
  const host = hostHeader.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true
  // RFC1918 private LAN ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true
  const m = /^172\.(\d+)\./.exec(host)
  if (m) {
    const second = Number(m[1])
    if (second >= 16 && second <= 31) return true
  }
  return false
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function isSafeMutationOrigin(req: NextRequest): { ok: boolean; reason?: string } {
  if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) return { ok: true }
  const { pathname } = req.nextUrl
  if (!pathname.startsWith('/api/')) return { ok: true }
  if (pathname.startsWith('/api/webhooks/')) return { ok: true }

  // Explicit token/secret authenticated requests (mobile, desktop agent, cron workers)
  if (
    req.headers.get('authorization')?.startsWith('Bearer ') ||
    req.headers.get('x-lifeflow-device-token') ||
    req.headers.get('x-scheduler-secret') ||
    req.headers.get('x-cron-secret') ||
    req.headers.get('x-diagnostic-secret')
  ) {
    return { ok: true }
  }

  const host = req.headers.get('host')
  const origin = req.headers.get('origin')
  if (origin) {
    return isAllowedCorsOrigin(origin, host)
      ? { ok: true }
      : { ok: false, reason: 'CSRF_ORIGIN_MISMATCH' }
  }

  const referer = req.headers.get('referer')
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin
      return isAllowedCorsOrigin(refOrigin, host)
        ? { ok: true }
        : { ok: false, reason: 'CSRF_REFERER_MISMATCH' }
    } catch {
      return { ok: false, reason: 'CSRF_INVALID_REFERER' }
    }
  }

  return { ok: true }
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (pathname.startsWith('/api/') && req.method === 'OPTIONS') {
    return applyCorsHeaders(req, new NextResponse(null, { status: 204 }))
  }

  const csrfCheck = isSafeMutationOrigin(req)
  if (!csrfCheck.ok) {
    return NextResponse.json(
      { error: 'Cross-site request blocked.', code: csrfCheck.reason ?? 'CSRF_BLOCKED' },
      { status: 403 },
    )
  }

  // Local-first desktop backend security: validate Host/Origin and restrict desktop-only
  // control endpoints (/api/desktop/lan, /api/desktop/firewall) to loopback only.
  if (process.env.LIFEFLOW_LOCAL_BACKEND === '1') {
    const hostHeader = req.headers.get('host') ?? ''
    if (hostHeader && !isPrivateOrLoopbackHost(hostHeader)) {
      return NextResponse.json({ error: 'Forbidden host' }, { status: 403 })
    }
    const hostnameOnly = hostHeader.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase()
    const isLoopbackReq = hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1' || hostnameOnly === '::1'
    if (
      (pathname.startsWith('/api/desktop/lan') || pathname.startsWith('/api/desktop/firewall')) &&
      !isLoopbackReq
    ) {
      return NextResponse.json({ error: 'Desktop control endpoints are restricted to localhost.' }, { status: 403 })
    }
  }

  // Electron Desktop Standalone Shell mode: delegate /api/* and auth checks to
  // the main-process encrypted SQLite bridge without requiring MONGODB_URI/SESSION_SECRET.
  const {
    isDesktopShellMode,
    getDesktopBridgeSession,
    forwardApiToDesktopBridge,
  } = await import('@/lib/desktopBridge')

  const publicOrigin = resolvePublicOrigin(req)

  if (process.env.LIFEFLOW_LOCAL_BACKEND !== '1' && isDesktopShellMode()) {
    if (pathname.startsWith('/api/')) {
      return forwardApiToDesktopBridge(req)
    }

    const deskSess = await getDesktopBridgeSession(req.headers.get('cookie') ?? '')
    const isDesktopLoggedIn = deskSess.isLoggedIn === true && Boolean(deskSess.userId)

    if (isDesktopLoggedIn && AUTH_ONLY_PATHS.some((p) => pathname.startsWith(p))) {
      return NextResponse.redirect(new URL('/experience', publicOrigin))
    }

    if (isProtectedExperiencePath(pathname) && !isDesktopLoggedIn) {
      const loginUrl = new URL('/login', publicOrigin)
      loginUrl.searchParams.set('from', pathname)
      return NextResponse.redirect(loginUrl)
    }

    if (pathname.startsWith('/admin') && !pathname.startsWith('/admin/login')) {
      if (!(await hasValidAdminSession(req, NextResponse.next()))) {
        return NextResponse.redirect(new URL('/login', publicOrigin))
      }
    }

    return NextResponse.next()
  }

  if (pathname.startsWith('/api/')) {
    const consentBlocked = await checkApiLegalConsent(req)
    if (consentBlocked) return consentBlocked
  }

  // In normal web mode, leave non-matched API routes completely untouched.
  if (
    pathname.startsWith('/api/') &&
    !LEGACY_WEB_API_MATCH_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return applyCorsHeaders(req, NextResponse.next())
  }

  // Read the encrypted session cookie from the incoming request.
  // We pass a NextResponse so iron-session can write a rotated cookie if needed.
  const response = NextResponse.next()
  const session  = await getIronSession<SessionData>(req, response, getSessionOptions(req.headers))

  const isLoggedIn = session.isLoggedIn === true && !!session.userId
  // emailVerified is set to true in the login/verify-2fa routes.
  // A session without emailVerified (e.g. old cookies pre-dating this field)
  // is treated as unverified so the user is sent through the verification flow.
  const isVerified = isLoggedIn && session.emailVerified === true

  // ══════════════════════════════════════════════════════════════════════════
  // MAINTENANCE MODE CHECK
  // Runs first so it takes effect on all routes before any auth logic.
  // Exempt paths (admin area, health, auth, assets) are always let through.
  // ══════════════════════════════════════════════════════════════════════════
  if (!isMaintenanceExempt(pathname)) {
    const inMaintenance = await checkMaintenanceMode()

    if (inMaintenance) {
      // API routes: return JSON 503 so callers receive structured errors,
      // not an HTML maintenance page they cannot parse.
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          {
            error: {
              code:    'SERVICE_UNAVAILABLE',
              message: 'The application is currently undergoing maintenance. Please try again later.',
            },
          },
          { status: 503 }
        )
      }

      // All other user-facing routes: redirect to the maintenance page.
      // Avoid a redirect loop — /maintenance itself is exempt above.
      const maintenanceUrl = new URL('/maintenance', publicOrigin)
      return NextResponse.redirect(maintenanceUrl)
    }
  }

  // ── Inactivity + absolute expiry check (page requests only) ──────────────
  let isSessionTimedOut = false
  let timeoutReason: 'inactivity_expired' | 'absolute_expired' | null = null
  if (isVerified) {
    const now = Date.now()
    const rememberMe = Boolean(session.rememberMe)

    const idleTimeoutMs = getIdleTimeoutMs(rememberMe)
    if (isIdleExpired(session.lastActiveAt, idleTimeoutMs, now)) {
      isSessionTimedOut = true
      timeoutReason = 'inactivity_expired'
    }

    const absoluteTimeoutMs = getAbsoluteTimeoutMs(rememberMe)
    if (!isSessionTimedOut && isAbsolutelyExpired(session.loginAt, absoluteTimeoutMs, now)) {
      isSessionTimedOut = true
      timeoutReason = 'absolute_expired'
    }
  }

  if (isVerified && isSessionTimedOut && isProtectedExperiencePath(pathname)) {
    const clearUrl = new URL('/api/auth/clear-session', publicOrigin)
    clearUrl.searchParams.set('reason', timeoutReason ?? 'inactivity_expired')
    console.info('[AUTH_PROXY]', {
      pathname,
      branch: 'protected_timeout',
      isLoggedIn,
      isVerified,
      redirectDestination: clearUrl.pathname,
      reason: timeoutReason,
    })
    return NextResponse.redirect(clearUrl)
  }

  // ── Redirect verified+authenticated users away from pure-auth pages ────────
  // Never redirect away if the session has timed out or a logout/expiry reason
  // is explicitly displayed on the login page (prevents redirect loops).
  const hasAuthReason = Boolean(req.nextUrl.searchParams.get('reason'))
  if (AUTH_ONLY_PATHS.some((p) => pathname.startsWith(p))) {
    if (isVerified && isSessionTimedOut) {
      response.cookies.delete('lifeflow_session')
      return response
    }
    if (isVerified && !hasAuthReason) {
      const dest = new URL('/experience', publicOrigin)
      console.info('[AUTH_PROXY]', {
        pathname,
        branch: 'auth_only_verified_redirect',
        isLoggedIn,
        isVerified,
        redirectDestination: dest.pathname,
        reason: 'already_authenticated',
      })
      return NextResponse.redirect(dest)
    }
    if (!hasAuthReason) {
      try {
        if (await hasValidAdminSession(req, response)) {
          const dest = new URL('/admin/dashboard', publicOrigin)
          console.info('[AUTH_PROXY]', {
            pathname,
            branch: 'auth_only_admin_redirect',
            isLoggedIn,
            isVerified,
            redirectDestination: dest.pathname,
            reason: 'admin_authenticated',
          })
          return NextResponse.redirect(dest)
        }
      } catch {
        // Not an admin — let the request proceed normally
      }
    }
    return response
  }

  // ── Protect /app/*, /experience, /personal/*, /entertainment/* routes ─────
  if (isProtectedExperiencePath(pathname)) {
    if (!isLoggedIn) {
      // Not logged in at all → send to login, preserving the destination
      const loginUrl = new URL('/login', publicOrigin)
      loginUrl.searchParams.set('from', pathname)
      return NextResponse.redirect(loginUrl)
    }

    if (!isVerified) {
      // Logged in but email not verified → send to verification page ONCE.
      // /verify-email is NOT in the matcher so this redirect always terminates.
      return NextResponse.redirect(new URL('/verify-email', publicOrigin))
    }

    // Genuine user page navigation (exclude Next.js background Link prefetches)
    // refreshes lastActiveAt (throttled) so active navigation across PlayFlow,
    // Entertainment, Personal, and Experience keeps the session alive.
    const isPrefetch =
      Boolean(req.headers.get('next-router-prefetch')) ||
      req.headers.get('purpose') === 'prefetch'
    if (!isPrefetch) {
      await updateSessionActivity(session, { requestHeaders: req.headers }).catch(() => false)
    }
  }

  // ── Protect /admin/* routes (except /admin/login) ─────────────────────────
  // This is a lightweight cookie-only pre-check.
  // Every admin page and API route also calls requireAdmin() server-side
  // for a full DB-backed verification — this is just an early redirect to
  // prevent briefly rendering the admin shell before the 401 fires.
  //
  // /admin/login is deliberately excluded from protection so the login page
  // itself is always reachable (it is in the MAINTENANCE_EXEMPT_PREFIXES).
  if (pathname === '/admin/login' || pathname.startsWith('/admin/login/')) {
    return NextResponse.redirect(new URL('/login', publicOrigin))
  }

  if (pathname.startsWith('/admin') && !pathname.startsWith('/admin/login')) {
    // The activate page must be reachable by unauthenticated staff — it IS the
    // password-setup step before they have any credentials to log in with.
    if (pathname === '/admin/activate' || pathname.startsWith('/admin/activate/')) {
      return response
    }

    try {
      const opts = getAdminSessionOptions(req, response)

      if (opts.password.length >= 32) {
        const adminSession = await getIronSession<AdminSessionData>(req, response, opts)

        const isAdminLoggedIn = adminSession.isAdminLoggedIn === true && !!adminSession.adminId

        if (!isAdminLoggedIn) {
          const loginUrl = new URL('/login', publicOrigin)
          loginUrl.searchParams.set('from', pathname)
          return NextResponse.redirect(loginUrl)
        }

        // Lightweight expiry checks — identical to the full checks in requireAdmin()
        const now = Date.now()
        const ADMIN_IDLE_MS     = 30 * 60 * 1000   // 30 minutes
        const ADMIN_ABSOLUTE_MS = 8  * 60 * 60 * 1000  // 8 hours

        if (adminSession.lastActiveAt && (now - adminSession.lastActiveAt) > ADMIN_IDLE_MS) {
          return NextResponse.redirect(new URL('/login?reason=inactivity_expired', publicOrigin))
        }
        if (adminSession.loginAt && (now - adminSession.loginAt) > ADMIN_ABSOLUTE_MS) {
          return NextResponse.redirect(new URL('/login?reason=absolute_expired', publicOrigin))
        }
      } else {
        // ADMIN_SESSION_SECRET not configured — deny access to admin area
        return NextResponse.redirect(new URL('/login?reason=misconfigured', publicOrigin))
      }
    } catch {
      // Any cookie/session parsing error → redirect to login
      return NextResponse.redirect(new URL('/login', publicOrigin))
    }
  }

  return response
}

export const config = {
  // Run on /app/*, /login, /signup, /check-email, /admin/*, and user /api/*
  // routes so maintenance mode is enforced on API calls too.
  //
  // /maintenance is intentionally NOT in the matcher — the maintenance page
  // must always be reachable without going through the proxy, otherwise
  // it would redirect to itself (loop).
  //
  // /verify-email is intentionally excluded: it must be reachable by anyone
  // (authenticated or not) without the proxy intervening, otherwise clicking
  // a verification link from email would loop back through this middleware.
  //
  // /_next/* is intentionally excluded: static assets must always be served.
  matcher: [
    '/app/:path*',
    '/experience',
    '/experience/:path*',
    '/personal',
    '/personal/:path*',
    '/entertainment',
    '/entertainment/:path*',
    '/playflow',
    '/playflow/:path*',
    '/login',
    '/signup',
    '/check-email',
    '/admin/:path*',
    '/api/:path*',
  ],
}
