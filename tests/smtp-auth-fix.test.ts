import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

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

import nodemailer from 'nodemailer'
import User from '@/models/User'
import NotificationLog from '@/models/NotificationLog'
import {
  classifySmtpError,
  getSmtpConfig,
  SmtpProvider,
  verifySmtpConnection,
} from '@/lib/notifications/smtp.provider'
import {
  getNotificationService,
  resetNotificationService,
} from '@/lib/notifications'
import { POST as forgotPasswordPost } from '@/app/api/auth/forgot-password/route'
import { NextRequest } from 'next/server'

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
  await Promise.all([User.deleteMany({}), NotificationLog.deleteMany({})])
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetNotificationService()
})

describe('SMTP Authentication Audit, Fix & Reliability', () => {
  it('1. validates Gmail STARTTLS config on port 587 and strips App Password spaces', () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', '  lifeflow4u.support@gmail.com ')
    vi.stubEnv('SMTP_PASSWORD', 'abcd efgh ijkl mnop')

    const cfg = getSmtpConfig()
    expect(cfg.host).toBe('smtp.gmail.com')
    expect(cfg.port).toBe(587)
    expect(cfg.secure).toBe(false) // STARTTLS on 587
    expect(cfg.smtpAuth.user).toBe('lifeflow4u.support@gmail.com')
    expect(cfg.smtpAuth.pass).toBe('abcdefghijklmnop')
  })

  it('2. falls back to SMTP_PASS when Docker sets SMTP_PASSWORD="" and rejects bare Gmail usernames', () => {
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'lifeflow4u.support@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', '')
    vi.stubEnv('SMTP_PASS', 'abcd efgh ijkl mnop')
    expect(getSmtpConfig().smtpAuth.pass).toBe('abcdefghijklmnop')

    // Bare username without @domain must fail fast before EAUTH
    vi.stubEnv('SMTP_USER', 'lifeflow')
    expect(() => getSmtpConfig()).toThrow('full email address')

    // Missing credentials
    vi.stubEnv('SMTP_USER', 'lifeflow4u.support@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', '')
    vi.stubEnv('SMTP_PASS', '')
    expect(() => getSmtpConfig()).toThrow('SMTP_PASSWORD')
  })

  it('3. verifies valid SMTP connection and classifies EAUTH without retrying', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'lifeflow4u.support@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')

    verifyMock.mockResolvedValueOnce(true)
    const okConn = await verifySmtpConnection()
    expect(okConn.ok).toBe(true)

    const authErr = Object.assign(new Error('535-5.7.8 Username and Password not accepted'), {
      code: 'EAUTH',
      responseCode: 535,
    })
    expect(classifySmtpError(authErr).category).toBe('auth')

    sendMailMock.mockRejectedValueOnce(authErr)
    const provider = new SmtpProvider()
    const res = await provider.send({
      to: 'user@example.com',
      subject: 'Test',
      text: 'Hello',
    })
    expect(res.ok).toBe(false)
    expect(res.errorCategory).toBe('auth')
    // Must NOT retry permanent EAUTH errors
    expect(sendMailMock).toHaveBeenCalledTimes(1)
  })

  it('4. retries transient timeout errors once and succeeds without duplicate sends', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'lifeflow4u.support@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')

    const timeoutErr = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })
    sendMailMock
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({ messageId: '<msg-123@gmail.com>' })

    const provider = new SmtpProvider()
    const res = await provider.send({
      to: 'user@example.com',
      subject: 'Retry Test',
      text: 'Body',
    })
    expect(res.ok).toBe(true)
    expect(res.messageId).toBe('<msg-123@gmail.com>')
    expect(sendMailMock).toHaveBeenCalledTimes(2)
    expect(nodemailer.createTransport).toHaveBeenCalled()
  })

  it('5. forgot-password preserves enumeration protection, logs dead_letter on EAUTH, and reloads env on reset', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'smtp')
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com')
    vi.stubEnv('SMTP_PORT', '587')
    vi.stubEnv('SMTP_USER', 'lifeflow4u.support@gmail.com')
    vi.stubEnv('SMTP_PASSWORD', 'abcdefghijklmnop')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://20.124.80.67')

    const user = await User.create({
      name: 'Riya',
      email: 'riya@example.com',
      passwordHash: 'hash',
      publicId: 'LF-RIYA99',
      emailVerified: true,
    })

    const authErr = Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 })
    sendMailMock.mockRejectedValueOnce(authErr)

    const req = new NextRequest('http://20.124.80.67/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'riya@example.com' }),
    })
    const res = await forgotPasswordPost(req)
    expect(res.status).toBe(200)

    const logEntry = await NotificationLog.findOne({ userId: user._id, type: 'PASSWORD_RESET' }).lean()
    expect(logEntry).not.toBeNull()
    expect(logEntry?.status).toBe('dead_letter')
    expect(logEntry?.errorCategory).toBe('auth')

    // Reload after env change
    resetNotificationService()
    vi.stubEnv('SMTP_PASSWORD', 'newp assw ord1 2345')
    const svc = await getNotificationService()
    expect(svc).toBeInstanceOf(SmtpProvider)
  })
})
