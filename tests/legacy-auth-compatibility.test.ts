import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AuthSession from '@/models/AuthSession'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { hashSubmittedOtp } from '@/lib/auth/otp'
import { POST as loginPOST } from '@/app/api/auth/login/route'
import { POST as refreshPOST } from '@/app/api/auth/refresh/route'
import { GET as meGET } from '@/app/api/auth/me/route'
import { POST as forgotPasswordPOST } from '@/app/api/auth/forgot-password/route'
import { POST as verifyOtpPOST } from '@/app/api/auth/forgot-password/verify-otp/route'
import { POST as resetPasswordPOST } from '@/app/api/auth/reset-password/route'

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

describe('Legacy User Authentication Compatibility Suite', () => {
  let mongod: MongoMemoryServer | null = null

  async function ensureDb() {
    if (!mongod) {
      await dbModule.invalidateDBCache()
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect()
      }
      mongod = await MongoMemoryServer.create()
    }
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_legacy_auth_test')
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

  function makeJsonReq(url: string, body?: unknown, headers?: Record<string, string>) {
    return new NextRequest(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '127.0.0.1',
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  }

  it('authenticates legacy bcrypt ($2a$10$) account missing modern optional fields', async () => {
    await ensureDb()
    const email = 'legacy.2a@example.com'
    const pw = 'LegacyPass!2024'
    const hash2b = await bcrypt.hash(pw, 10)
    const hash2a = `$2a$${hash2b.slice(4)}`

    await mongoose.connection.db!.collection('users').insertOne({
      publicId: 'LF-LEG2A001',
      name: 'Legacy 2a User',
      email,
      passwordHash: hash2a,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      createdAt: new Date('2025-01-01T00:00:00Z'),
      updatedAt: new Date('2025-01-01T00:00:00Z'),
    })

    const res = await loginPOST(makeJsonReq('http://localhost:3000/api/auth/login', { email, password: pw }))
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.redirectTo).toBe('/experience')
    expect(cookieJar.has('lifeflow_session')).toBe(true)
  })

  it('authenticates legacy bcryptjs ($2y$10$) account via prefix normalization', async () => {
    await ensureDb()
    const email = 'legacy.2y@example.com'
    const pw = 'LegacyPass!2024'
    const hash2b = await bcrypt.hash(pw, 10)
    const hash2y = `$2y$${hash2b.slice(4)}`

    await mongoose.connection.db!.collection('users').insertOne({
      publicId: 'LF-LEG2Y001',
      name: 'Legacy 2y User',
      email,
      passwordHash: hash2y,
      emailVerified: true,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      createdAt: new Date('2025-01-01T00:00:00Z'),
      updatedAt: new Date('2025-01-01T00:00:00Z'),
    })

    const res = await loginPOST(makeJsonReq('http://localhost:3000/api/auth/login', { email, password: pw }))
    expect(res.status).toBe(200)
  })

  it('authenticates current ($2b$12$) account and normalizes uppercase + surrounding spaces', async () => {
    await ensureDb()
    const email = 'current.user@example.com'
    const pw = 'CurrentStrong!99'
    const passwordHash = await bcrypt.hash(pw, 12)

    await User.create({
      publicId: 'LF-CURR001',
      name: 'Current User',
      email,
      passwordHash,
      emailVerified: true,
      accountStatus: 'active',
    })

    const res = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: '  CURRENT.USER@EXAMPLE.COM  ',
        password: pw,
      }),
    )
    expect(res.status).toBe(200)
    const meRes = await meGET()
    const meJson = await meRes.json()
    expect(meRes.status).toBe(200)
    expect(meJson.user.email).toBe(email)
  })

  it('rejects invalid password (401), unknown user (401), and suspended account (403)', async () => {
    await ensureDb()
    const passwordHash = await bcrypt.hash('ValidPass!123', 10)
    await User.create({
      publicId: 'LF-ACTIVE01',
      name: 'Active User',
      email: 'active@example.com',
      passwordHash,
      emailVerified: true,
      accountStatus: 'active',
    })
    await User.create({
      publicId: 'LF-SUSP01',
      name: 'Suspended User',
      email: 'suspended@example.com',
      passwordHash,
      emailVerified: true,
      accountStatus: 'suspended',
    })

    const badPwRes = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'active@example.com',
        password: 'WrongPassword!123',
      }),
    )
    expect(badPwRes.status).toBe(401)

    const unknownRes = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'nobody@example.com',
        password: 'ValidPass!123',
      }),
    )
    expect(unknownRes.status).toBe(401)

    const suspRes = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'suspended@example.com',
        password: 'ValidPass!123',
      }),
    )
    expect(suspRes.status).toBe(403)
    const suspJson = await suspRes.json()
    expect(suspJson.code).toBe('ACCOUNT_SUSPENDED')
  })

  it('allows fresh login after missing or expired refresh token (401)', async () => {
    await ensureDb()
    const email = 'refresh.indep@example.com'
    const pw = 'RefreshPass!123'
    await User.create({
      publicId: 'LF-REFR001',
      name: 'Refresh User',
      email,
      passwordHash: await bcrypt.hash(pw, 10),
      emailVerified: true,
      accountStatus: 'active',
    })

    const r1 = await refreshPOST(makeJsonReq('http://localhost:3000/api/auth/refresh', {}))
    expect(r1.status).toBe(401)

    const r2 = await refreshPOST(
      makeJsonReq('http://localhost:3000/api/auth/refresh', { refreshToken: 'expired.invalid.token' }),
    )
    expect(r2.status).toBe(401)

    const loginRes = await loginPOST(makeJsonReq('http://localhost:3000/api/auth/login', { email, password: pw }))
    expect(loginRes.status).toBe(200)
  })

  it('returns 503 DATABASE_UNAVAILABLE (not 401) when MongoDB is unavailable', async () => {
    await ensureDb()
    vi.spyOn(dbModule, 'connectDB').mockRejectedValueOnce(
      new Error('connection 20 to 159.41.196.111:27017 timed out'),
    )

    const res = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', {
        email: 'any@example.com',
        password: 'AnyPassword!123',
      }),
    )
    expect(res.status).toBe(503)
    const json = await res.json()
    expect(json.code).toBe('DATABASE_UNAVAILABLE')
  })

  it('supports password reset and subsequent login with new password', async () => {
    await ensureDb()
    const email = 'reset.legacy@example.com'
    const oldPw = 'OldLegacy!123'
    const newPw = 'NewLegacy!456'
    const user = await User.create({
      publicId: 'LF-RST001',
      name: 'Reset Legacy User',
      email,
      passwordHash: await bcrypt.hash(oldPw, 10),
      emailVerified: true,
      accountStatus: 'active',
    })

    const forgotRes = await forgotPasswordPOST(
      makeJsonReq('http://localhost:3000/api/auth/forgot-password', { email }),
    )
    expect(forgotRes.status).toBe(200)

    const rawOtp = '123456'
    await AuthOtpChallenge.updateOne(
      { userId: String(user._id), purpose: 'password_reset', used: false },
      { $set: { otpHash: hashSubmittedOtp(rawOtp) } },
    )

    const verifyRes = await verifyOtpPOST(
      makeJsonReq('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        email,
        otp: rawOtp,
      }),
    )
    expect(verifyRes.status).toBe(200)
    const verifyJson = await verifyRes.json()
    expect(typeof verifyJson.resetToken).toBe('string')

    const resetRes = await resetPasswordPOST(
      makeJsonReq('http://localhost:3000/api/auth/reset-password', {
        resetToken: verifyJson.resetToken,
        password: newPw,
        confirmPassword: newPw,
      }),
    )
    expect(resetRes.status).toBe(200)

    const oldLogin = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', { email, password: oldPw }),
    )
    expect(oldLogin.status).toBe(401)

    const newLogin = await loginPOST(
      makeJsonReq('http://localhost:3000/api/auth/login', { email, password: newPw }),
    )
    expect(newLogin.status).toBe(200)
  })
})
