import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import {
  addDaysToYmd,
  getTodayDateInTimezone,
  normalizeLegacyDutyFields,
} from '@/lib/work/timetable-duty-parser'
import User from '@/models/User'
import WorkExpectedEarning from '@/models/WorkExpectedEarning'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkShift from '@/models/WorkShift'
import {
  calculateDailyLogEarningsMinor,
  computeShiftDuration,
} from '@/lib/work/earnings-engine'

export const dynamic = 'force-dynamic'

const createEarningSchema = z.object({
  itemType: z.literal('expected_earning'),
  confirmed: z.literal(true).optional(),
  amount: z.number().positive().max(100_000_000),
  currency: z.string().trim().min(2).max(6).optional(),
  sourceName: z.string().trim().min(1).max(140),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid expected date'),
  description: z.string().trim().max(400).optional(),
  reminderTiming: z.enum(['same_day', '1_day_before', 'custom', 'none']).optional(),
  customReminderMinutesBefore: z.number().int().min(0).max(10080).nullable().optional(),
  reminderTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  clientUpdatedAt: z.string().optional(),
})

const createDutySchema = z.object({
  itemType: z.literal('upcoming_duty'),
  confirmed: z.literal(true).optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(500).optional(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid scheduled date'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid start time'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).or(z.literal('')).optional(),
  location: z.string().trim().max(160).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  recurrence: z.enum(['none', 'weekly']).optional(),
  reminderTiming: z
    .enum(['15_min_before', '1_hour_before', '1_day_before', 'custom', 'none'])
    .optional(),
  customReminderMinutesBefore: z.number().int().min(0).max(10080).nullable().optional(),
  clientUpdatedAt: z.string().optional(),
})

const createSchema = z.discriminatedUnion('itemType', [createEarningSchema, createDutySchema])

const patchEarningSchema = z.object({
  itemType: z.literal('expected_earning'),
  id: z.string().min(12),
  amount: z.number().positive().max(100_000_000).optional(),
  sourceName: z.string().trim().min(1).max(140).optional(),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  description: z.string().trim().max(400).optional(),
  status: z.enum(['pending', 'received', 'overdue']).optional(),
  reminderTiming: z.enum(['same_day', '1_day_before', 'custom', 'none']).optional(),
  customReminderMinutesBefore: z.number().int().min(0).max(10080).nullable().optional(),
  reminderTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
})

const patchDutySchema = z.object({
  itemType: z.literal('upcoming_duty'),
  id: z.string().min(12),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(500).optional(),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).or(z.literal('')).optional(),
  location: z.string().trim().max(160).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  status: z.enum(['pending', 'completed', 'cancelled']).optional(),
  recurrence: z.enum(['none', 'weekly']).optional(),
  reminderTiming: z
    .enum(['15_min_before', '1_hour_before', '1_day_before', 'custom', 'none'])
    .optional(),
  customReminderMinutesBefore: z.number().int().min(0).max(10080).nullable().optional(),
})

const patchSchema = z.discriminatedUnion('itemType', [patchEarningSchema, patchDutySchema])

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const user = await User.findById(auth.userId)
      .select('timezone currency')
      .lean<{ timezone?: string; currency?: string } | null>()
    const timezone = user?.timezone || 'UTC'
    const todayYmd = getTodayDateInTimezone(new Date(), timezone)
    const plus7Ymd = addDaysToYmd(todayYmd, 7)

    // Auto-transition past-due pending earnings to overdue
    await WorkExpectedEarning.updateMany(
      { userId: auth.userId, status: 'pending', expectedDate: { $lt: todayYmd } },
      { $set: { status: 'overdue' } },
    )

    const sinceParam = req.nextUrl.searchParams.get('since')
    const sinceDate = sinceParam ? new Date(sinceParam) : null
    const filter: Record<string, unknown> = { userId: auth.userId }
    if (sinceDate && !Number.isNaN(sinceDate.getTime())) {
      filter.updatedAt = { $gte: sinceDate }
    }

    const [earnings, duties] = await Promise.all([
      WorkExpectedEarning.find(filter).sort({ expectedDate: 1, createdAt: -1 }).lean(),
      WorkUpcomingDuty.find(filter).sort({ scheduledDate: 1, startTime: 1 }).lean(),
    ])

    const serializedEarnings = earnings.map((e) => ({
      ...e,
      _id: String(e._id),
      userId: String(e.userId),
      amount: e.amountMinor / 100,
    }))

    const serializedDuties = duties.map((d) => {
      const normalized = normalizeLegacyDutyFields({
        title: d.title,
        location: d.location,
        description: d.description,
      })
      return {
        ...d,
        title: normalized.title,
        location: normalized.location,
        description: normalized.description,
        _id: String(d._id),
        userId: String(d.userId),
      }
    })

    const activeEarnings = serializedEarnings.filter((e) => e.status !== 'received')
    const overdueEarnings = activeEarnings.filter((e) => e.status === 'overdue' || e.expectedDate < todayYmd)
    const totalExpectedMinor = activeEarnings.reduce((sum, e) => sum + e.amountMinor, 0)
    const nextExpectedPayment = activeEarnings[0] ?? null

    const pendingDuties = serializedDuties.filter((d) => d.status === 'pending')
    const completedDuties = serializedDuties.filter((d) => d.status === 'completed')
    const todayDuties = pendingDuties.filter((d) => d.scheduledDate === todayYmd)
    const next7DaysDuties = pendingDuties.filter(
      (d) => d.scheduledDate >= todayYmd && d.scheduledDate <= plus7Ymd,
    )
    const nextScheduledDuty =
      pendingDuties.find((d) => d.scheduledDate >= todayYmd) ?? pendingDuties[0] ?? null

    return NextResponse.json({
      todayYmd,
      timezone,
      currency: user?.currency || 'INR',
      expectedEarnings: serializedEarnings,
      upcomingDuties: serializedDuties,
      summary: {
        totalExpectedMinor,
        nextExpectedPayment,
        overdueCount: overdueEarnings.length,
        overdueAmountMinor: overdueEarnings.reduce((s, e) => s + e.amountMinor, 0),
        pendingEarningsCount: activeEarnings.length,
        receivedEarningsCount: serializedEarnings.filter((e) => e.status === 'received').length,
        nextScheduledDuty,
        todayDutiesCount: todayDuties.length,
        next7DaysDutiesCount: next7DaysDuties.length,
        pendingDutiesCount: pendingDuties.length,
        completedDutiesCount: completedDuties.length,
      },
      syncedAt: new Date().toISOString(),
    })
  } catch (err) {
    return handleWorkApiError('Loading upcoming work items', err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid upcoming entry payload' },
        { status: 400 },
      )
    }

    await connectDB()
    const user = await User.findById(auth.userId)
      .select('publicId timezone currency')
      .lean<{ publicId?: string; timezone?: string; currency?: string } | null>()
    const todayYmd = getTodayDateInTimezone(new Date(), user?.timezone || 'UTC')
    const lifeFlowId = user?.publicId || String(auth.userId)

    const d = parsed.data
    const clientUpdatedAt = d.clientUpdatedAt ? new Date(d.clientUpdatedAt) : new Date()

    if (d.itemType === 'expected_earning') {
      const amountMinor = Math.round(d.amount * 100)
      const status = d.expectedDate < todayYmd ? 'overdue' : 'pending'
      const created = await WorkExpectedEarning.create({
        userId: auth.userId,
        lifeFlowId,
        amountMinor,
        currency: (d.currency || user?.currency || 'INR').toUpperCase(),
        sourceName: d.sourceName,
        expectedDate: d.expectedDate,
        description: d.description ?? '',
        status,
        reminderTiming: d.reminderTiming ?? 'same_day',
        customReminderMinutesBefore: d.customReminderMinutesBefore ?? null,
        reminderTime: d.reminderTime ?? '09:00',
        clientUpdatedAt: Number.isNaN(clientUpdatedAt.getTime()) ? new Date() : clientUpdatedAt,
      })

      return NextResponse.json(
        {
          ok: true,
          itemType: 'expected_earning',
          item: {
            ...created.toObject(),
            _id: String(created._id),
            userId: String(created.userId),
            amount: created.amountMinor / 100,
          },
        },
        { status: 201 },
      )
    }

    const normalizedNew = normalizeLegacyDutyFields({
      title: d.title,
      location: d.location,
      description: d.description,
    })

    const existing = await WorkUpcomingDuty.findOne({
      userId: auth.userId,
      scheduledDate: d.scheduledDate,
      startTime: d.startTime,
      endTime: d.endTime ?? '',
      location: normalizedNew.location,
      status: { $ne: 'cancelled' },
    }).lean()

    if (existing) {
      return NextResponse.json(
        {
          ok: true,
          duplicate: true,
          itemType: 'upcoming_duty',
          item: {
            ...existing,
            _id: String(existing._id),
            userId: String(existing.userId),
          },
        },
        { status: 200 },
      )
    }

    const created = await WorkUpcomingDuty.create({
      userId: auth.userId,
      lifeFlowId,
      title: normalizedNew.title,
      description: normalizedNew.description,
      scheduledDate: d.scheduledDate,
      startTime: d.startTime,
      endTime: d.endTime ?? '',
      location: normalizedNew.location,
      priority: d.priority ?? 'medium',
      status: 'pending',
      recurrence: d.recurrence ?? 'none',
      reminderTiming: d.reminderTiming ?? '1_hour_before',
      customReminderMinutesBefore: d.customReminderMinutesBefore ?? null,
      clientUpdatedAt: Number.isNaN(clientUpdatedAt.getTime()) ? new Date() : clientUpdatedAt,
    })

    return NextResponse.json(
      {
        ok: true,
        itemType: 'upcoming_duty',
        item: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleWorkApiError('Creating upcoming work item', err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = patchSchema.safeParse(body)
    if (!parsed.success || !isValidObjectId(parsed.data.id)) {
      return NextResponse.json(
        { error: parsed.error?.issues[0]?.message ?? 'Invalid update payload' },
        { status: 400 },
      )
    }

    await connectDB()
    const d = parsed.data

    if (d.itemType === 'expected_earning') {
      const existing = await WorkExpectedEarning.findOne({ _id: d.id, userId: auth.userId })
      if (!existing) {
        return NextResponse.json({ error: 'Expected earning not found' }, { status: 404 })
      }

      if (typeof d.amount === 'number') existing.amountMinor = Math.round(d.amount * 100)
      if (d.sourceName !== undefined) existing.sourceName = d.sourceName
      if (d.expectedDate !== undefined) existing.expectedDate = d.expectedDate
      if (d.description !== undefined) existing.description = d.description
      if (d.reminderTiming !== undefined) existing.reminderTiming = d.reminderTiming
      if (d.customReminderMinutesBefore !== undefined) {
        existing.customReminderMinutesBefore = d.customReminderMinutesBefore
      }
      if (d.reminderTime !== undefined) existing.reminderTime = d.reminderTime
      if (d.status !== undefined) {
        existing.status = d.status
        existing.receivedAt = d.status === 'received' ? new Date() : null
      }
      existing.clientUpdatedAt = new Date()
      await existing.save()

      return NextResponse.json({
        ok: true,
        item: {
          ...existing.toObject(),
          _id: String(existing._id),
          userId: String(existing.userId),
          amount: existing.amountMinor / 100,
        },
      })
    }

    const existing = await WorkUpcomingDuty.findOne({ _id: d.id, userId: auth.userId })
    if (!existing) {
      return NextResponse.json({ error: 'Upcoming duty not found' }, { status: 404 })
    }

    if (d.title !== undefined) existing.title = d.title
    if (d.description !== undefined) existing.description = d.description
    if (d.scheduledDate !== undefined) existing.scheduledDate = d.scheduledDate
    if (d.startTime !== undefined) existing.startTime = d.startTime
    if (d.endTime !== undefined) existing.endTime = d.endTime
    if (d.location !== undefined) existing.location = d.location
    if (d.priority !== undefined) existing.priority = d.priority
    if (d.recurrence !== undefined) existing.recurrence = d.recurrence
    if (d.reminderTiming !== undefined) existing.reminderTiming = d.reminderTiming
    if (d.customReminderMinutesBefore !== undefined) {
      existing.customReminderMinutesBefore = d.customReminderMinutesBefore
    }
    const normalizedDuty = normalizeLegacyDutyFields({
      title: existing.title,
      location: existing.location,
      description: existing.description,
    })
    existing.title = normalizedDuty.title
    existing.location = normalizedDuty.location
    existing.description = normalizedDuty.description
    if (d.status !== undefined) {
      existing.status = d.status
      existing.completedAt = d.status === 'completed' ? (existing.completedAt ?? new Date()) : null
    }
    existing.clientUpdatedAt = new Date()
    await existing.save()

    let dailyLog: Record<string, unknown> | null = null
    if (existing.status === 'completed') {
      const startTime = existing.startTime || '09:00'
      let endTime = existing.endTime || ''
      if (!/^\d{2}:\d{2}$/.test(endTime)) {
        const [sh, sm] = startTime.split(':').map(Number)
        const total = ((sh || 9) * 60 + (sm || 0) + 60) % (24 * 60)
        endTime = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
      }
      const duration = computeShiftDuration({ startTime, endTime, breakMinutes: 0 })
      const activeJob =
        (await WorkJobProfile.findOne({ userId: auth.userId, isActive: true })
          .sort({ updatedAt: -1 })
          .lean()) ??
        (await WorkJobProfile.findOne({ userId: auth.userId })
          .sort({ updatedAt: -1 })
          .lean())
      const jobPaymentType = activeJob?.paymentType === 'daily' ? 'daily' : 'hourly'
      const appliedRateMinor = activeJob
        ? jobPaymentType === 'daily'
          ? activeJob.baseDailyRateMinor
          : activeJob.baseHourlyRateMinor
        : 0
      const quantity = jobPaymentType === 'daily' ? 1 : duration.netHours
      const calcEarningsMinor =
        appliedRateMinor > 0
          ? calculateDailyLogEarningsMinor({
              rateMinor: appliedRateMinor,
              quantity,
            })
          : 0

      const shiftDoc = await WorkShift.findOneAndUpdate(
        {
          userId: auth.userId,
          sourceUpcomingDutyId: existing._id,
        },
        {
          $setOnInsert: {
            userId: auth.userId,
            lifeFlowId: existing.lifeFlowId,
            jobProfileId: activeJob ? activeJob._id : null,
            sourceUpcomingDutyId: existing._id,
            dutyTitle: normalizedDuty.title,
            location: normalizedDuty.location,
            completedAt: existing.completedAt ?? new Date(),
            workDate: existing.scheduledDate,
            paymentType: jobPaymentType,
            startTime,
            endTime,
            isOvernight: duration.isOvernight,
            breakMinutes: 0,
            netMinutes: duration.netMinutes,
            netHours: duration.netHours,
            quantity,
            appliedRateMinor,
            calculatedEarningsMinor: calcEarningsMinor,
            finalEarningsMinor: calcEarningsMinor,
            currency: activeJob?.currency || 'INR',
            notes: normalizedDuty.description,
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean()

      if (shiftDoc) {
        dailyLog = {
          ...shiftDoc,
          _id: String(shiftDoc._id),
          userId: String(shiftDoc.userId),
          jobProfileId: shiftDoc.jobProfileId ? String(shiftDoc.jobProfileId) : '',
          sourceUpcomingDutyId: shiftDoc.sourceUpcomingDutyId
            ? String(shiftDoc.sourceUpcomingDutyId)
            : null,
        }
      }
    }

    return NextResponse.json({
      ok: true,
      item: {
        ...existing.toObject(),
        _id: String(existing._id),
        userId: String(existing.userId),
      },
      ...(dailyLog ? { dailyLogCreated: true, dailyLog } : {}),
    })
  } catch (err) {
    return handleWorkApiError('Updating upcoming work item', err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    const itemType = req.nextUrl.searchParams.get('itemType') ?? ''

    if (!isValidObjectId(id) || (itemType !== 'expected_earning' && itemType !== 'upcoming_duty')) {
      return NextResponse.json({ error: 'Valid id and itemType are required' }, { status: 400 })
    }

    await connectDB()
    const deleted =
      itemType === 'expected_earning'
        ? await WorkExpectedEarning.findOneAndDelete({ _id: id, userId: auth.userId })
        : await WorkUpcomingDuty.findOneAndDelete({ _id: id, userId: auth.userId })

    if (!deleted) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true, id })
  } catch (err) {
    return handleWorkApiError('Deleting upcoming work item', err)
  }
}
