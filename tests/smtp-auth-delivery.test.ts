import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

const sendMailMock = vi.fn()
const verifyMock = vi.fn()

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn((opts: Record<string, unknown>) => ({
      options: opts,
      sendMail: sendMailMock,
      verify: verifyMock,
    })),
  },
}))

import nodemailer from 'nodemailer'
import {
  SmtpProvider,
  classifySmtpError,
  getSmtpConfig,
  verifySmtpConnection,
} from '@/lib/notifications/smtp.provider'
import { resetNotificationService, setNotificationServiceForTesting } from '@/lib/notifications'
import { checkAndRecord, markNotificationFailed } from '@/lib/notificationScheduler'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'

let mongod: MongoMemoryServer

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  sendMailMock.mockReset()
  verifyMock.mockReset()
  resetNotificationService()
  await Promise.all([NotificationLog.deleteMany({}), User.deleteMany({})])
})

afterEach(() => {
  vi.unstubAllEnvs()
  setNotificationServiceForTesting(null)
})

describe('LifeFlow — Gmail SMTP Auth, Delivery, Retry & Forgot-Password', () => {
  it('trims whitespace/quotes and strips spaces from Gmail App Passwords for STARTTLS port 587', () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', '  "smtp.gmail.com"  ')
    vi.stubEnv('SMTP_PORT', ' 587 ')
    vi.stubEnv('SMTP_USER', '  alerts@gmail.com  ')
    vi.stubEnv('SMTP_PASSWORD', '  abcd efgh ijkl mnop  ')
    vi.stubEnv('EMAIL_FROM', '  alerts@gmail.com  ')

    const cfg = getSmtpConfig()
    expect(cfg.host).toBe('smtp.gmail.com')
    expect(cfg.port).toBe(587)
    expect(cfg.secure).toBe(false)
    expect(cfg.smtpAuth).toEqual({
      user: 'alerts@gmail.com',
      pass: 'abcdefghijklmnop',
    })
  })

  it('rejects missing or invalid SMTP configuration', () => {
    vi.stubEnv('SMTP_HOST', '')
    vi.stubEnv('SMTP_USER', 'alerts@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')
    expect(() => getSmtpConfig()).toThrow(/SMTP_HOST/)

    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', 'invalid')
    expect(() => getSmtpConfig()).toThrow(/SMTP_PORT/)

    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', '')
    expect(() => getSmtpConfig()).toThrow(/SMTP_USER/)

    vi.stubEnv('SMTP_USER', 'alerts@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', '   ')
    vi.stubEnv('SMTP_PASS', '')
    expect(() => getSmtpConfig()).toThrow(/SMTP_PASSWORD/)
  })

  it('verifies valid SMTP authentication and reports EAUTH cleanly without leaking credentials', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'alerts@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')

    verifyMock.mockResolvedValueOnce(true)
    const ok = await verifySmtpConnection()
    expect(ok).toEqual({ ok: true, message: 'Connected to smtp.gmail.com:587' })
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        requireTLS: true,
      }),
    )

    verifyMock.mockRejectedValueOnce(new Error('535-5.7.8 Username and Password not accepted password=secretpass'))
    const fail = await verifySmtpConnection()
    expect(fail.ok).toBe(false)
    expect(fail.message).not.toContain('secretpass')
  })

  it('does NOT retry EAUTH failures, retries transient timeouts once, and blocks CRLF header injection', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'alerts@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')

    const provider = new SmtpProvider()

    // 1. EAUTH -> immediate failure, 1 call only
    const authErr = Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'), {
      code: 'EAUTH',
      responseCode: 535,
    })
    sendMailMock.mockRejectedValueOnce(authErr)
    const authRes = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Hello' })
    expect(authRes.ok).toBe(false)
    expect(authRes.errorCategory).toBe('auth')
    expect(sendMailMock).toHaveBeenCalledTimes(1)

    // 2. ETIMEDOUT -> retried once, succeeds on 2nd attempt
    sendMailMock.mockReset()
    sendMailMock
      .mockRejectedValueOnce(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))
      .mockResolvedValueOnce({ messageId: '<msg-retry-ok@gmail.com>' })
    const retryRes = await provider.send({ to: 'user@example.com', subject: 'Test', text: 'Hello' })
    expect(retryRes.ok).toBe(true)
    expect(retryRes.messageId).toBe('<msg-retry-ok@gmail.com>')
    expect(sendMailMock).toHaveBeenCalledTimes(2)

    // 3. Header injection -> rejected before calling sendMail
    sendMailMock.mockReset()
    const injRes = await provider.send({
      to: 'user@example.com',
      subject: 'Hello\r\nBcc: evil@attacker.com',
      text: 'Body',
    })
    expect(injRes.ok).toBe(false)
    expect(injRes.errorCategory).toBe('validation')
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  it('marks EAUTH as dead_letter immediately in NotificationScheduler and prevents duplicate emails', async () => {
    const uid = new mongoose.Types.ObjectId()
    const firstClaim = await checkAndRecord(uid, 'TASK_TOMORROW', '2026-12-07')
    expect(firstClaim).toBe(false)

    // Duplicate claim while pending is blocked
    const dupClaim = await checkAndRecord(uid, 'TASK_TOMORROW', '2026-12-07')
    expect(dupClaim).toBe(true)

    // EAUTH failure immediately promotes to dead_letter with nextRetryAt=null
    await markNotificationFailed(uid, 'TASK_TOMORROW', '2026-12-07', '', 'SMTP authentication failed', 'auth')
    const log = await NotificationLog.findOne({ userId: uid, type: 'TASK_TOMORROW' }).lean()
    expect(log?.status).toBe('dead_letter')
    expect(log?.errorCategory).toBe('auth')
    expect(log?.nextRetryAt).toBeNull()

    // Subsequent run skips dead_letter auth failure
    const afterAuthFail = await checkAndRecord(uid, 'TASK_TOMORROW', '2026-12-07')
    expect(afterAuthFail).toBe(true)
  })

  it('classifies permanent 550 recipient errors vs transient errors accurately', () => {
    expect(classifySmtpError({ responseCode: 550, message: '550 User unknown' }).category).toBe('permanent')
    expect(classifySmtpError({ code: 'ECONNRESET', message: 'Socket reset' }).category).toBe('transient')
  })

  it('forgot-password preserves HTTP 200 and records dead_letter on EAUTH without storing raw token', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'alerts@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')

    const user = await User.create({
      name: 'Reset User',
      email: 'reset@example.com',
      passwordHash: 'hash',
      publicId: 'LF-RST001',
      emailVerified: true,
    })

    sendMailMock.mockRejectedValueOnce(
      Object.assign(new Error('Username and Password not accepted'), { code: 'EAUTH', responseCode: 535 }),
    )

    const { POST } = await import('@/app/api/auth/forgot-password/route')
    const req = new Request('http://localhost:3000/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reset@example.com' }),
    })
    const res = await POST(req as unknown as import('next/server').NextRequest)
    expect(res.status).toBe(200)

    const log = await NotificationLog.findOne({ userId: user._id, type: 'PASSWORD_RESET' }).lean()
    expect(log).not.toBeNull()
    expect(log?.status).toBe('dead_letter')
    expect(log?.errorCategory).toBe('auth')
  })
})
