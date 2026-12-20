/**
 * app/api/placement/listings/route.ts — Public browse of admin-managed job listings.
 *
 * Returns published placement opportunities with eligibility evaluation for the
 * authenticated student.
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()
    await syncPlacementOpportunityLifecycle()

    const search = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase()
    const eligibilityFilter = req.nextUrl.searchParams.get('eligibility') ?? 'all'
    const workModeFilter = req.nextUrl.searchParams.get('workMode') ?? 'all'
    const employmentFilter = req.nextUrl.searchParams.get('employmentType') ?? 'all'
    const sortBy = req.nextUrl.searchParams.get('sort') ?? 'deadline'

    const [studentProfile, opportunities, applications] = await Promise.all([
      buildStudentEligibilityProfile(auth.userId),
      PlacementOpportunity.find({ status: 'published' })
        .sort({ publishedAt: -1, createdAt: -1 })
        .lean(),
      PlacementApplication.find({ userId: auth.userId }).lean(),
    ])

    const appMap = new Map(applications.map((a) => [String(a.opportunityId), a]))

    let listings = opportunities.map((opp) => {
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
      const app = appMap.get(String(opp._id))
      return {
        ...serializeDoc(opp),
        eligibility,
        application: app ? serializeDoc(app) : null,
        applicationDeadline: opp.applicationDeadline
          ? new Date(opp.applicationDeadline).toISOString()
          : null,
      }
    })

    if (search) {
      listings = listings.filter((o) =>
        `${o.companyName} ${o.title} ${o.location} ${o.roleCategory}`
          .toLowerCase()
          .includes(search),
      )
    }
    if (eligibilityFilter !== 'all') {
      listings = listings.filter((o) => o.eligibility.status === eligibilityFilter)
    }
    if (workModeFilter !== 'all') {
      listings = listings.filter((o) => o.workMode === workModeFilter)
    }
    if (employmentFilter !== 'all') {
      listings = listings.filter((o) => o.employmentType === employmentFilter)
    }

    if (sortBy === 'deadline') {
      listings.sort((a, b) => {
        const da = a.applicationDeadline
          ? new Date(a.applicationDeadline).getTime()
          : Number.MAX_SAFE_INTEGER
        const db = b.applicationDeadline
          ? new Date(b.applicationDeadline).getTime()
          : Number.MAX_SAFE_INTEGER
        return da - db
      })
    }

    return NextResponse.json({ listings, studentProfile })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
