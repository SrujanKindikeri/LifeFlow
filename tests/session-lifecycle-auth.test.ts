/**
 * tests/session-lifecycle-auth.test.ts
 *
 * Comprehensive automated verification for LifeFlow's session lifecycle,
 * inactivity & absolute expiry, keep-alive synchronization, Docker/NGINX reverse
 * proxy headers, multi-tab sync, 2FA/restore session initialization, and
 * regression prevention for premature "expired due to inactivity" logouts.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { sealData, unsealData } from 'iron-session'
import {
  getSessionOptions,
  getIdleTimeoutMs,
  getAbsoluteTimeoutMs,
  getActivityUpdateThresholdMs,
  shouldUseSecureCookie,
  resolvePublicOrigin,
  initializeAuthenticatedSession,
  setPendingTwoFactorSession,
  updateSessionActivity,
  isIdleExpired,
  isAbsolutelyExpired,
  type SessionData,
} from '@/lib/session'
import {
  classifySessionStatusResponse,
  getClientKeepAliveIntervalMs,
  broadcastTabAuthEvent,
  subscribeTabAuthEvents,
  AUTH_SYNC_STORAGE_KEY,
} from '@/lib/auth/session-sync'

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef'

describe('Session Lifecycle, Expiry & Reverse-Proxy Hardening', () => {
  beforeEach(() => {
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1:27017/lifeflow_test')
    vi.stubEnv('SESSION_SECRET', TEST_SECRET)
    vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '60')
    vi.stubEnv('SESSION_ABSOLUTE_TIMEOUT_HOURS', '24')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.lifeflow.example')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  // ── 1 & 14: Clean session initialization (Password, 2FA, Email OTP, Restore) ──

  it('initializes loginAt and lastActiveAt cleanly and wipes stale 2FA pending state', () => {
    const staleSession: SessionData = {
      userId: 'old-user',
      name: 'Old User',
      email: 'old@example.com',
      isLoggedIn: false,
      emailVerified: false,
      twoFactorPending: true,
      pendingUserId: 'old-user',
      twoFactorPendingAt: 1000,
      lastActiveAt: 1000,
      loginAt: 1000,
    }

    const now = 1_700_000_000_000
    initializeAuthenticatedSession(
      staleSession,
      {
        userId: '507f1f77bcf86cd799439011',
        name: 'Alice',
        email: 'alice@example.com',
        emailVerified: true,
      },
      now,
    )

    expect(staleSession.isLoggedIn).toBe(true)
    expect(staleSession.userId).toBe('507f1f77bcf86cd799439011')
    expect(staleSession.emailVerified).toBe(true)
    expect(staleSession.twoFactorPending).toBe(false)
    expect(staleSession.pendingUserId).toBeUndefined()
    expect(staleSession.twoFactorPendingAt).toBeUndefined()
    expect(staleSession.loginAt).toBe(now)
    expect(staleSession.lastActiveAt).toBe(now)
  })

  it('wipes prior expired loginAt/lastActiveAt when entering a new 2FA challenge', () => {
    const expiredPriorSession: SessionData = {
      userId: '507f1f77bcf86cd799439011',
      name: 'Alice',
      email: 'alice@example.com',
      isLoggedIn: true,
      emailVerified: true,
      loginAt: 1000,
      lastActiveAt: 1000,
    }

    const challengeTime = 1_700_000_500_000
    setPendingTwoFactorSession(expiredPriorSession, '507f1f77bcf86cd799439011', challengeTime)

    expect(expiredPriorSession.isLoggedIn).toBe(false)
    expect(expiredPriorSession.twoFactorPending).toBe(true)
    expect(expiredPriorSession.pendingUserId).toBe('507f1f77bcf86cd799439011')
    expect(expiredPriorSession.twoFactorPendingAt).toBe(challengeTime)
    expect(expiredPriorSession.loginAt).toBeUndefined()
    expect(expiredPriorSession.lastActiveAt).toBeUndefined()
    expect(expiredPriorSession.emailVerified).toBeUndefined()
  })

  it('stamps BOTH loginAt and lastActiveAt in email login-verify and restore-account routes', async () => {
    const { readFileSync } = await import('fs')
    const { resolve } = await import('path')

    const files = [
      'app/api/auth/login/route.ts',
      'app/api/auth/2fa/email/login-verify/route.ts',
      'app/api/auth/restore-account/route.ts',
      'app/api/auth/restore-account/verify-otp/route.ts',
      'app/api/auth/verify-email/route.ts',
    ]

    for (const rel of files) {
      const source = readFileSync(resolve(process.cwd(), rel), 'utf8')
      expect(source).toContain('initializeAuthenticatedSession')
    }

    const totpSource = readFileSync(resolve(process.cwd(), 'app/api/auth/verify-2fa/route.ts'), 'utf8')
    expect(totpSource).toContain('session.lastActiveAt')
    expect(totpSource).toContain('session.loginAt')
  })

  // ── 2: Cookie encryption/decryption persistence across refresh & restart ────

  it('seals and unseals iron-session cookie cleanly with consistent SESSION_SECRET (survives container restart)', async () => {
    const payload: SessionData = {
      userId: '507f1f77bcf86cd799439011',
      name: 'Alice',
      email: 'alice@example.com',
      isLoggedIn: true,
      emailVerified: true,
      loginAt: 1_700_000_000_000,
      lastActiveAt: 1_700_000_000_000,
    }

    const sealedCookie = await sealData(payload, {
      password: TEST_SECRET,
      ttl: 24 * 3600,
    })

    // Fresh unseal (equivalent to another request or restarted container sharing SESSION_SECRET)
    const unsealed = await unsealData<SessionData>(sealedCookie, {
      password: TEST_SECRET,
      ttl: 24 * 3600,
    })

    expect(unsealed.userId).toBe(payload.userId)
    expect(unsealed.isLoggedIn).toBe(true)
    expect(unsealed.loginAt).toBe(payload.loginAt)
    expect(unsealed.lastActiveAt).toBe(payload.lastActiveAt)

    // Invalid/tampered cookie is rejected cleanly (returns empty object)
    const tampered = `${sealedCookie.slice(0, -4)}zzzz`
    const rejected = await unsealData<SessionData>(tampered, { password: TEST_SECRET })
    expect(rejected.isLoggedIn).toBeUndefined()
    expect(rejected.userId).toBeUndefined()
  })

  // ── 3 & 4: Activity refresh vs Inactivity Timeout ─────────────────────────

  it('scales activity refresh threshold proportionally for short timeouts and skips redundant saves', async () => {
    vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '1') // 60s timeout
    expect(getIdleTimeoutMs()).toBe(60_000)
    // Threshold is clamped to 15s (60_000 / 4), well below the 60s timeout
    expect(getActivityUpdateThresholdMs()).toBe(15_000)

    const save = vi.fn().mockResolvedValue(undefined)
    const session = {
      isLoggedIn: true,
      userId: '507f1f77bcf86cd799439011',
      loginAt: Date.now() - 30_000,
      lastActiveAt: Date.now() - 20_000,
      save,
    } as unknown as Parameters<typeof updateSessionActivity>[0]

    const updated = await updateSessionActivity(session)
    expect(updated).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(session.loginAt).toBeLessThan(session.lastActiveAt!)

    // Immediate second call within throttle window should NOT write another cookie
    const second = await updateSessionActivity(session)
    expect(second).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('handles SESSION_IDLE_TIMEOUT_MINUTES=0 and empty env strings without NaN bugs', () => {
    vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '0')
    vi.stubEnv('SESSION_ABSOLUTE_TIMEOUT_HOURS', '0')
    expect(getIdleTimeoutMs()).toBe(0)
    expect(getAbsoluteTimeoutMs()).toBe(0)
    // getSessionOptions() with no rememberMe argument applies a 30-day minimum
    // (Math.max(defaultMaxAge, REMEMBER_ME_COOKIE_MAX_AGE_SECONDS)) by design —
    // this ensures the iron-session cookie never expires before a rememberMe
    // refresh token does.  The correct-by-design value is 2592000 (30 days).
    expect(getSessionOptions().cookieOptions?.maxAge).toBe(30 * 24 * 60 * 60)

    // Empty env var falls back cleanly to 60m / 24h instead of NaN
    vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '')
    vi.stubEnv('SESSION_ABSOLUTE_TIMEOUT_HOURS', '')
    expect(getIdleTimeoutMs()).toBe(60 * 60 * 1000)
    expect(getAbsoluteTimeoutMs()).toBe(24 * 60 * 60 * 1000)
  })

  it('POST /api/auth/session-status extends active session lastActiveAt and rejects expired sessions', async () => {
    vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '2')
    const save = vi.fn().mockResolvedValue(undefined)
    const now = Date.now()
    const mockSession: Partial<SessionData> & { save: ReturnType<typeof vi.fn> } = {
      isLoggedIn: true,
      userId: '507f1f77bcf86cd799439011',
      loginAt: now - 10 * 60_000,
      lastActiveAt: now - 45_000, // 45s ago (> 30s threshold for 2m idle timeout)
      save,
    }

    vi.resetModules()
    vi.doMock('@/lib/session', async (orig) => {
      const actual = await orig<typeof import('@/lib/session')>()
      return {
        ...actual,
        getSession: vi.fn().mockResolvedValue(mockSession),
      }
    })

    const { GET, POST } = await import('@/app/api/auth/session-status/route')
    const postReq = new NextRequest('https://app.lifeflow.example/api/auth/session-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userActive: true }),
    })

    const postRes = await POST(postReq)
    expect(postRes.status).toBe(200)
    expect(postRes.headers.get('cache-control')).toContain('no-store')
    const postJson = await postRes.json()
    expect(postJson.active).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(postJson.msUntilIdleExpiry).toBeGreaterThan(100_000)

    // GET must NOT extend expired session; once idle > 2m it returns idle_expired
    mockSession.lastActiveAt = Date.now() - 130_000
    const getRes = await GET()
    const getJson = await getRes.json()
    expect(getJson).toMatchObject({ active: false, reason: 'idle_expired' })

    // POST on already-expired session must NOT resurrect it
    const expiredPostRes = await POST(
      new NextRequest('https://app.lifeflow.example/api/auth/session-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userActive: true }),
      }),
    )
    const expiredPostJson = await expiredPostRes.json()
    expect(expiredPostJson).toMatchObject({ active: false, reason: 'idle_expired' })
    expect(save).toHaveBeenCalledTimes(1)
    vi.doUnmock('@/lib/session')
  })

  // ── 5: Absolute Session Expiration ────────────────────────────────────────

  it('enforces absolute timeout independently of lastActiveAt and rejects resurrection', () => {
    const absMs = 24 * 60 * 60 * 1000
    const loginAt = 1_700_000_000_000
    const afterAbs = loginAt + absMs + 1_000
    const veryRecentActivity = afterAbs - 5_000 // active 5s ago!

    expect(isIdleExpired(veryRecentActivity, 60 * 60 * 1000, afterAbs)).toBe(false)
    expect(isAbsolutelyExpired(loginAt, absMs, afterAbs)).toBe(true)
  })

  // ── 6: Module heartbeat passive vs active & revocation ────────────────────

  it('module-heartbeat skips activity update on passive pings unless userActive=true', async () => {
    const requireAuthMock = vi.fn().mockResolvedValue({
      userId: '507f1f77bcf86cd799439011',
      lifeFlowId: 'LF-TEST1234',
      isLoggedIn: true,
      name: 'Alice',
      email: 'alice@example.com',
    })

    vi.resetModules()
    vi.doMock('@/lib/session', () => ({ requireAuth: requireAuthMock }))
    vi.doMock('@/lib/db', () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }))
    vi.doMock('@/models/ActivityHeartbeat', () => ({
      default: { findOneAndUpdate: vi.fn().mockResolvedValue({}) },
    }))
    vi.doMock('@/lib/session-tracking', () => ({
      upsertSessionFromHeartbeat: vi.fn().mockResolvedValue({ revoked: false }),
    }))

    const { POST } = await import('@/app/api/module-heartbeat/route')

    const passiveRes = await POST(
      new NextRequest('http://localhost:3000/api/module-heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'notes',
          sessionId: '550e8400-e29b-41d4-a716-446655440000',
        }),
      }),
    )
    expect(passiveRes.status).toBe(204)
    expect(requireAuthMock).toHaveBeenNthCalledWith(1, { skipActivityUpdate: true })

    const activeRes = await POST(
      new NextRequest('http://localhost:3000/api/module-heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module: 'notes',
          sessionId: '550e8400-e29b-41d4-a716-446655440000',
          userActive: true,
        }),
      }),
    )
    expect(activeRes.status).toBe(204)
    expect(requireAuthMock).toHaveBeenNthCalledWith(2, { skipActivityUpdate: false })

    vi.doUnmock('@/lib/session')
    vi.doUnmock('@/lib/db')
    vi.doUnmock('@/models/ActivityHeartbeat')
    vi.doUnmock('@/lib/session-tracking')
  })

  // ── 7 & 8: Transient 5xx/network tolerance & no false inactivity toast ───

  it('distinguishes transient 502/503/network failures and unauthenticated states from real inactivity expiry', () => {
    // Container restart / proxy 502/503 must NOT log out or show inactivity error
    expect(classifySessionStatusResponse(false, 502, null)).toEqual({ action: 'transient_error' })
    expect(classifySessionStatusResponse(false, 503, null)).toEqual({ action: 'transient_error' })
    expect(classifySessionStatusResponse(false, null, null)).toEqual({ action: 'transient_error' })

    // Unauthenticated state redirects quietly rather than falsely blaming inactivity
    expect(
      classifySessionStatusResponse(true, 200, { active: false, reason: 'unauthenticated' }),
    ).toEqual({ action: 'redirect_unauthenticated' })

    // Genuine expiry reasons map deterministically
    expect(
      classifySessionStatusResponse(true, 200, { active: false, reason: 'idle_expired' }),
    ).toEqual({ action: 'logout_inactivity' })
    expect(
      classifySessionStatusResponse(true, 200, { active: false, reason: 'absolute_expired' }),
    ).toEqual({ action: 'logout_absolute' })
    expect(classifySessionStatusResponse(true, 200, { active: true })).toEqual({ action: 'active' })

    // Client keep-alive interval respects idleTimeoutMs=0 as disabled (0)
    expect(getClientKeepAliveIntervalMs(0)).toBe(0)
    expect(getClientKeepAliveIntervalMs(60 * 60 * 1000)).toBe(45_000)
  })

  // ── 9: Multi-tab synchronization ──────────────────────────────────────────

  it('propagates activity and logout events across tabs and ignores self-echoes', () => {
    const listeners = new Map<string, Set<(e: Event) => void>>()
    const store = new Map<string, string>()

    const fakeWindow = {
      localStorage: {
        setItem: (k: string, v: string) => {
          store.set(k, v)
          const cbs = listeners.get('storage')
          cbs?.forEach((cb) => cb({ key: k, newValue: v } as unknown as Event))
        },
      },
      addEventListener: (ev: string, cb: (e: Event) => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev)!.add(cb)
      },
      removeEventListener: (ev: string, cb: (e: Event) => void) => {
        listeners.get(ev)?.delete(cb)
      },
    }

    vi.stubGlobal('window', fakeWindow)

    const receivedByTabB: unknown[] = []
    const receivedByTabA: unknown[] = []
    const unsubB = subscribeTabAuthEvents('tab-b', (ev) => receivedByTabB.push(ev))
    const unsubA = subscribeTabAuthEvents('tab-a', (ev) => receivedByTabA.push(ev))

    broadcastTabAuthEvent({ type: 'activity', at: 12345, senderId: 'tab-a' })
    broadcastTabAuthEvent({ type: 'logout', reason: 'manual', at: 12399, senderId: 'tab-a' })

    expect(store.get(AUTH_SYNC_STORAGE_KEY)).toContain('logout')
    expect(receivedByTabA).toHaveLength(0) // ignores own senderId
    expect(receivedByTabB).toEqual([
      { type: 'activity', at: 12345, senderId: 'tab-a' },
      { type: 'logout', reason: 'manual', at: 12399, senderId: 'tab-a' },
    ])

    unsubA()
    unsubB()
    vi.unstubAllGlobals()
  })

  // ── 10: Clear-session destroys cookie & redirects via forwarded origin ─────

  it('clear-session destroys cookie and preserves public proxy origin and safe reason', async () => {
    const destroy = vi.fn().mockResolvedValue(undefined)
    vi.resetModules()
    vi.doMock('@/lib/session', async (orig) => {
      const actual = await orig<typeof import('@/lib/session')>()
      return {
        ...actual,
        getSession: vi.fn().mockResolvedValue({ destroy }),
      }
    })

    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://lifeflow.example.com')
    const { GET } = await import('@/app/api/auth/clear-session/route')
    const req = new NextRequest('http://0.0.0.0:3000/api/auth/clear-session?reason=inactivity_expired', {
      headers: {
        'x-real-ip': '203.0.113.10',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'lifeflow.example.com',
      },
    })
    const res = await GET(req)

    expect(destroy).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://lifeflow.example.com/login?reason=inactivity_expired')

    // Arbitrary unsafe reason strings are stripped
    const badReq = new NextRequest('http://0.0.0.0:3000/api/auth/clear-session?reason=evil_xss')
    const badRes = await GET(badReq)
    expect(badRes.headers.get('location')).not.toContain('evil_xss')
    vi.doUnmock('@/lib/session')
  })

  // ── 11 & 12: NGINX reverse proxy cookie Secure flag, spoofing guard & proxy.ts ─

  it('determines cookie Secure flag from trusted proxy headers and blocks spoofed hosts/protos', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://lifeflow.example.com')

    // HTTPS behind NGINX (sets X-Real-IP + X-Forwarded-Proto: https) -> Secure cookie ON
    expect(
      shouldUseSecureCookie(
        new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-proto': 'https',
          host: 'lifeflow.example.com',
        }),
      ),
    ).toBe(true)

    // Plain HTTP behind NGINX (staging or pre-TLS EC2 test) -> Secure cookie OFF
    expect(
      shouldUseSecureCookie(
        new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-proto': 'http',
          host: 'lifeflow.example.com',
        }),
      ),
    ).toBe(false)

    // Direct client spoofing X-Forwarded-Proto: http without proxy headers/TRUST_PROXY -> ignored
    expect(
      shouldUseSecureCookie(
        new Headers({
          'x-forwarded-proto': 'http',
          host: 'lifeflow.example.com',
        }),
      ),
    ).toBe(true)

    // TRUST_PROXY=false rejects spoofed forwarded headers explicitly
    vi.stubEnv('TRUST_PROXY', 'false')
    expect(
      shouldUseSecureCookie(
        new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-proto': 'http',
          host: 'lifeflow.example.com',
        }),
      ),
    ).toBe(true)
    vi.stubEnv('TRUST_PROXY', 'true')

    // Temporary EC2 HTTP IP access -> non-Secure cookie works cleanly
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://13.232.10.20:3000')
    expect(
      shouldUseSecureCookie(new Headers({ host: '13.232.10.20:3000', origin: 'http://13.232.10.20:3000' })),
    ).toBe(false)

    // Direct local Docker access over http://localhost:3000 even if NEXT_PUBLIC_APP_URL is https
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://lifeflow.example.com')
    expect(
      shouldUseSecureCookie(new Headers({ host: 'localhost:3000', origin: 'http://localhost:3000' })),
    ).toBe(false)

    // Spoofed X-Forwarded-Host: evil.com is rejected and falls back to NEXT_PUBLIC_APP_URL
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.lifeflow.example')
    expect(
      resolvePublicOrigin({
        url: 'http://0.0.0.0:3000/app/dashboard',
        headers: new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'evil.com',
        }),
      }),
    ).toBe('https://app.lifeflow.example')

    // Valid NGINX X-Forwarded-Host + Proto resolves cleanly
    expect(
      resolvePublicOrigin({
        url: 'http://0.0.0.0:3000/app/dashboard',
        headers: new Headers({
          'x-real-ip': '203.0.113.10',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'app.lifeflow.example',
        }),
      }),
    ).toBe('https://app.lifeflow.example')
  })

  it('proxy.ts uses forwarded origin and distinguishes idle vs absolute expiry reasons', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.lifeflow.example')

    vi.resetModules()
    vi.doMock('@/lib/settings', () => ({
      isMaintenanceMode: vi.fn().mockResolvedValue(false),
    }))
    const { proxy } = await import('@/proxy')

    // 1. Valid active session -> 200 pass-through
    const now = Date.now()
    const validCookie = await sealData(
      {
        userId: '507f1f77bcf86cd799439011',
        name: 'Alice',
        email: 'alice@example.com',
        isLoggedIn: true,
        emailVerified: true,
        loginAt: now - 5 * 60_000,
        lastActiveAt: now - 30_000,
      } satisfies SessionData,
      { password: TEST_SECRET, ttl: 24 * 3600 },
    )

    const okReq = new NextRequest('http://0.0.0.0:3000/app/dashboard', {
      headers: {
        cookie: `lifeflow_session=${validCookie}`,
        'x-real-ip': '203.0.113.10',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'app.lifeflow.example',
      },
    })
    const okRes = await proxy(okReq)
    expect(okRes.status).toBe(200)

    // 2. Idle expired session -> clear-session?reason=inactivity_expired on public host
    const idleCookie = await sealData(
      {
        userId: '507f1f77bcf86cd799439011',
        name: 'Alice',
        email: 'alice@example.com',
        isLoggedIn: true,
        emailVerified: true,
        loginAt: now - 2 * 60 * 60_000,
        lastActiveAt: now - 65 * 60_000,
      } satisfies SessionData,
      { password: TEST_SECRET, ttl: 24 * 3600 },
    )

    const idleReq = new NextRequest('http://0.0.0.0:3000/app/dashboard', {
      headers: {
        cookie: `lifeflow_session=${idleCookie}`,
        'x-real-ip': '203.0.113.10',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'app.lifeflow.example',
      },
    })
    const idleRes = await proxy(idleReq)
    expect(idleRes.status).toBe(307)
    expect(idleRes.headers.get('location')).toBe(
      'https://app.lifeflow.example/api/auth/clear-session?reason=inactivity_expired',
    )

    // 3. Absolute expired session -> clear-session?reason=absolute_expired on public host
    const absCookie = await sealData(
      {
        userId: '507f1f77bcf86cd799439011',
        name: 'Alice',
        email: 'alice@example.com',
        isLoggedIn: true,
        emailVerified: true,
        loginAt: now - 25 * 60 * 60_000,
        lastActiveAt: now - 10_000,
      } satisfies SessionData,
      { password: TEST_SECRET, ttl: 48 * 3600 },
    )

    const absReq = new NextRequest('http://0.0.0.0:3000/app/dashboard', {
      headers: {
        cookie: `lifeflow_session=${absCookie}`,
        'x-real-ip': '203.0.113.10',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'app.lifeflow.example',
      },
    })
    const absRes = await proxy(absReq)
    expect(absRes.status).toBe(307)
    expect(absRes.headers.get('location')).toBe(
      'https://app.lifeflow.example/api/auth/clear-session?reason=absolute_expired',
    )
  })

  // ── 13: Docker Compose production configuration invariants ─────────────────

  it('docker-compose.yml binds port 3000 to 127.0.0.1 and forwards required session & worker settings', async () => {
    const { readFileSync } = await import('fs')
    const { resolve } = await import('path')

    const composeSrc = readFileSync(resolve(process.cwd(), 'docker-compose.yml'), 'utf8')
    expect(composeSrc).toContain('"127.0.0.1:3000:3000"')
    expect(composeSrc).not.toMatch(/^\s*-\s*["']3000:3000["']/m)
    expect(composeSrc).toContain('SESSION_SECRET:')
    expect(composeSrc).toContain('TOTP_ENCRYPTION_KEY:')
    expect(composeSrc).toContain('SESSION_IDLE_TIMEOUT_MINUTES:')
    expect(composeSrc).toContain('SESSION_ABSOLUTE_TIMEOUT_HOURS:')
    expect(composeSrc).toContain('TRUST_PROXY:')
    expect(composeSrc).toContain('APP_URL:            http://app:3000')
    expect(composeSrc).toContain('restart: unless-stopped')
    expect(composeSrc).toContain('condition: service_healthy')
  })
})
