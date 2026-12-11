import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const TERMINAL_STATUSES = new Set(['selected', 'rejected', 'withdrawn'])

const personalDriveSchema = z.object({
  companyName: z.string().min(1, 'Company name is required').max(160),
  roleTitle: z.string().min(1, 'Job or internship title is required').max(180),
  jobDescription: z.string().max(6000).optional(),
  applicationLink: z.string().max(500).optional(),
  applicationDeadline: z.string().max(10).optional(),
  driveDate: z.string().max(10).optional(),
  salaryOrStipend: z.string().max(120).optional(),
  eligibilityCriteria: z.string().max(1000).optional(),
  status: z
    .enum([
      'interested',
      'preparing',
      'applied',
      'online_assessment',
      'interview',
      'selected',
      'rejected',
      'withdrawn',
    ])
    .optional()
    .default('interested'),
  notes: z.string().max(2000).optional(),
  interviewDetails: z
    .object({
      round: z.string().max(100).optional(),
      scheduledAt: z.string().max(40).optional(),
      locationOrLink: z.string().max(300).optional(),
      notes: z.string().max(1000).optional(),
    })
    .optional(),
  sourceOpportunityId: z.string().max(64).optional().nullable(),
})

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    const drives = await PersonalPlacementDrive.find({ userId: auth.userId })
      .sort({ updatedAt: -1 })
      .lean()
    return NextResponse.json({ drives: drives.map(serializeDoc) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = personalDriveSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    const user = await User.findById(auth.userId).select('timezone').lean()
    const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
    const tomorrowYmd = addDaysYmd(todayYmd, 1)
    const isTerminal = TERMINAL_STATUSES.has(parsed.data.status)

    const created = await PersonalPlacementDrive.create({
      ...parsed.data,
      sourceOpportunityId:
        parsed.data.sourceOpportunityId && isValidObjectId(parsed.data.sourceOpportunityId)
          ? parsed.data.sourceOpportunityId
          : null,
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      followUpNextMorningDate: isTerminal ? null : tomorrowYmd,
      followUpStopped: isTerminal,
    })

    return NextResponse.json({ drive: serializeDoc(created) }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid drive ID' }, { status: 400 })
    }

    await connectDB()
    const existing = await PersonalPlacementDrive.findOne({ _id: id, userId: auth.userId })
    if (!existing) {
      return NextResponse.json({ error: 'Placement drive not found' }, { status: 404 })
    }

    if (body?.action === 'mark_updated') {
      existing.lastUpdatedByUserAt = new Date()
      existing.followUpStopped = true
      existing.followUpNextMorningDate = null
      await existing.save()
      return NextResponse.json({ drive: serializeDoc(existing) })
    }

    const parsed = personalDriveSchema.partial().safeParse(body?.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const updates: Record<string, unknown> = {
      ...parsed.data,
      lastUpdatedByUserAt: new Date(),
    }
    if (parsed.data.status) {
      if (TERMINAL_STATUSES.has(parsed.data.status)) {
        updates.followUpStopped = true
        updates.followUpNextMorningDate = null
      } else if (typeof body?.stopReminders === 'boolean') {
        updates.followUpStopped = body.stopReminders
      }
    }

    const updated = await PersonalPlacementDrive.findOneAndUpdate(
      { _id: id, userId: auth.userId },
      { $set: updates },
      { returnDocument: 'after' },
    )
    return NextResponse.json({ drive: serializeDoc(updated!) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid drive ID' }, { status: 400 })
    }
    await connectDB()
    const removed = await PersonalPlacementDrive.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!removed) {
      return NextResponse.json({ error: 'Placement drive not found' }, { status: 404 })
    }
    return NextResponse.json({ message: 'Deleted' })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
