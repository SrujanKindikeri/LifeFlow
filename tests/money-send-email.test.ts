import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

import User from '@/models/User'
import Expense from '@/models/Expense'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import NotificationLog from '@/models/NotificationLog'
import {
  resetNotificationService,
  setNotificationServiceForTesting,
} from '@/lib/notifications'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import { POST as sendMoneySummaryEmailPost } from '@/app/api/money-records/send-email/route'
import { POST as sendMoneyRecordEmailPost } from '@/app/api/money-records/[id]/send-email/route'
import { POST as sendExpenseEmailPost } from '@/app/api/expenses/[id]/send-email/route'

let mongod: MongoMemoryServer
let userA: { id: string; lifeFlowId: string; name: string; email: string }
let userB: { id: string; lifeFlowId: string; name: string; email: string }
let userUnverified: { id: string; lifeFlowId: string; name: string; email: string }
let userNoEmail: { id: string; lifeFlowId: string; name: string }
let recordId: string

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  resetRateLimitsForTests()
  resetNotificationService()
  await Promise.all([
    User.deleteMany({}),
    Expense.deleteMany({}),
    MoneyRecord.deleteMany({}),
    MoneyPayment.deleteMany({}),
    NotificationLog.deleteMany({}),
  ])

  const [a, b, unverified] = await User.create([
    { name: 'Alice', email: 'alice@money.test', passwordHash: 'h', publicId: 'LF-MNY001', emailVerified: true },
    { name: 'Bob', email: 'bob@money.test', passwordHash: 'h', publicId: 'LF-MNY002', emailVerified: true },
    { name: 'Charlie', email: 'charlie@money.test', passwordHash: 'h', publicId: 'LF-MNY003', emailVerified: false },
  ])
  const noEmailId = new mongoose.Types.ObjectId()
  await User.collection.insertOne({
    _id: noEmailId,
    name: 'Dana',
    passwordHash: 'h',
    publicId: 'LF-MNY004',
    emailVerified: false,
    accountStatus: 'active',
  })
  userA = { id: String(a._id), lifeFlowId: a.publicId, name: a.name, email: a.email! }
  userB = { id: String(b._id), lifeFlowId: b.publicId, name: b.name, email: b.email! }
  userUnverified = { id: String(unverified._id), lifeFlowId: unverified.publicId, name: unverified.name, email: unverified.email! }
  userNoEmail = { id: String(noEmailId), lifeFlowId: 'LF-MNY004', name: 'Dana' }

  const rec = await MoneyRecord.create({
    userId: a._id,
    lifeFlowId: a.publicId,
    person: { name: 'Rohan' },
    direction: 'given',
    originalAmountMinor: 150000,
    currency: 'INR',
    additionalAmounts: [],
    reason: 'Trip advance',
    givenDate: '2026-12-01',
    status: 'partially_paid',
    serverRevision: 1,
  })
  await MoneyPayment.create({
    userId: a._id,
    lifeFlowId: a.publicId,
    moneyRecordId: rec._id,
    amountMinor: 50000,
    paymentDate: '2026-12-03',
    serverRevision: 1,
  })
  await Expense.create([
    {
      userId: a._id,
      lifeFlowId: a.publicId,
      entryType: 'income',
      amount: 5000,
      category: 'salary',
      date: '2026-12-02',
      description: 'Monthly stipend',
      paymentMethod: 'net_banking',
      serverRevision: 1,
    },
    {
      userId: a._id,
      lifeFlowId: a.publicId,
      entryType: 'expense',
      amount: 1200,
      category: 'food',
      date: '2026-12-04',
      description: 'Groceries',
      paymentMethod: 'upi',
      serverRevision: 1,
    },
  ])
  recordId = String(rec._id)
})

afterEach(() => {
  resetNotificationService()
  vi.clearAllMocks()
})

describe('Money Tracker — User-Controlled Send Email & Single-Transaction Preview', () => {
  it('renders Send Email preview modal in MoneyRecordDetail and MoneyPageClient without auto-sending', () => {
    const detailSrc = fs.readFileSync(
      path.join(process.cwd(), 'components', 'money', 'MoneyRecordDetail.tsx'),
      'utf8',
    )
    expect(detailSrc).toContain('Send Email')
    expect(detailSrc).toContain('SendMoneyEmailModal')

    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'components', 'money', 'MoneyPageClient.tsx'),
      'utf8',
    )
    expect(pageSrc).toContain('Send Email')
    expect(pageSrc).toContain('SendMoneyEmailModal')
  })

  it('sends ONLY the selected transaction details (without entire history) and supports recipient + includeNotes', async () => {
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })
    const sendSpy = vi.fn().mockResolvedValue({ ok: true, messageId: '<money-single-1@smtp.test>' })
    setNotificationServiceForTesting({ send: sendSpy })

    await MoneyRecord.updateOne({ _id: recordId }, { $set: { note: 'Private flight note' } })

    const recordReq = new NextRequest(`http://localhost/api/money-records/${recordId}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientEmail: 'rohan@example.com',
        includeNotes: false,
        idempotencyKey: 'idem-record-1',
      }),
    })
    const recordRes = await sendMoneyRecordEmailPost(recordReq, { params: Promise.resolve({ id: recordId }) })
    expect(recordRes.status).toBe(200)
    const recordJson = await recordRes.json()
    expect(recordJson.sent).toBe(true)
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(sendSpy.mock.calls[0][0].to).toBe('rohan@example.com')
    expect(sendSpy.mock.calls[0][0].text).toContain('Trip advance')
    expect(sendSpy.mock.calls[0][0].text).toContain('INR')
    expect(sendSpy.mock.calls[0][0].text).toContain('2026-12-01')
    expect(sendSpy.mock.calls[0][0].text).not.toContain('Groceries')
    expect(sendSpy.mock.calls[0][0].text).not.toContain('Income Summary')
    expect(sendSpy.mock.calls[0][0].text).not.toContain('Private flight note')

    // When includeNotes: true, user-provided notes are included
    const withNotesReq = new NextRequest(`http://localhost/api/money-records/${recordId}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientEmail: 'rohan@example.com',
        includeNotes: true,
        idempotencyKey: 'idem-record-notes-1',
      }),
    })
    const withNotesRes = await sendMoneyRecordEmailPost(withNotesReq, { params: Promise.resolve({ id: recordId }) })
    expect(withNotesRes.status).toBe(200)
    expect(sendSpy).toHaveBeenCalledTimes(2)
    expect(sendSpy.mock.calls[1][0].text).toContain('Private flight note')

    // Single Expense transaction email endpoint
    const exp = await Expense.findOne({ userId: new mongoose.Types.ObjectId(userA.id), category: 'food' }).lean()
    const expReq = new NextRequest(`http://localhost/api/expenses/${exp!._id}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientEmail: 'alice@money.test',
        idempotencyKey: 'idem-exp-1',
      }),
    })
    const expRes = await sendExpenseEmailPost(expReq, { params: Promise.resolve({ id: String(exp!._id) }) })
    expect(expRes.status).toBe(200)
    expect(sendSpy).toHaveBeenCalledTimes(3)
    expect(sendSpy.mock.calls[2][0].text).toContain('Groceries')
    expect(sendSpy.mock.calls[2][0].text).toContain('food')
    expect(sendSpy.mock.calls[2][0].text).toContain('upi')
    expect(sendSpy.mock.calls[2][0].text).not.toContain('Monthly stipend')
  })

  it('rejects users without a linked or verified email and never calls SMTP', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ ok: true, messageId: '<should-not-send>' })
    setNotificationServiceForTesting({ send: sendSpy })

    mockRequireAuth.mockResolvedValue({
      userId: userUnverified.id,
      lifeFlowId: userUnverified.lifeFlowId,
      name: userUnverified.name,
    })
    const unverifiedReq = new NextRequest('http://localhost/api/money-records/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const unverifiedRes = await sendMoneySummaryEmailPost(unverifiedReq)
    expect(unverifiedRes.status).toBe(403)
    expect((await unverifiedRes.json()).sent).toBe(false)

    mockRequireAuth.mockResolvedValue({
      userId: userNoEmail.id,
      lifeFlowId: userNoEmail.lifeFlowId,
      name: userNoEmail.name,
    })
    const noEmailReq = new NextRequest('http://localhost/api/money-records/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const noEmailRes = await sendMoneySummaryEmailPost(noEmailReq)
    expect(noEmailRes.status).toBe(400)
    expect((await noEmailRes.json()).sent).toBe(false)
    expect(sendSpy).not.toHaveBeenCalled()
  })

  it('enforces per-user ownership isolation and routes each user report to their own email', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ ok: true, messageId: '<money-user-b@smtp.test>' })
    setNotificationServiceForTesting({ send: sendSpy })

    mockRequireAuth.mockResolvedValue({ userId: userB.id, lifeFlowId: userB.lifeFlowId, name: userB.name })
    const crossReq = new NextRequest(`http://localhost/api/money-records/${recordId}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const crossRes = await sendMoneyRecordEmailPost(crossReq, { params: Promise.resolve({ id: recordId }) })
    expect(crossRes.status).toBe(404)
    expect(sendSpy).not.toHaveBeenCalled()

    const bobSummaryReq = new NextRequest('http://localhost/api/money-records/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate: '2026-12-01', endDate: '2026-12-10' }),
    })
    const bobSummaryRes = await sendMoneySummaryEmailPost(bobSummaryReq)
    expect(bobSummaryRes.status).toBe(200)
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(sendSpy.mock.calls[0][0].to).toBe(userB.email)
    expect(sendSpy.mock.calls[0][0].text).not.toContain('Groceries')
    expect(sendSpy.mock.calls[0][0].text).not.toContain('Rohan')
  })

  it('prevents duplicate sends via idempotencyKey and records NotificationLog on SMTP failure', async () => {
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })
    const sendSpy = vi.fn().mockResolvedValue({ ok: true, messageId: '<money-idem-1@smtp.test>' })
    setNotificationServiceForTesting({ send: sendSpy })

    const req1 = new NextRequest(`http://localhost/api/money-records/${recordId}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-money-email-1' }),
    })
    const res1 = await sendMoneyRecordEmailPost(req1, { params: Promise.resolve({ id: recordId }) })
    expect(res1.status).toBe(200)
    expect((await res1.json()).sent).toBe(true)
    expect(sendSpy).toHaveBeenCalledTimes(1)

    const reqDup = new NextRequest(`http://localhost/api/money-records/${recordId}/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-money-email-1' }),
    })
    const resDup = await sendMoneyRecordEmailPost(reqDup, { params: Promise.resolve({ id: recordId }) })
    expect(resDup.status).toBe(200)
    expect((await resDup.json()).deduplicated).toBe(true)
    expect(sendSpy).toHaveBeenCalledTimes(1)

    sendSpy.mockResolvedValueOnce({
      ok: false,
      error: 'SMTP authentication failed',
      errorCategory: 'auth',
    })
    const reqFail = new NextRequest('http://localhost/api/money-records/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'idem-money-fail-1' }),
    })
    const resFail = await sendMoneySummaryEmailPost(reqFail)
    expect(resFail.status).toBe(502)
    const jsonFail = await resFail.json()
    expect(jsonFail.sent).toBe(false)
    expect(jsonFail.error).toContain('SMTP authentication failed')

    const failedLog = await NotificationLog.findOne({
      userId: new mongoose.Types.ObjectId(userA.id),
      status: 'dead_letter',
    }).lean()
    expect(failedLog).toBeTruthy()
    expect(failedLog?.errorMessage).toContain('SMTP authentication failed')
  })
})
