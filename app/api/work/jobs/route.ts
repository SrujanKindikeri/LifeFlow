import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import WorkJobProfile from '@/models/WorkJobProfile'

export const dynamic = 'force-dynamic'

const jobSchema = z.object({
  jobTitle: z.string().trim().min(1, 'Job name is required').max(140),
  companyName: z.string().trim().min(1, 'Workplace is required').max(140),
  paymentType: z.enum(['hourly', 'daily']).default('hourly'),
  rate: z.number().positive('Payment amount must be greater than 0').max(10_000_000),
  currency: z.string().trim().min(3).max(6).default('INR'),
})

const jobPatchSchema = z.object({
  id: z.string().min(12).max(64),
  jobTitle: z.string().trim().min(1).max(140).optional(),
  companyName: z.string().trim().min(1).max(140).optional(),
  paymentType: z.enum(['hourly', 'daily']).optional(),
  rate: z.number().positive().max(10_000_000).optional(),
  isActive: z.boolean().optional(),
})

function serializeJob(j: {
  _id: unknown
  userId: unknown
  companyName: string
  jobTitle: string
  paymentType: 'hourly' | 'daily'
  baseHourlyRateMinor: number
  baseDailyRateMinor: number
  currency: string
  isActive: boolean
}) {
  const rateMinor = j.paymentType === 'daily' ? j.baseDailyRateMinor : j.baseHourlyRateMinor
  return {
    ...j,
    _id: String(j._id),
    userId: String(j.userId),
    rateMinor,
    rate: Math.round((rateMinor / 100) * 100) / 100,
  }
}

export async function GET() {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const jobs = await WorkJobProfile.find({ userId: auth.userId })
      .sort({ isActive: -1, createdAt: -1 })
      .lean()
    return NextResponse.json({
      jobs: jobs.map(serializeJob),
    })
  } catch (err) {
    return handleWorkApiError('Loading jobs', err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = jobSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid job details' },
        { status: 400 },
      )
    }

    await connectDB()
    const d = parsed.data
    const rateMinor = Math.round(d.rate * 100)

    const created = await WorkJobProfile.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      companyName: d.companyName,
      jobTitle: d.jobTitle,
      paymentType: d.paymentType,
      baseHourlyRateMinor: d.paymentType === 'hourly' ? rateMinor : 0,
      baseDailyRateMinor: d.paymentType === 'daily' ? rateMinor : 0,
      currency: d.currency.toUpperCase(),
      isActive: true,
    })

    return NextResponse.json({ job: serializeJob(created.toObject()) }, { status: 201 })
  } catch (err) {
    return handleWorkApiError('Creating job', err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = jobPatchSchema.safeParse(body)
    if (!parsed.success || !isValidObjectId(parsed.data.id)) {
      return NextResponse.json({ error: 'Invalid job update request' }, { status: 400 })
    }

    await connectDB()
    const existing = await WorkJobProfile.findOne({ _id: parsed.data.id, userId: auth.userId })
    if (!existing) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    const d = parsed.data
    if (d.jobTitle !== undefined) existing.jobTitle = d.jobTitle
    if (d.companyName !== undefined) existing.companyName = d.companyName
    if (d.paymentType !== undefined) existing.paymentType = d.paymentType
    if (d.isActive !== undefined) existing.isActive = d.isActive

    if (d.rate !== undefined) {
      const rateMinor = Math.round(d.rate * 100)
      if (existing.paymentType === 'daily') {
        existing.baseDailyRateMinor = rateMinor
        existing.baseHourlyRateMinor = 0
      } else {
        existing.baseHourlyRateMinor = rateMinor
        existing.baseDailyRateMinor = 0
      }
    }

    await existing.save()
    return NextResponse.json({ job: serializeJob(existing.toObject()) })
  } catch (err) {
    return handleWorkApiError('Updating job', err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid job ID' }, { status: 400 })
    }

    await connectDB()
    const deleted = await WorkJobProfile.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleWorkApiError('Deleting job', err)
  }
}
