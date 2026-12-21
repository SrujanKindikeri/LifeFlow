import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import {
  calculateShiftEarningsMinor,
  computeShiftDuration,
  resolveEffectiveHourlyRateMinor,
  summarizeWorkDashboard,
  type WorkJobRateConfig,
} from '@/lib/work/earnings-engine'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkShift from '@/models/WorkShift'
import WorkPayment from '@/models/WorkPayment'
import Expense from '@/models/Expense'
import CalendarEvent from '@/models/CalendarEvent'

let activeAuth = { userId: '', lifeFlowId: '', email: '' }

vi.mock('@/lib/db', () => ({
  connectDB: async () => mongoose.connection,
}))

vi.mock('@/lib/session', () => ({
  requireAuth: async () => ({
    userId: activeAuth.userId,
    lifeFlowId: activeAuth.lifeFlowId,
    email: activeAuth.email,
    role: 'user',
    sessionId: 'test-session',
  }),
}))

import { POST as createJobPost, GET as listJobsGet } from '@/app/api/work/jobs/route'
import { POST as createShiftPost, PATCH as patchShiftPatch, GET as getShiftsGet } from '@/app/api/work/shifts/route'
import { POST as createPaymentPost, PATCH as patchPaymentPatch } from '@/app/api/work/payments/route'

let mongoServer: MongoMemoryServer | null = null

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    WorkJobProfile.deleteMany({}),
    WorkShift.deleteMany({}),
    WorkPayment.deleteMany({}),
    Expense.deleteMany({}),
    CalendarEvent.deleteMany({}),
  ])
})

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('LifeFlow Work & Earnings Engine', () => {
  it('computes regular, overnight, break deductions, and rejects invalid shifts', () => {
    const dayShift = computeShiftDuration({ startTime: '09:00', endTime: '17:30', breakMinutes: 30 })
    expect(dayShift).toEqual({ rawMinutes: 510, netMinutes: 480, netHours: 8, isOvernight: false })

    const overnight = computeShiftDuration({ startTime: '22:00', endTime: '06:30', breakMinutes: 30 })
    expect(overnight).toEqual({ rawMinutes: 510, netMinutes: 480, netHours: 8, isOvernight: true })

    expect(() => computeShiftDuration({ startTime: '09:00', endTime: '09:00', breakMinutes: 0 })).toThrow()
    expect(() => computeShiftDuration({ startTime: '09:00', endTime: '10:00', breakMinutes: 60 })).toThrow()
  })

  it('calculates hourly, daily, weekly, overtime, Saturday, Sunday, and holiday pay without double-counting', () => {
    const hourlyJob: WorkJobRateConfig = {
      paymentType: 'hourly',
      baseHourlyRateMinor: 20_000, // ₹200/hr
      baseDailyRateMinor: 0,
      weeklyWorkingDays: 5,
      standardWorkingHours: 8,
      saturdayMultiplier: 1.25,
      sundayMultiplier: 1.5,
      overtimeMultiplier: 1.75,
      holidayMultiplier: 2,
      customHolidayRateMinor: null,
    }
    expect(calculateShiftEarningsMinor({ shiftType: 'regular', netHours: 8, job: hourlyJob })).toBe(160_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'overtime', netHours: 2, job: hourlyJob })).toBe(70_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'saturday', netHours: 4, job: hourlyJob })).toBe(100_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'sunday', netHours: 4, job: hourlyJob })).toBe(120_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'holiday', netHours: 4, job: hourlyJob })).toBe(160_000)

    const dailyJob: WorkJobRateConfig = {
      paymentType: 'daily',
      baseHourlyRateMinor: 0,
      baseDailyRateMinor: 120_000, // ₹1,200/day
      weeklyWorkingDays: 6,
      standardWorkingHours: 8,
      saturdayMultiplier: 1,
      sundayMultiplier: 1.5,
      overtimeMultiplier: 1.5,
    }
    expect(resolveEffectiveHourlyRateMinor(dailyJob)).toBe(15_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'regular', netHours: 8, job: dailyJob })).toBe(120_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'sunday', netHours: 8, job: dailyJob })).toBe(180_000)

    const weeklyJob: WorkJobRateConfig = {
      paymentType: 'weekly',
      baseHourlyRateMinor: 0,
      baseDailyRateMinor: 0,
      baseWeeklyRateMinor: 800_000, // ₹8,000 / 5 days / 8h = ₹200/hr
      weeklyWorkingDays: 5,
      standardWorkingHours: 8,
      saturdayMultiplier: 1,
      sundayMultiplier: 1,
      overtimeMultiplier: 1.5,
    }
    expect(resolveEffectiveHourlyRateMinor(weeklyJob)).toBe(20_000)
    expect(calculateShiftEarningsMinor({ shiftType: 'regular', netHours: 5, job: weeklyJob })).toBe(100_000)
  })

  it('summarizes today, week, month hours and separates expected vs received vs pending', () => {
    const summary = summarizeWorkDashboard({
      todayYmd: '2026-12-21',
      shifts: [
        { workDate: '2026-12-21', netHours: 4, shiftType: 'regular', finalEarningsMinor: 80_000 },
        { workDate: '2026-12-20', netHours: 5, shiftType: 'sunday', finalEarningsMinor: 150_000 },
        { workDate: '2026-12-18', netHours: 2, shiftType: 'overtime', finalEarningsMinor: 70_000 },
      ],
      payments: [
        { paymentDate: '2026-12-21', expectedAmountMinor: 300_000, receivedAmountMinor: 120_000, status: 'partially_paid' },
      ],
    })
    expect(summary.todayHours).toBe(4)
    expect(summary.monthHours).toBe(11)
    expect(summary.totalExpectedMinor).toBe(300_000)
    expect(summary.receivedIncomeMinor).toBe(120_000)
    expect(summary.pendingPaymentMinor).toBe(180_000)
  })
})

describe('LifeFlow Work & Earnings API Integration', () => {
  it('handles job, shift, duplicate prevention, calendar sync, adjustment audit, partial->paid income sync without duplication, and user isolation', async () => {
    const userA = await User.create({
      publicId: 'LF-WORK-A',
      name: 'Worker A',
      email: 'work-a@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    })
    const userB = await User.create({
      publicId: 'LF-WORK-B',
      name: 'Worker B',
      email: 'work-b@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    })

    activeAuth = { userId: String(userA._id), lifeFlowId: userA.publicId, email: userA.email }

    // 1. Create job profile
    const jobRes = await createJobPost(
      makeReq('http://localhost/api/work/jobs', 'POST', {
        companyName: 'Campus Cafe',
        jobTitle: 'Barista',
        paymentType: 'hourly',
        baseHourlyRate: 250,
        saturdayMultiplier: 1.25,
        sundayMultiplier: 1.5,
        overtimeMultiplier: 1.5,
        currency: 'INR',
      }),
    )
    expect(jobRes.status).toBe(201)
    const { job } = await jobRes.json()
    expect(job.companyName).toBe('Campus Cafe')

    // 2. Log overnight shift (22:00 -> 06:30 with 30m break = 8h @ 250 = 2000 INR)
    const shiftRes = await createShiftPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-19',
        startTime: '22:00',
        endTime: '06:30',
        breakMinutes: 30,
        shiftType: 'regular',
        notes: 'Night shift',
      }),
    )
    expect(shiftRes.status).toBe(201)
    const { shift } = await shiftRes.json()
    expect(shift.isOvernight).toBe(true)
    expect(shift.netHours).toBe(8)
    expect(shift.finalEarningsMinor).toBe(200_000)

    // Verify CalendarEvent created for work shift
    const calEvents = await CalendarEvent.find({ userId: userA._id, category: 'work' }).lean()
    expect(calEvents.length).toBe(1)

    // 3. Duplicate shift on same date/time returns 409
    const dupRes = await createShiftPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-19',
        startTime: '22:00',
        endTime: '06:30',
        breakMinutes: 30,
        shiftType: 'regular',
      }),
    )
    expect(dupRes.status).toBe(409)

    // 4. Manual adjustment records auditHistory
    const adjRes = await patchShiftPatch(
      makeReq('http://localhost/api/work/shifts', 'PATCH', {
        id: shift._id,
        manualAdjustment: 250,
        adjustmentReason: 'Holiday bonus',
      }),
    )
    expect(adjRes.status).toBe(200)
    const adjJson = await adjRes.json()
    expect(adjJson.shift.finalEarningsMinor).toBe(225_000)
    expect(adjJson.shift.auditHistory.length).toBe(2)
    expect(adjJson.shift.auditHistory[1].reason).toBe('Holiday bonus')

    // 5. Pending payment (receivedAmount = 0) must NOT create Money income entry
    const pendingRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-15',
        receivedAmount: 0,
        paymentDate: '2026-12-16',
        paymentMethod: 'net_banking',
      }),
    )
    expect(pendingRes.status).toBe(201)
    expect(await Expense.countDocuments({ userId: userA._id })).toBe(0)

    // 6. Partial payment creates ONE linked Expense(entryType='income', source='work_earnings')
    const partialRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        periodStart: '2026-12-16',
        periodEnd: '2026-12-31',
        receivedAmount: 1000,
        paymentDate: '2026-12-21',
        paymentMethod: 'upi',
      }),
    )
    expect(partialRes.status).toBe(201)
    const { payment: partialPay } = await partialRes.json()
    expect(partialPay.status).toBe('partially_paid')
    expect(partialPay.expectedAmountMinor).toBe(225_000)
    expect(partialPay.receivedAmountMinor).toBe(100_000)

    let incomes = await Expense.find({ userId: userA._id, entryType: 'income', source: 'work_earnings' }).lean()
    expect(incomes.length).toBe(1)
    expect(incomes[0].amount).toBe(1000)

    // 7. Updating partial payment to full payment updates the SAME income record (no duplicate)
    const paidRes = await patchPaymentPatch(
      makeReq('http://localhost/api/work/payments', 'PATCH', {
        id: partialPay._id,
        receivedAmount: 2250,
      }),
    )
    expect(paidRes.status).toBe(200)
    const { payment: paidPay } = await paidRes.json()
    expect(paidPay.status).toBe('paid')

    incomes = await Expense.find({ userId: userA._id, entryType: 'income', source: 'work_earnings' }).lean()
    expect(incomes.length).toBe(1)
    expect(incomes[0].amount).toBe(2250)

    // 8. Cross-user isolation: User B cannot see User A's jobs or shifts, and cannot patch User A's shift
    activeAuth = { userId: String(userB._id), lifeFlowId: userB.publicId, email: userB.email }
    const bJobsRes = await listJobsGet()
    expect((await bJobsRes.json()).jobs.length).toBe(0)

    const bShiftsRes = await getShiftsGet(makeReq('http://localhost/api/work/shifts', 'GET'))
    expect((await bShiftsRes.json()).shifts.length).toBe(0)

    const bPatchRes = await patchShiftPatch(
      makeReq('http://localhost/api/work/shifts', 'PATCH', {
        id: shift._id,
        manualAdjustment: 500,
        adjustmentReason: 'Unauthorized',
      }),
    )
    expect(bPatchRes.status).toBe(404)
  })
})
