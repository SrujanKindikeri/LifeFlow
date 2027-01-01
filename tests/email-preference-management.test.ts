import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import EmailPreferenceLog from '@/models/EmailPreferenceLog'
import AuditLog from '@/models/AuditLog'
import * as notificationsMod from '@/lib/notifications'
import {
  getAllCampaignDirectoryUsers,
  getCampaignAudienceStats,
} from '@/lib/notifications/emailCampaignService'
import { buildUnsubscribeUrl } from '@/lib/notifications/unsubscribe'

let currentAuthUser: {
  userId: string
  lifeFlowId: string
  email: string
  name: string
} | null = null

let currentAdminActor: {
  adminId: string
  name: string
  email: string
  role: 'super_admin' | 'admin'
} | null = null

vi.mock('@/lib/session', () => ({
  requireAuth: vi.fn(async () => {
    if (!currentAuthUser) throw new Error('Unauthorized')
    return currentAuthUser
  }),
}))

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

import {
  GET as getPreferencesRoute,
  POST as postPreferencesRoute,
} from '@/app/api/notifications/preferences/route'
import { GET as unsubscribeGetRoute } from '@/app/api/notifications/unsubscribe/route'
import {
  GET as adminCampaignsGet,
  POST as adminCampaignsPost,
} from '@/app/api/admin/email-campaigns/route'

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
  currentAuthUser = null
  currentAdminActor = null
  await Promise.all([
    User.deleteMany({}),
    EmailPreferenceLog.deleteMany({}),
  ])
})

async function seedThirtyUsers() {
  const hash = '$2a$10$abcdefghijklmnopqrstuv'
  const docs: Array<Record<string, unknown>> = []

  // 10 active, verified, notifications ON
  for (let i = 1; i <= 10; i++) {
    docs.push({
      publicId: `LF-300000${String(i).padStart(2, '0')}`,
      name: `Verified OptIn ${i}`,
      email: `optin${i}@example.com`,
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: true },
      emailConsentStatus: 'granted',
    })
  }

  // 10 active, verified, notifications OFF
  for (let i = 11; i <= 20; i++) {
    docs.push({
      publicId: `LF-300000${String(i).padStart(2, '0')}`,
      name: `Verified OptOut ${i}`,
      email: `optout${i}@example.com`,
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: false },
      emailConsentStatus: 'not_set',
    })
  }

  // 5 active, unverified, notifications OFF
  for (let i = 21; i <= 25; i++) {
    docs.push({
      publicId: `LF-300000${String(i).padStart(2, '0')}`,
      name: `Unverified User ${i}`,
      email: `unverified${i}@example.com`,
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: false,
      emailNotifications: { enabled: false },
      emailConsentStatus: 'not_set',
    })
  }

  // 3 suspended
  for (let i = 26; i <= 28; i++) {
    docs.push({
      publicId: `LF-300000${String(i).padStart(2, '0')}`,
      name: `Suspended User ${i}`,
      email: `suspended${i}@example.com`,
      passwordHash: hash,
      accountStatus: 'suspended',
      emailVerified: true,
      emailNotifications: { enabled: true },
    })
  }

  // 2 deleted
  for (let i = 29; i <= 30; i++) {
    docs.push({
      publicId: `LF-300000${String(i).padStart(2, '0')}`,
      name: `Deleted User ${i}`,
      email: `deleted${i}@example.com`,
      passwordHash: hash,
      accountStatus: 'deleted',
      emailVerified: true,
      emailNotifications: { enabled: false },
    })
  }

  return User.create(docs)
}

describe('Email Preference Management & 30-User Eligibility', () => {
  it('displays all 30 registered users in the Admin Email Campaign Center with accurate counts', async () => {
    await seedThirtyUsers()

    const directory = await getAllCampaignDirectoryUsers({ limit: 50 })
    expect(directory.totalRegisteredUsers).toBe(30)
    expect(directory.users).toHaveLength(30)
    expect(directory.eligibleCount).toBe(10)
    expect(directory.excludedCount).toBe(20)
    expect(directory.notificationsOnCount).toBe(13) // 10 active + 3 suspended
    expect(directory.notificationsOffCount).toBe(17)
    expect(directory.verifiedCount).toBe(25)
    expect(directory.unverifiedCount).toBe(5)
  })

  it('requires explicit user consent before changing OFF to ON and records MongoDB history', async () => {
    const users = await seedThirtyUsers()
    const targetUser = users.find((u) => u.email === 'optout11@example.com')!
    currentAuthUser = {
      userId: String(targetUser._id),
      lifeFlowId: targetUser.publicId,
      email: targetUser.email,
      name: targetUser.name,
    }

    // Attempt without explicitConsent -> rejected 400
    const badRes = await postPreferencesRoute(
      new NextRequest('http://localhost/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      }),
    )
    expect(badRes.status).toBe(400)

    const stillOff = await User.findById(targetUser._id).lean()
    expect(stillOff?.emailNotifications?.enabled).toBe(false)

    // Attempt WITH explicitConsent: true -> succeeds 200
    const okRes = await postPreferencesRoute(
      new NextRequest('http://localhost/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          explicitConsent: true,
          source: 'email_preferences_page',
        }),
      }),
    )
    expect(okRes.status).toBe(200)
    const okJson = await okRes.json()
    expect(okJson.user.emailNotifications.enabled).toBe(true)
    expect(okJson.user.emailConsentStatus).toBe('granted')
    expect(okJson.user.emailConsentAt).toBeTruthy()
    expect(okJson.history).toHaveLength(1)
    expect(okJson.history[0].previousEnabled).toBe(false)
    expect(okJson.history[0].newEnabled).toBe(true)
    expect(okJson.history[0].explicitConsent).toBe(true)

    const logCount = await EmailPreferenceLog.countDocuments({ userId: targetUser._id })
    expect(logCount).toBe(1)
  })

  it('updates campaign eligibility automatically across 30 users when verified users enable notifications', async () => {
    const users = await seedThirtyUsers()
    const beforeStats = await getCampaignAudienceStats()
    expect(beforeStats.totalRegisteredUsers).toBe(30)
    expect(beforeStats.eligibleUsersCount).toBe(10)

    // 3 verified opted-out users explicitly opt in
    for (const email of ['optout11@example.com', 'optout12@example.com', 'optout13@example.com']) {
      const u = users.find((x) => x.email === email)!
      currentAuthUser = {
        userId: String(u._id),
        lifeFlowId: u.publicId,
        email: u.email,
        name: u.name,
      }
      const res = await postPreferencesRoute(
        new NextRequest('http://localhost/api/notifications/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: true, explicitConsent: true }),
        }),
      )
      expect(res.status).toBe(200)
    }

    const afterDirectory = await getAllCampaignDirectoryUsers({ limit: 50 })
    expect(afterDirectory.totalRegisteredUsers).toBe(30)
    expect(afterDirectory.eligibleCount).toBe(13)
    expect(afterDirectory.excludedCount).toBe(17)

    const afterStats = await getCampaignAudienceStats()
    expect(afterStats.eligibleUsersCount).toBe(13)
  })

  it('keeps unverified email addresses excluded even if notifications are enabled', async () => {
    const users = await seedThirtyUsers()
    const unverified = users.find((u) => u.email === 'unverified21@example.com')!
    currentAuthUser = {
      userId: String(unverified._id),
      lifeFlowId: unverified.publicId,
      email: unverified.email,
      name: unverified.name,
    }

    const res = await postPreferencesRoute(
      new NextRequest('http://localhost/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, explicitConsent: true }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.user.emailNotifications.enabled).toBe(true)
    expect(json.user.campaignEligible).toBe(false)

    const dir = await getAllCampaignDirectoryUsers({ search: 'unverified21@example.com' })
    expect(dir.users[0].eligible).toBe(false)
    expect(dir.users[0].exclusionReason).toBe('Email not verified')
  })

  it('records revocation in MongoDB when unsubscribing via one-click link', async () => {
    const users = await seedThirtyUsers()
    const optInUser = users.find((u) => u.email === 'optin1@example.com')!
    const url = buildUnsubscribeUrl(String(optInUser._id), 'all', 'http://localhost')

    const res = await unsubscribeGetRoute(new NextRequest(url))
    expect(res.status).toBe(200)

    const updated = await User.findById(optInUser._id).lean()
    expect(updated?.emailNotifications?.enabled).toBe(false)
    expect(updated?.emailConsentStatus).toBe('revoked')

    const logs = await EmailPreferenceLog.find({ userId: optInUser._id }).lean()
    expect(logs).toHaveLength(1)
    expect(logs[0].source).toBe('unsubscribe_link')
    expect(logs[0].consentStatus).toBe('revoked')
  })

  it('enforces authorization on preference and admin invitation endpoints', async () => {
    currentAuthUser = null
    const unauthGet = await getPreferencesRoute()
    expect(unauthGet.status).toBe(401)

    const unauthPost = await postPreferencesRoute(
      new NextRequest('http://localhost/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, explicitConsent: true }),
      }),
    )
    expect(unauthPost.status).toBe(401)

    currentAdminActor = null
    const unauthAdminGet = await adminCampaignsGet(
      new NextRequest('http://localhost/api/admin/email-campaigns?view=recipients_preview'),
    )
    expect(unauthAdminGet.status).toBe(401)
  })

  it('allows super_admin to send opt-in invitations without silently enabling preferences and writes AuditLog', async () => {
    const users = await seedThirtyUsers()
    currentAdminActor = {
      adminId: 'admin-1',
      name: 'Super Admin',
      email: 'admin@lifeflow.app',
      role: 'super_admin',
    }

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'invite-1' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockReturnValue({
      send: sendMock,
    } as unknown as ReturnType<typeof notificationsMod.getNotificationService>)

    const optedOutVerified = users.find((u) => u.email === 'optout11@example.com')!
    const unverified = users.find((u) => u.email === 'unverified21@example.com')!
    const alreadyOn = users.find((u) => u.email === 'optin1@example.com')!

    const res = await adminCampaignsPost(
      new NextRequest('http://localhost/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_preference_invitations',
          confirmed: true,
          userIds: [
            String(optedOutVerified._id),
            String(unverified._id),
            String(alreadyOn._id),
          ],
        }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.sent).toBe(1)
    expect(json.skipped).toBe(2)
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock.mock.calls[0][0].to).toBe('optout11@example.com')

    // Never silently enabled
    const refreshed = await User.findById(optedOutVerified._id).lean()
    expect(refreshed?.emailNotifications?.enabled).toBe(false)

    // AuditLog recorded
    const audit = await AuditLog.findOne({ action: 'admin_email_preference_invitation_sent' }).lean()
    expect(audit).toBeTruthy()
    expect(audit?.result).toBe('success')
  })
})
