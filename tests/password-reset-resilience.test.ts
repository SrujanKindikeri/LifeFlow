import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AuthSession from '@/models/AuthSession'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'

const sentEmails: Array<{ to: string; subject: string; text?: string; html?: string }> = []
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

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: async (msg: { to: string; subject: string; text?: string; html?: string }) => {
      sentEmails.push(msg)
      return { ok: true }
    },
  }),
}))

describe('LifeFlow Password Reset Resilience & Login Verification', () => {
  let mongod: MongoMemoryServer | null = null

  async function ensureDb() {
    if (!mongod) mongod = await MongoMemoryServer.create()
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_pw_reset_resilience_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await dbModule.connectDB()
  }

  afterEach(async () => {
    sentEmails.length = 0
    cookieJar.clear()
    vi.restoreAllMocks()
    vi.useRealTimers()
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

  it('preserves verified reset token on DB timeout, retries cleanly, revokes old sessions, and logs in with new password', async () => {
    await ensureDb()
    const { POST: forgotPOST } = await import('@/app/api/auth/forgot-password/route')
    const { POST: verifyOtpPOST } = await import('@/app/api/auth/forgot-password/verify-otp/route')
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')

    const oldHash = await bcrypt.hash('OldPassword123!', 10)
    const user = await User.create({
      publicId: 'LF-PWR1',
      name: 'Reset Test User',
      email: 'reset-user@example.com',
      passwordHash: oldHash,
      emailVerified: true,
      accountStatus: 'active',
      avatar: 'data:image/png;base64,' + 'A'.repeat(1_000_000),
    })

    // Seed an active old AuthSession that must be revoked on password reset
    await AuthSession.create({
      userId: user._id,
      publicId: user.publicId,
      familyId: 'fam-old-1',
      refreshTokenHash: 'old-refresh-hash-1234567890abcdef',
      persistent: true,
      platform: 'web',
      deviceName: 'Chrome',
      browser: 'Chrome',
      os: 'Windows',
      lastActiveAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
      absoluteExpiresAt: new Date(Date.now() + 86_400_000),
    })

    // 1. Forgot password -> 200 + OTP email delivered
    const forgotRes = await forgotPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
        body: JSON.stringify({ email: 'reset-user@example.com' }),
      }),
    )
    expect(forgotRes.status).toBe(200)
    expect(sentEmails).toHaveLength(1)
    const otpMatch = (sentEmails[0].text ?? sentEmails[0].html ?? '').match(/\b(\d{6})\b/)
    expect(otpMatch).toBeTruthy()
    const otp = otpMatch![1]

    // 2. Verify OTP -> 200 + resetToken
    const verifyRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.1.0.1' },
        body: JSON.stringify({ email: 'reset-user@example.com', otp }),
      }),
    )
    expect(verifyRes.status).toBe(200)
    const verifyJson = (await verifyRes.json()) as { verified: boolean; resetToken: string }
    expect(verifyJson.verified).toBe(true)
    expect(verifyJson.resetToken).toBeTruthy()

    // 3. Simulate MongoDB timeout during User.updateOne -> 503 DATABASE_UNAVAILABLE
    const updateSpy = vi
      .spyOn(User, 'updateOne')
      .mockImplementationOnce((() => ({
        maxTimeMS: () => Promise.reject(new Error('connection 5 to 159.41.196.111:27017 timed out')),
      })) as never)

    const failedResetRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken: verifyJson.resetToken,
          password: 'NewPassword456!',
          confirmPassword: 'NewPassword456!',
        }),
      }),
    )
    expect(failedResetRes.status).toBe(503)
    const failedResetJson = (await failedResetRes.json()) as { code: string; retryable: boolean }
    expect(failedResetJson.code).toBe('DATABASE_UNAVAILABLE')
    expect(failedResetJson.retryable).toBe(true)

    // Verified challenge token must STILL exist in DB (not consumed before password commit!)
    const challengeAfterFail = await AuthOtpChallenge.findOne({ userId: String(user._id) }).lean()
    expect(challengeAfterFail?.verifiedTokenHash).toBeTruthy()
    updateSpy.mockRestore()

    // 4. Retry with the SAME resetToken after DB recovers -> 200
    const retryResetRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken: verifyJson.resetToken,
          password: 'NewPassword456!',
          confirmPassword: 'NewPassword456!',
        }),
      }),
    )
    expect(retryResetRes.status).toBe(200)

    // Old AuthSession must be revoked
    const oldSess = await AuthSession.findOne({ familyId: 'fam-old-1' }).lean()
    expect(oldSess?.revokedAt).toBeTruthy()
    expect(oldSess?.revokeReason).toBe('password_reset')

    // 5. Reusing consumed resetToken must fail cleanly with 400 INVALID_TOKEN
    const reuseRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken: verifyJson.resetToken,
          password: 'AnotherPassword789!',
          confirmPassword: 'AnotherPassword789!',
        }),
      }),
    )
    expect(reuseRes.status).toBe(400)

    // 6. Login with OLD password -> 401
    const oldLoginRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.1.0.2' },
        body: JSON.stringify({ email: 'reset-user@example.com', password: 'OldPassword123!' }),
      }),
    )
    expect(oldLoginRes.status).toBe(401)

    // 7. Login with NEW password -> 200
    const newLoginRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.1.0.3' },
        body: JSON.stringify({ email: 'reset-user@example.com', password: 'NewPassword456!' }),
      }),
    )
    expect(newLoginRes.status).toBe(200)
  })

  it('recovers cleanly from password-reset rate limit once the 15-minute window expires', async () => {
    await ensureDb()
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T00:00:00.000Z'))

    const token = 'rate-limit-recovery-token-123456'
    for (let i = 0; i < 5; i += 1) {
      const r = await resetPOST(
        new NextRequest('http://localhost:3000/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resetToken: token,
            password: 'Password123!',
            confirmPassword: 'Password123!',
          }),
        }),
      )
      expect(r.status).toBe(400)
    }

    const limited = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken: token,
          password: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      }),
    )
    expect(limited.status).toBe(429)

    // Advance past 15-minute window -> rate limit clears
    vi.advanceTimersByTime(15 * 60 * 1000 + 1000)
    const afterExpiry = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken: token,
          password: 'Password123!',
          confirmPassword: 'Password123!',
        }),
      }),
    )
    expect(afterExpiry.status).toBe(400)
  })
})
