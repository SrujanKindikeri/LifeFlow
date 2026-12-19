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
    if (!mongod) mongod = await MongoMemoryServer.create()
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
      expect(json.redirectTo).toBe('/app/dashboard')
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
