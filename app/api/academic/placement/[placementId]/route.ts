import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { requirePlacementAdmin } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ placementId: string }> },
) {
  try {
    const { placementId } = await context.params
    if (!isValidObjectId(placementId)) {
      return NextResponse.json({ error: 'Invalid placement ID' }, { status: 400 })
    }

    const preview = req.nextUrl.searchParams.get('preview') === '1'
    await connectDB()
    await syncPlacementOpportunityLifecycle()

    if (preview) {
      try {
        await requirePlacementAdmin({ skipActivityUpdate: true })
        const opp = await PlacementOpportunity.findById(placementId).lean()
        if (!opp) {
          return NextResponse.json({ error: 'Placement opportunity not found' }, { status: 404 })
        }
        return NextResponse.json({
          opportunity: serializeDoc(opp),
          eligibility: { status: 'eligible', reasons: ['Administrator preview mode'] },
          application: null,
          personalDrive: null,
          isPreview: true,
        })
      } catch {
        return NextResponse.json({ error: 'Forbidden: Administrator access required for preview' }, { status: 403 })
      }
    }

    const auth = await requireAuth()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const opp = await PlacementOpportunity.findOneAndUpdate(
      { _id: placementId, status: { $in: ['published', 'closed'] } },
      { $inc: { viewCount: 1 } },
      { returnDocument: 'after' },
    ).lean()
    if (!opp) {
      const anyOpp = await PlacementOpportunity.findById(placementId).lean()
      if (anyOpp && ['archived', 'deleted'].includes(anyOpp.status)) {
        const existingApp = await PlacementApplication.findOne({
          userId: auth.userId,
          opportunityId: anyOpp._id,
          status: { $ne: 'not_applied' },
        }).lean()
        if (existingApp) {
          return NextResponse.json({
            opportunity: serializeDoc(anyOpp),
            eligibility: { status: 'eligible', reasons: ['Historical application record'] },
            application: serializeDoc(existingApp),
            personalDrive: null,
            isRemovedOrArchived: true,
          })
        }
      }
      return NextResponse.json({ error: 'Placement opportunity not found' }, { status: 404 })
    }

    const [studentProfile, app, personalDrive] = await Promise.all([
      buildStudentEligibilityProfile(auth.userId),
      PlacementApplication.findOneAndUpdate(
        { userId: auth.userId, opportunityId: opp._id },
        {
          $set: { viewedAt: new Date() },
          $setOnInsert: {
            lifeFlowId: auth.lifeFlowId,
            status: 'not_applied',
            saved: false,
            history: [],
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean(),
      PersonalPlacementDrive.findOne({ userId: auth.userId, sourceOpportunityId: opp._id }).lean(),
    ])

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

    if (eligibility.status === 'not_eligible') {
      return NextResponse.json(
        {
          error: 'You do not meet the eligibility criteria to view the full details of this placement opportunity.',
          restricted: true,
          eligibility,
          opportunitySummary: {
            _id: String(opp._id),
            companyName: opp.companyName,
            title: opp.title,
            employmentType: opp.employmentType,
            status: opp.status,
          },
        },
        { status: 403 },
      )
    }

    return NextResponse.json({
      opportunity: serializeDoc(opp),
      eligibility,
      application: app ? serializeDoc(app) : null,
      personalDrive: personalDrive ? serializeDoc(personalDrive) : null,
      isPreview: false,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
