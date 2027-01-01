import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import WorkExpectedEarning from '@/models/WorkExpectedEarning'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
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

import { GET as workUpcomingGet } from '@/app/api/work/upcoming/route'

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
})
