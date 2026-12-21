import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import WorkJobProfile from '@/models/WorkJobProfile'

export const dynamic = 'force-dynamic'

const jobSchema = z.object({
  companyName: z.string().trim().min(1, 'Company name is required').max(140),
  jobTitle: z.string().trim().min(1, 'Job title is required').max(140),
  paymentType: z.enum(['hourly', 'daily', 'weekly', 'monthly']).default('hourly'),
  baseHourlyRate: z.number().min(0).max(1_000_000).default(0),
  baseDailyRate: z.number().min(0).max(10_000_000).default(0),
  baseWeeklyRate: z.number().min(0).max(50_000_000).default(0),
  baseMonthlyRate: z.number().min(0).max(100_000_000).default(0),
  weeklyWorkingDays: z.number().int().min(1).max(7).default(5),
  standardWorkingHours: z.number().min(0.5).max(24).default(8),
  defaultBreakMinutes: z.number().int().min(0).max(480).default(30),
  currency: z.string().trim().min(3).max(6).default('INR'),
  regularPaymentDay: z.number().int().min(1).max(31).default(1),
  saturdayMultiplier: z.number().min(0).max(10).default(1),
  sundayMultiplier: z.number().min(0).max(10).default(1),
  overtimeMultiplier: z.number().min(0).max(10).default(1),
  holidayMultiplier: z.number().min(0).max(10).default(1),
  customHolidayRate: z.number().min(0).max(10_000_000).nullable().optional(),
  color: z.string().trim().max(20).default('#2563eb'),
})

export async function GET() {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const jobs = await WorkJobProfile.find({ userId: auth.userId })
      .sort({ isActive: -1, createdAt: -1 })
      .lean()
    return NextResponse.json({
      jobs: jobs.map((j) => ({ ...j, _id: String(j._id), userId: String(j.userId) })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = jobSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid job profile' }, { status: 400 })
    }

    await connectDB()
    const d = parsed.data
    const created = await WorkJobProfile.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      companyName: d.companyName,
      jobTitle: d.jobTitle,
      paymentType: d.paymentType,
      baseHourlyRateMinor: Math.round(d.baseHourlyRate * 100),
      baseDailyRateMinor: Math.round(d.baseDailyRate * 100),
      baseWeeklyRateMinor: Math.round(d.baseWeeklyRate * 100),
      baseMonthlyRateMinor: Math.round(d.baseMonthlyRate * 100),
      weeklyWorkingDays: d.weeklyWorkingDays,
      standardWorkingHours: d.standardWorkingHours,
      defaultBreakMinutes: d.defaultBreakMinutes,
      currency: d.currency.toUpperCase(),
      regularPaymentDay: d.regularPaymentDay,
      saturdayMultiplier: d.saturdayMultiplier,
      sundayMultiplier: d.sundayMultiplier,
      overtimeMultiplier: d.overtimeMultiplier,
      holidayMultiplier: d.holidayMultiplier,
      customHolidayRateMinor:
        d.customHolidayRate != null && d.customHolidayRate > 0
          ? Math.round(d.customHolidayRate * 100)
          : null,
      color: d.color,
      isActive: true,
    })

    return NextResponse.json(
      { job: { ...created.toObject(), _id: String(created._id), userId: String(created.userId) } },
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
      return NextResponse.json({ error: 'Invalid job profile ID' }, { status: 400 })
    }

    const parsed = jobSchema.partial().safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid update' }, { status: 400 })
    }

    await connectDB()
    const job = await WorkJobProfile.findOne({ _id: id, userId: auth.userId })
    if (!job) {
      return NextResponse.json({ error: 'Job profile not found' }, { status: 404 })
    }

    const d = parsed.data
    if (d.companyName !== undefined) job.companyName = d.companyName
    if (d.jobTitle !== undefined) job.jobTitle = d.jobTitle
    if (d.paymentType !== undefined) job.paymentType = d.paymentType
    if (d.baseHourlyRate !== undefined) job.baseHourlyRateMinor = Math.round(d.baseHourlyRate * 100)
    if (d.baseDailyRate !== undefined) job.baseDailyRateMinor = Math.round(d.baseDailyRate * 100)
    if (d.baseWeeklyRate !== undefined) job.baseWeeklyRateMinor = Math.round(d.baseWeeklyRate * 100)
    if (d.baseMonthlyRate !== undefined) job.baseMonthlyRateMinor = Math.round(d.baseMonthlyRate * 100)
    if (d.weeklyWorkingDays !== undefined) job.weeklyWorkingDays = d.weeklyWorkingDays
    if (d.standardWorkingHours !== undefined) job.standardWorkingHours = d.standardWorkingHours
    if (d.defaultBreakMinutes !== undefined) job.defaultBreakMinutes = d.defaultBreakMinutes
    if (d.currency !== undefined) job.currency = d.currency.toUpperCase()
    if (d.regularPaymentDay !== undefined) job.regularPaymentDay = d.regularPaymentDay
    if (d.saturdayMultiplier !== undefined) job.saturdayMultiplier = d.saturdayMultiplier
    if (d.sundayMultiplier !== undefined) job.sundayMultiplier = d.sundayMultiplier
    if (d.overtimeMultiplier !== undefined) job.overtimeMultiplier = d.overtimeMultiplier
    if (d.holidayMultiplier !== undefined) job.holidayMultiplier = d.holidayMultiplier
    if (d.customHolidayRate !== undefined) {
      job.customHolidayRateMinor =
        d.customHolidayRate != null && d.customHolidayRate > 0
          ? Math.round(d.customHolidayRate * 100)
          : null
    }
    if (d.color !== undefined) job.color = d.color
    if (typeof body?.isActive === 'boolean') job.isActive = body.isActive

    await job.save()
    return NextResponse.json({
      job: { ...job.toObject(), _id: String(job._id), userId: String(job.userId) },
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
      return NextResponse.json({ error: 'Invalid job profile ID' }, { status: 400 })
    }
    await connectDB()
    const deleted = await WorkJobProfile.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Job profile not found' }, { status: 404 })
    }
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
