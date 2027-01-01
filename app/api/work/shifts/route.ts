import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import { formatYmdInTimezone } from '@/lib/calendar/engine'
import {
  buildPaymentLedger,
  calculateDailyLogEarningsMinor,
  computeShiftDuration,
  summarizeSimpleWorkDashboard,
} from '@/lib/work/earnings-engine'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkShift from '@/models/WorkShift'
import WorkPayment from '@/models/WorkPayment'

export const dynamic = 'force-dynamic'

const logSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date (YYYY-MM-DD)'),
  quantity: z.number().positive('Hours/Days must be greater than 0').max(31).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid start time (HH:MM)').optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid end time (HH:MM)').optional(),
  breakMinutes: z.number().int().min(0).max(480).optional().default(0),
  notes: z.string().trim().max(400).optional(),
})

const logPatchSchema = z.object({
  id: z.string().min(12).max(64),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  quantity: z.number().positive().max(31).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  breakMinutes: z.number().int().min(0).max(480).optional(),
  notes: z.string().trim().max(400).optional(),
})

function resolveDailyShiftFields(daysWorked: number) {
  const netHours = Math.round(daysWorked * 8 * 100) / 100
  const netMinutes = Math.max(1, Math.round(netHours * 60))
  return {
    startTime: '09:00',
    endTime: '17:00',
    isOvernight: false,
    breakMinutes: 0,
    netMinutes,
    netHours,
  }
}

function addMinutesToHm(startHm: string, totalMinutes: number): string {
  const [hh, mm] = startHm.split(':').map(Number)
  const mins = ((hh * 60 + mm + Math.round(totalMinutes)) % (24 * 60) + 24 * 60) % (24 * 60)
  const nh = Math.floor(mins / 60)
  const nm = mins % 60
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`
}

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
    const monthParam = req.nextUrl.searchParams.get('month')
    const monthPrefix =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : todayYmd.slice(0, 7)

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
        jobProfileId: l.jobProfileId ? String(l.jobProfileId) : '',
        workDate: l.workDate,
        finalEarningsMinor: l.finalEarningsMinor,
      })),
      payments: payments.map((p) => ({
        jobProfileId: String(p.jobProfileId),
        paymentDate: p.paymentDate,
        receivedAmountMinor: p.receivedAmountMinor,
      })),
      monthPrefix,
      todayYmd,
    })

    const serializedLogs = logs.map((l) => {
      const legacy = l as unknown as Record<string, unknown>
      const qty =
        typeof l.quantity === 'number'
          ? l.quantity
          : typeof legacy.netHours === 'number'
            ? legacy.netHours
            : 0
      const rate = typeof l.appliedRateMinor === 'number' ? l.appliedRateMinor : 0
      const finalMinor = typeof l.finalEarningsMinor === 'number' ? l.finalEarningsMinor : 0
      return {
        ...l,
        _id: String(l._id),
        userId: String(l.userId),
        jobProfileId: l.jobProfileId ? String(l.jobProfileId) : '',
        sourceUpcomingDutyId: l.sourceUpcomingDutyId ? String(l.sourceUpcomingDutyId) : null,
        dutyTitle: l.dutyTitle || '',
        location: l.location || '',
        completedAt: l.completedAt ? new Date(l.completedAt).toISOString() : null,
        paymentType: (l.paymentType === 'daily' ? 'daily' : 'hourly') as 'hourly' | 'daily',
        startTime: l.startTime || '09:00',
        endTime: l.endTime || '17:00',
        breakMinutes: typeof l.breakMinutes === 'number' ? l.breakMinutes : 0,
        netMinutes: typeof l.netMinutes === 'number' ? l.netMinutes : Math.round(qty * 60),
        netHours: typeof l.netHours === 'number' ? l.netHours : qty,
        quantity: qty,
        appliedRateMinor: rate,
        calculatedEarningsMinor:
          typeof l.calculatedEarningsMinor === 'number' ? l.calculatedEarningsMinor : finalMinor,
        finalEarningsMinor: finalMinor,
      }
    })

    const serializedPayments = payments.map((p) => ({
      ...p,
      _id: String(p._id),
      userId: String(p.userId),
      jobProfileId: String(p.jobProfileId),
      paymentMethod: p.paymentMethod || undefined,
      nextPaymentDate: p.nextPaymentDate || null,
      allocations: Array.isArray(p.allocations)
        ? p.allocations.map((a) => ({
            shiftId: String(a.shiftId),
            workDate: a.workDate,
            allocatedMinor: a.allocatedMinor,
          }))
        : [],
      linkedExpenseIncomeId: p.linkedExpenseIncomeId ? String(p.linkedExpenseIncomeId) : null,
    }))

    const { ledger, paymentOverview } = buildPaymentLedger({
      jobs: serializedJobs.map((j) => ({
        _id: j._id,
        companyName: j.companyName,
        jobTitle: j.jobTitle,
        paymentType: j.paymentType,
        rateMinor: j.rateMinor,
        currency: j.currency,
      })),
      logs: serializedLogs,
      payments: serializedPayments,
    })

    return NextResponse.json({
      timezone: tz,
      todayYmd,
      currency: user?.currency || jobs[0]?.currency || 'INR',
      jobs: serializedJobs,
      logs: serializedLogs,
      payments: serializedPayments,
      dashboard,
      ledger,
      paymentOverview,
    })
  } catch (err) {
    return handleWorkApiError('Loading work & earnings', err)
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

    const safePaymentType = job.paymentType === 'daily' ? 'daily' : 'hourly'
    const rawRate =
      safePaymentType === 'daily' ? job.baseDailyRateMinor : job.baseHourlyRateMinor
    const appliedRateMinor =
      typeof rawRate === 'number' && Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 0

    let startTime = '09:00'
    let endTime = '17:00'
    let isOvernight = false
    let breakMinutes = 0
    let netMinutes = 0
    let netHours = 0
    let quantity = 0

    if (safePaymentType === 'daily') {
      const days = d.quantity ?? 1
      if (!Number.isFinite(days) || days <= 0 || days > 31) {
        return NextResponse.json({ error: 'Days worked must be between 0.1 and 31' }, { status: 400 })
      }
      const dailyFields = resolveDailyShiftFields(days)
      startTime = dailyFields.startTime
      endTime = dailyFields.endTime
      isOvernight = dailyFields.isOvernight
      breakMinutes = dailyFields.breakMinutes
      netMinutes = dailyFields.netMinutes
      netHours = dailyFields.netHours
      quantity = days
    } else {
      if (d.startTime && d.endTime) {
        let dur
        try {
          dur = computeShiftDuration({
            startTime: d.startTime,
            endTime: d.endTime,
            breakMinutes: d.breakMinutes ?? 0,
          })
        } catch (err) {
          return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Invalid shift timings' },
            { status: 400 },
          )
        }
        startTime = d.startTime
        endTime = d.endTime
        isOvernight = dur.isOvernight
        breakMinutes = Math.max(0, Math.round(d.breakMinutes ?? 0))
        netMinutes = dur.netMinutes
        netHours = dur.netHours
        quantity = dur.netHours
      } else if (typeof d.quantity === 'number' && d.quantity > 0 && d.quantity <= 24) {
        quantity = d.quantity
        netHours = d.quantity
        netMinutes = Math.max(1, Math.round(d.quantity * 60))
        startTime = '09:00'
        endTime = addMinutesToHm('09:00', netMinutes)
        isOvernight = netMinutes >= 15 * 60
        breakMinutes = 0
      } else {
        return NextResponse.json(
          { error: 'Please provide valid Start Time and End Time (or Hours worked).' },
          { status: 400 },
        )
      }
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

    const calculatedEarningsMinor = calculateDailyLogEarningsMinor({
      quantity,
      rateMinor: appliedRateMinor,
    })

    const created = await WorkShift.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      workDate: d.workDate,
      paymentType: safePaymentType,
      startTime,
      endTime,
      isOvernight,
      breakMinutes,
      netMinutes,
      netHours,
      quantity,
      appliedRateMinor,
      calculatedEarningsMinor,
      finalEarningsMinor: calculatedEarningsMinor,
      currency: (job.currency || 'INR').toUpperCase(),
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
    return handleWorkApiError('Saving daily work log', err)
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

    if (existing.paymentType === 'hourly' && (d.startTime || d.endTime || d.breakMinutes !== undefined)) {
      const nextStart = d.startTime ?? existing.startTime ?? '09:00'
      const nextEnd = d.endTime ?? existing.endTime ?? '17:00'
      const nextBreak = d.breakMinutes ?? existing.breakMinutes ?? 0
      let dur
      try {
        dur = computeShiftDuration({ startTime: nextStart, endTime: nextEnd, breakMinutes: nextBreak })
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid shift timings' },
          { status: 400 },
        )
      }
      existing.startTime = nextStart
      existing.endTime = nextEnd
      existing.isOvernight = dur.isOvernight
      existing.breakMinutes = Math.max(0, Math.round(nextBreak))
      existing.netMinutes = dur.netMinutes
      existing.netHours = dur.netHours
      existing.quantity = dur.netHours
    } else if (d.quantity !== undefined) {
      if (existing.paymentType === 'hourly' && d.quantity > 24) {
        return NextResponse.json({ error: 'Hours worked cannot exceed 24 in a single day' }, { status: 400 })
      }
      existing.quantity = d.quantity
      if (existing.paymentType === 'daily') {
        const dailyFields = resolveDailyShiftFields(d.quantity)
        existing.startTime = dailyFields.startTime
        existing.endTime = dailyFields.endTime
        existing.netMinutes = dailyFields.netMinutes
        existing.netHours = dailyFields.netHours
      } else {
        existing.netHours = d.quantity
        existing.netMinutes = Math.max(1, Math.round(d.quantity * 60))
      }
    }

    const updatedEarnings = calculateDailyLogEarningsMinor({
      quantity: existing.quantity,
      rateMinor: existing.appliedRateMinor,
    })
    existing.calculatedEarningsMinor = updatedEarnings
    existing.finalEarningsMinor = updatedEarnings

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
    return handleWorkApiError('Updating daily work log', err)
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
    return handleWorkApiError('Deleting daily work log', err)
  }
}
