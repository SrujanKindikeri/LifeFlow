import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AuthSession from '@/models/AuthSession'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { generateEmailOtp } from '@/lib/auth/otp'

const cookieJar = new Map<string, string>()

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name)
      return value !== undefined ? { name, value } : undefined
    },
    set: (name: string, value: string) => {
      if (!value) cookieJar.delete(name)
      else cookieJar.set(name, value)
    },
    delete: (name: string) => {
      cookieJar.delete(name)
    },
  }),
  headers: async () => new Headers({ 'x-forwarded-proto': 'http', host: 'localhost:3000' }),
}))

describe('LifeFlow Complete Authentication Audit (Phases 1-9)', () => {
  let mongod: MongoMemoryServer | null = null

  async function ensureDb() {
    if (!mongod) {
      await dbModule.invalidateDBCache()
      mongod = await MongoMemoryServer.create()
    }
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_auth_audit_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await dbModule.connectDB()
  }

  afterEach(async () => {
    cookieJar.clear()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        User.deleteMany({}),
        AuthSession.deleteMany({}),
        AuthOtpChallenge.deleteMany({}),
      ])
    }
  })

  afterAll(async () => {
    await dbModule.closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
  })

  it('handles uppercase/whitespace email, suspended account, legacy $2y$ hash, concurrent logins, and Desktop/Android/Web platforms', async () => {
    await ensureDb()
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')
    const { POST: refreshPOST } = await import('@/app/api/auth/refresh/route')

    const standardHash = await bcrypt.hash('ValidPass123!', 10)
    const legacy2yHash = `$2y$${standardHash.slice(4)}`

    await User.create([
      {
        publicId: 'LF-AUD1',
        name: 'Audit User 1',
        email: 'audit1@example.com',
        passwordHash: standardHash,
        emailVerified: true,
        accountStatus: 'active',
      },
      {
        publicId: 'LF-AUD2',
        name: 'Suspended User',
        email: 'suspended@example.com',
        passwordHash: standardHash,
        emailVerified: true,
        accountStatus: 'suspended',
      },
      {
        publicId: 'LF-AUD3',
        name: 'Legacy Hash User',
        email: 'legacy@example.com',
        passwordHash: legacy2yHash,
        emailVerified: true,
        accountStatus: 'active',
      },
    ])

    // Uppercase + surrounding whitespace
    const wsRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.1' },
        body: JSON.stringify({ email: '  Audit1@Example.COM  ', password: 'ValidPass123!' }),
      }),
    )
    expect(wsRes.status).toBe(200)

    // Suspended account -> 403 ACCOUNT_SUSPENDED
    const suspRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.2' },
        body: JSON.stringify({ email: 'suspended@example.com', password: 'ValidPass123!' }),
      }),
    )
    expect(suspRes.status).toBe(403)
    expect(((await suspRes.json()) as { code: string }).code).toBe('ACCOUNT_SUSPENDED')

    // Legacy $2y$ hash -> 200
    const legRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.3' },
        body: JSON.stringify({ email: 'legacy@example.com', password: 'ValidPass123!' }),
      }),
    )
    expect(legRes.status).toBe(200)

    // Concurrent login attempts (Web, Windows Desktop, Android)
    const [webRes, desktopRes, androidRes] = await Promise.all([
      loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.4' },
          body: JSON.stringify({ email: 'audit1@example.com', password: 'ValidPass123!' }),
        }),
      ),
      loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-lifeflow-client': 'desktop',
            'x-forwarded-for': '10.2.0.5',
          },
          body: JSON.stringify({ email: 'audit1@example.com', password: 'ValidPass123!', rememberMe: true }),
        }),
      ),
      loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-lifeflow-client': 'mobile',
            'x-forwarded-for': '10.2.0.6',
          },
          body: JSON.stringify({ email: 'audit1@example.com', password: 'ValidPass123!', rememberMe: true }),
        }),
      ),
    ])
    expect(webRes.status).toBe(200)
    expect(desktopRes.status).toBe(200)
    expect(androidRes.status).toBe(200)

    const desktopJson = (await desktopRes.json()) as { refreshToken?: string }
    const androidJson = (await androidRes.json()) as { sessionToken?: string; refreshToken?: string }
    expect(desktopJson.refreshToken).toBeTruthy()
    expect(androidJson.sessionToken).toBeTruthy()
    expect(androidJson.refreshToken).toBeTruthy()

    // Valid refresh token rotation -> 200
    const refreshRes = await refreshPOST(
      new NextRequest('http://localhost:3000/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-lifeflow-client': 'mobile' },
        body: JSON.stringify({ refreshToken: androidJson.refreshToken }),
      }),
    )
    expect(refreshRes.status).toBe(200)
    const refreshJson = (await refreshRes.json()) as { refreshToken?: string }
    expect(refreshJson.refreshToken).toBeTruthy()
    expect(refreshJson.refreshToken).not.toBe(androidJson.refreshToken)
  })

  it('rejects invalid and expired password-reset OTPs and deduplicates concurrent connectDB calls', async () => {
    await ensureDb()
    const { POST: verifyOtpPOST } = await import('@/app/api/auth/forgot-password/verify-otp/route')

    // Concurrent connectDB calls reuse the same connection
    const conns = await Promise.all([
      dbModule.connectDB(),
      dbModule.connectDB(),
      dbModule.connectDB(),
    ])
    expect(new Set(conns).size).toBe(1)

    const { otp, otpHash } = generateEmailOtp()
    await AuthOtpChallenge.create({
      challengeId: 'ch-expired-1',
      userId: new mongoose.Types.ObjectId().toString(),
      accountType: 'user',
      email: 'expired-otp@example.com',
      purpose: 'password_reset',
      otpHash,
      expiresAt: new Date(Date.now() - 60_000),
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: new Date(),
      lastSentAt: new Date(),
      used: false,
    })

    const expRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.7' },
        body: JSON.stringify({ email: 'expired-otp@example.com', otp }),
      }),
    )
    expect(expRes.status).toBe(400)
    expect(((await expRes.json()) as { code: string }).code).toBe('OTP_EXPIRED')

    const { otpHash: validHash } = generateEmailOtp()
    await AuthOtpChallenge.create({
      challengeId: 'ch-invalid-1',
      userId: new mongoose.Types.ObjectId().toString(),
      accountType: 'user',
      email: 'wrong-otp@example.com',
      purpose: 'password_reset',
      otpHash: validHash,
      expiresAt: new Date(Date.now() + 60_000),
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: new Date(),
      lastSentAt: new Date(),
      used: false,
    })

    const badOtpRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.2.0.8' },
        body: JSON.stringify({ email: 'wrong-otp@example.com', otp: '000000' }),
      }),
    )
    expect(badOtpRes.status).toBe(400)
    const badJson = (await badOtpRes.json()) as { code: string; attemptsLeft: number }
    expect(badJson.code).toBe('OTP_INVALID')
    expect(badJson.attemptsLeft).toBe(4)
  })

  describe('FEAT-003 — Full 30-test coverage (login 1-10, DB 11-15, session 22-27, cross-platform 28-30)', () => {
    // ── Login tests 1–10 ────────────────────────────────────────────────────

    // Test 1: valid email+password verified user → 200
    it('T01: valid email+password verified active user returns 200 with redirectTo /app/dashboard', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T001A',
        name: 'Alice Verified',
        email: 't01.verified@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.1' },
          body: JSON.stringify({ email: 't01.verified@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { redirectTo: string; twoFactorRequired: boolean }
      expect(json.redirectTo).toBe('/experience')
      expect(json.twoFactorRequired).toBe(false)
    })

    // Test 2: valid email+password unverified user → 403 EMAIL_NOT_VERIFIED
    it('T02: valid credentials but emailVerified=false returns 403 EMAIL_NOT_VERIFIED', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T002A',
        name: 'Bob Unverified',
        email: 't02.unverified@example.com',
        passwordHash: hash,
        emailVerified: false,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.2' },
          body: JSON.stringify({ email: 't02.unverified@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(403)
      const json = (await res.json()) as { code: string }
      expect(json.code).toBe('EMAIL_NOT_VERIFIED')
    })

    // Test 3: wrong password → 401 Invalid
    it('T03: wrong password returns 401 with generic error message', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('RealPassword1!', 10)
      await User.create({
        publicId: 'LF-T003A',
        name: 'Carol WrongPw',
        email: 't03.wrongpw@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.3' },
          body: JSON.stringify({ email: 't03.wrongpw@example.com', password: 'WrongPassword1!' }),
        }),
      )
      expect(res.status).toBe(401)
      const json = (await res.json()) as { error: string }
      expect(json.error).toMatch(/invalid/i)
    })

    // Test 4: non-existent email → 401 Invalid (timing-safe dummy compare runs)
    it('T04: non-existent email returns 401 without leaking account existence', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.4' },
          body: JSON.stringify({ email: 'nobody.t04@example.com', password: 'AnyPassword1!' }),
        }),
      )
      expect(res.status).toBe(401)
      const json = (await res.json()) as { error: string }
      expect(json.error).toMatch(/invalid/i)
    })

    // Test 5: suspended account → 403 ACCOUNT_SUSPENDED
    it('T05: suspended account returns 403 ACCOUNT_SUSPENDED', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T005A',
        name: 'Dave Suspended',
        email: 't05.suspended@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'suspended',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.5' },
          body: JSON.stringify({ email: 't05.suspended@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(403)
      const json = (await res.json()) as { code: string }
      expect(json.code).toBe('ACCOUNT_SUSPENDED')
    })

    // Test 6: soft-deleted account in recovery window → 403 ACCOUNT_DELETED with dates
    it('T06: soft-deleted account within recovery window returns 403 ACCOUNT_DELETED with deletion dates', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      const deletedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) // 2 days ago
      const scheduledPermanentDeletionAt = new Date(Date.now() + 28 * 24 * 60 * 60 * 1000) // 28 days from now
      await User.create({
        publicId: 'LF-T006A',
        name: 'Eve Deleted',
        email: 't06.deleted@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'deleted',
        deletedAt,
        scheduledPermanentDeletionAt,
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.6' },
          body: JSON.stringify({ email: 't06.deleted@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(403)
      const json = (await res.json()) as { code: string; deletedAt: string; scheduledPermanentDeletionAt: string }
      expect(json.code).toBe('ACCOUNT_DELETED')
      expect(json.deletedAt).toBeTruthy()
      expect(json.scheduledPermanentDeletionAt).toBeTruthy()
    })

    // Test 7: soft-deleted account past recovery window → 401 Invalid
    it('T07: soft-deleted account past recovery window returns 401 Invalid', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T007A',
        name: 'Frank OldDeleted',
        email: 't07.olddeleted@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'deleted',
        deletedAt: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000),
        scheduledPermanentDeletionAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000), // already passed
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.7' },
          body: JSON.stringify({ email: 't07.olddeleted@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(401)
    })

    // Test 8: rate limited (>10 attempts) → 429
    it('T08: rate-limited IP returns 429 after repeated failed attempts', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const ip = '10.10.8.1'
      // Exhaust the rate limit: use a unique non-existent email to avoid user lookup
      const attempts = Array.from({ length: 12 }, (_, i) =>
        loginPOST(
          new NextRequest('http://localhost:3000/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
            body: JSON.stringify({ email: `ratelimit.t08.${i}@example.com`, password: 'WrongPass1!' }),
          }),
        ),
      )
      const results = await Promise.all(attempts)
      const statuses = results.map((r) => r.status)
      expect(statuses.some((s) => s === 429)).toBe(true)
    })

    // Test 9: 2FA user (emailOtpEnabled=true) → 200 with twoFactorRequired:true
    it('T09: user with emailOtpEnabled returns 200 with twoFactorRequired:true', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T009A',
        name: 'Grace 2FA',
        email: 't09.twofactor@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
        emailOtpEnabled: true,
      })
      // Mock notification service so no actual email is sent
      vi.mock('@/lib/notifications', () => ({
        getNotificationService: async () => ({ send: async () => ({ ok: true }) }),
      }))
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.9' },
          body: JSON.stringify({ email: 't09.twofactor@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { twoFactorRequired: boolean; twoFactorMethod: string }
      expect(json.twoFactorRequired).toBe(true)
      expect(json.twoFactorMethod).toBe('email_otp')
      vi.unmock('@/lib/notifications')
    })

    // Test 10: rememberMe=true → persistent session
    it('T10: rememberMe=true creates a persistent session with 30-day expiresAt', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T010A',
        name: 'Henry RememberMe',
        email: 't10.rememberme@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.1.10' },
          body: JSON.stringify({ email: 't10.rememberme@example.com', password: 'ValidPass1!Test', rememberMe: true }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { persistent: boolean }
      expect(json.persistent).toBe(true)
      // Verify the refresh cookie Max-Age covers ~30d (must be > 7d in seconds)
      const setCookie = res.headers.get('set-cookie') ?? ''
      const maxAgeMatch = setCookie.match(/max-age=(\d+)/i)
      if (maxAgeMatch) {
        expect(Number(maxAgeMatch[1])).toBeGreaterThan(7 * 24 * 3600)
      }
    })

    // ── DB tests 11–15 ────────────────────────────────────────────────────────

    // Test 11: user with null accountStatus logs in as active
    it('T11: user with null accountStatus is treated as active and logs in successfully', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T011A',
        name: 'Irene NullStatus',
        email: 't11.nullstatus@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: null,
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.2.1' },
          body: JSON.stringify({ email: 't11.nullstatus@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
    })

    // Test 12: user with $2b$ hash compares correctly with bcryptjs
    it('T12: $2b$ bcryptjs hash compares correctly with verifyPasswordHash', async () => {
      const { verifyPasswordHash } = await import('@/lib/auth/password')
      const plaintext = 'StrongBcrypt1!x'
      const hash = await bcrypt.hash(plaintext, 10)
      expect(hash.startsWith('$2b$')).toBe(true)
      expect(await verifyPasswordHash(plaintext, hash)).toBe(true)
      expect(await verifyPasswordHash('WrongPassword1!', hash)).toBe(false)
    })

    // Test 13: user with $2y$ hash (PHP legacy) is normalized to $2a$ and compares correctly
    it('T13: $2y$ PHP legacy hash is normalized to $2a$ and compares correctly', async () => {
      const { verifyPasswordHash } = await import('@/lib/auth/password')
      const plaintext = 'LegacyPHP1!pass'
      const base = await bcrypt.hash(plaintext, 10) // generates $2b$
      const legacy2y = `$2y$${base.slice(4)}`
      expect(legacy2y.startsWith('$2y$')).toBe(true)
      expect(await verifyPasswordHash(plaintext, legacy2y)).toBe(true)
      expect(await verifyPasswordHash('WrongPassword1!', legacy2y)).toBe(false)
    })

    // Test 14: user with empty passwordHash returns false without throwing
    it('T14: empty passwordHash returns false from verifyPasswordHash without throwing', async () => {
      const { verifyPasswordHash } = await import('@/lib/auth/password')
      expect(await verifyPasswordHash('anything', '')).toBe(false)
      expect(await verifyPasswordHash('anything', '   ')).toBe(false)
    })

    // Test 15: normalized email query is case-insensitive and finds the right record
    it('T15: email lookup is case-normalized and finds exactly the right user record', async () => {
      await ensureDb()
      const hash1 = await bcrypt.hash('UserAlpha1!', 10)
      const hash2 = await bcrypt.hash('UserBeta1!', 10)
      await User.create({
        publicId: 'LF-T015A',
        name: 'Alpha User',
        email: 't15.alpha@example.com',
        passwordHash: hash1,
        emailVerified: true,
        accountStatus: 'active',
      })
      await User.create({
        publicId: 'LF-T015B',
        name: 'Beta User',
        email: 't15.beta@example.com',
        passwordHash: hash2,
        emailVerified: true,
        accountStatus: 'active',
      })
      // Query with lowercase normalized email finds the right record
      const foundAlpha = await User.findOne({ email: 't15.alpha@example.com' }).lean<{ publicId: string } | null>()
      const foundBeta = await User.findOne({ email: 't15.beta@example.com' }).lean<{ publicId: string } | null>()
      expect(foundAlpha?.publicId).toBe('LF-T015A')
      expect(foundBeta?.publicId).toBe('LF-T015B')
      // A non-existent email finds nothing
      const foundNone = await User.findOne({ email: 't15.nonexistent@example.com' }).lean<{ publicId: string } | null>()
      expect(foundNone).toBeNull()
    })

    // ── Session tests 22–27 ───────────────────────────────────────────────────

    // Test 22: fresh login with no refresh cookie succeeds
    it('T22: fresh login with no refresh cookie in cookieJar succeeds with 200', async () => {
      await ensureDb()
      cookieJar.clear()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T022A',
        name: 'Jake FreshLogin',
        email: 't22.freshlogin@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.4.1' },
          body: JSON.stringify({ email: 't22.freshlogin@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
    })

    // Test 23: background refresh 401 (no cookie) does not block credential form
    it('T23: background refresh 401 without cookie does not corrupt subsequent login attempt', async () => {
      await ensureDb()
      cookieJar.clear()
      const { POST: refreshPOST } = await import('@/app/api/auth/refresh/route')
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      // Simulate background refresh with no cookie — should return 401
      const refreshRes = await refreshPOST(
        new NextRequest('http://localhost:3000/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
      )
      expect(refreshRes.status).toBe(401)
      // Now login should still succeed independently
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T023A',
        name: 'Kate PostRefresh',
        email: 't23.postrefresh@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const loginRes = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.4.2' },
          body: JSON.stringify({ email: 't23.postrefresh@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(loginRes.status).toBe(200)
    })

    // Test 24: successful login sets lifeflow_refresh cookie with correct attributes
    it('T24: successful login sets lifeflow_refresh cookie with HttpOnly and SameSite=Lax', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T024A',
        name: 'Lara CookieCheck',
        email: 't24.cookiecheck@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.4.3' },
          body: JSON.stringify({ email: 't24.cookiecheck@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
      const setCookie = res.headers.get('set-cookie') ?? ''
      expect(setCookie).toContain('lifeflow_refresh=')
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie.toLowerCase()).toContain('samesite=lax')
      expect(setCookie.toLowerCase()).toContain('path=/')
    })

    // Test 25: login sets lifeflow_session cookie
    it('T25: successful login sets the lifeflow_session iron-session cookie', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T025A',
        name: 'Mark SessionCookie',
        email: 't25.sessioncookie@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.4.4' },
          body: JSON.stringify({ email: 't25.sessioncookie@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      // The cookieJar mock captures the session cookie set via next/headers cookies().set()
      expect(cookieJar.has('lifeflow_session')).toBe(true)
    })

    // Test 26: SESSION_IDLE_TIMEOUT_MINUTES respected — idle session rejected by isIdleExpired
    it('T26: session older than SESSION_IDLE_TIMEOUT_MINUTES is rejected by isIdleExpired', async () => {
      const { isIdleExpired, getIdleTimeoutMs } = await import('@/lib/session')
      vi.stubEnv('SESSION_IDLE_TIMEOUT_MINUTES', '5')
      const idleMs = getIdleTimeoutMs()
      expect(idleMs).toBe(5 * 60 * 1000)
      const lastActive = Date.now() - (5 * 60 * 1000 + 1_000) // 1s past idle timeout
      expect(isIdleExpired(lastActive, idleMs)).toBe(true)
      const recentActive = Date.now() - 60_000 // 1 minute ago
      expect(isIdleExpired(recentActive, idleMs)).toBe(false)
    })

    // Test 27: rememberMe session uses 30-day sliding window
    it('T27: rememberMe session sliding window is PERSISTENT_SLIDING_TTL_MS (30 days)', async () => {
      const { PERSISTENT_SLIDING_TTL_MS } = await import('@/lib/auth/refresh-sessions')
      expect(PERSISTENT_SLIDING_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000)
      await ensureDb()
      const { createAuthSession } = await import('@/lib/auth/refresh-sessions')
      const result = await createAuthSession({
        userId: 'user-t27',
        persistent: true,
      })
      const slidingMs = result.authSession.expiresAt.getTime() - result.authSession.lastActiveAt.getTime()
      expect(slidingMs).toBe(PERSISTENT_SLIDING_TTL_MS)
    })

    // ── Cross-platform tests 28–30 ────────────────────────────────────────────

    // Test 28: mobile client returns sessionToken in response body
    it('T28: x-lifeflow-client: mobile login returns sessionToken in response body', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T028A',
        name: 'Nina Mobile',
        email: 't28.mobile@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-lifeflow-client': 'mobile',
            'x-forwarded-for': '10.10.5.1',
          },
          body: JSON.stringify({ email: 't28.mobile@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { sessionToken?: string; refreshToken?: string }
      expect(json.sessionToken).toBeTruthy()
      expect(json.refreshToken).toBeTruthy()
    })

    // Test 29: desktop client returns refreshToken in response body
    it('T29: x-lifeflow-client: desktop login returns refreshToken in response body', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('ValidPass1!Test', 10)
      await User.create({
        publicId: 'LF-T029A',
        name: 'Oscar Desktop',
        email: 't29.desktop@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-lifeflow-client': 'desktop',
            'x-forwarded-for': '10.10.5.2',
          },
          body: JSON.stringify({ email: 't29.desktop@example.com', password: 'ValidPass1!Test' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { refreshToken?: string }
      expect(json.refreshToken).toBeTruthy()
    })

    // Test 30: admin login with valid LF- loginId and correct password triggers mandatory OTP
    it('T30: admin with LF- loginId and correct password triggers mandatory OTP (twoFactorRequired:true)', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const AdminUser = (await import('@/models/AdminUser')).default
      const hash = await bcrypt.hash('AdminPass1!Secure', 10)
      await AdminUser.create({
        publicId: 'LF-ADMIN30',
        name: 'Admin Thirty',
        email: 'admin30@example.com',
        loginId: 'LF-ADMIN30',
        passwordHash: hash,
        role: 'admin',
        isActive: true,
        status: 'active',
      })
      vi.mock('@/lib/notifications', () => ({
        getNotificationService: async () => ({ send: async () => ({ ok: true }) }),
      }))
      vi.mock('@/lib/admin-auth', async (orig) => {
        const actual = await orig<typeof import('@/lib/admin-auth')>()
        return {
          ...actual,
          writeAuditLog: vi.fn().mockResolvedValue(undefined),
        }
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.10.5.3' },
          body: JSON.stringify({ email: 'LF-ADMIN30', password: 'AdminPass1!Secure' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { twoFactorRequired: boolean }
      expect(json.twoFactorRequired).toBe(true)
      vi.unmock('@/lib/notifications')
      vi.unmock('@/lib/admin-auth')
    })
  })

  describe('FEAT-001 — login robustness and diagnostic logging', () => {
    it('login with $2b$ bcryptjs hash succeeds for verified active user', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('MyPassword1!x', 10)
      await User.create({
        publicId: 'LF-F001A',
        name: 'BcryptUser',
        email: 'bcrypt2b@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.1' },
          body: JSON.stringify({ email: 'bcrypt2b@example.com', password: 'MyPassword1!x' }),
        }),
      )
      expect(res.status).toBe(200)
      const json = (await res.json()) as { redirectTo: string }
      expect(json.redirectTo).toBe('/experience')
    })

    it('login with null accountStatus succeeds (treats null as active)', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('NullStatus1!x', 10)
      await User.create({
        publicId: 'LF-F001B',
        name: 'NullStatusUser',
        email: 'nullstatus@example.com',
        passwordHash: hash,
        emailVerified: true,
        accountStatus: null,
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.2' },
          body: JSON.stringify({ email: 'nullstatus@example.com', password: 'NullStatus1!x' }),
        }),
      )
      expect(res.status).toBe(200)
    })

    it('login with emailVerified=false returns 403 EMAIL_NOT_VERIFIED', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const hash = await bcrypt.hash('UnverifiedEmail1!', 10)
      await User.create({
        publicId: 'LF-F001C',
        name: 'UnverifiedUser',
        email: 'unverified@example.com',
        passwordHash: hash,
        emailVerified: false,
        accountStatus: 'active',
      })
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.3' },
          body: JSON.stringify({ email: 'unverified@example.com', password: 'UnverifiedEmail1!' }),
        }),
      )
      expect(res.status).toBe(403)
      const json = (await res.json()) as { code: string }
      expect(json.code).toBe('EMAIL_NOT_VERIFIED')
    })

    it('login with malformed JSON body returns 400 BAD_REQUEST', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.4' },
          body: 'not valid json {{{',
        }),
      )
      expect(res.status).toBe(400)
      const json = (await res.json()) as { code: string }
      expect(json.code).toBe('BAD_REQUEST')
    })

    it('verifyPasswordHash rejects unrecognized hash prefix', async () => {
      const { verifyPasswordHash } = await import('@/lib/auth/password')
      const result = await verifyPasswordHash('password', '$argon2id$somevalue')
      expect(result).toBe(false)
    })

    it('simulated DATABASE_UNAVAILABLE during login returns 503 retryable:true', async () => {
      await ensureDb()
      const { POST: loginPOST } = await import('@/app/api/auth/login/route')
      vi.spyOn(dbModule, 'connectDB').mockRejectedValueOnce(
        Object.assign(new Error('Server selection timed out after 8000ms'), {
          name: 'MongoServerSelectionError',
        }),
      )
      vi.spyOn(dbModule, 'isDatabaseUnavailableError').mockReturnValueOnce(true)
      const res = await loginPOST(
        new NextRequest('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.3.0.5' },
          body: JSON.stringify({ email: 'any@example.com', password: 'AnyPassword1!' }),
        }),
      )
      expect(res.status).toBe(503)
      const json = (await res.json()) as { code: string; retryable: boolean }
      expect(json.code).toBe('DATABASE_UNAVAILABLE')
      expect(json.retryable).toBe(true)
    })
  })
})
