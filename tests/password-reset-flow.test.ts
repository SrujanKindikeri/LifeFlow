/**
 * tests/password-reset-flow.test.ts
 *
 * FEAT-003 Phase 10 password recovery tests (T16–T21).
 *
 * Tests the full forgot-password → verify-OTP → reset-password → login cycle
 * using mongodb-memory-server so no real Atlas connection is needed.
 */

import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import { generateEmailOtp, generateChallengeId, EMAIL_OTP_VALID_MINUTES } from '@/lib/auth/otp'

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

describe('FEAT-003 — Password Recovery Flow (T16–T21)', () => {
  let mongod: MongoMemoryServer | null = null

  async function ensureDb() {
    if (!mongod) mongod = await MongoMemoryServer.create()
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_pwreset_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await dbModule.connectDB()
  }

  /**
   * Helper: create a password_reset OTP challenge for the given user.
   * Returns the raw OTP string (normally only sent by email).
   */
  async function createPasswordResetChallenge(
    userId: string,
    email: string,
    opts: { expired?: boolean } = {},
  ): Promise<{ otp: string; challengeId: string }> {
    const { otp, otpHash } = generateEmailOtp()
    const challengeId = generateChallengeId()
    const now = new Date()
    const expiresAt = opts.expired
      ? new Date(now.getTime() - 60_000) // already expired
      : new Date(now.getTime() + EMAIL_OTP_VALID_MINUTES * 60 * 1000)

    await AuthOtpChallenge.create({
      challengeId,
      userId,
      accountType: 'user',
      email: email.toLowerCase(),
      purpose: 'password_reset',
      otpHash,
      expiresAt,
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: now,
      lastSentAt: now,
      used: false,
    })
    return { otp, challengeId }
  }

  afterEach(async () => {
    cookieJar.clear()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        User.deleteMany({}),
        AuthOtpChallenge.deleteMany({}),
      ])
    }
  })

  afterAll(async () => {
    await dbModule.closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
  })

  // T16: forgot-password with valid email sends reset challenge (returns generic message)
  it('T16: forgot-password POST with valid registered email returns generic success message', async () => {
    await ensureDb()
    // Mock notification service to avoid real email delivery
    vi.mock('@/lib/notifications', () => ({
      getNotificationService: async () => ({ send: async () => ({ ok: true }) }),
    }))
    const { POST: forgotPOST } = await import('@/app/api/auth/forgot-password/route')
    const hash = await bcrypt.hash('OldPassword1!', 10)
    await User.create({
      publicId: 'LF-T016A',
      name: 'T16 ForgotUser',
      email: 't16.forgot@example.com',
      passwordHash: hash,
      emailVerified: true,
      accountStatus: 'active',
    })
    const res = await forgotPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.1.1' },
        body: JSON.stringify({ email: 't16.forgot@example.com' }),
      }),
    )
    // Returns 200 regardless (security: does not reveal if email is registered)
    expect(res.status).toBe(200)
    const json = (await res.json()) as { message: string }
    expect(json.message).toBeTruthy()
    // A challenge should have been created
    const challenge = await AuthOtpChallenge.findOne({
      email: 't16.forgot@example.com',
      purpose: 'password_reset',
    })
    expect(challenge).not.toBeNull()
    vi.unmock('@/lib/notifications')
  })

  // T17: reset with valid OTP verifiedToken updates passwordHash
  it('T17: valid OTP verify returns resetToken; using that token updates passwordHash', async () => {
    await ensureDb()
    const { POST: verifyOtpPOST } = await import('@/app/api/auth/forgot-password/verify-otp/route')
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const oldPw = 'OldPassword1!x'
    const newPw = 'NewPassword2!y'
    const hash = await bcrypt.hash(oldPw, 10)
    const user = await User.create({
      publicId: 'LF-T017A',
      name: 'T17 ResetUser',
      email: 't17.reset@example.com',
      passwordHash: hash,
      emailVerified: true,
      accountStatus: 'active',
    })
    const { otp } = await createPasswordResetChallenge(String(user._id), 't17.reset@example.com')

    // Step 1: verify OTP → get resetToken
    const verifyRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.2.1' },
        body: JSON.stringify({ email: 't17.reset@example.com', otp }),
      }),
    )
    expect(verifyRes.status).toBe(200)
    const { resetToken } = (await verifyRes.json()) as { resetToken: string; verified: boolean }
    expect(resetToken).toBeTruthy()

    // Step 2: reset password using resetToken
    const resetRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.2.1' },
        body: JSON.stringify({ resetToken, password: newPw, confirmPassword: newPw }),
      }),
    )
    expect(resetRes.status).toBe(200)
    const resetJson = (await resetRes.json()) as { success: boolean }
    expect(resetJson.success).toBe(true)

    // Verify the passwordHash was updated
    const updated = await User.findById(user._id).select('+passwordHash')
    expect(updated?.passwordHash).not.toBe(hash)
    expect(await bcrypt.compare(newPw, updated?.passwordHash ?? '')).toBe(true)
  })

  // T18: reset with expired token returns 400 EXPIRED_TOKEN
  it('T18: reset with expired verifiedTokenExpiresAt returns 400 EXPIRED_TOKEN', async () => {
    await ensureDb()
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const hash = await bcrypt.hash('OldPassword1!', 10)
    const user = await User.create({
      publicId: 'LF-T018A',
      name: 'T18 ExpiredToken',
      email: 't18.expired@example.com',
      passwordHash: hash,
      emailVerified: true,
      accountStatus: 'active',
    })

    // Manufacture an already-expired verified token manually
    const rawToken = crypto.randomBytes(32).toString('base64url')
    const verifiedTokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex')
    const { otpHash } = generateEmailOtp()
    await AuthOtpChallenge.create({
      challengeId: generateChallengeId(),
      userId: String(user._id),
      accountType: 'user',
      email: 't18.expired@example.com',
      purpose: 'password_reset',
      otpHash,
      expiresAt: new Date(Date.now() - 60_000),
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: new Date(),
      lastSentAt: new Date(),
      used: true, // already consumed
      verifiedTokenHash,
      verifiedTokenExpiresAt: new Date(Date.now() - 1_000), // expired 1 second ago
    })

    const resetRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.3.1' },
        body: JSON.stringify({ resetToken: rawToken, password: 'NewPassword2!y', confirmPassword: 'NewPassword2!y' }),
      }),
    )
    expect(resetRes.status).toBe(400)
    const json = (await resetRes.json()) as { code: string }
    expect(json.code).toBe('EXPIRED_TOKEN')
  })

  // T19: reset with invalid/unknown token returns 400 INVALID_TOKEN
  it('T19: reset with an unknown/invalid resetToken returns 400 INVALID_TOKEN', async () => {
    await ensureDb()
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const fakeToken = crypto.randomBytes(32).toString('base64url')
    const resetRes = await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.4.1' },
        body: JSON.stringify({ resetToken: fakeToken, password: 'NewPassword2!y', confirmPassword: 'NewPassword2!y' }),
      }),
    )
    expect(resetRes.status).toBe(400)
    const json = (await resetRes.json()) as { code: string }
    expect(json.code).toBe('INVALID_TOKEN')
  })

  // T20: after password reset, old password fails login
  it('T20: after successful password reset, the old password returns 401', async () => {
    await ensureDb()
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')
    const { POST: verifyOtpPOST } = await import('@/app/api/auth/forgot-password/verify-otp/route')
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const oldPw = 'OldBeforeReset1!'
    const newPw = 'NewAfterReset2!!'
    const hash = await bcrypt.hash(oldPw, 10)
    const user = await User.create({
      publicId: 'LF-T020A',
      name: 'T20 OldPw',
      email: 't20.oldpw@example.com',
      passwordHash: hash,
      emailVerified: true,
      accountStatus: 'active',
    })
    const { otp } = await createPasswordResetChallenge(String(user._id), 't20.oldpw@example.com')

    const verifyRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.5.1' },
        body: JSON.stringify({ email: 't20.oldpw@example.com', otp }),
      }),
    )
    const { resetToken } = (await verifyRes.json()) as { resetToken: string }

    await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.5.1' },
        body: JSON.stringify({ resetToken, password: newPw, confirmPassword: newPw }),
      }),
    )

    // Attempt login with OLD password — must fail
    const loginOldRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.5.2' },
        body: JSON.stringify({ email: 't20.oldpw@example.com', password: oldPw }),
      }),
    )
    expect(loginOldRes.status).toBe(401)
  })

  // T21: after password reset, new password succeeds login
  it('T21: after successful password reset, the new password returns 200', async () => {
    await ensureDb()
    const { POST: loginPOST } = await import('@/app/api/auth/login/route')
    const { POST: verifyOtpPOST } = await import('@/app/api/auth/forgot-password/verify-otp/route')
    const { POST: resetPOST } = await import('@/app/api/auth/reset-password/route')
    const oldPw = 'OldBeforeReset1!'
    const newPw = 'NewAfterReset2!!'
    const hash = await bcrypt.hash(oldPw, 10)
    const user = await User.create({
      publicId: 'LF-T021A',
      name: 'T21 NewPw',
      email: 't21.newpw@example.com',
      passwordHash: hash,
      emailVerified: true,
      accountStatus: 'active',
    })
    const { otp } = await createPasswordResetChallenge(String(user._id), 't21.newpw@example.com')

    const verifyRes = await verifyOtpPOST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.6.1' },
        body: JSON.stringify({ email: 't21.newpw@example.com', otp }),
      }),
    )
    const { resetToken } = (await verifyRes.json()) as { resetToken: string }

    await resetPOST(
      new NextRequest('http://localhost:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.6.1' },
        body: JSON.stringify({ resetToken, password: newPw, confirmPassword: newPw }),
      }),
    )

    // Attempt login with NEW password — must succeed
    const loginNewRes = await loginPOST(
      new NextRequest('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.20.6.2' },
        body: JSON.stringify({ email: 't21.newpw@example.com', password: newPw }),
      }),
    )
    expect(loginNewRes.status).toBe(200)
    const json = (await loginNewRes.json()) as { redirectTo: string }
    expect(json.redirectTo).toBe('/app/dashboard')
  })
})
