import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc, syncAcademicCalendarEvent, verifyOwnedVaultDocs } from '@/lib/academic/server'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import PlacementApplication, { type PlacementApplicationStatus } from '@/models/PlacementApplication'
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
    const savedOnly = req.nextUrl.searchParams.get('saved') === 'true'
    const sortBy = req.nextUrl.searchParams.get('sort') ?? 'deadline'

    const [studentProfile, opportunities, applications] = await Promise.all([
      buildStudentEligibilityProfile(auth.userId),
      PlacementOpportunity.find({ status: { $in: ['published', 'closed'] } })
        .sort({ publishedAt: -1, createdAt: -1 })
        .lean(),
      PlacementApplication.find({ userId: auth.userId }).lean(),
    ])

    const appMap = new Map(applications.map((a) => [String(a.opportunityId), a]))

    let enriched = opportunities.map((opp) => {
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
        companyName: opp.companyName,
        title: opp.title,
        location: opp.location,
        roleCategory: opp.roleCategory,
        requiredSkills: opp.requiredSkills ?? [],
        workMode: opp.workMode,
        employmentType: opp.employmentType,
        applicationDeadline: opp.applicationDeadline ? new Date(opp.applicationDeadline).toISOString() : null,
        ctcMinLpa: opp.ctcMinLpa ?? null,
        ctcMaxLpa: opp.ctcMaxLpa ?? null,
        eligibility,
        application: app ? serializeDoc(app) : null,
      }
    })

    if (search) {
      enriched = enriched.filter((o) =>
        `${o.companyName} ${o.title} ${o.location} ${o.roleCategory} ${(o.requiredSkills ?? []).join(' ')}`
          .toLowerCase()
          .includes(search),
      )
    }
    if (eligibilityFilter !== 'all') {
      enriched = enriched.filter((o) => o.eligibility.status === eligibilityFilter)
    }
    if (workModeFilter !== 'all') {
      enriched = enriched.filter((o) => o.workMode === workModeFilter)
    }
    if (employmentFilter !== 'all') {
      enriched = enriched.filter((o) => o.employmentType === employmentFilter)
    }
    if (savedOnly) {
      enriched = enriched.filter((o) => Boolean(o.application?.saved))
    }

    if (sortBy === 'deadline') {
      enriched.sort((a, b) => {
        const da = a.applicationDeadline ? new Date(a.applicationDeadline).getTime() : Number.MAX_SAFE_INTEGER
        const db = b.applicationDeadline ? new Date(b.applicationDeadline).getTime() : Number.MAX_SAFE_INTEGER
        return da - db
      })
    } else if (sortBy === 'ctc') {
      enriched.sort((a, b) => (b.ctcMaxLpa ?? b.ctcMinLpa ?? 0) - (a.ctcMaxLpa ?? a.ctcMinLpa ?? 0))
    }

    return NextResponse.json({
      studentProfile,
      opportunities: enriched,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const opportunityId = String(body?.opportunityId ?? '')
    const action = String(body?.action ?? 'apply') as 'save' | 'unsave' | 'apply' | 'withdraw' | 'interested' | 'calendar_reminder'

    if (!isValidObjectId(opportunityId)) {
      return NextResponse.json({ error: 'Invalid opportunityId' }, { status: 400 })
    }

    await connectDB()
    const opp = await PlacementOpportunity.findById(opportunityId)
    if (!opp || !['published', 'closed'].includes(opp.status)) {
      return NextResponse.json({ error: 'Placement opportunity not found' }, { status: 404 })
    }

    let app = await PlacementApplication.findOne({ userId: auth.userId, opportunityId })

    if (action === 'save' || action === 'unsave') {
      if (!app) {
        app = await PlacementApplication.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          opportunityId,
          status: 'not_applied',
          saved: action === 'save',
          history: [],
        })
      } else {
        app.saved = action === 'save'
        await app.save()
      }
      return NextResponse.json({ application: serializeDoc(app) })
    }

    if (action === 'calendar_reminder') {
      if (!opp.applicationDeadline) {
        return NextResponse.json({ error: 'No deadline configured for this drive.' }, { status: 400 })
      }
      const deadlineYmd = new Date(opp.applicationDeadline).toISOString().slice(0, 10)
      const calId = await syncAcademicCalendarEvent({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        title: `Placement Deadline: ${opp.companyName} — ${opp.title}`,
        description: `Role: ${opp.roleCategory} · Location: ${opp.location}`,
        category: 'deadline',
        date: deadlineYmd,
        startTime: '18:00',
      })
      return NextResponse.json({ calendarEventId: calId })
    }

    if (action === 'withdraw') {
      if (!app || app.status === 'not_applied') {
        return NextResponse.json({ error: 'No active application to withdraw' }, { status: 400 })
      }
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
    }

    if (opp.status === 'closed' || (opp.applicationDeadline && new Date(opp.applicationDeadline) < new Date())) {
      return NextResponse.json({ error: 'Applications for this placement drive are closed.' }, { status: 400 })
    }

    if (action === 'apply' && app && !['not_applied', 'interested', 'withdrawn'].includes(app.status)) {
      return NextResponse.json({ error: 'You have already applied to this opportunity.' }, { status: 409 })
    }

    let verifiedResumeId: string | null = null
    if (body?.resumeVaultDocumentId) {
      const owned = await verifyOwnedVaultDocs(auth.userId, [String(body.resumeVaultDocumentId)])
      if (owned.length === 0) {
        return NextResponse.json({ error: 'Selected resume document not found in your Vault.' }, { status: 404 })
      }
      verifiedResumeId = owned[0]
    }

    const nextStatus: PlacementApplicationStatus = action === 'interested' ? 'interested' : 'applied'
    if (!app) {
      app = await PlacementApplication.create({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        opportunityId,
        status: nextStatus,
        saved: true,
        resumeVaultDocumentId: verifiedResumeId,
        coverNote: body?.coverNote ? String(body.coverNote).trim().slice(0, 1500) : undefined,
        appliedAt: nextStatus === 'applied' ? new Date() : null,
        history: [
          {
            status: nextStatus,
            note: nextStatus === 'applied' ? 'Submitted application' : 'Marked interested',
            changedByRole: 'student',
            changedById: auth.userId,
            at: new Date(),
          },
        ],
      })
    } else {
      app.status = nextStatus
      if (verifiedResumeId) app.resumeVaultDocumentId = verifiedResumeId
      if (body?.coverNote !== undefined) app.coverNote = String(body.coverNote).trim().slice(0, 1500)
      if (nextStatus === 'applied' && !app.appliedAt) app.appliedAt = new Date()
      app.history.push({
        status: nextStatus,
        note: nextStatus === 'applied' ? 'Submitted application' : 'Marked interested',
        changedByRole: 'student',
        changedById: auth.userId,
        at: new Date(),
      })
      await app.save()
    }

    return NextResponse.json({ application: serializeDoc(app) }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
