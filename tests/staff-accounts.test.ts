/**
 * tests/staff-accounts.test.ts
 *
 * Tests for FEAT-001: Activation email reliability, StaffEmailDelivery model,
 * SmtpProvider retry behaviour, POST /api/admin/staff gate, GET /api/admin/staff
 * emailDelivery field, and GET /api/admin/staff/[id]/email-delivery route.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

// ── nodemailer mock (must be before any imports that use it) ─────────────────
const sendMailMock = vi.fn()
const verifyMock = vi.fn()

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: sendMailMock,
      verify: verifyMock,
    })),
  },
}))

// ── Infra mocks ───────────────────────────────────────────────────────────────
vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

// Admin session mock
let mockAdminSession: Record<string, unknown> = {}

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => {} })),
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

// ── Lazy imports (after mocks) ─────────────────────────────────────────────
import { SmtpProvider } from '@/lib/notifications/smtp.provider'
import { resetNotificationService } from '@/lib/notifications'
import AdminUser from '@/models/AdminUser'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import StaffActivationToken from '@/models/StaffActivationToken'
import StaffEmailDelivery from '@/models/StaffEmailDelivery'

let mongod: MongoMemoryServer

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
  process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
  process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
  process.env.EMAIL_PROVIDER = 'smtp'
  process.env.SMTP_HOST = 'smtp.gmail.com'
  process.env.SMTP_PORT = '587'
  process.env.SMTP_USER = 'test@gmail.com'
  process.env.SMTP_PASSWORD = 'testpassword123'
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  sendMailMock.mockReset()
  verifyMock.mockReset()
  mockAdminSession = {}
  resetNotificationService()
  await Promise.all([
    AdminUser.deleteMany({}),
    StaffActivationToken.deleteMany({}),
    StaffEmailDelivery.deleteMany({}),
    RoleDefinition.deleteMany({}),
  ])
  await ensureDefaultRolesSeeded()
  // Ensure indexes are created on the current connection
  await StaffEmailDelivery.createIndexes()
})

// ── Helper: set up an authenticated super_admin session ───────────────────
async function loginAsSuperAdmin() {
  const admin = await AdminUser.create({
    name: 'Super Admin',
    email: 'super@lifeflow.app',
    loginId: 'LF-STF-SUPER1',
    passwordHash: 'hash',
    role: 'super_admin',
    status: 'active',
    isActive: true,
    otpMandatory: false,
    createdBy: 'bootstrap',
  })
  mockAdminSession = {
    adminId: String(admin._id),
    adminName: admin.name,
    adminEmail: admin.email,
    adminRole: admin.role,
    isAdminLoggedIn: true,
    loginAt: Date.now(),
    lastActiveAt: Date.now(),
    sessionVersion: 1,
  }
  return admin
}

function makePostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/admin/staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ─────────────────────────────────────────────────────────────────────────────

describe('StaffEmailDelivery model', () => {
  it('creates a delivery document with correct fields', async () => {
    const adminId = new mongoose.Types.ObjectId()
    const doc = await StaffEmailDelivery.create({
      adminId,
      email: 'staff@example.com',
      notificationType: 'activation',
      status: 'sending',
      attemptCount: 1,
      idempotencyKey: 'unique-key-1',
    })

    expect(doc.adminId.toString()).toBe(adminId.toString())
    expect(doc.email).toBe('staff@example.com')
    expect(doc.notificationType).toBe('activation')
    expect(doc.status).toBe('sending')
    expect(doc.attemptCount).toBe(1)
    expect(doc.idempotencyKey).toBe('unique-key-1')
    expect(doc.errorCategory).toBeNull()
    expect(doc.errorMessage).toBeNull()
    expect(doc.nextRetryAt).toBeNull()
  })

  it('enforces sparse unique index on idempotencyKey', async () => {
    const adminId = new mongoose.Types.ObjectId()
    await StaffEmailDelivery.create({
      adminId,
      email: 'staff@example.com',
      notificationType: 'activation',
      status: 'sent',
      idempotencyKey: 'dup-key',
    })

    await expect(
      StaffEmailDelivery.create({
        adminId,
        email: 'staff2@example.com',
        notificationType: 'activation',
        status: 'sent',
        idempotencyKey: 'dup-key',
      }),
    ).rejects.toThrow()
  })

  it('allows multiple documents with no idempotencyKey (sparse index)', async () => {
    const adminId = new mongoose.Types.ObjectId()
    await StaffEmailDelivery.create({ adminId, email: 'a@x.com', notificationType: 'activation', status: 'sent' })
    await StaffEmailDelivery.create({ adminId, email: 'b@x.com', notificationType: 'activation', status: 'sent' })
    const count = await StaffEmailDelivery.countDocuments({ adminId })
    expect(count).toBe(2)
  })
})

describe('SmtpProvider retry behaviour (FEAT-001)', () => {
  beforeEach(() => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'test@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'testpassword123')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('retries transient errors up to 3 total attempts', async () => {
    const timeoutErr = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })
    sendMailMock
      .mockRejectedValueOnce(timeoutErr)
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({ messageId: '<ok@gmail.com>' })

    const provider = new SmtpProvider()
    const res = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Body' })

    expect(res.ok).toBe(true)
    expect(res.messageId).toBe('<ok@gmail.com>')
    expect(sendMailMock).toHaveBeenCalledTimes(3)
  })

  it('aborts after 1 attempt for EAUTH errors (no retry)', async () => {
    const authErr = Object.assign(new Error('535 Invalid login'), { code: 'EAUTH', responseCode: 535 })
    sendMailMock.mockRejectedValueOnce(authErr)

    const provider = new SmtpProvider()
    const res = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Body' })

    expect(res.ok).toBe(false)
    expect(res.errorCategory).toBe('auth')
    expect(sendMailMock).toHaveBeenCalledTimes(1)
  })

  it('aborts after 1 attempt for permanent 5xx errors (no retry)', async () => {
    const permErr = Object.assign(new Error('550 User unknown'), { responseCode: 550 })
    sendMailMock.mockRejectedValueOnce(permErr)

    const provider = new SmtpProvider()
    const res = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Body' })

    expect(res.ok).toBe(false)
    expect(res.errorCategory).toBe('permanent')
    expect(sendMailMock).toHaveBeenCalledTimes(1)
  })

  it('exhausts all 3 transient attempts and returns failed', async () => {
    const timeoutErr = Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })
    sendMailMock.mockRejectedValue(timeoutErr)

    const provider = new SmtpProvider()
    const res = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Body' })

    expect(res.ok).toBe(false)
    expect(res.errorCategory).toBe('timeout')
    expect(sendMailMock).toHaveBeenCalledTimes(3)
  })
})

describe('POST /api/admin/staff — email gate (FEAT-001)', () => {
  it('returns 503 and deletes AdminUser when SMTP fails', async () => {
    await loginAsSuperAdmin()

    const smtpErr = Object.assign(new Error('535 auth failed'), { code: 'EAUTH', responseCode: 535 })
    sendMailMock.mockRejectedValue(smtpErr)

    const { POST } = await import('@/app/api/admin/staff/route')
    const req = makePostRequest({ name: 'Jane Smith', email: 'jane@example.com', role: 'admin' })
    const res = await POST(req)

    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.error.code).toBe('EMAIL_DELIVERY_FAILED')

    // AdminUser must be cleaned up
    const doc = await AdminUser.findOne({ email: 'jane@example.com' }).lean()
    expect(doc).toBeNull()
  })

  it('returns 201 and StaffEmailDelivery has status "sent" when email succeeds', async () => {
    await loginAsSuperAdmin()

    sendMailMock.mockResolvedValue({ messageId: '<activation@gmail.com>' })

    const { POST } = await import('@/app/api/admin/staff/route')
    const req = makePostRequest({ name: 'John Doe', email: 'john@example.com', role: 'admin' })
    const res = await POST(req)

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.emailDelivery.ok).toBe(true)
    expect(body.emailDelivery.deliveryId).toBeTruthy()

    const admin = await AdminUser.findOne({ email: 'john@example.com' }).lean()
    expect(admin).not.toBeNull()

    const delivery = await StaffEmailDelivery.findOne({ adminId: admin!._id }).lean()
    expect(delivery).not.toBeNull()
    expect(delivery!.status).toBe('sent')
  })

  it('prevents duplicate staff accounts by email (409)', async () => {
    await loginAsSuperAdmin()

    await AdminUser.create({
      name: 'Existing',
      email: 'dup@example.com',
      loginId: 'LF-STF-DUP001',
      passwordHash: '',
      role: 'admin',
      status: 'pending_activation',
      isActive: false,
      createdBy: 'test',
    })

    const { POST } = await import('@/app/api/admin/staff/route')
    const req = makePostRequest({ name: 'Dup User', email: 'dup@example.com', role: 'admin' })
    const res = await POST(req)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('CONFLICT')
  })
})

describe('GET /api/admin/staff — emailDelivery field (FEAT-001)', () => {
  it('includes emailDelivery field in each staff row', async () => {
    await loginAsSuperAdmin()

    const admin = await AdminUser.create({
      name: 'Staff One',
      email: 'staffone@example.com',
      loginId: 'LF-STF-ONE001',
      passwordHash: '',
      role: 'admin',
      status: 'active',
      isActive: true,
      createdBy: 'bootstrap',
    })

    await StaffEmailDelivery.create({
      adminId: admin._id,
      email: 'staffone@example.com',
      notificationType: 'activation',
      status: 'sent',
      lastAttemptAt: new Date(),
      idempotencyKey: 'key-get-test',
    })

    const { GET } = await import('@/app/api/admin/staff/route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()

    const staffRow = body.staff.find((s: { email: string }) => s.email === 'staffone@example.com')
    expect(staffRow).toBeDefined()
    expect(staffRow.emailDelivery).not.toBeNull()
    expect(staffRow.emailDelivery.status).toBe('sent')
  })

  it('returns null emailDelivery for staff with no delivery record', async () => {
    await loginAsSuperAdmin()

    await AdminUser.create({
      name: 'No Email Staff',
      email: 'noemail@example.com',
      loginId: 'LF-STF-NEM001',
      passwordHash: '',
      role: 'admin',
      status: 'pending_activation',
      isActive: false,
      createdBy: 'bootstrap',
    })

    const { GET } = await import('@/app/api/admin/staff/route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()

    const staffRow = body.staff.find((s: { email: string }) => s.email === 'noemail@example.com')
    expect(staffRow).toBeDefined()
    expect(staffRow.emailDelivery).toBeNull()
  })
})

describe('GET /api/admin/staff/[id]/email-delivery (FEAT-001)', () => {
  it('returns delivery history for a staff member', async () => {
    await loginAsSuperAdmin()

    const admin = await AdminUser.create({
      name: 'Email History Staff',
      email: 'history@example.com',
      loginId: 'LF-STF-HIST01',
      passwordHash: '',
      role: 'admin',
      status: 'active',
      isActive: true,
      createdBy: 'bootstrap',
    })

    await StaffEmailDelivery.create({
      adminId: admin._id,
      email: 'history@example.com',
      notificationType: 'activation',
      status: 'sent',
      idempotencyKey: 'hist-key-1',
    })

    await StaffEmailDelivery.create({
      adminId: admin._id,
      email: 'history@example.com',
      notificationType: 'resend_activation',
      status: 'failed',
      errorCategory: 'transient',
      idempotencyKey: 'hist-key-2',
    })

    const { GET } = await import('@/app/api/admin/staff/[id]/email-delivery/route')
    const req = new NextRequest(`http://localhost/api/admin/staff/${admin._id}/email-delivery`)
    const res = await GET(req, { params: Promise.resolve({ id: String(admin._id) }) })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.deliveries)).toBe(true)
    expect(body.deliveries.length).toBe(2)
  })

  it('returns 404 for invalid ObjectId', async () => {
    await loginAsSuperAdmin()

    const { GET } = await import('@/app/api/admin/staff/[id]/email-delivery/route')
    const req = new NextRequest('http://localhost/api/admin/staff/not-an-id/email-delivery')
    const res = await GET(req, { params: Promise.resolve({ id: 'not-an-id' }) })

    expect(res.status).toBe(404)
  })

  it('returns empty array when no delivery records exist', async () => {
    await loginAsSuperAdmin()

    const admin = await AdminUser.create({
      name: 'Empty Delivery',
      email: 'empty@example.com',
      loginId: 'LF-STF-EMP001',
      passwordHash: '',
      role: 'admin',
      status: 'active',
      isActive: true,
      createdBy: 'bootstrap',
    })

    const { GET } = await import('@/app/api/admin/staff/[id]/email-delivery/route')
    const req = new NextRequest(`http://localhost/api/admin/staff/${admin._id}/email-delivery`)
    const res = await GET(req, { params: Promise.resolve({ id: String(admin._id) }) })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.deliveries).toEqual([])
  })
})
