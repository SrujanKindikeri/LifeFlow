import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import EmailCampaign from '@/models/EmailCampaign'
import EmailCampaignRecipient from '@/models/EmailCampaignRecipient'
import * as notificationsMod from '@/lib/notifications'
import {
  cancelEmailCampaign,
  generateCampaignWithAi,
  getAllCampaignDirectoryUsers,
  getCampaignAudienceStats,
  getCampaignDashboardStats,
  getEligibleCampaignUsers,
  getFilteredCampaignUsers,
  launchEmailCampaign,
  NEW_YEAR_2027_SUBJECT,
  pauseEmailCampaign,
  processEmailCampaignBatch,
  renderCampaignEmail,
  renderNewYear2027Email,
  resumeEmailCampaign,
  retryFailedCampaignRecipients,
  sanitizeCampaignHtml,
  saveDraftCampaign,
  scheduleEmailCampaign,
  sendAdminTestEmail,
} from '@/lib/notifications/emailCampaignService'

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
  vi.restoreAllMocks()
  await Promise.all([
    User.deleteMany({}),
    EmailCampaign.deleteMany({}),
    EmailCampaignRecipient.deleteMany({}),
  ])
})

async function seedTestUsers() {
  const hash = '$2a$10$abcdefghijklmnopqrstuv'
  return User.create([
    {
      publicId: 'LF-10000001',
      name: 'Alice Wonder',
      email: 'alice@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-10000002',
      name: 'Bob Builder',
      email: 'bob@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-10000003',
      name: 'Unverified User',
      email: 'unverified@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: false,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-10000004',
      name: 'Opted Out User',
      email: 'optout@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: false },
    },
    {
      publicId: 'LF-10000005',
      name: 'Suspended User',
      email: 'suspended@example.com',
      passwordHash: hash,
      accountStatus: 'suspended',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
  ])
}

describe('Admin New Year 2027 Email Campaign', () => {
  it('filters eligible users (active, verified, valid email, opted-in) and computes stats', async () => {
    await seedTestUsers()
    const eligible = await getEligibleCampaignUsers()
    expect(eligible.map((u) => u.email).sort()).toEqual([
      'alice@example.com',
      'bob@example.com',
    ])

    const stats = await getCampaignAudienceStats()
    expect(stats.totalRegisteredUsers).toBe(5)
    expect(stats.eligibleUsersCount).toBe(2)
  })

  it('personalizes New Year 2027 email subject and content for each user', () => {
    const rendered = renderNewYear2027Email({
      userName: 'Alice Wonder',
      unsubscribeUrl: 'https://lifeflow.app/api/notifications/unsubscribe?token=abc',
    })
    expect(rendered.subject).toBe(NEW_YEAR_2027_SUBJECT)
    expect(rendered.text).toContain('Dear Alice Wonder,')
    expect(rendered.text).toContain('Happy New Year 2027!')
    expect(rendered.text).toContain('Team LifeFlow')
    expect(rendered.html).toContain('Dear <strong>Alice Wonder</strong>,')
    expect(rendered.html).toContain('Unsubscribe')
  })

  it('prevents duplicate campaign launches and duplicate recipient sends via idempotency', async () => {
    await seedTestUsers()
    const sendMock = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<msg-1@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    const first = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Super Admin',
    })
    expect(first.alreadyLaunched).toBe(false)
    expect(first.newlyQueued).toBe(2)
    expect(first.campaign.totalRecipients).toBe(2)

    // Second launch attempt is idempotent and queues 0 duplicates
    const second = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Super Admin',
    })
    expect(second.alreadyLaunched).toBe(true)
    expect(second.newlyQueued).toBe(0)

    const batch = await processEmailCampaignBatch({
      campaignId: String(first.campaign._id),
      batchSize: 10,
    })
    expect(batch.processed).toBe(2)
    expect(batch.sent).toBe(2)
    expect(batch.failed).toBe(0)
    expect(sendMock).toHaveBeenCalledTimes(2)

    const sentEmails = sendMock.mock.calls.map((c) => c[0].to).sort()
    expect(sentEmails).toEqual(['alice@example.com', 'bob@example.com'])

    const updatedCampaign = await EmailCampaign.findById(first.campaign._id).lean()
    expect(updatedCampaign?.status).toBe('completed')
    expect(updatedCampaign?.sentCount).toBe(2)
    expect(updatedCampaign?.pendingCount).toBe(0)
  })

  it('records failed emails and retries only failed recipients without duplicating sent users', async () => {
    await seedTestUsers()
    const sendMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        messageId: '<ok-1@lifeflow>',
        provider: 'smtp',
      })
      .mockResolvedValueOnce({
        ok: false,
        provider: 'smtp',
        error: 'SMTP rejected recipient (550)',
        errorCategory: 'permanent',
      })
      .mockResolvedValueOnce({
        ok: true,
        messageId: '<ok-retry@lifeflow>',
        provider: 'smtp',
      })

    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    const { campaign } = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Super Admin',
    })

    const firstBatch = await processEmailCampaignBatch({
      campaignId: String(campaign._id),
      batchSize: 10,
    })
    expect(firstBatch.sent).toBe(1)
    expect(firstBatch.failed).toBe(1)

    const midCampaign = await EmailCampaign.findById(campaign._id).lean()
    expect(midCampaign?.status).toBe('completed_with_errors')
    expect(midCampaign?.sentCount).toBe(1)
    expect(midCampaign?.failedCount).toBe(1)

    // Retry failed recipients -> only the 1 failed recipient is re-sent
    const retryRes = await retryFailedCampaignRecipients(String(campaign._id))
    expect(retryRes.requeuedCount).toBe(1)

    const secondBatch = await processEmailCampaignBatch({
      campaignId: String(campaign._id),
      batchSize: 10,
    })
    expect(secondBatch.processed).toBe(1)
    expect(secondBatch.sent).toBe(1)
    expect(sendMock).toHaveBeenCalledTimes(3)

    const finalCampaign = await EmailCampaign.findById(campaign._id).lean()
    expect(finalCampaign?.status).toBe('completed')
    expect(finalCampaign?.sentCount).toBe(2)
    expect(finalCampaign?.failedCount).toBe(0)
  })

  it('sends test email to admin email even when admin is not in User collection and does not block live launch', async () => {
    await seedTestUsers()
    const sendMock = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<test-msg@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    const testRes = await sendAdminTestEmail({
      adminId: 'admin-1',
      adminName: 'Root Admin',
      adminEmail: 'root-admin@lifeflow.app',
    })
    expect(testRes.campaign.isTestRun).toBe(true)
    expect(testRes.batch.sent).toBe(1)
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'root-admin@lifeflow.app',
        subject: `[TEST] ${NEW_YEAR_2027_SUBJECT}`,
      }),
    )

    // Live campaign can still launch for all eligible registered users
    const live = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Root Admin',
    })
    expect(live.alreadyLaunched).toBe(false)
    expect(live.newlyQueued).toBe(2)
  })

  it('recovers stale sending recipients when resuming an interrupted campaign', async () => {
    await seedTestUsers()
    const sendMock = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<resumed@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    const { campaign } = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Root Admin',
    })

    // Simulate a worker crash leaving one recipient stuck in 'sending' for 10 minutes
    const tenMinAgo = new Date(Date.now() - 10 * 60_000)
    await EmailCampaignRecipient.updateOne(
      { campaignId: campaign._id, email: 'alice@example.com' },
      { $set: { status: 'sending', attempts: 1, updatedAt: tenMinAgo } },
      { timestamps: false },
    )

    const batch = await processEmailCampaignBatch({
      campaignId: String(campaign._id),
      batchSize: 10,
    })
    expect(batch.sent).toBe(2)
    expect(sendMock).toHaveBeenCalledTimes(2)
  })

  it('creates, edits, and launches a draft campaign with custom personalized content', async () => {
    await seedTestUsers()
    const sendMock = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<draft-msg@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    const draft = await saveDraftCampaign({
      adminId: 'admin-1',
      adminName: 'Root Admin',
      name: 'Spring Update',
      description: 'Initial draft',
      subject: 'Hello {{user_name}}',
      bodyTemplate: 'Hi {{user_name}}, welcome!',
    })
    expect(draft.status).toBe('draft')

    const updatedDraft = await saveDraftCampaign({
      campaignId: String(draft._id),
      adminId: 'admin-1',
      adminName: 'Root Admin',
      name: 'Spring Update v2',
      description: 'Edited draft',
      subject: 'Updated hello {{user_name}}',
      bodyTemplate: 'Dear {{user_name}}, updated message!',
    })
    expect(updatedDraft.name).toBe('Spring Update v2')
    expect(updatedDraft.status).toBe('draft')

    const launched = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Root Admin',
      campaignId: String(updatedDraft._id),
    })
    expect(launched.alreadyLaunched).toBe(false)
    expect(launched.newlyQueued).toBe(2)

    const batch = await processEmailCampaignBatch({
      campaignId: String(updatedDraft._id),
      batchSize: 10,
    })
    expect(batch.sent).toBe(2)
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.stringMatching(/^Updated hello /),
        text: expect.stringMatching(/^Dear .+ updated message!$/),
      }),
    )
  })

  it('sanitizes HTML, filters/selects recipients, schedules, cancels, and computes dashboard stats', async () => {
    const users = await seedTestUsers()
    const alice = users.find((u) => u.email === 'alice@example.com')!

    const sanitized = sanitizeCampaignHtml(
      '<p onclick="alert(1)">Hello {{user_name}} ({{user_email}})</p><script>evil()</script><a href="javascript:void(0)">Link</a>',
    )
    expect(sanitized).not.toContain('<script>')
    expect(sanitized).not.toContain('onclick=')
    expect(sanitized).not.toContain('javascript:')

    const rendered = renderCampaignEmail({
      userName: 'Alice Wonder',
      userEmail: 'alice@example.com',
      subject: 'Hi {{user_name}}',
      bodyTemplate: 'Email: {{user_email}}',
      htmlBody: sanitized,
    })
    expect(rendered.text).toBe('Email: alice@example.com')
    expect(rendered.html).toContain('Alice Wonder (alice@example.com)')

    const filtered = await getFilteredCampaignUsers({ mode: 'filtered', search: 'alice' })
    expect(filtered.map((u) => u.email)).toEqual(['alice@example.com'])

    const selected = await getFilteredCampaignUsers({
      mode: 'selected',
      selectedUserIds: [String(alice._id)],
    })
    expect(selected.map((u) => u.email)).toEqual(['alice@example.com'])

    const scheduled = await scheduleEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Root Admin',
      name: 'Scheduled Blast',
      subject: 'Scheduled Subject',
      bodyTemplate: 'Dear {{user_name}}, scheduled!',
      scheduledFor: new Date(Date.now() + 60_000),
      recipientSelection: { mode: 'selected', selectedUserIds: [String(alice._id)] },
    })
    expect(scheduled.status).toBe('scheduled')
    expect(scheduled.totalRecipients).toBe(1)

    const stats = await getCampaignDashboardStats()
    expect(stats.totalCampaigns).toBe(1)
    expect(stats.scheduledCampaigns).toBe(1)

    const cancelled = await cancelEmailCampaign(String(scheduled._id))
    expect(cancelled?.status).toBe('cancelled')
  })

  it('generates AI occasion campaigns, substitutes registration_date, and enforces consent rules', async () => {
    await seedTestUsers()
    const ai = await generateCampaignWithAi({
      prompt: 'Create a professional Diwali greeting email for all LifeFlow users.',
    })
    expect(ai.occasion).toBe('Diwali')
    expect(ai.bodyTemplate).toContain('{{user_name}}')

    const rendered = renderCampaignEmail({
      userName: 'Alice Wonder',
      userEmail: 'alice@example.com',
      registrationDate: 'Jan 1, 2027',
      subject: ai.subject,
      bodyTemplate: ai.bodyTemplate,
      logoUrl: 'https://lifeflow.app/logo.png',
    })
    expect(rendered.text).toContain('Jan 1, 2027')
    expect(rendered.html).toContain('https://lifeflow.app/logo.png')

    const promoUsers = await getFilteredCampaignUsers({
      mode: 'all',
      campaignCategory: 'promotional',
    })
    expect(promoUsers.map((u) => u.email).sort()).toEqual(['alice@example.com', 'bob@example.com'])

    const serviceUsers = await getFilteredCampaignUsers({
      mode: 'all',
      campaignCategory: 'service_announcement',
    })
    expect(serviceUsers.map((u) => u.email)).toContain('optout@example.com')
  })

  it('lists all registered users with exclusion reasons, reflects new signups, enforces pagination independence, and supports pause/resume without premature sending', async () => {
    await seedTestUsers()
    const hash = '$2a$10$abcdefghijklmnopqrstuv'
    await User.create({
      publicId: 'LF-10000006',
      name: 'Deleted User',
      email: 'deleted@example.com',
      passwordHash: hash,
      accountStatus: 'deleted',
      emailVerified: true,
      emailNotifications: { enabled: true },
    })

    const sendMock = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<safe-msg@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    })

    // 1. Directory returns ALL 6 users including opted-out, unverified, suspended, and deleted
    const page1 = await getAllCampaignDirectoryUsers({ page: 1, limit: 2 })
    expect(page1.totalRegisteredUsers).toBe(6)
    expect(page1.totalMatching).toBe(6)
    expect(page1.users).toHaveLength(2)
    expect(page1.eligibleCount).toBe(2)
    expect(page1.excludedCount).toBe(4)

    const allDir = await getAllCampaignDirectoryUsers({ page: 1, limit: 20 })
    const byEmail = new Map(allDir.users.map((u) => [u.email, u]))
    expect(byEmail.get('optout@example.com')?.exclusionReason).toBe('Email notifications OFF')
    expect(byEmail.get('unverified@example.com')?.exclusionReason).toBe('Email not verified')
    expect(byEmail.get('suspended@example.com')?.exclusionReason).toBe('Suspended account')
    expect(byEmail.get('deleted@example.com')?.exclusionReason).toBe('Deleted account')

    // 2. Newly registered user appears automatically on refresh
    await User.create({
      publicId: 'LF-10000007',
      name: 'Charlie New',
      email: 'charlie@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    })
    const refreshedDir = await getAllCampaignDirectoryUsers({ page: 1, limit: 20 })
    expect(refreshedDir.totalRegisteredUsers).toBe(7)
    expect(refreshedDir.eligibleCount).toBe(3)

    // 3. Saving draft & running worker before launch sends ZERO emails
    const draft = await saveDraftCampaign({
      adminId: 'admin-1',
      adminName: 'Super Admin',
      name: 'Controlled Campaign',
      subject: 'Hello {{user_name}}',
      bodyTemplate: 'Dear {{user_name}}, update.',
    })
    expect(draft.status).toBe('draft')
    const preLaunchBatch = await processEmailCampaignBatch({ batchSize: 10 })
    expect(preLaunchBatch.processed).toBe(0)
    expect(sendMock).not.toHaveBeenCalled()

    // 4. Launch includes ALL 3 eligible users (unaffected by page=1, limit=2) and supports pause/resume
    const launched = await launchEmailCampaign({
      adminId: 'admin-1',
      adminName: 'Super Admin',
      campaignId: String(draft._id),
    })
    expect(launched.campaign.totalRecipients).toBe(3)

    await pauseEmailCampaign(String(draft._id))
    const pausedBatch = await processEmailCampaignBatch({ campaignId: String(draft._id), batchSize: 10 })
    expect(pausedBatch.processed).toBe(0)
    expect(sendMock).not.toHaveBeenCalled()

    await resumeEmailCampaign(String(draft._id))
    const resumedBatch = await processEmailCampaignBatch({ campaignId: String(draft._id), batchSize: 10 })
    expect(resumedBatch.sent).toBe(3)
    expect(sendMock).toHaveBeenCalledTimes(3)
  })
})
