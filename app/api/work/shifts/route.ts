import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { formatYmdInTimezone, localDateTimeToUtc } from '@/lib/calendar/engine'
import {
  calculateShiftEarningsMinor,
  computeShiftDuration,
  summarizeWorkDashboard,
} from '@/lib/work/earnings-engine'
import CalendarEvent from '@/models/CalendarEvent'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkPayment from '@/models/WorkPayment'
import WorkShift from '@/models/WorkShift'

export const dynamic = 'force-dynamic'

const shiftSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid workDate (YYYY-MM-DD)'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid startTime (HH:MM)'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid endTime (HH:MM)'),
  breakMinutes: z.number().int().min(0).max(480).default(0),
  shiftType: z.enum(['regular', 'overtime', 'extra_day', 'saturday', 'sunday', 'holiday']).default('regular'),
  notes: z.string().trim().max(400).optional(),
})

function addOneDayYmd(ymd: string): string {
  const dt = new Date(`${ymd}T00:00:00Z`)
  dt.setUTCDate(dt.getUTCDate() + 1)
  return dt.toISOString().slice(0, 10)
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const jobProfileId = req.nextUrl.searchParams.get('jobProfileId')
    const shiftFilter: Record<string, unknown> = { userId: auth.userId }
    if (jobProfileId && isValidObjectId(jobProfileId)) {
      shiftFilter.jobProfileId = jobProfileId
    }

    const [user, jobs, shifts, payments] = await Promise.all([
      User.findById(auth.userId).select('timezone currency').lean(),
      WorkJobProfile.find({ userId: auth.userId }).sort({ isActive: -1, createdAt: -1 }).lean(),
      WorkShift.find(shiftFilter).sort({ workDate: -1, startTime: -1 }).lean(),
      WorkPayment.find(jobProfileId && isValidObjectId(jobProfileId) ? { userId: auth.userId, jobProfileId } : { userId: auth.userId })
        .sort({ paymentDate: -1 })
        .lean(),
    ])

    const tz = user?.timezone || 'Asia/Kolkata'
    const todayYmd = formatYmdInTimezone(new Date(), tz)
    const dashboard = summarizeWorkDashboard({
      shifts: shifts.map((s) => ({
        workDate: s.workDate,
        netHours: s.netHours,
        shiftType: s.shiftType,
        finalEarningsMinor: s.finalEarningsMinor,
      })),
      payments: payments.map((p) => ({
        paymentDate: p.paymentDate,
        expectedAmountMinor: p.expectedAmountMinor,
        receivedAmountMinor: p.receivedAmountMinor,
        status: p.status,
      })),
      todayYmd,
    })

    return NextResponse.json({
      timezone: tz,
      currency: user?.currency || jobs[0]?.currency || 'INR',
      jobs: jobs.map((j) => ({ ...j, _id: String(j._id), userId: String(j.userId) })),
      shifts: shifts.map((s) => ({
        ...s,
        _id: String(s._id),
        userId: String(s.userId),
        jobProfileId: String(s.jobProfileId),
        calendarEventId: s.calendarEventId ? String(s.calendarEventId) : null,
      })),
      payments: payments.map((p) => ({
        ...p,
        _id: String(p._id),
        userId: String(p.userId),
        jobProfileId: String(p.jobProfileId),
        linkedExpenseIncomeId: p.linkedExpenseIncomeId ? String(p.linkedExpenseIncomeId) : null,
        dueCalendarEventId: p.dueCalendarEventId ? String(p.dueCalendarEventId) : null,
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
    const parsed = shiftSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid shift data' }, { status: 400 })
    }

    const d = parsed.data
    if (!isValidObjectId(d.jobProfileId)) {
      return NextResponse.json({ error: 'Invalid jobProfileId' }, { status: 400 })
    }

    let duration: ReturnType<typeof computeShiftDuration>
    try {
      duration = computeShiftDuration({
        startTime: d.startTime,
        endTime: d.endTime,
        breakMinutes: d.breakMinutes,
      })
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid shift times' }, { status: 400 })
    }

    await connectDB()
    const [job, user] = await Promise.all([
      WorkJobProfile.findOne({ _id: d.jobProfileId, userId: auth.userId }).lean(),
      User.findById(auth.userId).select('timezone').lean(),
    ])
    if (!job) {
      return NextResponse.json({ error: 'Job profile not found' }, { status: 404 })
    }

    const duplicate = await WorkShift.findOne({
      userId: auth.userId,
      jobProfileId: job._id,
      workDate: d.workDate,
      startTime: d.startTime,
      endTime: d.endTime,
    })
      .select('_id')
      .lean()
    if (duplicate) {
      return NextResponse.json(
        { error: 'A shift with this exact job, date, and time already exists.' },
        { status: 409 },
      )
    }

    const calcMinor = calculateShiftEarningsMinor({
      shiftType: d.shiftType,
      netHours: duration.netHours,
      job,
    })

    const tz = user?.timezone || 'Asia/Kolkata'
    const endDate = duration.isOvernight ? addOneDayYmd(d.workDate) : d.workDate
    const calEvent = await CalendarEvent.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      title: `Work: ${job.companyName} (${d.shiftType.replace('_', ' ')})`,
      description: d.notes || `${duration.netHours}h · ${job.jobTitle}`,
      category: 'work',
      color: job.color || '#2563eb',
      location: job.companyName,
      startAt: localDateTimeToUtc(d.workDate, d.startTime, tz),
      endAt: localDateTimeToUtc(endDate, d.endTime, tz),
      startDate: d.workDate,
      endDate,
      startTime: d.startTime,
      endTime: d.endTime,
      allDay: false,
      timezone: tz,
    })

    const created = await WorkShift.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      workDate: d.workDate,
      startTime: d.startTime,
      endTime: d.endTime,
      isOvernight: duration.isOvernight,
      breakMinutes: d.breakMinutes,
      netMinutes: duration.netMinutes,
      netHours: duration.netHours,
      shiftType: d.shiftType,
      calculatedEarningsMinor: calcMinor,
      manualAdjustmentMinor: 0,
      finalEarningsMinor: calcMinor,
      currency: job.currency,
      notes: d.notes,
      calendarEventId: calEvent._id,
      auditHistory: [
        {
          newEarningsMinor: calcMinor,
          reason: `Shift recorded (${d.shiftType}, ${duration.netHours}h)`,
          changedAt: new Date(),
        },
      ],
    })

    return NextResponse.json(
      {
        shift: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
          jobProfileId: String(created.jobProfileId),
          calendarEventId: String(calEvent._id),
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
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid shift ID' }, { status: 400 })
    }

    await connectDB()
    const shift = await WorkShift.findOne({ _id: id, userId: auth.userId })
    if (!shift) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404 })
    }

    const job = await WorkJobProfile.findOne({ _id: shift.jobProfileId, userId: auth.userId }).lean()
    if (!job) {
      return NextResponse.json({ error: 'Associated job profile not found' }, { status: 404 })
    }

    const prevEarnings = shift.finalEarningsMinor
    const nextStart = typeof body?.startTime === 'string' ? body.startTime : shift.startTime
    const nextEnd = typeof body?.endTime === 'string' ? body.endTime : shift.endTime
    const nextBreak =
      typeof body?.breakMinutes === 'number' && Number.isFinite(body.breakMinutes)
        ? Math.max(0, Math.round(body.breakMinutes))
        : shift.breakMinutes

    if (
      body?.startTime !== undefined ||
      body?.endTime !== undefined ||
      body?.breakMinutes !== undefined
    ) {
      const duration = computeShiftDuration({
        startTime: nextStart,
        endTime: nextEnd,
        breakMinutes: nextBreak,
      })
      shift.startTime = nextStart
      shift.endTime = nextEnd
      shift.breakMinutes = nextBreak
      shift.netMinutes = duration.netMinutes
      shift.netHours = duration.netHours
      shift.isOvernight = duration.isOvernight
    }

    if (typeof body?.workDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.workDate)) {
      shift.workDate = body.workDate
    }
    if (
      typeof body?.shiftType === 'string' &&
      ['regular', 'overtime', 'extra_day', 'saturday', 'sunday', 'holiday'].includes(body.shiftType)
    ) {
      shift.shiftType = body.shiftType as typeof shift.shiftType
    }
    if (typeof body?.notes === 'string') {
      shift.notes = body.notes.trim().slice(0, 400)
    }

    shift.calculatedEarningsMinor = calculateShiftEarningsMinor({
      shiftType: shift.shiftType,
      netHours: shift.netHours,
      job,
    })

    if (typeof body?.manualAdjustment === 'number' && Number.isFinite(body.manualAdjustment)) {
      shift.manualAdjustmentMinor = Math.round(body.manualAdjustment * 100)
    }
    const reason =
      typeof body?.adjustmentReason === 'string' && body.adjustmentReason.trim()
        ? body.adjustmentReason.trim().slice(0, 240)
        : 'Shift updated'
    if (typeof body?.adjustmentReason === 'string') {
      shift.adjustmentReason = reason
    }

    shift.finalEarningsMinor = Math.max(0, shift.calculatedEarningsMinor + shift.manualAdjustmentMinor)
    if (shift.finalEarningsMinor !== prevEarnings || body?.manualAdjustment !== undefined) {
      shift.auditHistory.push({
        previousEarningsMinor: prevEarnings,
        newEarningsMinor: shift.finalEarningsMinor,
        reason,
        changedAt: new Date(),
      })
    }

    await shift.save()

    if (shift.calendarEventId) {
      const user = await User.findById(auth.userId).select('timezone').lean()
      const tz = user?.timezone || 'Asia/Kolkata'
      const endDate = shift.isOvernight ? addOneDayYmd(shift.workDate) : shift.workDate
      await CalendarEvent.updateOne(
        { _id: shift.calendarEventId, userId: auth.userId },
        {
          $set: {
            title: `Work: ${job.companyName} (${shift.shiftType.replace('_', ' ')})`,
            startDate: shift.workDate,
            endDate,
            startTime: shift.startTime,
            endTime: shift.endTime,
            startAt: localDateTimeToUtc(shift.workDate, shift.startTime, tz),
            endAt: localDateTimeToUtc(endDate, shift.endTime, tz),
          },
        },
      ).catch(() => undefined)
    }

    return NextResponse.json({
      shift: {
        ...shift.toObject(),
        _id: String(shift._id),
        userId: String(shift.userId),
        jobProfileId: String(shift.jobProfileId),
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid shift ID' }, { status: 400 })
    }
    await connectDB()
    const deleted = await WorkShift.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Shift not found' }, { status: 404 })
    }
    if (deleted.calendarEventId) {
      await CalendarEvent.deleteOne({ _id: deleted.calendarEventId, userId: auth.userId }).catch(() => undefined)
    }
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
