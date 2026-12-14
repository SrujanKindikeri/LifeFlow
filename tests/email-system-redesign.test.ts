import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()

vi.mock('@/lib/db', () => ({
  default: async () => undefined,
  connectDB: async () => undefined,
}))

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requirePermission: (mod: string, act: string, opts?: unknown) => mockRequirePermission(mod, act, opts),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

import { renderLifeFlowEmail } from '@/lib/email/design-system'
import {
  buildAcademicApprovedEmail,
  buildAcademicRejectionEmail,
  buildAcademicReuploadRequiredEmail,
} from '@/lib/email/templates/academic'
import {
  buildPlacementApplicationSubmittedEmail,
  buildPlacementClosedOrCancelledEmail,
  buildPlacementInterviewReminderEmail,
  buildPlacementInterviewScheduledEmail,
  buildPlacementNewOpportunityEmail,
  buildPlacementRejectedEmail,
  buildPlacementSelectionConfirmedEmail,
  buildPlacementShortlistedEmail,
} from '@/lib/email/templates/placement'
import { buildNewLoginAlertEmail, buildStaffActivationEmail } from '@/lib/email/templates/account'
import { isEmailSuppressed, recordEmailSuppression } from '@/lib/email/suppression'
import { POST as deliveryWebhookPost } from '@/app/api/webhooks/email-delivery/route'
import { POST as adminRetryPost } from '@/app/api/admin/notifications/retry/route'
import NotificationLog from '@/models/NotificationLog'
import EmailSuppression from '@/models/EmailSuppression'
import User from '@/models/User'

let mongod: MongoMemoryServer

beforeAll(async () => {
  process.env.EMAIL_DELIVERY_WEBHOOK_SECRET = 'test-webhook-secret-123456'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(() => {
  vi.clearAllMocks()
  mockRequirePermission.mockResolvedValue({
    adminId: new mongoose.Types.ObjectId().toString(),
    name: 'Super Admin',
    email: 'admin@lifeflow.test',
    role: 'super_admin',
  })
  mockWriteAuditLog.mockResolvedValue(undefined)
})

describe('LifeFlow Email Design System & Templates', () => {
  it('renders mobile-responsive HTML without inline SVG or tracking pixels and escapes untrusted HTML', () => {
    const email = renderLifeFlowEmail({
      subject: 'Test Subject',
      heading: 'Test Heading',
      greeting: 'Hello <script>alert(1)</script>,',
      intro: 'Important update.',
      cta: { label: 'Open App', url: 'https://lifeflow.app/app' },
    })

    expect(email.html).not.toContain('<svg')
    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(email.html).toContain('max-width:600px')
    expect(email.text).toContain('Open App: https://lifeflow.app/app')
  })

  it('builds Academic Rejection, Re-upload, and Approval emails with required fields', () => {
    const rejected = buildAcademicRejectionEmail({
      studentName: 'Ananya Verma',
      rejectionReason: 'Semester 4 marksheet is cropped and missing university seal.',
      documentsRequiringCorrection: ['Semester 4 Marksheet', 'Student ID Front'],
    })
    expect(rejected.subject).toBe('Action Required: Academic Verification Needs Updates')
    expect(rejected.html).toContain('Ananya Verma')
    expect(rejected.html).toContain('Semester 4 marksheet is cropped and missing university seal.')
    expect(rejected.html).toContain('Semester 4 Marksheet')
    expect(rejected.text).toContain('Semester 4 marksheet is cropped and missing university seal.')

    const reuploadNoDeadline = buildAcademicReuploadRequiredEmail({
      studentName: 'Ananya Verma',
      adminReason: 'Please upload high-resolution PDFs.',
      requiredDocuments: ['CV / Resume', 'Marksheet'],
      uploadUrl: 'https://lifeflow.app/academic/fix?token=abc',
    })
    expect(reuploadNoDeadline.html).not.toContain('Submission Deadline')

    const reuploadWithDeadline = buildAcademicReuploadRequiredEmail({
      studentName: 'Ananya Verma',
      adminReason: 'Please upload high-resolution PDFs.',
      requiredDocuments: ['CV / Resume'],
      uploadUrl: 'https://lifeflow.app/academic/fix?token=abc',
      deadlineLabel: '20 Dec 2026',
    })
    expect(reuploadWithDeadline.html).toContain('20 Dec 2026')

    const approved = buildAcademicApprovedEmail({
      studentName: 'Ananya Verma',
      verifiedAtLabel: '14 Dec 2026',
    })
    expect(approved.subject).toBe('Academic Verification Approved')
    expect(approved.html).toContain('14 Dec 2026')
    expect(approved.html).toContain('Campus Placement')
  })

  it('builds all 8 Placement emails and Account emails with unified branding', () => {
    const shortlisted = buildPlacementShortlistedEmail({
      studentName: 'Rohan',
      companyName: 'Acme Corp',
      jobRole: 'Backend Engineer',
      nextStage: 'Technical Round 1',
      interviewOrDeadline: '18 Dec 2026, 10:00 AM',
    })
    expect(shortlisted.subject).toBe("You're Shortlisted – Acme Corp | Backend Engineer")
    expect(shortlisted.html).toContain('Technical Round 1')
    expect(shortlisted.text).toContain('18 Dec 2026, 10:00 AM')

    expect(
      buildPlacementNewOpportunityEmail({ studentName: 'Rohan', companyName: 'Acme', jobRole: 'SDE' }).subject,
    ).toContain('New Placement Opportunity')
    expect(
      buildPlacementApplicationSubmittedEmail({
        studentName: 'Rohan',
        companyName: 'Acme',
        jobRole: 'SDE',
        submittedAtLabel: '14 Dec 2026',
      }).subject,
    ).toContain('Application Submitted')
    expect(
      buildPlacementRejectedEmail({ studentName: 'Rohan', companyName: 'Acme', jobRole: 'SDE' }).subject,
    ).toContain('Application Update')
    expect(
      buildPlacementInterviewScheduledEmail({
        studentName: 'Rohan',
        companyName: 'Acme',
        jobRole: 'SDE',
        interviewDateLabel: '19 Dec 2026',
      }).subject,
    ).toContain('Interview Scheduled')
    expect(
      buildPlacementInterviewReminderEmail({
        studentName: 'Rohan',
        companyName: 'Acme',
        jobRole: 'SDE',
        interviewDateLabel: '19 Dec 2026',
      }).subject,
    ).toContain('Interview Reminder')
    expect(
      buildPlacementSelectionConfirmedEmail({ studentName: 'Rohan', companyName: 'Acme', jobRole: 'SDE' }).subject,
    ).toContain('Selection Confirmed')
    expect(
      buildPlacementClosedOrCancelledEmail({ studentName: 'Rohan', companyName: 'Acme', jobRole: 'SDE' }).subject,
    ).toContain('Update Regarding Your Placement Application')

    const activation = buildStaffActivationEmail({
      name: 'Priya',
      role: 'reviewer',
      loginId: 'LF-STF-123456',
      email: 'priya@lifeflow.app',
      activationUrl: 'https://lifeflow.app/admin/activate?token=xyz',
      ttlHours: 24,
    })
    expect(activation.subject).toBe('LifeFlow Staff Account Activation')
    expect(activation.html).toContain('LF-STF-123456')

    const loginAlert = buildNewLoginAlertEmail({
      name: 'Priya',
      platform: 'Windows Desktop',
      timeLabel: '14 Dec 2026, 5:00 PM IST',
    })
    expect(loginAlert.subject).toBe('New Sign-in to Your LifeFlow Account')
  })
})

describe('Deliverability Webhooks, Suppression & Admin Retry', () => {
  it('verifies webhook HMAC signature, updates NotificationLog, and suppresses bounced/complained recipients', async () => {
    const userId = new mongoose.Types.ObjectId()
    await NotificationLog.create({
      key: `${userId}:DAILY_SUMMARY:2026-12-14`,
      userId,
      type: 'DAILY_SUMMARY',
      channel: 'email',
      forDate: '2026-12-14',
      scheduledAt: new Date(),
      status: 'sent_to_smtp',
      provider: 'resend',
      providerMessageId: 'msg-bounce-001',
      attempts: 1,
      maxAttempts: 5,
    })

    const payload = JSON.stringify({
      providerMessageId: 'msg-bounce-001',
      eventType: 'bounced',
      recipientEmail: 'bounced.user@example.com',
      reason: '550 5.1.1 User unknown',
    })

    // Invalid signature rejected
    const badRes = await deliveryWebhookPost(
      new NextRequest('http://localhost/api/webhooks/email-delivery', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': 'deadbeef' },
        body: payload,
      }),
    )
    expect(badRes.status).toBe(403)

    // Valid signature accepted
    const sig = crypto
      .createHmac('sha256', process.env.EMAIL_DELIVERY_WEBHOOK_SECRET!)
      .update(payload, 'utf8')
      .digest('hex')

    const okRes = await deliveryWebhookPost(
      new NextRequest('http://localhost/api/webhooks/email-delivery', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': sig },
        body: payload,
      }),
    )
    expect(okRes.status).toBe(200)

    const updatedLog = await NotificationLog.findOne({ providerMessageId: 'msg-bounce-001' }).lean()
    expect(updatedLog?.status).toBe('bounced')

    const suppression = await isEmailSuppressed('bounced.user@example.com')
    expect(suppression.suppressed).toBe(true)

    const suppDoc = await EmailSuppression.findOne({ email: 'bounced.user@example.com' }).lean()
    expect(suppDoc?.reason).toBe('hard_bounce')
    expect(suppDoc?.bounceCount).toBe(1)
  })

  it('retries failed email NotificationLog entries and blocks suppressed recipients', async () => {
    const userId = new mongoose.Types.ObjectId()
    await User.create({
      _id: userId,
      name: 'Retry User',
      email: 'retry.user@example.com',
      passwordHash: 'hash',
      lifeFlowId: 'LF-RET001',
      role: 'user',
    })

    const log = await NotificationLog.create({
      key: `${userId}:DAILY_SUMMARY:2026-12-15`,
      userId,
      type: 'DAILY_SUMMARY',
      channel: 'email',
      forDate: '2026-12-15',
      scheduledAt: new Date(),
      status: 'failed',
      emailSubject: 'Your LifeFlow Daily Summary',
      contentPreview: 'Summary content',
      errorMessage: 'Temporary SMTP timeout',
      attempts: 1,
      maxAttempts: 5,
    })

    const retryRes = await adminRetryPost(
      new NextRequest('http://localhost/api/admin/notifications/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationId: String(log._id), reason: 'Retrying after SMTP recovery' }),
      }),
    )
    expect(retryRes.status).toBe(200)
    const retryJson = await retryRes.json()
    expect(retryJson.ok).toBe(true)
    expect(retryJson.status).toBe('sent_to_smtp')

    const updated = await NotificationLog.findById(log._id).lean()
    expect(updated?.attempts).toBe(2)
    expect(updated?.retryHistory).toHaveLength(1)

    // Now suppress recipient and verify future retry is blocked
    await recordEmailSuppression({
      email: 'retry.user@example.com',
      reason: 'spam_complaint',
      detail: 'User marked as spam',
    })
    await NotificationLog.updateOne({ _id: log._id }, { $set: { status: 'failed' } })

    const blockedRetry = await adminRetryPost(
      new NextRequest('http://localhost/api/admin/notifications/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationId: String(log._id) }),
      }),
    )
    const blockedJson = await blockedRetry.json()
    expect(blockedJson.ok).toBe(false)
    expect(blockedJson.status).toBe('bounced')
  })
})
