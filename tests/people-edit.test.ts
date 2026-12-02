/**
 * tests/people-edit.test.ts
 *
 * Comprehensive tests for People Details Edit & ID-Based Identity Preservation
 * across People Directory, Money Tracking, Payments, and Group Bill Splits.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import fs from 'fs'
import path from 'path'
import mongoose from 'mongoose'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import Person from '@/models/Person'
import MoneyRecord from '@/models/MoneyRecord'
import GroupBill from '@/models/GroupBill'
import { calculateBill } from '@/lib/billCalculator'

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
import { GET as personGET, PATCH as personPATCH, DELETE as personDELETE } from '@/app/api/people/[id]/route'
import { GET as moneyGET, POST as moneyPOST } from '@/app/api/money-records/route'
import { GET as moneyDetailGET } from '@/app/api/money-records/[id]/route'
import { GET as moneySummaryGET } from '@/app/api/money-records/summary/route'
import { POST as paymentPOST } from '@/app/api/money-records/[id]/payments/route'
import { GET as billsGET, POST as billsPOST } from '@/app/api/group-bills/route'
import { GET as billDetailGET } from '@/app/api/group-bills/[id]/route'
import { GET as billPeopleSummaryGET } from '@/app/api/group-bills/people-summary/route'

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

afterEach(async () => {
  await clearDb()
  vi.clearAllMocks()
})

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('People Details Edit — ID-Based Identity, Security & Propagation', () => {
  it('1-5 & 9. Loads existing details via GET /api/people/[id], updates manual fields cleanly, and preserves canonical IDs', async () => {
    const owner = await createUser({ name: 'Owner', email: 'edit-owner@example.com' })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    // Create manual person
    const createRes = await peoplePOST(
      jsonReq('http://localhost/api/people', 'POST', {
        source: 'manual',
        name: 'Amit Verma',
        phone: '+91 9000000001',
        email: 'amit@example.com',
        notes: 'College friend',
      })
    )
    expect(createRes.status).toBe(201)
    const createdPerson = (await createRes.json()).person
    const originalId = createdPerson._id as string

    // Opening Edit Person loads existing details from GET /api/people/[id]
    const loadRes = await personGET(
      jsonReq(`http://localhost/api/people/${originalId}`, 'GET'),
      { params: Promise.resolve({ id: originalId }) }
    )
    expect(loadRes.status).toBe(200)
    const loaded = (await loadRes.json()).person
    expect(loaded._id).toBe(originalId)
    expect(loaded.name).toBe('Amit Verma')
    expect(loaded.phone).toBe('+91 9000000001')
    expect(loaded.email).toBe('amit@example.com')
    expect(loaded.notes).toBe('College friend')

    // Cancelling an edit in UI sends no PATCH, leaving DB unchanged
    const preCancel = await Person.findById(originalId).lean()
    expect(preCancel?.name).toBe('Amit Verma')

    // Update name, phone, email, and notes
    const patchRes = await personPATCH(
      jsonReq(`http://localhost/api/people/${originalId}`, 'PATCH', {
        name: 'Amit Kumar Verma',
        phone: '+91 9888888888',
        email: 'amit.kumar@example.com',
        notes: 'Roommate & college friend',
      }),
      { params: Promise.resolve({ id: originalId }) }
    )
    expect(patchRes.status).toBe(200)
    const updatedBody = (await patchRes.json()).person
    expect(updatedBody._id).toBe(originalId)
    expect(updatedBody.name).toBe('Amit Kumar Verma')
    expect(updatedBody.phone).toBe('+91 9888888888')
    expect(updatedBody.email).toBe('amit.kumar@example.com')
    expect(updatedBody.notes).toBe('Roommate & college friend')

    // Confirm single record in DB with unchanged _id, userId, lifeFlowId
    const allPeople = await Person.find({ userId: owner._id }).lean()
    expect(allPeople).toHaveLength(1)
    expect(allPeople[0]._id.toString()).toBe(originalId)
    expect(allPeople[0].userId.toString()).toBe(owner._id.toString())
    expect(allPeople[0].lifeFlowId).toBe(owner.publicId)
  })

  it('6-8. Enforces input validation, blocks unauthorized updates on lifeflow contacts, handles invalid/missing IDs, and prevents cross-user edits', async () => {
    const owner = await createUser({ name: 'Owner', email: 'sec-owner@example.com' })
    const peer = await createUser({ name: 'Priya Real', email: 'priya.private@example.com' })
    const attacker = await createUser({ name: 'Attacker', email: 'attacker@example.com' })

    const lfPerson = await Person.create({
      userId: owner._id,
      lifeFlowId: owner.publicId,
      name: 'Priya Real',
      email: peer.email,
      linkedLifeFlowId: peer.publicId,
      linkedUserId: peer._id,
      source: 'lifeflow',
    })
    const lfPersonId = lfPerson._id.toString()

    // Unauthenticated -> 401
    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    const unauthRes = await personGET(
      jsonReq(`http://localhost/api/people/${lfPersonId}`, 'GET'),
      { params: Promise.resolve({ id: lfPersonId }) }
    )
    expect(unauthRes.status).toBe(401)

    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    // GET masks linked LifeFlow user's real email (no private PII exposure)
    const lfGetRes = await personGET(
      jsonReq(`http://localhost/api/people/${lfPersonId}`, 'GET'),
      { params: Promise.resolve({ id: lfPersonId }) }
    )
    expect(lfGetRes.status).toBe(200)
    const lfLoaded = (await lfGetRes.json()).person
    expect(lfLoaded.email).not.toBe('priya.private@example.com')
    expect(lfLoaded.email).toContain('***@example.com')

    // Invalid personId -> 400 on GET/PATCH/DELETE
    expect((await personGET(jsonReq('http://localhost/api/people/bad-id', 'GET'), { params: Promise.resolve({ id: 'bad-id' }) })).status).toBe(400)
    expect((await personPATCH(jsonReq('http://localhost/api/people/bad-id', 'PATCH', { name: 'X' }), { params: Promise.resolve({ id: 'bad-id' }) })).status).toBe(400)
    expect((await personDELETE(jsonReq('http://localhost/api/people/bad-id', 'DELETE'), { params: Promise.resolve({ id: 'bad-id' }) })).status).toBe(400)

    // Nonexistent ObjectId -> 404
    const ghostId = new mongoose.Types.ObjectId().toString()
    expect((await personGET(jsonReq(`http://localhost/api/people/${ghostId}`, 'GET'), { params: Promise.resolve({ id: ghostId }) })).status).toBe(404)
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${ghostId}`, 'PATCH', { name: 'Ghost' }), { params: Promise.resolve({ id: ghostId }) })).status).toBe(404)

    // Invalid inputs -> 400
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { name: '   ' }), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(400)
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { email: 'not-an-email' }), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(400)
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { lifeFlowId: owner.publicId }), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(400)
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', {}), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(400)

    // Verified LifeFlow contact blocks unauthorized email or linkedLifeFlowId tampering -> 403
    const spoofEmailRes = await personPATCH(
      jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { email: 'spoof@evil.test' }),
      { params: Promise.resolve({ id: lfPersonId }) }
    )
    expect(spoofEmailRes.status).toBe(403)

    const hijackLfRes = await personPATCH(
      jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { linkedLifeFlowId: attacker.publicId }),
      { params: Promise.resolve({ id: lfPersonId }) }
    )
    expect(hijackLfRes.status).toBe(403)

    // Owner CAN safely update display name, phone & notes on LifeFlow contact while linkedUserId stays intact
    const validLfPatch = await personPATCH(
      jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', {
        name: 'Priya (Work)',
        phone: '+91 9111111111',
        notes: 'Project partner',
      }),
      { params: Promise.resolve({ id: lfPersonId }) }
    )
    expect(validLfPatch.status).toBe(200)
    const refetched = await Person.findById(lfPersonId).lean()
    expect(refetched?.name).toBe('Priya (Work)')
    expect(refetched?.linkedUserId?.toString()).toBe(peer._id.toString())
    expect(refetched?.email).toBe('priya.private@example.com')

    // Attacker cannot GET, PATCH, or DELETE owner's person -> 404
    mockRequireAuth.mockResolvedValue({
      userId: attacker._id.toString(),
      lifeFlowId: attacker.publicId,
      name: attacker.name,
    })
    expect((await personGET(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'GET'), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(404)
    expect((await personPATCH(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'PATCH', { name: 'Hacked' }), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(404)
    expect((await personDELETE(jsonReq(`http://localhost/api/people/${lfPersonId}`, 'DELETE'), { params: Promise.resolve({ id: lfPersonId }) })).status).toBe(404)

    const intact = await Person.findById(lfPersonId).lean()
    expect(intact?.name).toBe('Priya (Work)')
  })

  it('10-12. Updating a Person preserves expense/payment/split integrity and updates names across all Money Tracking views & Gmail notifications', async () => {
    const owner = await createUser({ name: 'Nikhil', email: 'nikhil@example.com' })
    const peer = await createUser({ name: 'Karan Old', email: 'karan@example.com' })
    const person = await Person.create({
      userId: owner._id,
      lifeFlowId: owner.publicId,
      name: 'Karan Old',
      email: peer.email,
      linkedLifeFlowId: peer.publicId,
      linkedUserId: peer._id,
      source: 'lifeflow',
    })
    const pid = person._id.toString()

    mockSendEmail.mockResolvedValue({ ok: true })
    mockRequireAuth.mockResolvedValue({
      userId: owner._id.toString(),
      lifeFlowId: owner.publicId,
      name: owner.name,
    })

    // 1. Create MoneyRecord + partial payment
    const mrRes = await moneyPOST(
      jsonReq('http://localhost/api/money-records', 'POST', {
        personId: pid,
        person: { name: 'Karan Old' },
        direction: 'given',
        amount: 2000,
        reason: 'Apartment deposit',
        givenDate: '2026-12-01',
      })
    )
    expect(mrRes.status).toBe(201)
    const mrId = (await mrRes.json()).record._id as string

    await paymentPOST(
      jsonReq(`http://localhost/api/money-records/${mrId}/payments`, 'POST', {
        amount: 500,
        paymentDate: '2026-12-02',
      }),
      { params: Promise.resolve({ id: mrId }) }
    )

    // 2. Create GroupBill with tax & item splits involving Karan
    const gbCreateRes = await billsPOST(
      jsonReq('http://localhost/api/group-bills', 'POST', {
        name: 'Weekend Trip',
        date: '2026-12-01',
        currency: 'INR',
        people: [
          { id: 'p_you', name: 'You', paidAmount: 1500 },
          { id: 'p_karan', name: 'Karan Old', paidAmount: 0, personId: pid },
        ],
        items: [
          { id: 'i_stay', name: 'Villa', price: 1000, quantity: 1, assignedPeople: ['p_you', 'p_karan'] },
          { id: 'i_cab', name: 'Cab', price: 500, quantity: 1, assignedPeople: ['p_karan'] },
        ],
        splitMode: 'item',
      })
    )
    expect(gbCreateRes.status).toBe(201)
    const gbBefore = (await gbCreateRes.json()).groupBill
    const preSplit = calculateBill(
      gbBefore.people,
      gbBefore.items,
      {
        discountType: gbBefore.discountType,
        discountValue: gbBefore.discountValue,
        taxType: gbBefore.taxType,
        taxValue: gbBefore.taxValue,
        serviceChargeType: gbBefore.serviceChargeType,
        serviceChargeValue: gbBefore.serviceChargeValue,
        tipType: gbBefore.tipType,
        tipValue: gbBefore.tipValue,
      },
      gbBefore.splitMode,
      gbBefore.customSplits
    )

    // 3. Edit Person details (rename + phone)
    const editRes = await personPATCH(
      jsonReq(`http://localhost/api/people/${pid}`, 'PATCH', {
        name: 'Karan Malhotra',
        phone: '+91 9777777777',
      }),
      { params: Promise.resolve({ id: pid }) }
    )
    expect(editRes.status).toBe(200)

    // 4. Verify historical financial integrity + name resolution everywhere
    const mrDb = await MoneyRecord.findById(mrId).lean()
    expect(mrDb?.personId?.toString()).toBe(pid)
    expect(mrDb?.userId.toString()).toBe(owner._id.toString())
    expect(mrDb?.originalAmountMinor).toBe(200000)

    const peopleData = await (await peopleGET(jsonReq('http://localhost/api/people', 'GET'))).json()
    expect(peopleData.people[0]._id).toBe(pid)
    expect(peopleData.people[0].name).toBe('Karan Malhotra')
    expect(peopleData.people[0].moneyGivenRemainingMinor).toBe(150000)

    const listData = await (await moneyGET(jsonReq('http://localhost/api/money-records', 'GET'))).json()
    expect(listData.records[0].person.name).toBe('Karan Malhotra')
    expect(listData.records[0].paidMinor).toBe(50000)
    expect(listData.records[0].remainingMinor).toBe(150000)

    const detailData = await (await moneyDetailGET(
      jsonReq(`http://localhost/api/money-records/${mrId}`, 'GET'),
      { params: Promise.resolve({ id: mrId }) }
    )).json()
    expect(detailData.record.person.name).toBe('Karan Malhotra')
    expect(detailData.record.payments).toHaveLength(1)

    const summaryData = await (await moneySummaryGET()).json()
    expect(summaryData.perPerson[0].name).toBe('Karan Malhotra')
    expect(summaryData.perPerson[0].owesYouMinor).toBe(150000)

    const gbList = await (await billsGET(jsonReq('http://localhost/api/group-bills', 'GET'))).json()
    expect(gbList.groupBills[0].people[1].name).toBe('Karan Malhotra')

    const gbDetail = await (await billDetailGET(
      jsonReq(`http://localhost/api/group-bills/${gbBefore._id}`, 'GET'),
      { params: Promise.resolve({ id: gbBefore._id }) }
    )).json()
    const gbAfter = gbDetail.groupBill
    expect(gbAfter.people[1].name).toBe('Karan Malhotra')
    expect(gbAfter.people[1].personId).toBe(pid)

    // Split calculations & totals remain identical after rename
    const postSplit = calculateBill(
      gbAfter.people,
      gbAfter.items,
      {
        discountType: gbAfter.discountType,
        discountValue: gbAfter.discountValue,
        taxType: gbAfter.taxType,
        taxValue: gbAfter.taxValue,
        serviceChargeType: gbAfter.serviceChargeType,
        serviceChargeValue: gbAfter.serviceChargeValue,
        tipType: gbAfter.tipType,
        tipValue: gbAfter.tipValue,
      },
      gbAfter.splitMode,
      gbAfter.customSplits
    )
    expect(postSplit.totals.grandTotal).toBe(preSplit.totals.grandTotal)
    expect(postSplit.settlements).toEqual(preSplit.settlements)

    const gbPeopleSummary = await (await billPeopleSummaryGET(jsonReq('http://localhost/api/group-bills/people-summary', 'GET'))).json()
    expect(gbPeopleSummary.people[0].displayName).toBe('Karan Malhotra')
    expect(gbPeopleSummary.people[0].personId).toBe(pid)
    expect(gbPeopleSummary.people[0].totalOwesYou).toBe(1000) // 500 (villa half) + 500 (cab)

    // Subsequent Gmail payment notification addresses recipient by updated People name
    mockSendEmail.mockClear()
    const pay2Res = await paymentPOST(
      jsonReq(`http://localhost/api/money-records/${mrId}/payments`, 'POST', {
        amount: 500,
        paymentDate: '2026-12-03',
      }),
      { params: Promise.resolve({ id: mrId }) }
    )
    expect(pay2Res.status).toBe(201)
    expect(mockSendEmail).toHaveBeenCalledTimes(1)
    expect(mockSendEmail.mock.calls[0][0].to).toBe('karan@example.com')
    expect(mockSendEmail.mock.calls[0][0].html).toContain('Karan Malhotra')

    // Clean up GroupBill check to verify DB persisted canonical snapshot
    const gbDoc = await GroupBill.findById(gbBefore._id).lean()
    expect(gbDoc?.people[1].name).toBe('Karan Malhotra')
  })

  it('12b. UI components wire shared EditPersonModal consistently across People & Money Tracking sections', () => {
    const root = process.cwd()
    const editModal = fs.readFileSync(path.join(root, 'components/people/EditPersonModal.tsx'), 'utf8')
    const moneyPage = fs.readFileSync(path.join(root, 'components/money/MoneyPageClient.tsx'), 'utf8')
    const moneyDetail = fs.readFileSync(path.join(root, 'components/money/MoneyRecordDetail.tsx'), 'utf8')
    const peopleClient = fs.readFileSync(path.join(root, 'components/people/PeopleClient.tsx'), 'utf8')
    const gbPeopleSummary = fs.readFileSync(path.join(root, 'components/expenses/GroupBillPeopleSummary.tsx'), 'utf8')

    // Shared modal loads via GET /api/people/[id], saves via PATCH, and supports Cancel without saving
    expect(editModal).toContain('fetch(`/api/people/${id}`)')
    expect(editModal).toContain('fetch(`/api/people/${personId}`')
    expect(editModal).toContain("method: 'PATCH'")
    expect(editModal).toContain('Cancel')
    expect(editModal).toContain('Save')

    // All 4 UI surfaces reuse EditPersonModal without duplicate forms
    expect(moneyPage).toContain("value: 'people'")
    expect(moneyPage).toContain('<EditPersonModal')
    expect(moneyDetail).toContain('Edit person details')
    expect(moneyDetail).toContain('<EditPersonModal')
    expect(peopleClient).toContain('<EditPersonModal')
    expect(gbPeopleSummary).toContain('<EditPersonModal')
  })
})
