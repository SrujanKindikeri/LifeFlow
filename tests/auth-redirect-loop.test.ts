import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'
import { GET as clearSessionGet } from '@/app/api/auth/clear-session/route'
import { sealSessionData } from '@/lib/session'

function makeReq(
  path: string,
  opts?: { cookie?: string; forwardedProto?: string; host?: string },
): NextRequest {
  const headers = new Headers()
  headers.set('host', opts?.host ?? '172.198.128.166')
  if (opts?.forwardedProto) headers.set('x-forwarded-proto', opts.forwardedProto)
  if (opts?.cookie) headers.set('cookie', opts.cookie)
  return new NextRequest(new URL(`http://127.0.0.1:3000${path}`), { headers })
}

describe('Auth Proxy — Redirect Loop Prevention & Nginx HTTPS', () => {
  const prevTrustProxy = process.env.TRUST_PROXY

  beforeEach(() => {
    process.env.TRUST_PROXY = 'true'
  })

  afterEach(() => {
    if (prevTrustProxy === undefined) {
      delete process.env.TRUST_PROXY
    } else {
      process.env.TRUST_PROXY = prevTrustProxy
    }
  })

  it('allows unauthenticated access to /login, /signup, and /check-email', async () => {
    for (const path of ['/login', '/signup', '/check-email']) {
      const res = await proxy(makeReq(path, { forwardedProto: 'https' }))
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
    }
  })

  it('redirects unauthenticated requests from /experience, /personal, /playflow, and nested /playflow/* to https /login', async () => {
    for (const path of ['/experience', '/personal', '/playflow', '/playflow/blackjack', '/playflow/rooms/abc123']) {
      const res = await proxy(makeReq(path, { forwardedProto: 'https' }))
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBe(
        `https://172.198.128.166/login?from=${encodeURIComponent(path)}`,
      )
    }
  })

  it('clear-session expires both lifeflow_session and lifeflow_admin_session with matching Path=/ and Secure attributes', async () => {
    const res = await clearSessionGet(makeReq('/api/auth/clear-session?reason=session_expired', { forwardedProto: 'https' }))
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://172.198.128.166/login?reason=session_expired')
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : []
    const joined = setCookies.join('\n')
    expect(joined).toContain('lifeflow_session=')
    expect(joined).toContain('lifeflow_admin_session=')
    expect(joined).toContain('Path=/')
    expect(joined).toContain('Max-Age=0')
    expect(joined).toContain('Secure')
  })

  it('redirects valid verified sessions away from /login to /experience and allows /experience', async () => {
    const sealed = await sealSessionData({
      userId: '507f1f77bcf86cd799439011',
      name: 'Test User',
      email: 'test@example.com',
      isLoggedIn: true,
      emailVerified: true,
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
    })
    const cookie = `lifeflow_session=${sealed}`

    const loginRes = await proxy(makeReq('/login', { cookie, forwardedProto: 'https' }))
    expect(loginRes.status).toBe(307)
    expect(loginRes.headers.get('location')).toBe('https://172.198.128.166/experience')

    const expRes = await proxy(makeReq('/experience', { cookie, forwardedProto: 'https' }))
    expect(expRes.status).toBe(200)
  })

  it('does NOT redirect /login -> /experience when session is expired or ?reason= is set', async () => {
    const expired = await sealSessionData({
      userId: '507f1f77bcf86cd799439011',
      name: 'Test User',
      email: 'test@example.com',
      isLoggedIn: true,
      emailVerified: true,
      loginAt: Date.now() - 48 * 60 * 60 * 1000,
      lastActiveAt: Date.now() - 48 * 60 * 60 * 1000,
    })
    const cookie = `lifeflow_session=${expired}`

    const expiredLoginRes = await proxy(makeReq('/login', { cookie, forwardedProto: 'https' }))
    expect(expiredLoginRes.status).toBe(200)
    expect(expiredLoginRes.headers.get('location')).toBeNull()

    const reasonLoginRes = await proxy(
      makeReq('/login?reason=session_expired', { cookie, forwardedProto: 'https' }),
    )
    expect(reasonLoginRes.status).toBe(200)
    expect(reasonLoginRes.headers.get('location')).toBeNull()
  })
})
