import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { formatYmdInTimezone } from '@/lib/calendar/engine'
import { calculateDailyLogEarningsMinor, summarizeSimpleWorkDashboard } from '@/lib/work/earnings-engine'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkShift from '@/models/WorkShift'
import WorkPayment from '@/models/WorkPayment'

export const dynamic = 'force-dynamic'

const logSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date (YYYY-MM-DD)'),
  quantity: z.number().positive('Hours/Days must be greater than 0').max(31),
  notes: z.string().trim().max(400).optional(),
})

const logPatchSchema = z.object({
  id: z.string().min(12).max(64),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  quantity: z.number().positive().max(31).optional(),
  notes: z.string().trim().max(400).optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const jobProfileId = req.nextUrl.searchParams.get('jobProfileId')
    const filter: Record<string, unknown> = { userId: auth.userId }
    if (jobProfileId && isValidObjectId(jobProfileId)) {
      filter.jobProfileId = jobProfileId
    }

    const [user, jobs, logs, payments] = await Promise.all([
      User.findById(auth.userId).select('timezone currency').lean(),
      WorkJobProfile.find({ userId: auth.userId }).sort({ isActive: -1, createdAt: -1 }).lean(),
      WorkShift.find(filter).sort({ workDate: -1, createdAt: -1 }).lean(),
      WorkPayment.find(filter).sort({ paymentDate: -1, createdAt: -1 }).lean(),
    ])

    const tz = user?.timezone || 'Asia/Kolkata'
    const todayYmd = formatYmdInTimezone(new Date(), tz)
    const monthPrefix = todayYmd.slice(0, 7)

    const serializedJobs = jobs.map((j) => {
      const rateMinor = j.paymentType === 'daily' ? j.baseDailyRateMinor : j.baseHourlyRateMinor
      return {
        ...j,
        _id: String(j._id),
        userId: String(j.userId),
        rateMinor,
        rate: Math.round((rateMinor / 100) * 100) / 100,
      }
    })

    const dashboard = summarizeSimpleWorkDashboard({
      jobs: serializedJobs.map((j) => ({
        _id: j._id,
        companyName: j.companyName,
        jobTitle: j.jobTitle,
        paymentType: j.paymentType,
        rateMinor: j.rateMinor,
        currency: j.currency,
      })),
      logs: logs.map((l) => ({
        jobProfileId: String(l.jobProfileId),
        workDate: l.workDate,
        finalEarningsMinor: l.finalEarningsMinor,
      })),
      payments: payments.map((p) => ({
        jobProfileId: String(p.jobProfileId),
        receivedAmountMinor: p.receivedAmountMinor,
      })),
      monthPrefix,
    })

    return NextResponse.json({
      timezone: tz,
      todayYmd,
      currency: user?.currency || jobs[0]?.currency || 'INR',
      jobs: serializedJobs,
      logs: logs.map((l) => ({
        ...l,
        _id: String(l._id),
        userId: String(l.userId),
        jobProfileId: String(l.jobProfileId),
      })),
      payments: payments.map((p) => ({
        ...p,
        _id: String(p._id),
        userId: String(p.userId),
        jobProfileId: String(p.jobProfileId),
        linkedExpenseIncomeId: p.linkedExpenseIncomeId ? String(p.linkedExpenseIncomeId) : null,
      })),
      dashboard,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = logSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid daily log' },
        { status: 400 },
      )
    }

    const d = parsed.data
    if (!isValidObjectId(d.jobProfileId)) {
      return NextResponse.json({ error: 'Invalid job selection' }, { status: 400 })
    }

    await connectDB()
    const job = await WorkJobProfile.findOne({ _id: d.jobProfileId, userId: auth.userId }).lean()
    if (!job) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    if (job.paymentType === 'hourly' && d.quantity > 24) {
      return NextResponse.json({ error: 'Hours worked cannot exceed 24 in a single day' }, { status: 400 })
    }

    const duplicate = await WorkShift.findOne({
      userId: auth.userId,
      jobProfileId: job._id,
      workDate: d.workDate,
    }).lean()
    if (duplicate) {
      return NextResponse.json(
        { error: 'A work log for this job and date already exists. Edit the existing entry instead.' },
        { status: 409 },
      )
    }

    // Snapshot the job's current rate so future rate edits preserve historical logs
    const appliedRateMinor =
      job.paymentType === 'daily' ? job.baseDailyRateMinor : job.baseHourlyRateMinor
    const finalEarningsMinor = calculateDailyLogEarningsMinor({
      quantity: d.quantity,
      rateMinor: appliedRateMinor,
    })

    const created = await WorkShift.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      workDate: d.workDate,
      paymentType: job.paymentType,
      quantity: d.quantity,
      appliedRateMinor,
      finalEarningsMinor,
      currency: job.currency,
      notes: d.notes,
    })

    return NextResponse.json(
      {
        log: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
          jobProfileId: String(created.jobProfileId),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = logPatchSchema.safeParse(body)
    if (!parsed.success || !isValidObjectId(parsed.data.id)) {
      return NextResponse.json({ error: 'Invalid daily log update' }, { status: 400 })
    }

    await connectDB()
    const existing = await WorkShift.findOne({ _id: parsed.data.id, userId: auth.userId })
    if (!existing) {
      return NextResponse.json({ error: 'Work log not found' }, { status: 404 })
    }

    const d = parsed.data
    if (d.workDate && d.workDate !== existing.workDate) {
      const dup = await WorkShift.findOne({
        _id: { $ne: existing._id },
        userId: auth.userId,
        jobProfileId: existing.jobProfileId,
        workDate: d.workDate,
      }).lean()
      if (dup) {
        return NextResponse.json(
          { error: 'A work log for this job and date already exists' },
          { status: 409 },
        )
      }
      existing.workDate = d.workDate
    }

    if (d.quantity !== undefined) {
      if (existing.paymentType === 'hourly' && d.quantity > 24) {
        return NextResponse.json({ error: 'Hours worked cannot exceed 24 in a single day' }, { status: 400 })
      }
      existing.quantity = d.quantity
      existing.finalEarningsMinor = calculateDailyLogEarningsMinor({
        quantity: d.quantity,
        rateMinor: existing.appliedRateMinor,
      })
    }

    if (d.notes !== undefined) {
      existing.notes = d.notes || undefined
    }

    await existing.save()
    return NextResponse.json({
      log: {
        ...existing.toObject(),
        _id: String(existing._id),
        userId: String(existing.userId),
        jobProfileId: String(existing.jobProfileId),
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid log ID' }, { status: 400 })
    }

    await connectDB()
    const deleted = await WorkShift.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Work log not found' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
