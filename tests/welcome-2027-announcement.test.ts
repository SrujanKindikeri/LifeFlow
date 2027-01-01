import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import EmailCampaign from '@/models/EmailCampaign'
import EmailCampaignRecipient from '@/models/EmailCampaignRecipient'
import EmailSuppression from '@/models/EmailSuppression'
import * as notificationsMod from '@/lib/notifications'
import {
  CAMPAIGN_TEMPLATES,
  WELCOME_2027_NAME,
  WELCOME_2027_SUBJECT,
  WELCOME_2027_TEMPLATE,
  getAllCampaignDirectoryUsers,
  launchEmailCampaign,
  processEmailCampaignBatch,
  renderCampaignEmail,
  saveDraftCampaign,
} from '@/lib/notifications/emailCampaignService'

let currentAdminActor: {
  adminId: string
  name: string
  email: string
  role: 'super_admin' | 'admin'
} | null = null

vi.mock('@/lib/admin-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/admin-auth')>('@/lib/admin-auth')
  return {
    ...actual,
    requireRole: vi.fn(async () => {
      if (!currentAdminActor) throw new Error('AdminUnauthorized')
      if (currentAdminActor.role !== 'super_admin') throw new Error('AdminForbidden')
      return currentAdminActor
    }),
  }
})

import { POST as adminCampaignsPost } from '@/app/api/admin/email-campaigns/route'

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
  currentAdminActor = null
  await Promise.all([
    User.deleteMany({}),
    EmailCampaign.deleteMany({}),
    EmailCampaignRecipient.deleteMany({}),
    EmailSuppression.deleteMany({}),
  ])
})

async function seedAnnouncementUsers() {
  const hash = '$2a$10$abcdefghijklmnopqrstuv'
  await User.create([
    {
      publicId: 'LF-W202701',
      name: 'OptIn Active',
      email: 'optin.active@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-W202702',
      name: 'OptOut Active',
      email: 'optout.active@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: false },
    },
    {
      publicId: 'LF-W202703',
      name: 'Unverified Active',
      email: 'unverified.active@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: false,
      emailNotifications: { enabled: false },
    },
    {
      publicId: 'LF-W202704',
      name: 'Invalid Email User',
      email: 'not-an-email',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-W202705',
      name: 'Suspended User',
      email: 'suspended.user@example.com',
      passwordHash: hash,
      accountStatus: 'suspended',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-W202706',
      name: 'Deleted User',
      email: 'deleted.user@example.com',
      passwordHash: hash,
      accountStatus: 'deleted',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
    {
      publicId: 'LF-W202707',
      name: 'Bounced User',
      email: 'bounced.user@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
    },
  ])

  await EmailSuppression.create({
    email: 'bounced.user@example.com',
    reason: 'hard_bounce',
    bounceCount: 1,
    complaintCount: 0,
  })
}

describe('Welcome 2027 Service Announcement', () => {
  it('provides the Welcome 2027 service_announcement template with app link in HTML and text', () => {
    const preset = CAMPAIGN_TEMPLATES.find((t) => t.id === 'welcome-2027')
    expect(preset).toBeTruthy()
    expect(preset?.name).toBe('Welcome 2027')
    expect(preset?.campaignCategory).toBe('service_announcement')
    expect(preset?.subject).toBe('Welcome to 2027 – Wishing You a Wonderful New Year!')

    const rendered = renderCampaignEmail({
      userName: 'Srujan',
      userEmail: 'srujan@example.com',
      subject: WELCOME_2027_SUBJECT,
      bodyTemplate: WELCOME_2027_TEMPLATE,
    })
    expect(rendered.subject).toBe('Welcome to 2027 – Wishing You a Wonderful New Year!')
    expect(rendered.text).toContain('Welcome to 2027')
    expect(rendered.text).toContain('http')
    expect(rendered.html).toContain('Welcome to 2027')
    expect(rendered.html).toContain('<a href=')
  })

  it('includes ON and OFF active valid users for service_announcement while excluding invalid, suppressed, suspended, and deleted', async () => {
    await seedAnnouncementUsers()

    const serviceDir = await getAllCampaignDirectoryUsers({
      campaignCategory: 'service_announcement',
      limit: 50,
    })
    expect(serviceDir.totalRegisteredUsers).toBe(7)
    expect(serviceDir.eligibleCount).toBe(3)
    expect(serviceDir.excludedCount).toBe(4)

    const eligibleEmails = serviceDir.users
      .filter((u) => u.eligible)
      .map((u) => u.email)
      .sort()
    expect(eligibleEmails).toEqual([
      'optin.active@example.com',
      'optout.active@example.com',
      'unverified.active@example.com',
    ])

    const bouncedRow = serviceDir.users.find((u) => u.email === 'bounced.user@example.com')
    expect(bouncedRow?.eligible).toBe(false)
    expect(bouncedRow?.exclusionReason).toContain('Suppressed')

    // Marketing / promotional campaigns STILL strictly exclude opted-out & unverified users
    const promoDir = await getAllCampaignDirectoryUsers({
      campaignCategory: 'promotional',
      limit: 50,
    })
    expect(promoDir.eligibleCount).toBe(1)
    expect(promoDir.users.filter((u) => u.eligible).map((u) => u.email)).toEqual([
      'optin.active@example.com',
    ])
  })

  it('never sends when saving draft, sends only after explicit admin confirmation, prevents duplicates & restart resends, and preserves user preferences', async () => {
    await seedAnnouncementUsers()

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'w2027-1' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // 1. Saving a draft sends ZERO emails
    const draft = await saveDraftCampaign({
      name: WELCOME_2027_NAME,
      campaignCategory: 'service_announcement',
      subject: WELCOME_2027_SUBJECT,
      bodyTemplate: WELCOME_2027_TEMPLATE,
      adminId: 'admin-super-1',
      adminName: 'Super Admin',
    })
    expect(draft.status).toBe('draft')
    expect(sendMock).not.toHaveBeenCalled()

    // 2. Restarting / running batch worker on a draft sends ZERO emails
    const workerOnDraft = await processEmailCampaignBatch({ batchSize: 15 })
    expect(workerOnDraft.processed).toBe(0)
    expect(sendMock).not.toHaveBeenCalled()

    // 3. Explicit admin launch via API (without confirmed: true -> 400)
    currentAdminActor = {
      adminId: 'admin-super-1',
      name: 'Super Admin',
      email: 'admin@lifeflow.app',
      role: 'super_admin',
    }
    const unconfirmedRes = await adminCampaignsPost(
      new NextRequest('http://localhost/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'launch',
          confirmed: false,
          campaignId: String(draft._id),
          recipientSelection: { mode: 'all', accountStatus: 'active' },
        }),
      }),
    )
    expect(unconfirmedRes.status).toBe(400)
    expect(sendMock).not.toHaveBeenCalled()

    // 4. Explicit admin launch with confirmed: true queues recipients and sends via batch
    const launchRes = await launchEmailCampaign({
      campaignId: String(draft._id),
      campaignCategory: 'service_announcement',
      name: WELCOME_2027_NAME,
      subject: WELCOME_2027_SUBJECT,
      bodyTemplate: WELCOME_2027_TEMPLATE,
      recipientSelection: { mode: 'all', accountStatus: 'active' },
      adminId: 'admin-super-1',
      adminName: 'Super Admin',
    })
    expect(launchRes.alreadyLaunched).toBe(false)
    expect(launchRes.newlyQueued).toBe(3)
    expect(launchRes.campaign.createdByAdminId).toBe('admin-super-1')

    await processEmailCampaignBatch({ campaignId: String(draft._id), batchSize: 15 })
    expect(sendMock).toHaveBeenCalledTimes(3)
    const sentTos = sendMock.mock.calls.map((c) => c[0].to).sort()
    expect(sentTos).toEqual([
      'optin.active@example.com',
      'optout.active@example.com',
      'unverified.active@example.com',
    ])

    // 5. Duplicate launch is idempotent and sends nothing extra
    const dupLaunch = await launchEmailCampaign({
      campaignId: String(draft._id),
      campaignCategory: 'service_announcement',
      name: WELCOME_2027_NAME,
      subject: WELCOME_2027_SUBJECT,
      bodyTemplate: WELCOME_2027_TEMPLATE,
      recipientSelection: { mode: 'all', accountStatus: 'active' },
      adminId: 'admin-super-1',
      adminName: 'Super Admin',
    })
    expect(dupLaunch.alreadyLaunched).toBe(true)

    // 6. Simulating app restart: running batch processor again does NOT resend completed announcement
    const postRestartBatch = await processEmailCampaignBatch({ batchSize: 15 })
    expect(postRestartBatch.processed).toBe(0)
    expect(sendMock).toHaveBeenCalledTimes(3)

    // 7. User's existing OFF notification preference was NEVER altered
    const optOutUser = await User.findOne({ email: 'optout.active@example.com' }).lean()
    expect(optOutUser?.emailNotifications?.enabled).toBe(false)
  })
})
