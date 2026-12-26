import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

// Ensure session secrets exist in test env
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-minimum-32-chars-long!'
process.env.ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || 'test-admin-secret-minimum-32-chars-long!'

type MockSessionObj = Record<string, unknown> & {
  save: () => Promise<void>
  updateConfig: () => void
  destroy: () => void
}

function makeMockSession(): MockSessionObj {
  const s: MockSessionObj = {
    save: async () => {},
    updateConfig: () => {},
    destroy: () => {
      for (const key of Object.keys(s)) {
        if (key !== 'save' && key !== 'updateConfig' && key !== 'destroy') {
          delete s[key]
        }
      }
    },
  }
  return s
}

let activeUserSession = makeMockSession()
let activeAdminSession = makeMockSession()

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}))

vi.mock('iron-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('iron-session')>()
  return {
    ...actual,
    getIronSession: vi.fn(async (_cookies: unknown, opts: { cookieName?: string }) => {
      return opts?.cookieName === 'lifeflow_admin_session'
        ? activeAdminSession
        : activeUserSession
    }),
  }
})

let sentEmails: Array<{ to: string; subject: string; text: string }> = []
let mockEmailShouldFail = false

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: async (msg: { to: string; subject: string; text: string }) => {
      if (mockEmailShouldFail) {
        return { ok: false, error: 'SMTP connection failed', errorCategory: 'timeout' }
      }
      sentEmails.push(msg)
      return { ok: true, messageId: `msg-${sentEmails.length}` }
    },
  }),
}))

import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import UserSession from '@/models/UserSession'
import { invalidateDBCache } from '@/lib/db'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import { isIdleExpired, isAbsolutelyExpired } from '@/lib/session'
import { POST as postLoginRoute } from '@/app/api/auth/login/route'
import { POST as postVerifyOtpRoute } from '@/app/api/auth/2fa/email/login-verify/route'
import { POST as postResendOtpRoute } from '@/app/api/auth/2fa/email/resend/route'
import { POST as postCancelLoginRoute } from '@/app/api/auth/login/cancel/route'
import { POST as postLogoutRoute } from '@/app/api/auth/logout/route'
import { POST as postForgotPasswordRoute } from '@/app/api/auth/forgot-password/route'
import { POST as postVerifyResetOtpRoute } from '@/app/api/auth/forgot-password/verify-otp/route'
import { POST as postResetPasswordRoute } from '@/app/api/auth/reset-password/route'
import { POST as postAdminLoginDirectRoute } from '@/app/api/admin/auth/login/route'
import { GET as getAdminOverviewRoute } from '@/app/api/admin/overview/route'
import { POST as postAdminCreateRoute } from '@/app/api/admin/admins/route'

function extractOtp(text: string): string {
  const match = text.match(/\b(\d{6})\b/)
  if (!match) throw new Error(`No 6-digit OTP found in email text: ${text}`)
  return match[1]
}

let mongod: MongoMemoryServer
let prevMongoUri: string | undefined
let normalUser: { _id: mongoose.Types.ObjectId; email: string }
let regularAdmin: { _id: mongoose.Types.ObjectId; email: string }
let superAdmin: { _id: mongoose.Types.ObjectId; email: string }

beforeAll(async () => {
  prevMongoUri = process.env.MONGODB_URI
  await invalidateDBCache()
  mongod = await MongoMemoryServer.create()
  const uri = mongod.getUri()
  process.env.MONGODB_URI = uri
  await mongoose.connect(uri)
})

afterAll(async () => {
  await invalidateDBCache()
  await mongoose.disconnect()
  await mongod.stop()
  if (prevMongoUri === undefined) {
    delete process.env.MONGODB_URI
  } else {
    process.env.MONGODB_URI = prevMongoUri
  }
})

beforeEach(async () => {
  resetRateLimitsForTests()
  sentEmails = []
  mockEmailShouldFail = false
  activeUserSession = makeMockSession()
  activeAdminSession = makeMockSession()

  await Promise.all([
    User.deleteMany({}),
    AdminUser.deleteMany({}),
    AuthOtpChallenge.deleteMany({}),
    UserSession.deleteMany({}),
    mongoose.connection.db!.collection('auditlogs').deleteMany({}),
  ])

  const pwHash = await bcrypt.hash('Password123!', 10)
  const u = await User.create({
    name: 'Srujan User',
    email: 'user@lifeflow.test',
    passwordHash: pwHash,
    publicId: 'LF-AUTH01',
    emailVerified: true,
    accountStatus: 'active',
    emailOtpEnabled: true, // User has Email OTP enabled; disabled case is verified in test 1
  })
  normalUser = { _id: u._id, email: u.email }

  const adm = await AdminUser.create({
    name: 'Ops Admin',
    email: 'admin@lifeflow.test',
    passwordHash: pwHash,
    role: 'admin',
    isActive: true,
  })
  regularAdmin = { _id: adm._id, email: adm.email }

  const sup = await AdminUser.create({
    name: 'Super Admin',
    email: 'super@lifeflow.test',
    passwordHash: pwHash,
    role: 'super_admin',
    isActive: true,
  })
  superAdmin = { _id: sup._id, email: sup.email }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Mandatory Email OTP Authentication & Security', () => {
  it('1. Normal user with Email OTP enabled requires OTP, while disabled logs in directly', async () => {
    // 1a. Normal user with emailOtpEnabled=false logs in directly without OTP
    const pwHash = await bcrypt.hash('Password123!', 10)
    await User.create({
      name: 'Direct User',
      email: 'direct@lifeflow.test',
      passwordHash: pwHash,
      publicId: 'LF-DIR001',
      emailVerified: true,
      accountStatus: 'active',
      emailOtpEnabled: false,
    })
    const directLoginRes = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'direct@lifeflow.test', password: 'Password123!' }),
      }),
    )
    expect(directLoginRes.status).toBe(200)
    const directJson = await directLoginRes.json()
    expect(directJson.twoFactorRequired).toBe(false)
    expect(directJson.redirectTo).toBe('/experience')
    expect(sentEmails).toHaveLength(0)

    // Reset session before testing OTP-enabled user
    activeUserSession = makeMockSession()

    // 1b. Normal user with emailOtpEnabled=true requires Email OTP
    const loginRes = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    expect(loginRes.status).toBe(200)
    const loginJson = await loginRes.json()
    expect(loginJson.twoFactorRequired).toBe(true)
    expect(loginJson.twoFactorMethod).toBe('email_otp')
    expect(loginJson.challengeId).toBeTruthy()
    expect(activeUserSession.isLoggedIn).toBe(false)
    expect(sentEmails).toHaveLength(1)

    const otp = extractOtp(sentEmails[0].text)
    const verifyRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp }),
      }),
    )
    expect(verifyRes.status).toBe(200)
    const verifyJson = await verifyRes.json()
    expect(verifyJson.redirectTo).toBe('/experience')
    expect(activeUserSession.isLoggedIn).toBe(true)
  })

  it('2. Admin and Super Admin require Email OTP, block password-only admin login, and redirect by DB role', async () => {
    const directRes = await postAdminLoginDirectRoute()
    expect(directRes.status).toBe(403)

    // Regular admin
    const adminLoginRes = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: regularAdmin.email, password: 'Password123!' }),
      }),
    )
    expect(adminLoginRes.status).toBe(200)
    const adminOtp = extractOtp(sentEmails[0].text)

    const adminVerifyRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: adminOtp }),
      }),
    )
    expect(adminVerifyRes.status).toBe(200)
    const adminVerifyJson = await adminVerifyRes.json()
    expect(adminVerifyJson.redirectTo).toBe('/admin/dashboard')
    expect(activeAdminSession.isAdminLoggedIn).toBe(true)
    expect(activeAdminSession.adminRole).toBe('admin')

    // Super admin
    activeUserSession = makeMockSession()
    activeAdminSession = makeMockSession()
    const supLoginRes = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: superAdmin.email, password: 'Password123!' }),
      }),
    )
    expect(supLoginRes.status).toBe(200)
    const supOtp = extractOtp(sentEmails[1].text)
    const supVerifyRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: supOtp }),
      }),
    )
    expect(supVerifyRes.status).toBe(200)
    expect((await supVerifyRes.json()).redirectTo).toBe('/admin/command-center')
    expect(activeAdminSession.adminRole).toBe('super_admin')
  })

  it('3-7. Rejects wrong password, wrong OTP, expired OTP, reused OTP, and locks after 5 failed attempts', async () => {
    const badPw = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'WrongPassword!' }),
      }),
    )
    expect(badPw.status).toBe(401)

    await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const realOtp = extractOtp(sentEmails[0].text)
    const wrongOtp = realOtp === '000000' ? '111111' : '000000'

    // 4 wrong attempts -> OTP_INVALID with attemptsLeft
    for (let i = 1; i <= 4; i++) {
      const r = await postVerifyOtpRoute(
        new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ otp: wrongOtp }),
        }),
      )
      expect(r.status).toBe(400)
      const j = await r.json()
      expect(j.code).toBe('OTP_INVALID')
      expect(j.attemptsLeft).toBe(5 - i)
    }

    // 5th wrong attempt -> OTP_MAX_ATTEMPTS
    const fifth = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: wrongOtp }),
      }),
    )
    expect(fifth.status).toBe(400)
    expect((await fifth.json()).code).toBe('OTP_MAX_ATTEMPTS')

    // Expired OTP
    activeUserSession = makeMockSession()
    await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const freshOtp = extractOtp(sentEmails[1].text)
    await AuthOtpChallenge.updateOne(
      { challengeId: activeUserSession.challengeId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    )
    const expRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: freshOtp }),
      }),
    )
    expect(expRes.status).toBe(400)
    expect((await expRes.json()).code).toBe('OTP_EXPIRED')

    // Reused OTP
    activeUserSession = makeMockSession()
    await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const validOtp = extractOtp(sentEmails[2].text)
    const okRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: validOtp }),
      }),
    )
    expect(okRes.status).toBe(200)

    // Replay with pending session re-attached fails
    activeUserSession.twoFactorPending = true
    activeUserSession.pendingUserId = normalUser._id.toString()
    activeUserSession.twoFactorPendingAt = Date.now()
    const replayRes = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: validOtp }),
      }),
    )
    expect(replayRes.status).toBe(400)
    expect((await replayRes.json()).code).toBe('OTP_NOT_FOUND')
  })

  it('8-9. Enforces 60s resend cooldown, invalidates old OTP, and handles email delivery failure safely', async () => {
    await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const oldOtp = extractOtp(sentEmails[0].text)

    // Immediate resend -> 429 OTP_COOLDOWN
    const tooSoon = await postResendOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: '2fa_login' }),
      }),
    )
    expect(tooSoon.status).toBe(429)
    expect((await tooSoon.json()).code).toBe('OTP_COOLDOWN')

    // Simulate 61s elapsed -> resend succeeds and invalidates oldOtp
    await AuthOtpChallenge.updateOne(
      { challengeId: activeUserSession.challengeId },
      { $set: { lastSentAt: new Date(Date.now() - 61_000) } },
    )
    const resendOk = await postResendOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: '2fa_login' }),
      }),
    )
    expect(resendOk.status).toBe(200)
    const newOtp = extractOtp(sentEmails[1].text)

    if (oldOtp !== newOtp) {
      const oldVerify = await postVerifyOtpRoute(
        new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ otp: oldOtp }),
        }),
      )
      expect(oldVerify.status).toBe(400)
    }

    // Email delivery failure -> 503 EMAIL_DELIVERY_FAILED and no session created
    activeUserSession = makeMockSession()
    mockEmailShouldFail = true
    const failRes = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    expect(failRes.status).toBe(503)
    expect((await failRes.json()).code).toBe('EMAIL_DELIVERY_FAILED')
    expect(activeUserSession.twoFactorPending).toBeUndefined()
  })

  it('10-11. Blocks normal user from admin APIs and blocks regular admin from super_admin operations', async () => {
    // Normal user (authenticated user session, no admin session)
    activeUserSession.isLoggedIn = true
    activeUserSession.userId = normalUser._id.toString()
    const userOnAdmin = await getAdminOverviewRoute()
    expect(userOnAdmin.status).toBe(401)

    // Regular admin attempting super_admin-only POST /api/admin/admins -> 403
    activeAdminSession.isAdminLoggedIn = true
    activeAdminSession.adminId = regularAdmin._id.toString()
    activeAdminSession.adminRole = 'admin'
    activeAdminSession.loginAt = Date.now()
    activeAdminSession.lastActiveAt = Date.now()
    const adminCreateAttempt = await postAdminCreateRoute(
      new NextRequest('http://localhost/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Rogue Admin',
          email: 'rogue@lifeflow.test',
          password: 'Password123456!',
          role: 'admin',
        }),
      }),
    )
    expect(adminCreateAttempt.status).toBe(403)
  })

  it('12. Forgot password uses separate password_reset OTP, is non-interchangeable with login OTP, and invalidates sessions', async () => {
    await UserSession.create({
      userId: normalUser._id,
      publicId: 'LF-AUTH01',
      lifeFlowId: 'LF-AUTH01',
      sessionId: 'active-sess-1',
      userAgent: 'TestBrowser',
      ip: '127.0.0.1',
      sessionStartedAt: new Date(),
      lastSeenAt: new Date(),
      expiresAt: new Date(Date.now() + 86400_000),
    })

    const forgotRes = await postForgotPasswordRoute(
      new NextRequest('http://localhost/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email }),
      }),
    )
    expect(forgotRes.status).toBe(200)
    expect(sentEmails).toHaveLength(1)
    const resetOtp = extractOtp(sentEmails[0].text)

    // Password-reset OTP cannot verify a login challenge
    await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const loginOtp = extractOtp(sentEmails[1].text)
    if (resetOtp !== loginOtp) {
      const crossUse = await postVerifyOtpRoute(
        new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ otp: resetOtp }),
        }),
      )
      expect(crossUse.status).toBe(400)
    }

    // Verify password reset OTP -> get resetToken -> reset password -> sessions revoked
    const verifyResetRes = await postVerifyResetOtpRoute(
      new NextRequest('http://localhost/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, otp: resetOtp }),
      }),
    )
    expect(verifyResetRes.status).toBe(200)
    const { resetToken } = await verifyResetRes.json()

    const resetRes = await postResetPasswordRoute(
      new NextRequest('http://localhost/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetToken,
          password: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        }),
      }),
    )
    expect(resetRes.status).toBe(200)

    const revokedSession = await UserSession.findOne({ sessionId: 'active-sess-1' }).lean()
    expect(revokedSession?.revokedAt).toBeTruthy()
  })

  it('13-15. Supports simultaneous challenges, cancel/logout, session expiry, and mobile Bearer tokens', async () => {
    // Challenge A (web)
    const resA = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const jsonA = await resA.json()
    const sessA = activeUserSession
    const otpA = extractOtp(sentEmails[0].text)

    // Challenge B (mobile Bearer client)
    activeUserSession = makeMockSession()
    const resB = await postLoginRoute(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-lifeflow-client': 'mobile',
        },
        body: JSON.stringify({ email: normalUser.email, password: 'Password123!' }),
      }),
    )
    const jsonB = await resB.json()
    expect(jsonB.sessionToken).toBeTruthy()
    expect(jsonA.challengeId).not.toBe(jsonB.challengeId)

    // Cancel challenge B safely
    await postCancelLoginRoute()
    expect(activeUserSession.twoFactorPending).toBe(false)

    // Challenge A still succeeds independently
    activeUserSession = sessA
    const verifyA = await postVerifyOtpRoute(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: otpA }),
      }),
    )
    expect(verifyA.status).toBe(200)

    // Logout clears session
    const logoutRes = await postLogoutRoute(new NextRequest('http://localhost/api/auth/logout', { method: 'POST' }))
    expect(logoutRes.status).toBe(200)
    expect(activeUserSession.isLoggedIn).toBeUndefined()

    // Session expiration helpers
    expect(isIdleExpired(Date.now() - 61 * 60_000, 60 * 60_000)).toBe(true)
    expect(isAbsolutelyExpired(Date.now() - 25 * 60 * 60_000, 24 * 60 * 60_000)).toBe(true)
  })
})
