/**
 * app/api/placement/opportunities/[id]/route.ts — Single placement opportunity operations.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile } from '@/lib/academic/placement-server'
import PlacementApplication, { type PlacementApplicationStatus } from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()

    const [opp, studentProfile, app] = await Promise.all([
      PlacementOpportunity.findOne({ _id: id, status: { $in: ['published', 'closed'] } }).lean(),
      buildStudentEligibilityProfile(auth.userId),
      PlacementApplication.findOne({ userId: auth.userId, opportunityId: id }).lean(),
    ])

    if (!opp) return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 })

    const eligibility = evaluatePlacementEligibility(studentProfile, {
      minCgpa: opp.minCgpa,
      maxCgpa: opp.maxCgpa,
      eligibleDegrees: opp.eligibleDegrees,
      eligibleBranches: opp.eligibleBranches,
      eligibleGraduationYears: opp.eligibleGraduationYears,
      requiredSkills: opp.requiredSkills,
      maxActiveBacklogs: opp.maxActiveBacklogs,
      otherEligibilityConditions: opp.otherEligibilityConditions,
    })

    return NextResponse.json({
      opportunity: { ...serializeDoc(opp), eligibility },
      application: app ? serializeDoc(app) : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const body = await req.json()
    const action = String(body?.action ?? 'self_report_status')
    await connectDB()

    const app = await PlacementApplication.findOne({ userId: auth.userId, opportunityId: id })
    if (!app) return NextResponse.json({ error: 'Application not found' }, { status: 404 })

    if (action === 'self_report_status') {
      const allowedStatuses: PlacementApplicationStatus[] = [
        'applied', 'shortlisted', 'assessment_scheduled', 'interview_scheduled', 'selected', 'rejected', 'withdrawn',
      ]
      const nextStatus = String(body?.status ?? '')
      if (!allowedStatuses.includes(nextStatus as PlacementApplicationStatus)) {
        return NextResponse.json({ error: 'Invalid status value' }, { status: 400 })
      }
      app.status = nextStatus as PlacementApplicationStatus
      app.history.push({
        status: nextStatus as PlacementApplicationStatus,
        note: body?.note ? String(body.note).trim().slice(0, 300) : `Self-reported: ${nextStatus}`,
        changedByRole: 'student',
        changedById: auth.userId,
        at: new Date(),
      })
      await app.save()
    }

    return NextResponse.json({ application: serializeDoc(app) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    // Withdraw application rather than hard-delete
    const app = await PlacementApplication.findOne({ userId: auth.userId, opportunityId: id })
    if (!app) return NextResponse.json({ error: 'Application not found' }, { status: 404 })
    app.status = 'withdrawn'
    app.history.push({
      status: 'withdrawn',
      note: 'Withdrawn by student',
      changedByRole: 'student',
      changedById: auth.userId,
      at: new Date(),
    })
    await app.save()
    return NextResponse.json({ application: serializeDoc(app) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
