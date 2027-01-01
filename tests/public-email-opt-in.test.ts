import crypto from 'crypto'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import EmailOptInToken from '@/models/EmailOptInToken'
import EmailPreferenceLog from '@/models/EmailPreferenceLog'
import * as notificationsMod from '@/lib/notifications'
import {
  getAllCampaignDirectoryUsers,
  getCampaignAudienceStats,
} from '@/lib/notifications/emailCampaignService'
import { POST as publicOptInPost } from '@/app/api/public/email-preferences/route'
import { POST as publicOptInConfirmPost } from '@/app/api/public/email-preferences/confirm/route'
import { GET as unsubscribeGet } from '@/app/api/notifications/unsubscribe/route'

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
    EmailOptInToken.deleteMany({}),
    EmailPreferenceLog.deleteMany({}),
  ])
})

describe('Public Email Notification Opt-In (/email-preferences)', () => {
  it('prevents email enumeration and does not enable notifications before confirmation', async () => {
    const user = await User.create({
      publicId: 'LF-PUB00001',
      name: 'Public OptIn User',
      email: 'public.user@example.com',
      passwordHash: 'hash',
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: false },
    })

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'msg-1' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // 1. Existing user request
    const resExisting = await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({
          email: 'public.user@example.com',
          explicitConsent: true,
        }),
      }),
    )
    expect(resExisting.status).toBe(200)
    const jsonExisting = await resExisting.json()

    // 2. Non-existent email request -> identical generic 200 response
    const resUnknown = await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
        body: JSON.stringify({
          email: 'nonexistent.person@example.com',
          explicitConsent: true,
        }),
      }),
    )
    expect(resUnknown.status).toBe(200)
    const jsonUnknown = await resUnknown.json()
    expect(jsonUnknown.message).toBe(jsonExisting.message)

    // Email was sent only once (to existing active user)
    expect(sendMock).toHaveBeenCalledTimes(1)
    const sentText: string = sendMock.mock.calls[0][0].text
    const match = sentText.match(/token=([a-f0-9]+)/i)
    expect(match).toBeTruthy()
    const rawToken = match![1]

    // Notifications MUST still be OFF before clicking confirmation link
    const beforeConfirm = await User.findById(user._id).lean()
    expect(beforeConfirm?.emailNotifications?.enabled).toBe(false)

    // Only hashed token stored in MongoDB
    const storedToken = await EmailOptInToken.findOne({ userId: user._id }).lean()
    expect(storedToken).toBeTruthy()
    expect(storedToken?.tokenHash).not.toBe(rawToken)
    expect(storedToken?.tokenHash).toBe(crypto.createHash('sha256').update(rawToken).digest('hex'))
    expect(storedToken?.usedAt).toBeNull()
  })

  it('enables notifications on valid token confirmation, updates admin eligibility, blocks replay, and supports unsubscribe', async () => {
    const user = await User.create({
      publicId: 'LF-PUB00002',
      name: 'Confirm User',
      email: 'confirm.user@example.com',
      passwordHash: 'hash',
      accountStatus: 'active',
      emailVerified: true,
      emailNotifications: { enabled: false },
    })

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'msg-2' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    const beforeStats = await getCampaignAudienceStats()
    expect(beforeStats.eligibleUsersCount).toBe(0)

    await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
        body: JSON.stringify({ email: 'confirm.user@example.com', explicitConsent: true }),
      }),
    )

    const rawToken = sendMock.mock.calls[0][0].text.match(/token=([a-f0-9]+)/i)![1]

    // Confirm token
    const confirmRes = await publicOptInConfirmPost(
      new NextRequest('http://localhost/api/public/email-preferences/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
        body: JSON.stringify({ token: rawToken }),
      }),
    )
    expect(confirmRes.status).toBe(200)
    const confirmJson = await confirmRes.json()
    expect(confirmJson.ok).toBe(true)
    expect(confirmJson.emailVerified).toBe(true)
    expect(confirmJson.unsubscribeUrl).toContain('/api/notifications/unsubscribe?token=')
    // Does not leak user PII
    expect(confirmJson.name).toBeUndefined()
    expect(confirmJson.publicId).toBeUndefined()

    // User preference & consent metadata updated in MongoDB
    const updatedUser = await User.findById(user._id).lean()
    expect(updatedUser?.emailNotifications?.enabled).toBe(true)
    expect(updatedUser?.emailConsentStatus).toBe('granted')
    expect(updatedUser?.emailConsentSource).toBe('public_opt_in')
    expect(updatedUser?.emailConsentAt).toBeTruthy()

    // Preference log created
    const logs = await EmailPreferenceLog.find({ userId: user._id }).lean()
    expect(logs).toHaveLength(1)
    expect(logs[0].source).toBe('public_opt_in')
    expect(logs[0].explicitConsent).toBe(true)

    // Admin campaign eligibility & directory automatically updated
    const dir = await getAllCampaignDirectoryUsers({ search: 'confirm.user@example.com' })
    expect(dir.users[0].eligible).toBe(true)
    expect(dir.users[0].emailConsentStatus).toBe('granted')
    expect(dir.users[0].emailConsentSource).toBe('public_opt_in')

    const afterStats = await getCampaignAudienceStats()
    expect(afterStats.eligibleUsersCount).toBe(1)

    // Duplicate / replay confirmation rejected
    const replayRes = await publicOptInConfirmPost(
      new NextRequest('http://localhost/api/public/email-preferences/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
        body: JSON.stringify({ token: rawToken }),
      }),
    )
    expect(replayRes.status).toBe(400)

    // Unsubscribe without logging in via signed link
    const unsubRes = await unsubscribeGet(new NextRequest(confirmJson.unsubscribeUrl))
    expect(unsubRes.status).toBe(200)

    const afterUnsub = await User.findById(user._id).lean()
    expect(afterUnsub?.emailNotifications?.enabled).toBe(false)
    expect(afterUnsub?.emailConsentStatus).toBe('revoked')

    // Submitting opt-in form again must NOT override existing opt-out before confirmation
    await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.13' },
        body: JSON.stringify({ email: 'confirm.user@example.com', explicitConsent: true }),
      }),
    )
    const stillOptedOut = await User.findById(user._id).lean()
    expect(stillOptedOut?.emailNotifications?.enabled).toBe(false)
  })

  it('rejects invalid and expired tokens and keeps unverified users ineligible', async () => {
    const unverified = await User.create({
      publicId: 'LF-PUB00003',
      name: 'Unverified Public User',
      email: 'unverified.public@example.com',
      passwordHash: 'hash',
      accountStatus: 'active',
      emailVerified: false,
      emailNotifications: { enabled: false },
    })

    // Invalid token
    const invalidRes = await publicOptInConfirmPost(
      new NextRequest('http://localhost/api/public/email-preferences/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.14' },
        body: JSON.stringify({ token: '0'.repeat(64) }),
      }),
    )
    expect(invalidRes.status).toBe(400)

    // Expired token
    const expiredRaw = 'a'.repeat(64)
    await EmailOptInToken.create({
      tokenHash: crypto.createHash('sha256').update(expiredRaw).digest('hex'),
      userId: unverified._id,
      email: unverified.email,
      consentText: 'consent',
      expiresAt: new Date(Date.now() - 60_000),
    })
    const expiredRes = await publicOptInConfirmPost(
      new NextRequest('http://localhost/api/public/email-preferences/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.14' },
        body: JSON.stringify({ token: expiredRaw }),
      }),
    )
    expect(expiredRes.status).toBe(400)

    // Valid token for unverified user -> preference turns ON, but remains ineligible for campaigns
    const validRaw = 'b'.repeat(64)
    await EmailOptInToken.create({
      tokenHash: crypto.createHash('sha256').update(validRaw).digest('hex'),
      userId: unverified._id,
      email: unverified.email,
      consentText: 'consent',
      expiresAt: new Date(Date.now() + 10 * 60_000),
    })
    const validRes = await publicOptInConfirmPost(
      new NextRequest('http://localhost/api/public/email-preferences/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.14' },
        body: JSON.stringify({ token: validRaw }),
      }),
    )
    expect(validRes.status).toBe(200)
    const dir = await getAllCampaignDirectoryUsers({ search: 'unverified.public@example.com' })
    expect(dir.users[0].eligible).toBe(false)
    expect(dir.users[0].exclusionReason).toBe('Email not verified')
  })

  it('enforces rate limiting and honeypot abuse protection', async () => {
    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'msg-hp' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // Honeypot filled -> returns 200 without sending
    const hpRes = await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
        body: JSON.stringify({
          email: 'bot@example.com',
          explicitConsent: true,
          website: 'https://spam.example.com',
        }),
      }),
    )
    expect(hpRes.status).toBe(200)
    expect(sendMock).not.toHaveBeenCalled()

    // Rate limit per email (max 3 per 15m)
    for (let i = 0; i < 3; i++) {
      const ok = await publicOptInPost(
        new NextRequest('http://localhost/api/public/email-preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `203.0.113.${30 + i}` },
          body: JSON.stringify({ email: 'ratelimit@example.com', explicitConsent: true }),
        }),
      )
      expect(ok.status).toBe(200)
    }
    const limited = await publicOptInPost(
      new NextRequest('http://localhost/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.35' },
        body: JSON.stringify({ email: 'ratelimit@example.com', explicitConsent: true }),
      }),
    )
    expect(limited.status).toBe(429)
  })
})
