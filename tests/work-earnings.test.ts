import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import {
  calculateDailyLogEarningsMinor,
  summarizeSimpleWorkDashboard,
} from '@/lib/work/earnings-engine'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkShift from '@/models/WorkShift'
import WorkPayment from '@/models/WorkPayment'
import Expense from '@/models/Expense'

let activeAuth: { userId: string; lifeFlowId: string; email: string } | null = {
  userId: '',
  lifeFlowId: '',
  email: '',
}

vi.mock('@/lib/db', () => ({
  connectDB: async () => mongoose.connection,
}))

vi.mock('@/lib/session', () => ({
  requireAuth: async () => {
    if (!activeAuth) throw new Error('Unauthorized')
    return {
      userId: activeAuth.userId,
      lifeFlowId: activeAuth.lifeFlowId,
      email: activeAuth.email,
      role: 'user',
      sessionId: 'test-session',
    }
  },
}))

import {
  POST as createJobPost,
  PATCH as patchJobPatch,
  GET as listJobsGet,
} from '@/app/api/work/jobs/route'
import {
  POST as createLogPost,
  PATCH as patchLogPatch,
  GET as getDashboardGet,
} from '@/app/api/work/shifts/route'
import {
  POST as createPaymentPost,
  DELETE as deletePaymentDelete,
} from '@/app/api/work/payments/route'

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
  ])
})

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Simplified Work & Earnings Engine', () => {
  it('calculates hourly and daily earnings and summarizes Month, Received, and Pending', () => {
    expect(calculateDailyLogEarningsMinor({ quantity: 6, rateMinor: 10_000 })).toBe(60_000) // 6h * ₹100 = ₹600
    expect(calculateDailyLogEarningsMinor({ quantity: 2.5, rateMinor: 80_000 })).toBe(200_000) // 2.5d * ₹800 = ₹2000

    const summary = summarizeSimpleWorkDashboard({
      monthPrefix: '2026-12',
      jobs: [
        {
          _id: 'job1',
          companyName: 'Restaurant',
          jobTitle: 'Server',
          paymentType: 'hourly',
          rateMinor: 10_000,
          currency: 'INR',
        },
      ],
      logs: [
        { jobProfileId: 'job1', workDate: '2026-12-21', finalEarningsMinor: 60_000 },
        { jobProfileId: 'job2', workDate: '2026-12-21', finalEarningsMinor: 20_000 }, // Same date -> still 1 unique work day
        { jobProfileId: 'job1', workDate: '2026-11-30', finalEarningsMinor: 40_000 },
      ],
      payments: [{ jobProfileId: 'job1', paymentDate: '2026-12-21', receivedAmountMinor: 50_000 }],
    })

    expect(summary.monthEarningsMinor).toBe(80_000)
    expect(summary.monthReceivedMinor).toBe(50_000)
    expect(summary.monthPendingMinor).toBe(30_000)
    expect(summary.monthWorkDays).toBe(1)
    expect(summary.totalEarningsMinor).toBe(120_000)
    expect(summary.receivedMinor).toBe(50_000)
    expect(summary.pendingMinor).toBe(70_000)
    expect(summary.jobBalances[0].pendingMinor).toBe(50_000)
  })
})

describe('Simplified Work & Earnings API Integration', () => {
  it('supports Jobs, Daily Logs, historical rate preservation, duplicate prevention, Payments, Mark as Paid, and user isolation', async () => {
    const userA = await User.create({
      publicId: 'LF-SIMPLE-A',
      name: 'Student A',
      email: 'simple-a@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    })
    const userB = await User.create({
      publicId: 'LF-SIMPLE-B',
      name: 'Student B',
      email: 'simple-b@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    })

    activeAuth = { userId: String(userA._id), lifeFlowId: userA.publicId, email: userA.email }

    // 1. Add Hourly Job: Restaurant @ ₹100/hr
    const jobRes = await createJobPost(
      makeReq('http://localhost/api/work/jobs', 'POST', {
        jobTitle: 'Server',
        companyName: 'Restaurant',
        paymentType: 'hourly',
        rate: 100,
      }),
    )
    expect(jobRes.status).toBe(201)
    const { job } = await jobRes.json()
    expect(job.rateMinor).toBe(10_000)

    // 2. Log 6 hours on 2026-12-21 -> ₹600
    const log1Res = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-21',
        quantity: 6,
        notes: 'Dinner shift',
      }),
    )
    expect(log1Res.status).toBe(201)
    const { log: log1 } = await log1Res.json()
    expect(log1.finalEarningsMinor).toBe(60_000)
    expect(log1.appliedRateMinor).toBe(10_000)

    // 3. Duplicate log for same job & date is rejected (409)
    const dupLogRes = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-21',
        quantity: 4,
      }),
    )
    expect(dupLogRes.status).toBe(409)

    // 4. Expected earnings are NOT counted as received income yet
    expect(await Expense.countDocuments({ userId: userA._id })).toBe(0)

    // 5. Update job rate to ₹150/hr -> past log MUST preserve ₹100/hr (₹600), new log uses ₹150/hr
    const rateUpdateRes = await patchJobPatch(
      makeReq('http://localhost/api/work/jobs', 'PATCH', {
        id: job._id,
        rate: 150,
      }),
    )
    expect(rateUpdateRes.status).toBe(200)

    const log2Res = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-22',
        quantity: 4,
      }),
    )
    expect(log2Res.status).toBe(201)
    const { log: log2 } = await log2Res.json()
    expect(log2.finalEarningsMinor).toBe(60_000) // 4h * ₹150 = ₹600
    expect(log2.appliedRateMinor).toBe(15_000)

    const preservedLog1 = await WorkShift.findById(log1._id).lean()
    expect(preservedLog1?.finalEarningsMinor).toBe(60_000)
    expect(preservedLog1?.appliedRateMinor).toBe(10_000)

    // 6. Record partial payment of ₹500 -> pending becomes ₹700, 1 Money income created
    const pay1Res = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        paymentDate: '2026-12-22',
        receivedAmount: 500,
        notes: 'UPI advance',
      }),
    )
    expect(pay1Res.status).toBe(201)
    const { payment: pay1 } = await pay1Res.json()
    expect(pay1.receivedAmountMinor).toBe(50_000)

    let incomes = await Expense.find({ userId: userA._id, entryType: 'income', source: 'work_earnings' }).lean()
    expect(incomes.length).toBe(1)
    expect(incomes[0].amount).toBe(500)

    // 7. Duplicate payment for same job, date, and amount is rejected (409)
    const dupPayRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        paymentDate: '2026-12-22',
        receivedAmount: 500,
      }),
    )
    expect(dupPayRes.status).toBe(409)

    // 8. Mark remaining ₹700 as paid -> pending becomes ₹0
    const markPaidRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        paymentDate: '2026-12-23',
        markAllPaid: true,
      }),
    )
    expect(markPaidRes.status).toBe(201)
    const { payment: pay2 } = await markPaidRes.json()
    expect(pay2.receivedAmountMinor).toBe(70_000)

    const dashRes = await getDashboardGet(makeReq('http://localhost/api/work/shifts', 'GET'))
    const dashJson = await dashRes.json()
    expect(dashJson.dashboard.totalEarningsMinor).toBe(120_000)
    expect(dashJson.dashboard.receivedMinor).toBe(120_000)
    expect(dashJson.dashboard.pendingMinor).toBe(0)

    // 9. Deleting a payment removes its linked Money income record
    const delPayRes = await deletePaymentDelete(
      makeReq(`http://localhost/api/work/payments?id=${pay1._id}`, 'DELETE'),
    )
    expect(delPayRes.status).toBe(200)
    incomes = await Expense.find({ userId: userA._id, entryType: 'income', source: 'work_earnings' }).lean()
    expect(incomes.length).toBe(1)
    expect(incomes[0].amount).toBe(700)

    // 10. Cross-user isolation & empty state contract (no jobs, logs, or payments)
    activeAuth = { userId: String(userB._id), lifeFlowId: userB.publicId, email: userB.email }
    expect((await (await listJobsGet()).json()).jobs).toEqual([])
    const bDashJson = await (
      await getDashboardGet(makeReq('http://localhost/api/work/shifts', 'GET'))
    ).json()
    expect(bDashJson.jobs).toEqual([])
    expect(bDashJson.logs).toEqual([])
    expect(bDashJson.payments).toEqual([])
    expect(bDashJson.dashboard).toEqual({
      monthPrefix: expect.any(String),
      weekEarningsMinor: 0,
      monthEarningsMinor: 0,
      monthReceivedMinor: 0,
      monthPendingMinor: 0,
      monthWorkDays: 0,
      completedShiftsCount: 0,
      totalEarningsMinor: 0,
      receivedMinor: 0,
      pendingMinor: 0,
      jobBalances: [],
    })
    const bPatchRes = await patchLogPatch(
      makeReq('http://localhost/api/work/shifts', 'PATCH', { id: log1._id, quantity: 10 }),
    )
    expect(bPatchRes.status).toBe(404)

    // 11. Daily-rate job ("Campus Online exam — Proctor", ₹200/day, 1 day -> ₹200) persists across refresh
    activeAuth = { userId: String(userA._id), lifeFlowId: userA.publicId, email: userA.email }
    const dailyJobRes = await createJobPost(
      makeReq('http://localhost/api/work/jobs', 'POST', {
        jobTitle: 'Proctor',
        companyName: 'Campus Online exam',
        paymentType: 'daily',
        rate: 200,
      }),
    )
    expect(dailyJobRes.status).toBe(201)
    const { job: proctorJob } = await dailyJobRes.json()

    const dailyLogRes = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: proctorJob._id,
        workDate: '2026-12-21',
        quantity: 1,
      }),
    )
    expect(dailyLogRes.status).toBe(201)
    const { log: proctorLog } = await dailyLogRes.json()
    expect(proctorLog.calculatedEarningsMinor).toBe(20_000)
    expect(proctorLog.finalEarningsMinor).toBe(20_000)
    expect(proctorLog.netHours).toBe(8)
    expect(proctorLog.netMinutes).toBe(480)
    expect(proctorLog.startTime).toBe('09:00')
    expect(proctorLog.endTime).toBe('17:00')

    // 11b. Hourly job with Start Time, End Time, and Break Duration (overnight + zero-duration validation)
    const hourlyStartEndRes = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-24',
        startTime: '22:00',
        endTime: '06:30',
        breakMinutes: 30,
      }),
    )
    expect(hourlyStartEndRes.status).toBe(201)
    const { log: overnightLog } = await hourlyStartEndRes.json()
    expect(overnightLog.netHours).toBe(8)
    expect(overnightLog.netMinutes).toBe(480)
    expect(overnightLog.isOvernight).toBe(true)
    expect(overnightLog.calculatedEarningsMinor).toBe(120_000) // 8h * ₹150 = ₹1,200

    const zeroDurRes = await createLogPost(
      makeReq('http://localhost/api/work/shifts', 'POST', {
        jobProfileId: job._id,
        workDate: '2026-12-25',
        startTime: '09:00',
        endTime: '09:00',
        breakMinutes: 0,
      }),
    )
    expect(zeroDurRes.status).toBe(400)

    const refreshRes = await getDashboardGet(makeReq('http://localhost/api/work/shifts?month=2026-12', 'GET'))
    expect(refreshRes.status).toBe(200)
    const refreshJson = await refreshRes.json()
    expect(refreshJson.logs.some((l: { _id: string }) => l._id === proctorLog._id)).toBe(true)
    expect(refreshJson.dashboard.monthEarningsMinor).toBe(260_000) // ₹1,200 + ₹200 + ₹1,200 = ₹2,600

    // 12. Unauthenticated request returns 401 cleanly (not 500 Request failed)
    activeAuth = null
    const unauthRes = await getDashboardGet(makeReq('http://localhost/api/work/shifts', 'GET'))
    expect(unauthRes.status).toBe(401)
  })

  it('allocates partial and multi-date payments across Daily Earnings Ledger and blocks over-allocation', async () => {
    const user = await User.create({
      publicId: 'LF-LEDGER-1',
      name: 'Ledger Tester',
      email: 'ledger@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    })
    activeAuth = { userId: String(user._id), lifeFlowId: user.publicId, email: user.email }

    const jobRes = await createJobPost(
      makeReq('http://localhost/api/work/jobs', 'POST', {
        jobTitle: 'Assistant',
        companyName: 'Bookstore',
        paymentType: 'daily',
        rate: 500,
      }),
    )
    const { job } = await jobRes.json()

    const s18 = (await (await createLogPost(makeReq('http://localhost/api/work/shifts', 'POST', { jobProfileId: job._id, workDate: '2026-12-18', quantity: 1 }))).json()).log
    const s19 = (await (await createLogPost(makeReq('http://localhost/api/work/shifts', 'POST', { jobProfileId: job._id, workDate: '2026-12-19', quantity: 1 }))).json()).log
    const s20 = (await (await createLogPost(makeReq('http://localhost/api/work/shifts', 'POST', { jobProfileId: job._id, workDate: '2026-12-20', quantity: 1 }))).json()).log

    // Pay ₹800 on 21 Dec covering [18 Dec, 19 Dec, 20 Dec]
    const payRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        shiftIds: [s18._id, s19._id, s20._id],
        paymentDate: '2026-12-21',
        receivedAmount: 800,
        paymentMethod: 'upi',
        nextPaymentDate: '2026-12-28',
      }),
    )
    expect(payRes.status).toBe(201)
    const { payment } = await payRes.json()
    expect(payment.allocations).toEqual([
      { shiftId: s18._id, workDate: '2026-12-18', allocatedMinor: 50_000 },
      { shiftId: s19._id, workDate: '2026-12-19', allocatedMinor: 30_000 },
    ])

    // Over-allocation (trying to pay ₹900 when only ₹700 remains) must return 400
    const overRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        shiftIds: [s19._id, s20._id],
        paymentDate: '2026-12-22',
        receivedAmount: 900,
      }),
    )
    expect(overRes.status).toBe(400)

    const dashJson = await (await getDashboardGet(makeReq('http://localhost/api/work/shifts', 'GET'))).json()
    expect(dashJson.paymentOverview).toEqual({
      totalEarnedMinor: 150_000,
      totalPaidMinor: 80_000,
      remainingMinor: 70_000,
      nextPaymentDate: '2026-12-28',
      paidWorkDays: 1,
      unpaidWorkDays: 2,
    })

    const byDate = new Map<string, { paidMinor: number; remainingMinor: number; status: string }>(
      dashJson.ledger.map((r: { workDate: string; paidMinor: number; remainingMinor: number; status: string }) => [
        r.workDate,
        { paidMinor: r.paidMinor, remainingMinor: r.remainingMinor, status: r.status },
      ]),
    )
    expect(byDate.get('2026-12-18')).toEqual({ paidMinor: 50_000, remainingMinor: 0, status: 'paid' })
    expect(byDate.get('2026-12-19')).toEqual({ paidMinor: 30_000, remainingMinor: 20_000, status: 'partially_paid' })
    expect(byDate.get('2026-12-20')).toEqual({ paidMinor: 0, remainingMinor: 50_000, status: 'unpaid' })

    // Explicit per-date allocation: pay remaining ₹200 for 19 Dec and partial ₹100 for 20 Dec
    const explicitPayRes = await createPaymentPost(
      makeReq('http://localhost/api/work/payments', 'POST', {
        jobProfileId: job._id,
        allocations: [
          { shiftId: s19._id, amount: 200 },
          { shiftId: s20._id, amount: 100 },
        ],
        paymentDate: '2026-12-23',
      }),
    )
    expect(explicitPayRes.status).toBe(201)
    const afterExplicit = await (await getDashboardGet(makeReq('http://localhost/api/work/shifts', 'GET'))).json()
    expect(afterExplicit.paymentOverview.paidWorkDays).toBe(2)
    expect(afterExplicit.paymentOverview.unpaidWorkDays).toBe(1)
    expect(afterExplicit.paymentOverview.remainingMinor).toBe(40_000)
  })
})
