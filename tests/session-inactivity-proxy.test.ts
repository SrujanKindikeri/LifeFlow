import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import {
  getIdleTimeoutMs,
  isAbsolutelyExpired,
  isIdleExpired,
  normalizeSessionTimestampMs,
  sealSessionData,
  updateSessionActivity,
} from '@/lib/session'
import { proxy } from '@/proxy'

describe('Auth Inactivity & Proxy Session Lifecycle', () => {
  it('normalizes seconds vs milliseconds and rejects invalid timestamps safely', () => {
    const ms = 1_767_000_000_000
    const sec = 1_767_000_000
    expect(normalizeSessionTimestampMs(ms)).toBe(ms)
    expect(normalizeSessionTimestampMs(sec)).toBe(ms)
    expect(normalizeSessionTimestampMs(undefined)).toBeUndefined()
    expect(normalizeSessionTimestampMs(NaN)).toBeUndefined()
    expect(normalizeSessionTimestampMs(-100)).toBeUndefined()
    expect(normalizeSessionTimestampMs(0)).toBeUndefined()

    const now = ms + 30 * 60 * 1000
    expect(isIdleExpired(sec, 60 * 60 * 1000, now)).toBe(false)
    expect(isAbsolutelyExpired(sec, 24 * 60 * 60 * 1000, now)).toBe(false)
  })

  it('updateSessionActivity preserves rememberMe cookie policy and ignores older/future skew', async () => {
    const now = Date.now()
    const updateConfig = vi.fn()
    const save = vi.fn().mockResolvedValue(undefined)
    const session = {
      isLoggedIn: true,
      userId: '000000000000000000000001',
      name: 'Tester',
      email: 't@example.com',
      rememberMe: true,
      lastActiveAt: now - 10 * 60 * 1000,
      loginAt: now - 2 * 60 * 60 * 1000,
      updateConfig,
      save,
      destroy: vi.fn(),
    }

    const updated = await updateSessionActivity(session as unknown as Parameters<typeof updateSessionActivity>[0])
    expect(updated).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    expect(updateConfig).toHaveBeenCalledTimes(1)
    expect(updateConfig.mock.calls[0][0].cookieOptions.maxAge).toBeGreaterThan(0)
    expect(session.lastActiveAt).toBeGreaterThanOrEqual(now)

    // Future timestamp (clock skew) must not be overwritten
    session.lastActiveAt = Date.now() + 60_000
    const skipped = await updateSessionActivity(session as unknown as Parameters<typeof updateSessionActivity>[0])
    expect(skipped).toBe(false)
  })

  it('proxy allows active /playflow/home navigation and refreshes stale-within-window lastActiveAt, but skips prefetch', async () => {
    const now = Date.now()
    const idleMs = getIdleTimeoutMs(false)
    const validButOldLastActive = now - Math.floor(idleMs / 3) // 20 min ago (< 60 min)

    const token = await sealSessionData({
      userId: '000000000000000000000001',
      name: 'Active User',
      email: 'active@example.com',
      isLoggedIn: true,
      emailVerified: true,
      lastActiveAt: validButOldLastActive,
      loginAt: now - 2 * 60 * 60 * 1000,
    })

    // 1. Real navigation refreshes cookie and does NOT redirect to clear-session
    const navReq = new NextRequest('http://localhost:3000/playflow/home', {
      headers: {
        host: 'localhost:3000',
        cookie: `lifeflow_session=${token}`,
      },
    })
    const navRes = await proxy(navReq)
    expect(navRes.status).toBe(200)
    expect(navRes.headers.get('location')).toBeNull()
    expect(navRes.headers.get('set-cookie')).toContain('lifeflow_session=')

    // 2. Background Next.js Link prefetch does NOT refresh cookie
    const prefetchReq = new NextRequest('http://localhost:3000/playflow/home', {
      headers: {
        host: 'localhost:3000',
        cookie: `lifeflow_session=${token}`,
        'next-router-prefetch': '1',
      },
    })
    const prefetchRes = await proxy(prefetchReq)
    expect(prefetchRes.status).toBe(200)
    expect(prefetchRes.headers.get('set-cookie')).toBeNull()
  })

  it('proxy redirects genuinely idle or absolutely expired sessions to /api/auth/clear-session', async () => {
    const now = Date.now()
    const idleToken = await sealSessionData({
      userId: '000000000000000000000001',
      name: 'Idle User',
      email: 'idle@example.com',
      isLoggedIn: true,
      emailVerified: true,
      lastActiveAt: now - 2 * 60 * 60 * 1000, // 2 hours idle
      loginAt: now - 3 * 60 * 60 * 1000,
    })

    const idleReq = new NextRequest('http://localhost:3000/playflow/home', {
      headers: {
        host: 'localhost:3000',
        cookie: `lifeflow_session=${idleToken}`,
      },
    })
    const idleRes = await proxy(idleReq)
    expect(idleRes.status).toBe(307)
    expect(idleRes.headers.get('location')).toContain('/api/auth/clear-session?reason=inactivity_expired')

    const absToken = await sealSessionData({
      userId: '000000000000000000000001',
      name: 'Expired Abs User',
      email: 'abs@example.com',
      isLoggedIn: true,
      emailVerified: true,
      lastActiveAt: now - 60_000, // recently active, but loginAt > 24h ago
      loginAt: now - 25 * 60 * 60 * 1000,
    })

    const absReq = new NextRequest('http://localhost:3000/playflow/home', {
      headers: {
        host: 'localhost:3000',
        cookie: `lifeflow_session=${absToken}`,
      },
    })
    const absRes = await proxy(absReq)
    expect(absRes.status).toBe(307)
    expect(absRes.headers.get('location')).toContain('/api/auth/clear-session?reason=absolute_expired')
  })
})
