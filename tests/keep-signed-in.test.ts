import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => {} })),
  headers: vi.fn(async () => new Headers()),
}))

import {
  getAbsoluteTimeoutMs,
  getIdleTimeoutMs,
  getSessionOptions,
  initializeAuthenticatedSession,
  isAbsolutelyExpired,
  isIdleExpired,
  REMEMBER_ME_ABSOLUTE_TIMEOUT_MS,
  REMEMBER_ME_COOKIE_MAX_AGE_SECONDS,
  REMEMBER_ME_IDLE_TIMEOUT_MS,
  sealSessionData,
  setPendingTwoFactorSession,
  unsealSessionToken,
  type SessionData,
} from '@/lib/session'
import {
  getAdminSessionOptions,
  sealAdminSessionData,
  unsealAdminSessionToken,
} from '@/lib/admin-auth'

describe('Keep Me Signed In — Session Policy, Security & Rotation', () => {
  it('applies persistent 30d/7d policy when rememberMe=true and shorter session cookie/24h/60m policy when false', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('SESSION_SECRET', '0123456789abcdef0123456789abcdef0123456789abcdef')

    expect(getIdleTimeoutMs(false)).toBe(60 * 60 * 1000)
    expect(getAbsoluteTimeoutMs(false)).toBe(24 * 60 * 60 * 1000)
    expect(getIdleTimeoutMs(true)).toBe(REMEMBER_ME_IDLE_TIMEOUT_MS)
    expect(getAbsoluteTimeoutMs(true)).toBe(REMEMBER_ME_ABSOLUTE_TIMEOUT_MS)

    const httpsProxyHeaders = new Headers({
      host: 'app.lifeflow.example',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '203.0.113.10',
    })
    const shortOpts = getSessionOptions(httpsProxyHeaders, {
      rememberMe: false,
    })
    expect(shortOpts.cookieOptions?.maxAge).toBeUndefined()
    expect(shortOpts.cookieOptions?.httpOnly).toBe(true)
    expect(shortOpts.cookieOptions?.sameSite).toBe('lax')
    expect(shortOpts.cookieOptions?.secure).toBe(true)

    const longOpts = getSessionOptions(httpsProxyHeaders, {
      rememberMe: true,
    })
    expect(longOpts.cookieOptions?.maxAge).toBe(REMEMBER_ME_COOKIE_MAX_AGE_SECONDS)
    expect(longOpts.cookieOptions?.httpOnly).toBe(true)
    expect(longOpts.cookieOptions?.secure).toBe(true)
  })

  it('preserves rememberMe across 2FA pending state and seals/unseals Bearer tokens accurately', async () => {
    vi.stubEnv('SESSION_SECRET', '0123456789abcdef0123456789abcdef0123456789abcdef')

    const sess: Partial<SessionData> = {}
    const now = Date.now()
    setPendingTwoFactorSession(sess, 'user-123', now, {
      challengeId: 'ch-1',
      accountType: 'user',
      rememberMe: true,
    })
    expect(sess.pendingRememberMe).toBe(true)
    expect(sess.isLoggedIn).toBe(false)

    initializeAuthenticatedSession(sess, {
      userId: 'user-123',
      name: 'Alex',
      email: 'alex@example.com',
      emailVerified: true,
      rememberMe: sess.pendingRememberMe,
    }, now + 1000)

    expect(sess.isLoggedIn).toBe(true)
    expect(sess.rememberMe).toBe(true)
    expect(sess.pendingRememberMe).toBeUndefined()

    const token = await sealSessionData(sess)
    const unsealed = await unsealSessionToken(token)
    expect(unsealed?.userId).toBe('user-123')
    expect(unsealed?.rememberMe).toBe(true)
  })

  it('still enforces server-side idle and absolute expiration for rememberMe sessions', () => {
    const loginAt = 1_000_000
    // Within 7d idle and 30d absolute -> active
    expect(isIdleExpired(loginAt, getIdleTimeoutMs(true), loginAt + 3 * 24 * 60 * 60 * 1000)).toBe(false)
    expect(isAbsolutelyExpired(loginAt, getAbsoluteTimeoutMs(true), loginAt + 15 * 24 * 60 * 60 * 1000)).toBe(false)

    // Exceeds 7d idle or 30d absolute -> expired
    expect(isIdleExpired(loginAt, getIdleTimeoutMs(true), loginAt + 8 * 24 * 60 * 60 * 1000)).toBe(true)
    expect(isAbsolutelyExpired(loginAt, getAbsoluteTimeoutMs(true), loginAt + 31 * 24 * 60 * 60 * 1000)).toBe(true)
  })

  it('supports rememberMe for Admin & Staff sessions with 7-day persistent cookie vs session cookie', async () => {
    vi.stubEnv('SESSION_SECRET', '0123456789abcdef0123456789abcdef0123456789abcdef')

    const shortAdminOpts = getAdminSessionOptions(undefined, { rememberMe: false })
    expect(shortAdminOpts.cookieOptions?.maxAge).toBeUndefined()

    const longAdminOpts = getAdminSessionOptions(undefined, { rememberMe: true })
    expect(longAdminOpts.cookieOptions?.maxAge).toBe(7 * 24 * 60 * 60)

    const token = await sealAdminSessionData({
      adminId: 'adm-1',
      adminName: 'Admin',
      adminEmail: 'admin@lifeflow.app',
      adminRole: 'super_admin',
      isAdminLoggedIn: true,
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 2,
      rememberMe: true,
    })
    const unsealed = await unsealAdminSessionToken(token)
    expect(unsealed?.adminId).toBe('adm-1')
    expect(unsealed?.rememberMe).toBe(true)
    expect(unsealed?.sessionVersion).toBe(2)
  })
})
