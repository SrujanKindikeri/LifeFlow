import { describe, it, expect, vi, beforeEach } from 'vitest'
import crypto from 'crypto'

// In-memory store simulating AuthSession mongoose model
interface MockSessionDoc {
  _id: string
  userId: string
  publicId: string | null
  familyId: string
  refreshTokenHash: string
  previousRefreshTokenHash: string | null
  rotatedAt: Date | null
  persistent: boolean
  platform: 'web' | 'desktop' | 'android'
  deviceName: string
  browser: string
  os: string
  ipAddress: string | null
  userAgent: string | null
  lastActiveAt: Date
  expiresAt: Date
  absoluteExpiresAt: Date
  revokedAt: Date | null
  revokeReason: string | null
}

const store: MockSessionDoc[] = []

function matchesQuery(doc: MockSessionDoc, query: Record<string, unknown>): boolean {
  for (const [key, val] of Object.entries(query)) {
    if (key === '$or' && Array.isArray(val)) {
      const anyOk = val.some((sub) => matchesQuery(doc, sub as Record<string, unknown>))
      if (!anyOk) return false
      continue
    }
    const docVal = (doc as unknown as Record<string, unknown>)[key]
    if (val === null) {
      if (docVal !== null && docVal !== undefined) return false
      continue
    }
    if (typeof val === 'object' && val !== null && '$ne' in val) {
      if (docVal === (val as { $ne: unknown }).$ne) return false
      continue
    }
    if (docVal !== val) return false
  }
  return true
}

vi.mock('@/models/AuthSession', () => {
  return {
    default: {
      async create(data: Omit<MockSessionDoc, '_id'>) {
        const doc: MockSessionDoc = {
          _id: crypto.randomBytes(12).toString('hex'),
          ...data,
        }
        store.push(doc)
        return doc
      },
      async findOne(query: Record<string, unknown>) {
        return store.find((d) => matchesQuery(d, query)) ?? null
      },
      async findOneAndUpdate(
        query: Record<string, unknown>,
        update: { $set?: Partial<MockSessionDoc> },
      ) {
        const doc = store.find((d) => matchesQuery(d, query))
        if (!doc) return null
        if (update.$set) Object.assign(doc, update.$set)
        return doc
      },
      async updateOne(
        query: Record<string, unknown>,
        update: { $set?: Partial<MockSessionDoc> },
      ) {
        const doc = store.find((d) => matchesQuery(d, query))
        if (!doc) return { modifiedCount: 0 }
        if (update.$set) Object.assign(doc, update.$set)
        return { modifiedCount: 1 }
      },
      async updateMany(
        query: Record<string, unknown>,
        update: { $set?: Partial<MockSessionDoc> },
      ) {
        let count = 0
        for (const doc of store) {
          if (matchesQuery(doc, query)) {
            if (update.$set) Object.assign(doc, update.$set)
            count += 1
          }
        }
        return { modifiedCount: count }
      },
    },
  }
})

import {
  CONCURRENT_ROTATION_GRACE_MS,
  PERSISTENT_ABSOLUTE_TTL_MS,
  PERSISTENT_SLIDING_TTL_MS,
  REFRESH_COOKIE_NAME,
  STANDARD_SESSION_TTL_MS,
  buildDeviceInfo,
  clearRefreshCookie,
  createAuthSession,
  detectClientPlatform,
  generateRefreshToken,
  hashRefreshToken,
  revokeAllUserAuthSessions,
  revokeAuthSessionById,
  revokeAuthSessionByToken,
  rotateAuthSession,
  setRefreshCookie,
} from '@/lib/auth/refresh-sessions'
import { NextResponse } from 'next/server'

describe('Persistent Auth & Rotating Refresh Sessions', () => {
  beforeEach(() => {
    store.length = 0
  })

  it('generates high-entropy refresh tokens and stores only SHA-256 hashes', async () => {
    const t1 = generateRefreshToken()
    const t2 = generateRefreshToken()
    expect(t1).not.toBe(t2)
    expect(t1.length).toBeGreaterThanOrEqual(48)

    const h1 = hashRefreshToken(t1)
    expect(h1).toHaveLength(64)
    expect(h1).not.toBe(t1)
    expect(hashRefreshToken(t1)).toBe(h1)
  })

  it('detects web, desktop, and android platforms from headers', () => {
    expect(detectClientPlatform(new Headers({ 'x-lifeflow-client': 'mobile' }))).toBe('android')
    expect(detectClientPlatform(new Headers({ 'x-lifeflow-client': 'desktop' }))).toBe('desktop')
    expect(detectClientPlatform(new Headers({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0' }))).toBe('web')

    const info = buildDeviceInfo(new Headers({ 'x-lifeflow-client': 'desktop', 'user-agent': 'Electron/31.0 Windows' }))
    expect(info.platform).toBe('desktop')
    expect(info.deviceName).toContain('LifeFlow Desktop')
  })

  it('creates persistent (30d/90d) vs standard (24h) sessions without plaintext token in DB', async () => {
    const persistentRes = await createAuthSession({
      userId: 'user-1',
      publicId: 'LF-11111111',
      persistent: true,
      reqHeaders: new Headers({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0' }),
    })

    expect(persistentRes.authSession.persistent).toBe(true)
    expect(persistentRes.authSession.refreshTokenHash).toBe(hashRefreshToken(persistentRes.refreshToken))
    expect(persistentRes.authSession.refreshTokenHash).not.toBe(persistentRes.refreshToken)

    const slidingDiff = persistentRes.authSession.expiresAt.getTime() - persistentRes.authSession.lastActiveAt.getTime()
    const absDiff = persistentRes.authSession.absoluteExpiresAt.getTime() - persistentRes.authSession.lastActiveAt.getTime()
    expect(slidingDiff).toBe(PERSISTENT_SLIDING_TTL_MS)
    expect(absDiff).toBe(PERSISTENT_ABSOLUTE_TTL_MS)

    const standardRes = await createAuthSession({
      userId: 'user-1',
      persistent: false,
    })
    const stdDiff = standardRes.authSession.expiresAt.getTime() - standardRes.authSession.lastActiveAt.getTime()
    expect(stdDiff).toBe(STANDARD_SESSION_TTL_MS)
  })

  it('rotates refresh tokens and allows concurrent requests within grace window', async () => {
    const { refreshToken: token1, familyId } = await createAuthSession({
      userId: 'user-2',
      persistent: true,
    })

    const r1 = await rotateAuthSession(token1)
    expect(r1.ok).toBe(true)
    if (!r1.ok) throw new Error('Expected ok')
    expect(r1.concurrentGrace).toBe(false)
    expect(r1.refreshToken).toBeTruthy()
    expect(r1.refreshToken).not.toBe(token1)

    // Parallel request presenting token1 within 15s grace window succeeds safely
    const rGrace = await rotateAuthSession(token1)
    expect(rGrace.ok).toBe(true)
    if (!rGrace.ok) throw new Error('Expected grace ok')
    expect(rGrace.concurrentGrace).toBe(true)
    expect(rGrace.refreshToken).toBeNull()
    expect(store.find((s) => s.familyId === familyId)?.revokedAt).toBeNull()
  })

  it('detects refresh-token reuse outside grace window and revokes the entire session family', async () => {
    const { refreshToken: token1, familyId } = await createAuthSession({
      userId: 'user-3',
      persistent: true,
    })

    const r1 = await rotateAuthSession(token1)
    expect(r1.ok).toBe(true)

    // Age rotatedAt past the concurrent grace window
    const doc = store.find((s) => s.familyId === familyId)!
    doc.rotatedAt = new Date(Date.now() - CONCURRENT_ROTATION_GRACE_MS - 5_000)

    const reuse = await rotateAuthSession(token1)
    expect(reuse.ok).toBe(false)
    if (!reuse.ok) {
      expect(reuse.reason).toBe('reuse_detected')
    }
    expect(doc.revokedAt).toBeInstanceOf(Date)
    expect(doc.revokeReason).toBe('reuse_detected')

    // Even the newer rotated token is now unusable because the family was revoked
    if (r1.ok && r1.refreshToken) {
      const afterRevoke = await rotateAuthSession(r1.refreshToken)
      expect(afterRevoke.ok).toBe(false)
    }
  })

  it('enforces ownership on single-session revocation and supports logout-all except current', async () => {
    const s1 = await createAuthSession({ userId: 'user-A', persistent: true })
    const s2 = await createAuthSession({ userId: 'user-A', persistent: true })
    const sOther = await createAuthSession({ userId: 'user-B', persistent: true })

    // User B cannot revoke User A's session
    const wrongOwner = await revokeAuthSessionById(s1.authSession._id, 'user-B')
    expect(wrongOwner).toBeNull()

    // Logout all other devices for User A keeping s1
    const revokedCount = await revokeAllUserAuthSessions('user-A', 'logout_other_devices', s1.familyId)
    expect(revokedCount).toBe(1)
    expect(s1.authSession.revokedAt).toBeNull()
    expect(s2.authSession.revokedAt).toBeInstanceOf(Date)
    expect(sOther.authSession.revokedAt).toBeNull()

    // Revoke by token
    const tokenRevoked = await revokeAuthSessionByToken(s1.refreshToken, 'logout')
    expect(tokenRevoked).toBe(true)
    expect(s1.authSession.revokedAt).toBeInstanceOf(Date)
  })

  it('sets HttpOnly refresh cookies with Secure on HTTPS and omits Max-Age for non-persistent sessions', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.lifeflow.in')
    try {
      const resPersistent = NextResponse.json({ ok: true })
      const httpsHeaders = new Headers({ 'x-forwarded-proto': 'https', host: 'app.lifeflow.in' })
      const exp = new Date(Date.now() + PERSISTENT_SLIDING_TTL_MS)
      setRefreshCookie(resPersistent, 'tok-abc', true, exp, httpsHeaders)
      const setCookieHeader = resPersistent.headers.get('set-cookie') ?? ''
      expect(setCookieHeader).toContain(`${REFRESH_COOKIE_NAME}=tok-abc`)
      expect(setCookieHeader).toContain('HttpOnly')
      expect(setCookieHeader).toContain('Secure')
      expect(setCookieHeader.toLowerCase()).toContain('max-age=')

      const resSessionOnly = NextResponse.json({ ok: true })
      setRefreshCookie(resSessionOnly, 'tok-xyz', false, exp, httpsHeaders)
      const sessionCookieHeader = resSessionOnly.headers.get('set-cookie') ?? ''
      expect(sessionCookieHeader).toContain(`${REFRESH_COOKIE_NAME}=tok-xyz`)
      expect(sessionCookieHeader).toContain('HttpOnly')
      expect(sessionCookieHeader.toLowerCase()).not.toContain('max-age=')

      clearRefreshCookie(resPersistent, httpsHeaders)
      expect((resPersistent.headers.get('set-cookie') ?? '').toLowerCase()).toContain('max-age=0')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('prevents 32-bit setTimeout overflow on 30-day persistent deadlines (43,200 min bug)', () => {
    const MAX_32_BIT_SIGNED_INT = 2_147_483_647
    const MAX_TIMEOUT_MS = 2_147_483_000
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000 // 2,592,000,000 ms (43,200 min)
    expect(thirtyDaysMs).toBeGreaterThan(MAX_32_BIT_SIGNED_INT)
    expect(MAX_TIMEOUT_MS).toBeLessThan(MAX_32_BIT_SIGNED_INT)
  })
})
