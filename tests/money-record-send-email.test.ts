import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import MoneyRecordEmailLog from '@/models/MoneyRecordEmailLog'
import NotificationLog from '@/models/NotificationLog'
import * as notificationsMod from '@/lib/notifications'

let currentAuthUser: {
  userId: string
  lifeFlowId: string
  email: string
  name: string
} | null = null

vi.mock('@/lib/session', () => ({
  requireAuth: vi.fn(async () => {
    if (!currentAuthUser) throw new Error('Unauthorized')
    return currentAuthUser
  }),
}))

import {
  GET as sendEmailGet,
  POST as sendEmailPost,
} from '@/app/api/money-records/[id]/send-email/route'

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
  await Promise.all([
    User.deleteMany({}),
    MoneyRecord.deleteMany({}),
    MoneyPayment.deleteMany({}),
    MoneyRecordEmailLog.deleteMany({}),
    NotificationLog.deleteMany({}),
  ])
})

async function seedUsersAndRecords() {
  const hash = '$2a$10$abcdefghijklmnopqrstuv'
  const [sender, contactA, contactB] = await User.create([
    {
      publicId: 'LF-SENDER01',
      name: 'Srujan Kindikeri',
      email: 'sender.owner@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
    },
    {
      publicId: 'LF-SYZYSB6B',
      name: 'vundela Naga kumar Reddy',
      email: 'vundela.naga@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
    },
    {
      publicId: 'LF-CONTACT2',
      name: 'Priya Sharma',
      email: 'priya.sharma@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
    },
  ])

  const recordA = await MoneyRecord.create({
    userId: sender._id,
    lifeFlowId: sender.publicId,
    person: {
      name: 'vundela Naga kumar Reddy',
      linkedLifeFlowId: 'LF-SYZYSB6B',
      linkedUserId: contactA._id,
    },
    direction: 'given',
    originalAmountMinor: 1_000_000, // ₹10,000
    currency: 'INR',
    additionalAmounts: [
      {
        amountMinor: 250_000, // ₹2,500
        reason: 'Cab share',
        date: '2026-12-20',
      },
    ],
    reason: 'Project Advance',
    givenDate: '2026-12-10',
    dueDate: '2027-01-15',
    note: 'Repay in January',
    status: 'partially_paid',
  })

  await MoneyPayment.create({
    userId: sender._id,
    lifeFlowId: sender.publicId,
    moneyRecordId: recordA._id,
    amountMinor: 400_000, // ₹4,000 paid
    paymentDate: '2026-12-28',
    note: 'UPI transfer #1',
  })

  const recordB = await MoneyRecord.create({
    userId: sender._id,
    lifeFlowId: sender.publicId,
    person: {
      name: 'Priya Sharma',
      linkedLifeFlowId: 'LF-CONTACT2',
    },
    direction: 'borrowed',
    originalAmountMinor: 500_000, // ₹5,000
    currency: 'INR',
    additionalAmounts: [],
    reason: 'Dinner Split',
    givenDate: '2026-12-25',
    status: 'pending',
  })

  const unlinkedRecord = await MoneyRecord.create({
    userId: sender._id,
    lifeFlowId: sender.publicId,
    person: {
      name: 'Manual Contact',
      email: 'manual.unverified@example.com',
    },
    direction: 'given',
    originalAmountMinor: 200_000,
    currency: 'INR',
    additionalAmounts: [],
    reason: 'Cash Loan',
    givenDate: '2026-12-26',
    status: 'pending',
  })

  return { sender, contactA, contactB, recordA, recordB, unlinkedRecord }
}

describe('Money Tracker Send Email (Linked LifeFlow ID Recipient Resolution)', () => {
  it('resolves exact registered email for linked LifeFlow ID LF-SYZYSB6B, never uses sender email or untrusted payload, and logs delivery', async () => {
    const { sender, recordA, recordB } = await seedUsersAndRecords()
    currentAuthUser = {
      userId: String(sender._id),
      lifeFlowId: sender.publicId,
      email: sender.email,
      name: sender.name,
    }

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'smtp-money-1' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // 1. GET resolves Contact A (LF-SYZYSB6B) with masked email (raw email never exposed)
    const getResA = await sendEmailGet(
      new NextRequest(`http://localhost/api/money-records/${String(recordA._id)}/send-email`),
      { params: Promise.resolve({ id: String(recordA._id) }) },
    )
    expect(getResA.status).toBe(200)
    const getJsonA = await getResA.json()
    expect(getJsonA.recipient.name).toBe('vundela Naga kumar Reddy')
    expect(getJsonA.recipient.lifeFlowId).toBe('LF-SYZYSB6B')
    expect(getJsonA.recipient.maskedEmail).toContain('@example.com')
    expect(getJsonA.recipient.maskedEmail).not.toBe('vundela.naga@example.com')
    expect(getJsonA.recipient.email).toBeUndefined()
    expect(getJsonA.preview.details.originalAmount).toContain('10,000')
    expect(getJsonA.preview.details.additionalAmount).toContain('2,500')
    expect(getJsonA.preview.details.totalAmount).toContain('12,500')
    expect(getJsonA.preview.details.paidAmount).toContain('4,000')
    expect(getJsonA.preview.details.remainingBalance).toContain('8,500')
    expect(getJsonA.preview.details.paymentDate).toBe('2026-12-28')

    // 2. POST requires explicit confirmation
    const unconfirmed = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(recordA._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: false }),
      }),
      { params: Promise.resolve({ id: String(recordA._id) }) },
    )
    expect(unconfirmed.status).toBe(400)
    expect(sendMock).not.toHaveBeenCalled()

    // 3. POST sends to LF-SYZYSB6B's registered email even if untrusted recipientEmail is injected
    const postResA = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(recordA._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          recipientEmail: 'attacker@evil.com',
          includeNotes: true,
        }),
      }),
      { params: Promise.resolve({ id: String(recordA._id) }) },
    )
    expect(postResA.status).toBe(200)
    const postJsonA = await postResA.json()
    expect(postJsonA.sent).toBe(true)

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock.mock.calls[0][0].to).toBe('vundela.naga@example.com')
    expect(sendMock.mock.calls[0][0].to).not.toBe('sender.owner@example.com')
    expect(sendMock.mock.calls[0][0].to).not.toBe('attacker@evil.com')

    const textBody: string = sendMock.mock.calls[0][0].text
    const htmlBody: string = sendMock.mock.calls[0][0].html
    expect(textBody).toContain('vundela Naga kumar Reddy')
    expect(textBody).toContain('Srujan Kindikeri')
    expect(textBody).toContain('TXN-')
    expect(textBody).toContain('10,000')
    expect(textBody).toContain('2,500')
    expect(textBody).toContain('12,500')
    expect(textBody).toContain('4,000')
    expect(textBody).toContain('8,500')
    expect(textBody).toContain('2026-12-28')
    expect(textBody).toContain('Partially Paid')
    expect(textBody).toContain('32%')
    expect(textBody).toContain('UPI transfer #1')
    expect(textBody).toContain('lifeflow4u.support@gmail.com')

    expect(htmlBody).toContain('Payment Details')
    expect(htmlBody).toContain('A clear summary of the amount shared with you.')
    expect(htmlBody).toContain('Partially Paid')
    expect(htmlBody).toContain('32%')
    expect(htmlBody).toContain('Payment History')
    expect(htmlBody).toContain('UPI transfer #1')
    expect(htmlBody).toContain('background-color:#eff6ff')
    expect(htmlBody).toContain('lifeflow4u.support@gmail.com')

    // Delivery history recorded
    const logs = await MoneyRecordEmailLog.find({ moneyRecordId: recordA._id }).lean()
    expect(logs).toHaveLength(1)
    expect(logs[0].recipientLifeFlowId).toBe('LF-SYZYSB6B')
    expect(logs[0].status).toBe('sent')

    // 4. Second LifeFlow ID (LF-CONTACT2) resolves & sends to Priya's email
    const postResB = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(recordB._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      }),
      { params: Promise.resolve({ id: String(recordB._id) }) },
    )
    expect(postResB.status).toBe(200)
    expect(sendMock).toHaveBeenCalledTimes(2)
    expect(sendMock.mock.calls[1][0].to).toBe('priya.sharma@example.com')
  })

  it('rejects missing or unmatched LifeFlow IDs and blocks unauthorized users', async () => {
    const { sender, contactA, recordA, unlinkedRecord } = await seedUsersAndRecords()
    currentAuthUser = {
      userId: String(sender._id),
      lifeFlowId: sender.publicId,
      email: sender.email,
      name: sender.name,
    }

    const sendMock = vi.fn()
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // Missing LifeFlow ID -> rejected 400 (never falls back to sender or manual email)
    const missingIdRes = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(unlinkedRecord._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      }),
      { params: Promise.resolve({ id: String(unlinkedRecord._id) }) },
    )
    expect(missingIdRes.status).toBe(400)
    expect(sendMock).not.toHaveBeenCalled()

    // Unmatched / non-existent LifeFlow ID -> rejected 404
    const badIdRecord = await MoneyRecord.create({
      userId: sender._id,
      lifeFlowId: sender.publicId,
      person: { name: 'Ghost', linkedLifeFlowId: 'LF-DOESNOTEXIST' },
      direction: 'given',
      originalAmountMinor: 100_000,
      currency: 'INR',
      additionalAmounts: [],
      reason: 'Test',
      givenDate: '2026-12-26',
      status: 'pending',
    })
    const ghostRes = await sendEmailGet(
      new NextRequest(`http://localhost/api/money-records/${String(badIdRecord._id)}/send-email`),
      { params: Promise.resolve({ id: String(badIdRecord._id) }) },
    )
    expect(ghostRes.status).toBe(404)

    // Unauthorized user (contactA trying to send email for sender's recordA) -> 404
    currentAuthUser = {
      userId: String(contactA._id),
      lifeFlowId: contactA.publicId,
      email: contactA.email,
      name: contactA.name,
    }
    const unauthRes = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(recordA._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      }),
      { params: Promise.resolve({ id: String(recordA._id) }) },
    )
    expect(unauthRes.status).toBe(404)
    expect(sendMock).not.toHaveBeenCalled()
  })

  it('renders Paid (100%), Pending (0%, no invented history), and sanitizes "." titles to Payment Details', async () => {
    const { sender, contactA } = await seedUsersAndRecords()
    currentAuthUser = {
      userId: String(sender._id),
      lifeFlowId: sender.publicId,
      email: sender.email,
      name: sender.name,
    }

    const paidRecord = await MoneyRecord.create({
      userId: sender._id,
      lifeFlowId: sender.publicId,
      person: {
        name: contactA.name,
        linkedLifeFlowId: contactA.publicId,
        linkedUserId: contactA._id,
      },
      direction: 'given',
      originalAmountMinor: 500_000,
      currency: 'INR',
      additionalAmounts: [],
      reason: 'Laptop Repair',
      givenDate: '2026-12-15',
      status: 'paid',
    })

    await MoneyPayment.create({
      userId: sender._id,
      lifeFlowId: sender.publicId,
      moneyRecordId: paidRecord._id,
      amountMinor: 500_000,
      paymentDate: '2026-12-20',
      note: 'Full settlement',
    })

    const dotTitlePendingRecord = await MoneyRecord.create({
      userId: sender._id,
      lifeFlowId: sender.publicId,
      person: {
        name: contactA.name,
        linkedLifeFlowId: contactA.publicId,
        linkedUserId: contactA._id,
      },
      direction: 'given',
      originalAmountMinor: 365_400, // ₹3,654
      currency: 'INR',
      additionalAmounts: [],
      reason: '.',
      givenDate: '2026-12-29',
      status: 'pending',
    })

    const sendMock = vi.fn().mockResolvedValue({ ok: true, messageId: 'smtp-money-2' })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: sendMock,
    } as unknown as Awaited<ReturnType<typeof notificationsMod.getNotificationService>>)

    // 1. Fully Paid record
    const paidRes = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(paidRecord._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      }),
      { params: Promise.resolve({ id: String(paidRecord._id) }) },
    )
    expect(paidRes.status).toBe(200)
    const paidHtml: string = sendMock.mock.calls[0][0].html
    const paidText: string = sendMock.mock.calls[0][0].text
    expect(paidHtml).toContain('Paid')
    expect(paidHtml).toContain('100%')
    expect(paidHtml).toContain('Full settlement')
    expect(paidText).toContain('has shared a payment update with you')

    // 2. Pending record with "." title -> sanitized to "Payment Details", 0% progress, no Payment History
    const getDotRes = await sendEmailGet(
      new NextRequest(`http://localhost/api/money-records/${String(dotTitlePendingRecord._id)}/send-email`),
      { params: Promise.resolve({ id: String(dotTitlePendingRecord._id) }) },
    )
    expect(getDotRes.status).toBe(200)
    const getDotJson = await getDotRes.json()
    expect(getDotJson.preview.subject).toContain('Payment Details')
    expect(getDotJson.preview.message).not.toContain('"."')
    expect(getDotJson.preview.message).toContain('has shared a payment update with you')

    const pendingRes = await sendEmailPost(
      new NextRequest(`http://localhost/api/money-records/${String(dotTitlePendingRecord._id)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true }),
      }),
      { params: Promise.resolve({ id: String(dotTitlePendingRecord._id) }) },
    )
    expect(pendingRes.status).toBe(200)
    const pendingHtml: string = sendMock.mock.calls[1][0].html
    const pendingText: string = sendMock.mock.calls[1][0].text
    expect(pendingHtml).toContain('Pending')
    expect(pendingHtml).toContain('0%')
    expect(pendingHtml).toContain('3,654')
    expect(pendingHtml).not.toContain('Payment History')
    expect(pendingText).not.toContain('Payment History:')
    expect(pendingText).toContain('Transaction Title: Payment Details')
    expect(pendingText).not.toContain('"."')
  })
})
