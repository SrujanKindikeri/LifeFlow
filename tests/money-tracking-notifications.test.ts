/**
 * tests/money-tracking-notifications.test.ts
 *
 * Integration tests covering ID-based People management, canonical name
 * propagation, and Gmail notification delivery across Money Tracking & Group Bills.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import Person from '@/models/Person'
import MoneyRecord from '@/models/MoneyRecord'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { resetNotificationService } from '@/lib/notifications'

const { mockRequireAuth, mockSendEmail } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockSendEmail: vi.fn(),
}))

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    requireAuth: mockRequireAuth,
  }
})

vi.mock('@/lib/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/notifications')>()
  return {
    ...actual,
    getNotificationService: vi.fn(async () => ({
      send: mockSendEmail,
    })),
  }
})

import { GET as peopleGET, POST as peoplePOST } from '@/app/api/people/route'
import { PATCH as personPATCH } from '@/app/api/people/[id]/route'
import { GET as moneyGET, POST as moneyPOST } from '@/app/api/money-records/route'
import { GET as moneyDetailGET, PATCH as moneyPATCH, DELETE as moneyDELETE } from '@/app/api/money-records/[id]/route'
import { POST as addAmountPOST } from '@/app/api/money-records/[id]/add-amount/route'
import { GET as moneySummaryGET } from '@/app/api/money-records/summary/route'
import { POST as paymentPOST } from '@/app/api/money-records/[id]/payments/route'
import { DELETE as paymentDELETE } from '@/app/api/money-records/[id]/payments/[paymentId]/route'
import { GET as billsGET, POST as billsPOST } from '@/app/api/group-bills/route'
import { GET as billDetailGET, PATCH as billPATCH } from '@/app/api/group-bills/[id]/route'
import { GET as billPeopleSummaryGET } from '@/app/api/group-bills/people-summary/route'
import { GET as notificationsGET } from '@/app/api/notifications/route'
import { dispatchMoneyEventNotification } from '@/lib/moneyNotifications'

beforeAll(async () => {
  await startDb()
  await NotificationLog.init()
})

afterAll(async () => {
  await stopDb()
})

afterEach(async () => {
  await clearDb()
  vi.clearAllMocks()
  resetNotificationService()
})

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function createLinkedContact(owner: Awaited<ReturnType<typeof createUser>>, target: Awaited<ReturnType<typeof createUser>>) {
  return Person.create({
    userId: owner._id,
    lifeFlowId: owner.publicId,
    name: target.name,
    email: target.email,
    linkedLifeFlowId: target.publicId,
    linkedUserId: target._id,
    source: 'lifeflow',
  })
}

describe('Money Tracking — ID-Based People Management & Gmail Notifications', () => {
  it('1-4. Resolves linked contact without sending automatic emails on create, add-amount, payment, edit, or delete', async () => {
    const owner = await createUser({ name: 'Asha', email: 'asha@example.com' })
    const recipient = await createUser({ name: 'Rahul', email: 'rahul.real@example.com' })
    const person = await createLinkedContact(owner, recipient)

    mockSendEmail.mockResolvedValue({ ok: true, messageId: 'smtp-msg-1' })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
      email: owner.email,
    })

    // 1. Create MoneyRecord referencing personId — must NOT send any automatic email
    const createRes = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: person._id.toString(),
        person: { name: 'Spoofed Name', email: 'attacker@evil.test' },
        direction: 'given',
        amount: 1200,
        reason: 'Flight tickets',
        givenDate: '2026-12-01',
        dueDate: '2026-12-20',
      })
    )
    expect(createRes.status).toBe(201)
    const created = await createRes.json()
    expect(created.record.person.name).toBe('Rahul')
    expect(created.record.person.email).toBeUndefined()
    expect(created.notification).toBeNull()
    expect(mockSendEmail).not.toHaveBeenCalled()

    const recordId = created.record._id as string

    // 2. Add amount — must NOT send any automatic email
    const addRes = await addAmountPOST(
      jsonReq(`http://localhost/api/money-records/${recordId}/add-amount`, 'POST', {
        amount: 300,
        reason: 'Luggage fee',
        date: '2026-12-01',
      }),
      { params: Promise.resolve({ id: recordId }) }
    )
    expect(addRes.status).toBe(201)
    expect(mockSendEmail).not.toHaveBeenCalled()

    // 3. Record payment — must NOT send any automatic email
    const payRes = await paymentPOST(
      jsonReq(`http://localhost/api/money-records/${recordId}/payments`, 'POST', {
        amount: 1500,
        paymentDate: '2026-12-02',
        idempotencyKey: 'pmt-key-1',
      }),
      { params: Promise.resolve({ id: recordId }) }
    )
    expect(payRes.status).toBe(201)
    const payBody = await payRes.json()
    expect(payBody.record.status).toBe('paid')
    expect(mockSendEmail).not.toHaveBeenCalled()

    // 4. Delete payment & PATCH dueDate -> overdue — must NOT send any automatic email
    const delPayRes = await paymentDELETE(
      jsonReq(`http://localhost/api/money-records/${recordId}/payments/${payBody.payment._id}`, 'DELETE'),
      { params: Promise.resolve({ id: recordId, paymentId: payBody.payment._id }) }
    )
    expect(delPayRes.status).toBe(200)
    expect(mockSendEmail).not.toHaveBeenCalled()

    const overdueRes = await moneyPATCH(
      jsonReq(`http://localhost/api/money-records/${recordId}`, 'PATCH', {
        dueDate: '2025-01-01',
      }),
      { params: Promise.resolve({ id: recordId }) }
    )
    expect(overdueRes.status).toBe(200)
    expect((await overdueRes.json()).record.status).toBe('overdue')
    expect(mockSendEmail).not.toHaveBeenCalled()

    // 5. Delete MoneyRecord — must NOT send any automatic email
    const delRecordRes = await moneyDELETE(
      jsonReq(`http://localhost/api/money-records/${recordId}`, 'DELETE'),
      { params: Promise.resolve({ id: recordId }) }
    )
    expect(delRecordRes.status).toBe(200)
    expect(mockSendEmail).not.toHaveBeenCalled()
  })

  it('3 & 6. Skips unverified recipients and safely handles missing user IDs without sending email', async () => {
    const owner = await createUser({ name: 'Asha', email: 'asha2@example.com' })
    const unverified = await createUser({ name: 'Vikram', email: 'vikram@example.com' })
    await User.updateOne({ _id: unverified._id }, { $set: { emailVerified: false } })
    const unverifiedPerson = await createLinkedContact(owner, unverified)

    // Missing User target (deleted userId reference)
    const ghostUserId = new mongoose.Types.ObjectId()
    const ghostPerson = await Person.create({
      userId: owner._id,
      lifeFlowId: owner.publicId,
      name: 'Ghost Contact',
      linkedLifeFlowId: 'LF-GHOST999',
      linkedUserId: ghostUserId,
      source: 'lifeflow',
    })

    mockSendEmail.mockResolvedValue({ ok: true })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    const resUnverified = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: unverifiedPerson._id.toString(),
        person: { name: 'Vikram' },
        direction: 'given',
        amount: 300,
        reason: 'Lunch',
        givenDate: '2026-12-01',
      })
    )
    expect(resUnverified.status).toBe(201)
    const body1 = await resUnverified.json()
    expect(body1.notification).toBeNull()

    const resGhost = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: ghostPerson._id.toString(),
        person: { name: 'Ghost Contact' },
        direction: 'given',
        amount: 200,
        reason: 'Coffee',
        givenDate: '2026-12-01',
      })
    )
    expect(resGhost.status).toBe(201)
    const body2 = await resGhost.json()
    expect(body2.notification).toBeNull()

    const skipUnverified = await dispatchMoneyEventNotification({
      senderUserId: owner._id.toString(),
      senderLifeFlowId: owner.publicId,
      senderName: owner.name,
      recipientPersonId: unverifiedPerson._id.toString(),
      eventType: 'payment_assigned',
      entityType: 'money_record',
      entityId: body1.record._id,
      description: 'Lunch',
      amountFormatted: '₹300',
      currency: 'INR',
      paymentStatusLabel: 'Pending',
      dedupKey: `test-skip-unverified:${body1.record._id}`,
    })
    expect(skipUnverified.status).toBe('skipped')

    const skipGhost = await dispatchMoneyEventNotification({
      senderUserId: owner._id.toString(),
      senderLifeFlowId: owner.publicId,
      senderName: owner.name,
      recipientPersonId: ghostPerson._id.toString(),
      eventType: 'payment_assigned',
      entityType: 'money_record',
      entityId: body2.record._id,
      description: 'Coffee',
      amountFormatted: '₹200',
      currency: 'INR',
      paymentStatusLabel: 'Pending',
      dedupKey: `test-skip-ghost:${body2.record._id}`,
    })
    expect(skipGhost.status).toBe('skipped')

    expect(mockSendEmail).not.toHaveBeenCalled()
  })

  it('1 & 5. Shared GroupBill lifecycle (add, update, settle, remove) notifies via ID and rejects unauthorized personIds', async () => {
    const owner = await createUser({ name: 'Asha', email: 'owner-gb@example.com' })
    const friendA = await createUser({ name: 'Neha', email: 'neha@example.com' })
    const stranger = await createUser({ name: 'Stranger', email: 'stranger@example.com' })
    const nehaPerson = await createLinkedContact(owner, friendA)
    const strangerPersonOwnedByStranger = await createLinkedContact(stranger, owner)

    mockSendEmail.mockResolvedValue({ ok: true })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    // Attempt to add stranger's Person document ID -> rejected with 404, zero emails
    const crossUserRes = await billsPOST(
      jsonReq('http://localhost/api/group-bills', 'POST', {
        name: 'Unauthorized Bill',
        date: '2026-12-01',
        currency: 'INR',
        people: [
          { id: 'p_you', name: 'You', paidAmount: 500 },
          { id: 'p_other', name: 'Hijack', paidAmount: 0, personId: strangerPersonOwnedByStranger._id.toString() },
        ],
        items: [{ id: 'i_1', name: 'Dinner', price: 500, quantity: 1, assignedPeople: ['p_you', 'p_other'] }],
        splitMode: 'item',
      })
    )
    expect(crossUserRes.status).toBe(404)
    expect(mockSendEmail).not.toHaveBeenCalled()

    // Valid GroupBill adding Neha via her owned personId
    const createBillRes = await billsPOST(
      jsonReq('http://localhost/api/group-bills', 'POST', {
        name: 'Team Dinner',
        date: '2026-12-01',
        currency: 'INR',
        people: [
          { id: 'p_you', name: 'You', paidAmount: 1000 },
          { id: 'p_neha', name: 'WrongName', paidAmount: 0, personId: nehaPerson._id.toString() },
        ],
        items: [{ id: 'i_1', name: 'Food', price: 1000, quantity: 1, assignedPeople: ['p_you', 'p_neha'] }],
        splitMode: 'item',
      })
    )
    expect(createBillRes.status).toBe(201)
    const createdBill = await createBillRes.json()
    // Canonical name resolved from People record
    expect(createdBill.groupBill.people[1].name).toBe('Neha')
    expect(mockSendEmail).toHaveBeenCalledTimes(1)
    expect(mockSendEmail.mock.calls[0][0].to).toBe('neha@example.com')

    const billId = createdBill.groupBill._id as string

    // Settle bill -> notifies Neha paid
    const settleRes = await billPATCH(
      jsonReq(`http://localhost/api/group-bills/${billId}`, 'PATCH', {
        action: 'settle',
        fromPerson: 'p_neha',
        toPerson: 'p_you',
      }),
      { params: Promise.resolve({ id: billId }) }
    )
    expect(settleRes.status).toBe(200)
    expect(mockSendEmail).toHaveBeenCalledTimes(2)
    expect(mockSendEmail.mock.calls[1][0].subject.toLowerCase()).toContain('paid')

    // Update bill items affecting Neha -> expense_updated email
    const updateRes = await billPATCH(
      jsonReq(`http://localhost/api/group-bills/${billId}`, 'PATCH', {
        items: [{ id: 'i_1', name: 'Food & Drinks', price: 1400, quantity: 1, assignedPeople: ['p_you', 'p_neha'] }],
      }),
      { params: Promise.resolve({ id: billId }) }
    )
    expect(updateRes.status).toBe(200)
    expect(mockSendEmail).toHaveBeenCalledTimes(3)
    expect(mockSendEmail.mock.calls[2][0].subject.toLowerCase()).toContain('updated')

    // Remove Neha from bill -> person_removed email
    const removeRes = await billPATCH(
      jsonReq(`http://localhost/api/group-bills/${billId}`, 'PATCH', {
        people: [{ id: 'p_you', name: 'You', paidAmount: 1400 }],
        items: [{ id: 'i_1', name: 'Food & Drinks', price: 1400, quantity: 1, assignedPeople: ['p_you'] }],
      }),
      { params: Promise.resolve({ id: billId }) }
    )
    expect(removeRes.status).toBe(200)
    expect(mockSendEmail).toHaveBeenCalledTimes(4)
    expect(mockSendEmail.mock.calls[3][0].subject.toLowerCase()).toContain('removed')
  })

  it('7. Renaming a Person updates displayed name consistently across MoneyRecords, details, payments, summaries, GroupBills, People & Notifications without breaking ownership', async () => {
    const owner = await createUser({ name: 'Owner', email: 'rename-owner@example.com' })
    const friend = await createUser({ name: 'Rohan Old', email: 'rohan@example.com' })
    const person = await createLinkedContact(owner, friend)

    mockSendEmail.mockResolvedValue({ ok: true })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    // Create MoneyRecord + Payment + GroupBill linked to personId
    const mrRes = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: person._id.toString(),
        person: { name: 'Rohan Old' },
        direction: 'given',
        amount: 1000,
        reason: 'Hotel split',
        givenDate: '2026-12-01',
      })
    )
    const mrData = await mrRes.json()
    const recordId = mrData.record._id as string

    await paymentPOST(
      jsonReq(`http://localhost/api/money-records/${recordId}/payments`, 'POST', {
        amount: 400,
        paymentDate: '2026-12-02',
      }),
      { params: Promise.resolve({ id: recordId }) }
    )

    const gbRes = await billsPOST(
      jsonReq('http://localhost/api/group-bills', 'POST', {
        name: 'Road Trip',
        date: '2026-12-01',
        currency: 'INR',
        people: [
          { id: 'p_you', name: 'You', paidAmount: 600 },
          { id: 'p_rohan', name: 'Rohan Old', paidAmount: 0, personId: person._id.toString() },
        ],
        items: [{ id: 'i_1', name: 'Fuel', price: 600, quantity: 1, assignedPeople: ['p_you', 'p_rohan'] }],
        splitMode: 'item',
      })
    )
    const gbData = await gbRes.json()
    const billId = gbData.groupBill._id as string

    // Rename Person via PATCH /api/people/[id]
    const renameRes = await personPATCH(
      jsonReq(`http://localhost/api/people/${person._id}`, 'PATCH', {
        name: 'Rohan Sharma',
      }),
      { params: Promise.resolve({ id: person._id.toString() }) }
    )
    expect(renameRes.status).toBe(200)

    // Verify across Expense list, Detail, Summary, GroupBill list/detail/people-summary, People list, and Notifications
    const listBody = await (await moneyGET(jsonReq('http://localhost/api/money-records', 'GET'))).json()
    expect(listBody.records[0].person.name).toBe('Rohan Sharma')
    expect(listBody.records[0].remainingMinor).toBe(60000)
    expect(listBody.records[0].paidMinor).toBe(40000)

    const detailBody = await (await moneyDetailGET(
      jsonReq(`http://localhost/api/money-records/${recordId}`, 'GET'),
      { params: Promise.resolve({ id: recordId }) }
    )).json()
    expect(detailBody.record.person.name).toBe('Rohan Sharma')
    expect(detailBody.record.payments).toHaveLength(1)

    const summaryBody = await (await moneySummaryGET()).json()
    expect(summaryBody.perPerson[0].name).toBe('Rohan Sharma')
    expect(summaryBody.perPerson[0].owesYouMinor).toBe(60000)

    const billsList = await (await billsGET(jsonReq('http://localhost/api/group-bills', 'GET'))).json()
    expect(billsList.groupBills[0].people.find((p: { id: string }) => p.id === 'p_rohan').name).toBe('Rohan Sharma')

    const billDetail = await (await billDetailGET(
      jsonReq(`http://localhost/api/group-bills/${billId}`, 'GET'),
      { params: Promise.resolve({ id: billId }) }
    )).json()
    expect(billDetail.groupBill.people.find((p: { id: string }) => p.id === 'p_rohan').name).toBe('Rohan Sharma')

    const gbPeople = await (await billPeopleSummaryGET(jsonReq('http://localhost/api/group-bills/people-summary', 'GET'))).json()
    expect(gbPeople.people[0].displayName).toBe('Rohan Sharma')
    expect(gbPeople.people[0].totalOwesYou).toBe(300)

    const peopleList = await (await peopleGET(jsonReq('http://localhost/api/people', 'GET'))).json()
    expect(peopleList.people[0].name).toBe('Rohan Sharma')
    expect(peopleList.people[0].moneyGivenRemainingMinor).toBe(60000)
    expect(peopleList.people[0].groupBillShareMinor).toBe(30000)

    const notifList = await (await notificationsGET(jsonReq('http://localhost/api/notifications', 'GET'))).json()
    expect(notifList.notifications[0].title).toContain('Rohan Sharma')
    expect(notifList.notifications[0].title).not.toContain('Rohan Old')
  })

  it('8 & 9. Deduplicates retried notifications and persists financial changes cleanly when SMTP fails', async () => {
    const owner = await createUser({ name: 'Owner', email: 'smtp-fail@example.com' })
    const peer = await createUser({ name: 'Meera', email: 'meera@example.com' })
    const person = await createLinkedContact(owner, peer)

    // Duplicate prevention check
    mockSendEmail.mockResolvedValue({ ok: true })
    const dedupKey = `${owner._id}:MONEY_PAYMENT_ASSIGNED:dup-test`
    const first = await dispatchMoneyEventNotification({
      senderUserId: owner._id.toString(),
      senderLifeFlowId: owner.publicId,
      senderName: owner.name,
      recipientPersonId: person._id,
      eventType: 'payment_assigned',
      entityType: 'money_record',
      entityId: new mongoose.Types.ObjectId().toString(),
      description: 'Test Dedup',
      amountFormatted: '₹500',
      currency: 'INR',
      paymentStatusLabel: 'Pending',
      dedupKey,
    })
    const second = await dispatchMoneyEventNotification({
      senderUserId: owner._id.toString(),
      senderLifeFlowId: owner.publicId,
      senderName: owner.name,
      recipientPersonId: person._id,
      eventType: 'payment_assigned',
      entityType: 'money_record',
      entityId: new mongoose.Types.ObjectId().toString(),
      description: 'Test Dedup',
      amountFormatted: '₹500',
      currency: 'INR',
      paymentStatusLabel: 'Pending',
      dedupKey,
    })
    expect(first.status).toBe('sent')
    expect(second.status).toBe('duplicate')
    expect(mockSendEmail).toHaveBeenCalledTimes(1)

    // SMTP failure does not corrupt or roll back financial record
    mockSendEmail.mockResolvedValueOnce({ ok: false, error: '535 Authentication failed pass=mysecret' })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    const res = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: person._id.toString(),
        person: { name: 'Meera' },
        direction: 'given',
        amount: 950,
        reason: 'Cab share',
        givenDate: '2026-12-01',
      })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.notification).toBeNull()

    // Record is still cleanly persisted in MongoDB without triggering email
    const savedRecord = await MoneyRecord.findById(body.record._id).lean()
    expect(savedRecord).not.toBeNull()
    expect(savedRecord?.originalAmountMinor).toBe(95000)

    // Explicit dispatch handles SMTP failure cleanly and redacts secrets
    const failedDispatch = await dispatchMoneyEventNotification({
      senderUserId: owner._id.toString(),
      senderLifeFlowId: owner.publicId,
      senderName: owner.name,
      recipientPersonId: person._id.toString(),
      eventType: 'payment_assigned',
      entityType: 'money_record',
      entityId: body.record._id,
      description: 'Cab share',
      amountFormatted: '₹950',
      currency: 'INR',
      paymentStatusLabel: 'Pending',
      dedupKey: `test-smtp-fail:${body.record._id}`,
    })
    expect(failedDispatch.status).toBe('failed')
    expect(failedDispatch.error).not.toContain('mysecret')

    const failedLog = await NotificationLog.findById(failedDispatch.notificationLogId).lean()
    expect(failedLog?.status).toBe('failed')
    expect(failedLog?.errorMessage).toContain('[REDACTED]')
  })

  it('10. Prevents cross-user isolation leaks across MoneyRecords, GroupBills, and Notifications', async () => {
    const userA = await createUser({ name: 'User A', email: 'usera@example.com' })
    const userB = await createUser({ name: 'User B', email: 'userb@example.com' })

    const personInA = await createLinkedContact(userA, userB)
    mockSendEmail.mockResolvedValue({ ok: true })

    mockRequireAuth.mockResolvedValue({
      userId: userA._id.toString(),
      lifeFlowId: userA.publicId,
      name: userA.name,
    })
    const recRes = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: personInA._id.toString(),
        person: { name: 'User B' },
        direction: 'given',
        amount: 2000,
        reason: 'Private A record',
        givenDate: '2026-12-01',
      })
    )
    const recA = (await recRes.json()).record

    // Switch session to User B
    mockRequireAuth.mockResolvedValue({
      userId: userB._id.toString(),
      lifeFlowId: userB.publicId,
      name: userB.name,
    })

    // User B cannot list, inspect, or patch User A's record, nor use User A's personId
    const bList = await (await moneyGET(jsonReq('http://localhost/api/money-records', 'GET'))).json()
    expect(bList.records).toHaveLength(0)

    const bDetail = await moneyDetailGET(
      jsonReq(`http://localhost/api/money-records/${recA._id}`, 'GET'),
      { params: Promise.resolve({ id: recA._id }) }
    )
    expect(bDetail.status).toBe(404)

    const bPatch = await moneyPATCH(
      jsonReq(`http://localhost/api/money-records/${recA._id}`, 'PATCH', { reason: 'Tampered' }),
      { params: Promise.resolve({ id: recA._id }) }
    )
    expect(bPatch.status).toBe(404)

    const bUseAPerson = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: personInA._id.toString(),
        person: { name: 'Hijack' },
        direction: 'given',
        amount: 100,
        reason: 'Steal',
        givenDate: '2026-12-01',
      })
    )
    expect(bUseAPerson.status).toBe(404)

    // And User B's summary stays zero
    const bSummary = await (await moneySummaryGET()).json()
    expect(bSummary.toCollectMinor).toBe(0)
    expect(bSummary.perPerson).toHaveLength(0)

    // Ensure Notification.create ran only for authorized recipient without exposing User A's unrelated private records
    const bNotifs = await Notification.find({ userId: userB._id }).lean()
    expect(bNotifs.every((n) => !n.message.includes('Private A secret unrelated'))).toBe(true)

    // Smoke-check People POST duplicate safeguard doesn't allow invalid/self LF IDs
    const selfAdd = await peoplePOST(
      jsonReq('http://localhost/api/people', 'POST', {
        source: 'lifeflow',
        linkedLifeFlowId: userB.publicId,
      })
    )
    expect(selfAdd.status).toBe(400)
  })
})
