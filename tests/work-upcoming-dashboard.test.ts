import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import WorkExpectedEarning from '@/models/WorkExpectedEarning'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
import WorkShift from '@/models/WorkShift'
import WorkJobProfile from '@/models/WorkJobProfile'
import {
  buildCalendarMonthCells,
  filterAndSortUpcomingItems,
  formatYmdWithWeekday,
  getDutyDisplayStatus,
  getPaymentDisplayStatus,
  shiftCalendarMonth,
} from '@/lib/work/upcoming-view-helpers'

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
  GET as workUpcomingGet,
  PATCH as workUpcomingPatch,
} from '@/app/api/work/upcoming/route'
import { GET as workShiftsGet } from '@/app/api/work/shifts/route'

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
    WorkExpectedEarning.deleteMany({}),
    WorkUpcomingDuty.deleteMany({}),
    WorkShift.deleteMany({}),
    WorkJobProfile.deleteMany({}),
  ])

  const user = await User.create({
    publicId: 'LF-UP00001',
    name: 'Upcoming Test User',
    email: 'upcoming.test@example.com',
    passwordHash: 'hash',
    accountStatus: 'active',
    emailVerified: true,
    timezone: 'UTC',
    currency: 'INR',
  })

  currentAuthUser = {
    userId: String(user._id),
    lifeFlowId: user.publicId,
    email: user.email,
    name: user.name,
  }
})

describe('Work & Earnings Upcoming Dashboard (DB Totals, Sorting, Calendar & Multi-Month)', () => {
  it('computes accurate summary totals from actual DB records across multiple months, overdue payments, and completed duties', async () => {
    const todayYmd = new Date().toISOString().slice(0, 10)
    const uid = currentAuthUser!.userId
    const lfid = currentAuthUser!.lifeFlowId

    // Seed 5 duties: 2 today (1 pending, 1 completed), 2 same future day, 1 next month
    await WorkUpcomingDuty.create([
      {
        userId: uid,
        lifeFlowId: lfid,
        title: 'Morning Shift',
        scheduledDate: todayYmd,
        startTime: '09:00',
        endTime: '12:00',
        location: '8-307',
        status: 'pending',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        title: 'Completed Check',
        scheduledDate: todayYmd,
        startTime: '07:00',
        endTime: '08:00',
        location: 'Lab 1',
        status: 'completed',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        title: 'Afternoon Duty A',
        scheduledDate: '2027-02-15',
        startTime: '14:00',
        endTime: '16:00',
        location: 'Room 101',
        status: 'pending',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        title: 'Evening Duty B',
        scheduledDate: '2027-02-15',
        startTime: '17:00',
        endTime: '19:00',
        location: 'Room 102',
        status: 'pending',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        title: 'March Review',
        scheduledDate: '2027-03-10',
        startTime: '10:00',
        endTime: '11:30',
        location: 'Auditorium',
        status: 'pending',
      },
    ])

    // Seed 4 expected payments: 1 overdue (past date), 2 pending, 1 received
    await WorkExpectedEarning.create([
      {
        userId: uid,
        lifeFlowId: lfid,
        amountMinor: 500_000, // ₹5,000
        currency: 'INR',
        sourceName: 'Client Overdue',
        expectedDate: '2026-12-15',
        description: 'December invoice',
        status: 'pending', // GET auto-transitions to overdue
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        amountMinor: 1_500_000, // ₹15,000
        currency: 'INR',
        sourceName: 'Rahul',
        expectedDate: '2027-02-15',
        description: 'UI milestone',
        status: 'pending',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        amountMinor: 800_000, // ₹8,000
        currency: 'INR',
        sourceName: 'Acme Corp',
        expectedDate: '2027-03-20',
        description: 'Retainer',
        status: 'pending',
      },
      {
        userId: uid,
        lifeFlowId: lfid,
        amountMinor: 300_000, // ₹3,000
        currency: 'INR',
        sourceName: 'Paid Client',
        expectedDate: '2026-12-20',
        description: 'Already settled',
        status: 'received',
      },
    ])

    const res = await workUpcomingGet(new NextRequest('http://localhost/api/work/upcoming'))
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.summary.pendingDutiesCount).toBe(4)
    expect(json.summary.completedDutiesCount).toBe(1)
    expect(json.summary.todayDutiesCount).toBe(1)
    expect(json.summary.pendingEarningsCount).toBe(3) // excludes received
    expect(json.summary.receivedEarningsCount).toBe(1)
    expect(json.summary.overdueCount).toBe(1)
    expect(json.summary.overdueAmountMinor).toBe(500_000)
    expect(json.summary.totalExpectedMinor).toBe(2_800_000) // ₹5,000 + ₹15,000 + ₹8,000

    // Calendar cells for 2027-02-15 have multiple duties + payment on the same day
    const { filteredEarnings, filteredDuties } = filterAndSortUpcomingItems({
      earnings: json.expectedEarnings,
      duties: json.upcomingDuties,
      todayYmd: json.todayYmd,
      search: '',
      statusFilter: 'active',
      showPast: false,
    })

    const febCells = buildCalendarMonthCells('2027-02', filteredEarnings, filteredDuties)
    const feb15 = febCells.find((c) => c.ymd === '2027-02-15')!
    expect(feb15.duties).toHaveLength(2)
    expect(feb15.earnings).toHaveLength(1)
    expect(feb15.totalCount).toBe(3)

    // Nearest-date sorting checks
    expect(filteredEarnings[0].sourceName).toBe('Client Overdue')
    expect(filteredEarnings[1].sourceName).toBe('Rahul')
    expect(filteredEarnings[2].sourceName).toBe('Acme Corp')
  })

  it('supports search, status filters, month shifting, and display status helpers', () => {
    expect(shiftCalendarMonth('2027-01', 1)).toBe('2027-02')
    expect(shiftCalendarMonth('2027-01', -1)).toBe('2026-12')

    const { weekday } = formatYmdWithWeekday('2027-01-02')
    expect(weekday).toBe('Saturday')

    expect(getDutyDisplayStatus({ status: 'pending', scheduledDate: '2027-01-01' }, '2027-01-01')).toBe('Today')
    expect(getDutyDisplayStatus({ status: 'pending', scheduledDate: '2027-01-02' }, '2027-01-01')).toBe('Upcoming')
    expect(getDutyDisplayStatus({ status: 'completed', scheduledDate: '2027-01-01' }, '2027-01-01')).toBe('Completed')

    expect(getPaymentDisplayStatus({ status: 'pending', expectedDate: '2026-12-30' }, '2027-01-01')).toBe('Overdue')
    expect(getPaymentDisplayStatus({ status: 'pending', expectedDate: '2027-01-10' }, '2027-01-01')).toBe('Expected')
    expect(getPaymentDisplayStatus({ status: 'received', expectedDate: '2026-12-30' }, '2027-01-01')).toBe('Received')
  })

  it('returns all 38 upcoming duties and idempotently creates exactly one Daily Log entry when marking Done', async () => {
    const uid = currentAuthUser!.userId
    const lfid = currentAuthUser!.lifeFlowId

    // Seed 38 duties across multiple dates (including 2 on the same date 2027-01-02)
    const docs = Array.from({ length: 38 }, (_, idx) => {
      const dayOffset = idx === 1 ? 0 : idx // idx 0 and idx 1 both on 2027-01-02
      const dt = new Date(Date.UTC(2027, 0, 2 + dayOffset))
      const ymd = dt.toISOString().slice(0, 10)
      return {
        userId: uid,
        lifeFlowId: lfid,
        title: `Duty #${idx + 1}`,
        description: `Scheduled duty ${idx + 1}`,
        scheduledDate: ymd,
        startTime: idx === 1 ? '16:30' : '14:00',
        endTime: idx === 1 ? '18:30' : '16:00',
        location: `Room 8-3${String(idx).padStart(2, '0')}`,
        status: 'pending' as const,
      }
    })
    const createdDuties = await WorkUpcomingDuty.create(docs)

    const initialRes = await workUpcomingGet(new NextRequest('http://localhost/api/work/upcoming'))
    expect(initialRes.status).toBe(200)
    const initialJson = await initialRes.json()
    expect(initialJson.upcomingDuties).toHaveLength(38)
    expect(initialJson.summary.pendingDutiesCount).toBe(38)
    expect(initialJson.summary.completedDutiesCount).toBe(0)

    const { filteredDuties: all38Active } = filterAndSortUpcomingItems({
      earnings: initialJson.expectedEarnings,
      duties: initialJson.upcomingDuties,
      todayYmd: initialJson.todayYmd,
      search: '',
      statusFilter: 'active',
      showPast: false,
    })
    expect(all38Active).toHaveLength(38)
    expect(all38Active[0].scheduledDate).toBe('2027-01-02')
    expect(all38Active[0].startTime).toBe('14:00')
    expect(all38Active[1].scheduledDate).toBe('2027-01-02')
    expect(all38Active[1].startTime).toBe('16:30')

    // Mark Duty #1 Done twice (idempotency check) -> creates exactly 1 Daily Log entry
    const firstDuty = createdDuties[0]!
    const done1 = await workUpcomingPatch(
      new NextRequest('http://localhost/api/work/upcoming', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'upcoming_duty',
          id: String(firstDuty._id),
          status: 'completed',
        }),
      }),
    )
    expect(done1.status).toBe(200)
    const done1Json = await done1.json()
    expect(done1Json.dailyLogCreated).toBe(true)
    expect(done1Json.item.status).toBe('completed')
    expect(done1Json.item.completedAt).toBeTruthy()

    const done2 = await workUpcomingPatch(
      new NextRequest('http://localhost/api/work/upcoming', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'upcoming_duty',
          id: String(firstDuty._id),
          status: 'completed',
        }),
      }),
    )
    expect(done2.status).toBe(200)

    expect(
      await WorkShift.countDocuments({ userId: uid, sourceUpcomingDutyId: firstDuty._id }),
    ).toBe(1)

    // Completing Duty #2 on the SAME date (2027-01-02) also succeeds without unique index conflict
    const secondDuty = createdDuties[1]!
    const doneSecondSameDay = await workUpcomingPatch(
      new NextRequest('http://localhost/api/work/upcoming', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'upcoming_duty',
          id: String(secondDuty._id),
          status: 'completed',
        }),
      }),
    )
    expect(doneSecondSameDay.status).toBe(200)
    expect(await WorkShift.countDocuments({ userId: uid })).toBe(2)

    // Verify Daily Log API (/api/work/shifts) contains the completed duty details
    const shiftsRes = await workShiftsGet(new NextRequest('http://localhost/api/work/shifts'))
    expect(shiftsRes.status).toBe(200)
    const shiftsJson = await shiftsRes.json()
    expect(shiftsJson.logs).toHaveLength(2)
    const log1 = shiftsJson.logs.find(
      (l: { sourceUpcomingDutyId: string | null }) =>
        l.sourceUpcomingDutyId === String(firstDuty._id),
    )
    expect(log1).toBeTruthy()
    expect(log1.dutyTitle).toBe('Duty #1')
    expect(log1.workDate).toBe('2027-01-02')
    expect(log1.startTime).toBe('14:00')
    expect(log1.endTime).toBe('16:00')
    expect(log1.location).toBe('8-300')

    // Verify Upcoming summary counts updated (38 -> 36 active, 2 completed) & original duty preserved
    const afterRes = await workUpcomingGet(new NextRequest('http://localhost/api/work/upcoming'))
    const afterJson = await afterRes.json()
    expect(afterJson.summary.pendingDutiesCount).toBe(36)
    expect(afterJson.summary.completedDutiesCount).toBe(2)
    expect(afterJson.upcomingDuties).toHaveLength(38) // preserved as completed history

    const { filteredDuties: activeAfter } = filterAndSortUpcomingItems({
      earnings: afterJson.expectedEarnings,
      duties: afterJson.upcomingDuties,
      todayYmd: afterJson.todayYmd,
      search: '',
      statusFilter: 'active',
      showPast: false,
    })
    expect(activeAfter).toHaveLength(36)
  })

  it('preserves existing job/pay rate on Done without creating a new job, and normalizes legacy duplicated duty records', async () => {
    const uid = currentAuthUser!.userId
    const lfid = currentAuthUser!.lifeFlowId

    const existingJob = await WorkJobProfile.create({
      userId: uid,
      lifeFlowId: lfid,
      companyName: 'University',
      jobTitle: 'Invigilator',
      paymentType: 'hourly',
      baseHourlyRateMinor: 50_000, // ₹500/hr
      baseDailyRateMinor: 0,
      currency: 'INR',
      isActive: true,
    })

    // Legacy duty with duplicated room in title & boilerplate in description
    const legacyDuty = await WorkUpcomingDuty.create({
      userId: uid,
      lifeFlowId: lfid,
      title: 'Scheduled Duty (8-307)',
      description: 'Day: Saturday • Room: 8-307',
      scheduledDate: '2027-01-02',
      startTime: '14:00',
      endTime: '16:00',
      location: '8-307',
      status: 'pending',
    })

    const getRes = await workUpcomingGet(new NextRequest('http://localhost/api/work/upcoming'))
    const getJson = await getRes.json()
    expect(getJson.upcomingDuties[0].title).toBe('Proctor Duty')
    expect(getJson.upcomingDuties[0].location).toBe('8-307')
    expect(getJson.upcomingDuties[0].description).toBe('')

    const doneRes = await workUpcomingPatch(
      new NextRequest('http://localhost/api/work/upcoming', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemType: 'upcoming_duty',
          id: String(legacyDuty._id),
          status: 'completed',
        }),
      }),
    )
    expect(doneRes.status).toBe(200)
    const doneJson = await doneRes.json()
    expect(doneJson.dailyLog.dutyTitle).toBe('Proctor Duty')
    expect(doneJson.dailyLog.location).toBe('8-307')
    expect(doneJson.dailyLog.notes).toBe('')
    expect(doneJson.dailyLog.jobProfileId).toBe(String(existingJob._id))
    expect(doneJson.dailyLog.appliedRateMinor).toBe(50_000)
    expect(doneJson.dailyLog.finalEarningsMinor).toBe(100_000) // 2 hrs * ₹500
    expect(await WorkJobProfile.countDocuments({ userId: uid })).toBe(1)
  })
})
