/**
 * app/api/placement/listings/[id]/route.ts — Single public job listing detail.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile } from '@/lib/academic/placement-server'
import PlacementApplication from '@/models/PlacementApplication'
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
      PlacementOpportunity.findOne({ _id: id, status: 'published' }).lean(),
      buildStudentEligibilityProfile(auth.userId),
      PlacementApplication.findOne({ userId: auth.userId, opportunityId: id }).lean(),
    ])

    if (!opp) return NextResponse.json({ error: 'Listing not found' }, { status: 404 })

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
      listing: { ...serializeDoc(opp), eligibility },
      application: app ? serializeDoc(app) : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
