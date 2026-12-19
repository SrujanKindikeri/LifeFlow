import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AuthSession from '@/models/AuthSession'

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

describe('LifeFlow Login Resilience, Refresh Independence & MongoDB Timeout Recovery', () => {
  let mongod: MongoMemoryServer | null = null

  async function ensureDb() {
    if (!mongod) mongod = await MongoMemoryServer.create()
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_login_resilience_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await dbModule.connectDB()
  }

  afterEach(async () => {
    cookieJar.clear()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([User.deleteMany({}), AuthSession.deleteMany({})])
    }
  })

  afterAll(async () => {
    await dbModule.closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
  })

  async function seedUser(params: {
    email: string
    password: string
    publicId: string
    emailVerified?: boolean
  }) {
    const hash = await bcrypt.hash(params.password, 10)
    return User.create({
      publicId: params.publicId,
      name: 'Test User',
      email: params.email.toLowerCase(),
      passwordHash: hash,
      emailVerified: params.emailVerified ?? true,
      accountStatus: 'active',
    })
  }

  it('classifies MongoDB socket timeouts and pool errors accurately', () => {
    expect(
      dbModule.isDatabaseUnavailableError(
        new Error('connection 20 to 159.41.196.111:27017 timed out'),
      ),
    ).toBe(true)
    expect(dbModule.isDatabaseUnavailableError(new Error('read ECONNRESET'))).toBe(true)
    expect(dbModule.isDatabaseUnavailableError({ name: 'MongoPoolClearedError', message: 'pool cleared' })).toBe(true)
    expect(dbModule.isDatabaseUnavailableError(new Error('Invalid email or password'))).toBe(false)
  })

  it('covers valid login, invalid password, unknown email, unverified email, missing/expired refresh, logout, and second user login', async () => {
    await ensureDb()
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')
    const { POST: refreshPOST } = await import('@/app/api/auth/refresh/route')
    const { POST: logoutPOST } = await import('@/app/api/auth/logout/route')
    const { GET: meGET } = await import('@/app/api/auth/me/route')

    await seedUser({ email: 'user1@example.com', password: 'Password123!', publicId: 'LF-U1' })
    await seedUser({ email: 'user2@example.com', password: 'Password456!', publicId: 'LF-U2' })
    await seedUser({
      email: 'unverified@example.com',
      password: 'Password789!',
      publicId: 'LF-U3',
      emailVerified: false,
    })

    // 4. Missing refresh token -> 401 REFRESH_MISSING (must not block login)
    const missingRefreshRes = await refreshPOST(
      new NextRequest('http://localhost:3000/api/auth/refresh', { method: 'POST' }),
    )
    expect(missingRefreshRes.status).toBe(401)

    // 5. Expired/invalid refresh token -> 401 REFRESH_INVALID (must not block login)
    const badRefreshRes = await refreshPOST(
      new NextRequest('http://localhost:3000/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'expired_or_invalid_refresh_token_value_12345' }),
      }),
    )
    expect(badRefreshRes.status).toBe(401)

    // 3. Unknown email -> 401
    const unknownRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'Password123!' }),
      }),
    )
    expect(unknownRes.status).toBe(401)

    // 2. Invalid password -> 401
    const badPwRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
        body: JSON.stringify({ email: 'user1@example.com', password: 'WrongPassword!' }),
      }),
    )
    expect(badPwRes.status).toBe(401)

    // Unverified user -> 403 EMAIL_NOT_VERIFIED (not timeout)
    const unverifiedRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
        body: JSON.stringify({ email: 'unverified@example.com', password: 'Password789!' }),
      }),
    )
    expect(unverifiedRes.status).toBe(403)
    const unverifiedJson = (await unverifiedRes.json()) as { code: string }
    expect(unverifiedJson.code).toBe('EMAIL_NOT_VERIFIED')

    // 1. Valid existing user login -> 200
    const loginRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
        body: JSON.stringify({ email: 'User1@Example.com', password: 'Password123!', rememberMe: true }),
      }),
    )
    expect(loginRes.status).toBe(200)
    const loginJson = (await loginRes.json()) as { user: { email: string } }
    expect(loginJson.user.email).toBe('user1@example.com')

    // 8. Session persistence across page refresh (/api/auth/me)
    const meRes = await meGET()
    expect(meRes.status).toBe(200)
    const meJson = (await meRes.json()) as { user: { email: string } }
    expect(meJson.user.email).toBe('user1@example.com')

    // 9. Logout and subsequent login
    const logoutRes = await logoutPOST(
      new NextRequest('http://localhost:3000/api/auth/logout', { method: 'POST' }),
    )
    expect(logoutRes.status).toBe(200)
    const meAfterLogout = await meGET()
    expect(meAfterLogout.status).toBe(401)

    // 10. Login from second existing user account -> 200
    const user2Res = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
        body: JSON.stringify({ email: 'user2@example.com', password: 'Password456!' }),
      }),
    )
    expect(user2Res.status).toBe(200)
    const meUser2 = await meGET()
    expect(meUser2.status).toBe(200)
    const meUser2Json = (await meUser2.json()) as { user: { email: string } }
    expect(meUser2Json.user.email).toBe('user2@example.com')

    // Account with large 2MB avatar still logs in quickly without loading avatar
    const bigAvatarHash = await bcrypt.hash('BigAvatar123!', 10)
    await User.create({
      publicId: 'LF-BIGAV',
      name: 'Big Avatar User',
      email: 'bigavatar@example.com',
      passwordHash: bigAvatarHash,
      emailVerified: true,
      accountStatus: 'active',
      avatar: 'data:image/png;base64,' + 'A'.repeat(2_000_000),
    })
    const bigAvRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
        body: JSON.stringify({ email: 'bigavatar@example.com', password: 'BigAvatar123!' }),
      }),
    )
    expect(bigAvRes.status).toBe(200)
  })

  it('returns 503 DATABASE_UNAVAILABLE when DB times out and recovers cleanly on the next request', async () => {
    await ensureDb()
    await seedUser({ email: 'recover@example.com', password: 'Password123!', publicId: 'LF-REC' })
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')

    const connectSpy = vi
      .spyOn(dbModule, 'connectDB')
      .mockRejectedValueOnce(new Error('connection 20 to 159.41.196.111:27017 timed out'))
    const invalidateSpy = vi.spyOn(dbModule, 'invalidateDBCache')

    // 6. Database unavailable -> 503 DATABASE_UNAVAILABLE cleanly without hanging
    const failRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.6' },
        body: JSON.stringify({ email: 'recover@example.com', password: 'Password123!' }),
      }),
    )
    expect(failRes.status).toBe(503)
    const failJson = (await failRes.json()) as { code: string }
    expect(failJson.code).toBe('DATABASE_UNAVAILABLE')
    expect(invalidateSpy).toHaveBeenCalledTimes(1)

    // 7. Restore DB connection and verify immediate reconnect + login success
    connectSpy.mockRestore()
    const okRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
        body: JSON.stringify({ email: 'recover@example.com', password: 'Password123!' }),
      }),
    )
    expect(okRes.status).toBe(200)
  })
})
