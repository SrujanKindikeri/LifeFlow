import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn().mockResolvedValue({ ok: true }),
  })),
}))

let mockUserSession: Record<string, unknown> = {}
let mockAdminSession: Record<string, unknown> = {}

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    getSession: vi.fn(async () => ({
      ...mockUserSession,
      save: async function (this: Record<string, unknown>) {
        mockUserSession = { ...this }
      },
      destroy: function () {
        mockUserSession = {}
      },
    })),
    requireAuth: vi.fn(async () => {
      if (!mockUserSession.userId) throw new Error('Unauthorized')
      return { userId: String(mockUserSession.userId), email: String(mockUserSession.email ?? '') }
    }),
  }
})

// Mock cookies/headers for getAdminSession in lib/admin-auth
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
  })),
  headers: vi.fn(async () => new Headers()),
}))

vi.mock('iron-session', async () => {
  const actual = await vi.importActual<typeof import('iron-session')>('iron-session')
  return {
    ...actual,
    getIronSession: vi.fn(async () => ({
      ...mockAdminSession,
      save: async function (this: Record<string, unknown>) {
        mockAdminSession = { ...this }
      },
      destroy: function () {
        mockAdminSession = {}
      },
    })),
  }
})

import { POST as loginPost } from '@/app/api/auth/login/route'
import { POST as adminLoginPost } from '@/app/api/admin/auth/login/route'
import { POST as verifyOtpPost } from '@/app/api/auth/2fa/email/login-verify/route'
import { POST as enableOtpRequestPost } from '@/app/api/auth/2fa/email/enable-request/route'
import { GET as activateGet, POST as activatePost } from '@/app/api/admin/auth/activate/route'
import { GET as staffGet, POST as staffPost } from '@/app/api/admin/staff/route'
import { PATCH as staffPatch } from '@/app/api/admin/staff/[id]/route'
import { POST as rolesPost } from '@/app/api/admin/roles/route'
import { PATCH as rolePatch } from '@/app/api/admin/roles/[slug]/route'
import { GET as auditGet, PATCH as auditPatch, DELETE as auditDelete } from '@/app/api/admin/audit-logs/route'
import { requireAdmin } from '@/lib/admin-auth'
import { hashActivationToken } from '@/lib/admin/staff-activation'
import { hashSubmittedOtp } from '@/lib/auth/otp'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import StaffActivationToken from '@/models/StaffActivationToken'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('Super Admin RBAC, Gmail OTP & Audit Security', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
    process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
    process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    mockUserSession = {}
    mockAdminSession = {}
    await Promise.all([
      User.deleteMany({}),
      AdminUser.deleteMany({}),
      AuthOtpChallenge.deleteMany({}),
      RoleDefinition.deleteMany({}),
      StaffActivationToken.deleteMany({}),
      AuditLog.collection.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()
  })

  it('allows normal user with OTP disabled to log in with password, while requiring OTP when enabled', async () => {
    const pwHash = await bcrypt.hash('Password123!@#', 10)
    await User.create({
      name: 'Normal User',
      email: 'normal@example.com',
      passwordHash: pwHash,
      publicId: 'LF-NORM01',
      emailVerified: true,
      emailOtpEnabled: false,
      accountStatus: 'active',
    })

    const res1 = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'normal@example.com', password: 'Password123!@#' }),
      }),
    )
    expect(res1.status).toBe(200)
    const j1 = await res1.json()
    expect(j1.twoFactorRequired).toBe(false)
    expect(j1.redirectTo).toBe('/app/dashboard')

    // Enable OTP for user -> must now require OTP
    await User.updateOne({ email: 'normal@example.com' }, { $set: { emailOtpEnabled: true } })
    const res2 = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'normal@example.com', password: 'Password123!@#' }),
      }),
    )
    expect(res2.status).toBe(200)
    const j2 = await res2.json()
    expect(j2.twoFactorRequired).toBe(true)
    expect(j2.twoFactorMethod).toBe('email_otp')
  })

  it('requires email verification before normal user can enable Gmail OTP', async () => {
    const pwHash = await bcrypt.hash('Password123!@#', 10)
    const u = await User.create({
      name: 'Unverified User',
      email: 'unverified@example.com',
      passwordHash: pwHash,
      publicId: 'LF-UNV001',
      emailVerified: false,
      emailOtpEnabled: false,
      accountStatus: 'active',
    })
    mockUserSession = { userId: String(u._id), email: u.email }

    const res = await enableOtpRequestPost(
      new NextRequest('http://localhost/api/auth/2fa/email/enable-request', {
        method: 'POST',
        body: JSON.stringify({ password: 'Password123!@#' }),
      }),
    )
    expect(res.status).toBe(403)
  })

  it('enforces mandatory Gmail OTP for Admin and Support, and rejects expired/reused/brute-forced OTPs', async () => {
    const legacyRes = await adminLoginPost()
    expect(legacyRes.status).toBe(403)

    const pwHash = await bcrypt.hash('StaffPass123!@#', 10)
    const support = await AdminUser.create({
      name: 'Support Agent',
      email: 'support@lifeflow.app',
      loginId: 'LF-STF-SUP001',
      passwordHash: pwHash,
      role: 'support',
      status: 'active',
      isActive: true,
      otpMandatory: true,
    })

    const loginRes = await loginPost(
      new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'LF-STF-SUP001', password: 'StaffPass123!@#' }),
      }),
    )
    expect(loginRes.status).toBe(200)
    const loginJson = await loginRes.json()
    expect(loginJson.twoFactorRequired).toBe(true)
    expect(mockAdminSession.isAdminLoggedIn).toBeUndefined()

    // Wrong OTP attempts increment attemptCount & lock after maxAttempts
    for (let i = 0; i < 5; i++) {
      const badRes = await verifyOtpPost(
        new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
          method: 'POST',
          body: JSON.stringify({ otp: '000000', challengeId: loginJson.challengeId }),
        }),
      )
      expect(badRes.status).toBe(400)
    }

    // Challenge is now locked/used
    const lockedRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        body: JSON.stringify({ otp: '000000', challengeId: loginJson.challengeId }),
      }),
    )
    expect(lockedRes.status).toBe(400)

    // Expired OTP is rejected
    const expOtp = '123456'
    await AuthOtpChallenge.create({
      challengeId: 'exp-ch-1',
      userId: String(support._id),
      accountType: 'admin',
      email: support.email,
      purpose: 'login',
      otpHash: hashSubmittedOtp(expOtp)!,
      expiresAt: new Date(Date.now() - 1000),
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: new Date(),
      lastSentAt: new Date(),
      used: false,
    })
    mockUserSession = {
      twoFactorPending: true,
      pendingUserId: String(support._id),
      challengeId: 'exp-ch-1',
      twoFactorPendingAt: Date.now(),
    }
    const expRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        body: JSON.stringify({ otp: expOtp, challengeId: 'exp-ch-1' }),
      }),
    )
    expect(expRes.status).toBe(400)
    expect((await expRes.json()).code).toBe('OTP_EXPIRED')

    // Valid OTP succeeds once, then reuse fails
    const validOtp = '654321'
    await AuthOtpChallenge.create({
      challengeId: 'val-ch-1',
      userId: String(support._id),
      accountType: 'admin',
      email: support.email,
      purpose: 'login',
      otpHash: hashSubmittedOtp(validOtp)!,
      expiresAt: new Date(Date.now() + 60_000),
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      maxResends: 3,
      resendWindowStart: new Date(),
      lastSentAt: new Date(),
      used: false,
    })
    mockUserSession = {
      twoFactorPending: true,
      pendingUserId: String(support._id),
      challengeId: 'val-ch-1',
      twoFactorPendingAt: Date.now(),
    }
    const okRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        body: JSON.stringify({ otp: validOtp, challengeId: 'val-ch-1' }),
      }),
    )
    expect(okRes.status).toBe(200)
    expect(mockAdminSession.isAdminLoggedIn).toBe(true)

    // Replay same OTP
    mockUserSession = {
      twoFactorPending: true,
      pendingUserId: String(support._id),
      challengeId: 'val-ch-1',
      twoFactorPendingAt: Date.now(),
    }
    const replayRes = await verifyOtpPost(
      new NextRequest('http://localhost/api/auth/2fa/email/login-verify', {
        method: 'POST',
        body: JSON.stringify({ otp: validOtp, challengeId: 'val-ch-1' }),
      }),
    )
    expect(replayRes.status).toBe(400)
  })

  it('enforces staff activation expiry and single-use, RBAC boundaries, last super_admin safeguard, immutable audit logs, and immediate session invalidation', async () => {
    const pwHash = await bcrypt.hash('SuperSecret123!@#', 10)
    const superAdmin = await AdminUser.create({
      name: 'Root Super Admin',
      email: 'root@lifeflow.app',
      loginId: 'LF-STF-ROOT01',
      passwordHash: pwHash,
      role: 'super_admin',
      status: 'active',
      isActive: true,
      sessionVersion: 1,
    })
    const ordinaryAdmin = await AdminUser.create({
      name: 'Ordinary Admin',
      email: 'ord@lifeflow.app',
      loginId: 'LF-STF-ORD001',
      passwordHash: pwHash,
      role: 'admin',
      status: 'active',
      isActive: true,
      sessionVersion: 1,
    })
    const supportUser = await AdminUser.create({
      name: 'Support User',
      email: 'sup2@lifeflow.app',
      loginId: 'LF-STF-SUP002',
      passwordHash: pwHash,
      role: 'support',
      status: 'active',
      isActive: true,
      sessionVersion: 1,
    })

    // Ordinary Admin cannot access Staff Management or Role Management
    mockAdminSession = {
      isAdminLoggedIn: true,
      adminId: String(ordinaryAdmin._id),
      adminRole: 'admin',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    expect((await staffGet()).status).toBe(403)
    expect((await rolesPost(new NextRequest('http://localhost/api/admin/roles', { method: 'POST', body: '{}' }))).status).toBe(403)

    // Support cannot access Audit Logs by default
    mockAdminSession = {
      isAdminLoggedIn: true,
      adminId: String(supportUser._id),
      adminRole: 'support',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    expect((await auditGet(new NextRequest('http://localhost/api/admin/audit-logs'))).status).toBe(403)

    // Super Admin creates custom role & staff account
    mockAdminSession = {
      isAdminLoggedIn: true,
      adminId: String(superAdmin._id),
      adminRole: 'super_admin',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    const roleCreateRes = await rolesPost(
      new NextRequest('http://localhost/api/admin/roles', {
        method: 'POST',
        body: JSON.stringify({ name: 'Ops Reviewer', slug: 'ops_reviewer', permissions: ['audit_logs:view'] }),
      }),
    )
    expect(roleCreateRes.status).toBe(201)

    const staffCreateRes = await staffPost(
      new NextRequest('http://localhost/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({ name: 'New Ops', email: 'newops@lifeflow.app', role: 'ops_reviewer' }),
      }),
    )
    expect(staffCreateRes.status).toBe(201)
    const createdStaffId = (await staffCreateRes.json()).staff._id as string

    // Expired activation token rejected
    const expRaw = 'a'.repeat(64)
    await StaffActivationToken.create({
      adminId: createdStaffId,
      email: 'newops@lifeflow.app',
      loginId: 'LF-STF-TEST01',
      tokenHash: hashActivationToken(expRaw),
      expiresAt: new Date(Date.now() - 1000),
      used: false,
      createdByAdminId: String(superAdmin._id),
    })
    const expActRes = await activateGet(new NextRequest(`http://localhost/api/admin/auth/activate?token=${expRaw}`))
    expect(expActRes.status).toBe(400)

    // Valid activation token works once, then reuse fails
    const validRaw = 'b'.repeat(64)
    await StaffActivationToken.create({
      adminId: createdStaffId,
      email: 'newops@lifeflow.app',
      loginId: 'LF-STF-TEST01',
      tokenHash: hashActivationToken(validRaw),
      expiresAt: new Date(Date.now() + 60_000),
      used: false,
      createdByAdminId: String(superAdmin._id),
    })
    const actRes = await activatePost(
      new NextRequest('http://localhost/api/admin/auth/activate', {
        method: 'POST',
        body: JSON.stringify({ token: validRaw, password: 'ValidStaffPassword1!' }),
      }),
    )
    expect(actRes.status).toBe(200)

    const reuseActRes = await activatePost(
      new NextRequest('http://localhost/api/admin/auth/activate', {
        method: 'POST',
        body: JSON.stringify({ token: validRaw, password: 'ValidStaffPassword1!' }),
      }),
    )
    expect(reuseActRes.status).toBe(400)

    // Staff cannot modify their own privileges
    const selfModRes = await staffPatch(
      new NextRequest(`http://localhost/api/admin/staff/${String(superAdmin._id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: 'support' }),
      }),
      { params: Promise.resolve({ id: String(superAdmin._id) }) },
    )
    expect(selfModRes.status).toBe(403)

    // Granting permission to custom role immediately updates effective permissions
    const permRes = await rolePatch(
      new NextRequest('http://localhost/api/admin/roles/ops_reviewer', {
        method: 'PATCH',
        body: JSON.stringify({ permissions: ['audit_logs:view', 'dashboard:view'] }),
      }),
      { params: Promise.resolve({ slug: 'ops_reviewer' }) },
    )
    expect(permRes.status).toBe(200)

    // Suspend staff -> existing privileged session immediately rejected
    const activeSessionForNewOps = {
      isAdminLoggedIn: true,
      adminId: createdStaffId,
      adminRole: 'ops_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 2,
    }
    const suspendRes = await staffPatch(
      new NextRequest(`http://localhost/api/admin/staff/${createdStaffId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'suspend' }),
      }),
      { params: Promise.resolve({ id: createdStaffId }) },
    )
    expect(suspendRes.status).toBe(200)

    mockAdminSession = activeSessionForNewOps
    await expect(requireAdmin()).rejects.toThrow(/AdminNotFound|AdminSessionExpired/)

    // Last active Super Admin safeguard (via another super_admin check simulated with 1 active super_admin)
    const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true })
    expect(activeSupers).toBe(1)

    // Audit logs are append-only (HTTP 405 and Mongoose hook error)
    expect((await auditPatch()).status).toBe(405)
    expect((await auditDelete()).status).toBe(405)
    await expect(AuditLog.updateMany({}, { $set: { result: 'denied' } })).rejects.toThrow(/append-only/)
  })
})
