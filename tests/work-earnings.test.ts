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
        { jobProfileId: 'job1', workDate: '2026-11-30', finalEarningsMinor: 40_000 },
      ],
      payments: [{ jobProfileId: 'job1', receivedAmountMinor: 50_000 }],
    })

    expect(summary.monthEarningsMinor).toBe(60_000)
    expect(summary.totalEarningsMinor).toBe(100_000)
    expect(summary.receivedMinor).toBe(50_000)
    expect(summary.pendingMinor).toBe(50_000)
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

    // 10. Cross-user isolation
    activeAuth = { userId: String(userB._id), lifeFlowId: userB.publicId, email: userB.email }
    expect((await (await listJobsGet()).json()).jobs.length).toBe(0)
    const bPatchRes = await patchLogPatch(
      makeReq('http://localhost/api/work/shifts', 'PATCH', { id: log1._id, quantity: 10 }),
    )
    expect(bPatchRes.status).toBe(404)
  })
})
