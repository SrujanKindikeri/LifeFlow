import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc, syncAcademicCalendarEvent, verifyOwnedVaultDocs } from '@/lib/academic/server'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import PlacementApplication, { type PlacementApplicationStatus } from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    await syncPlacementOpportunityLifecycle()

    const search = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase()
    const eligibilityFilter = req.nextUrl.searchParams.get('eligibility') ?? 'eligible'
    const workModeFilter = req.nextUrl.searchParams.get('workMode') ?? 'all'
    const employmentFilter = req.nextUrl.searchParams.get('employmentType') ?? 'all'
    const companyFilter = (req.nextUrl.searchParams.get('company') ?? '').trim().toLowerCase()
    const locationFilter = (req.nextUrl.searchParams.get('location') ?? '').trim().toLowerCase()
    const degreeFilter = (req.nextUrl.searchParams.get('degree') ?? '').trim().toLowerCase()
    const branchFilter = (req.nextUrl.searchParams.get('branch') ?? '').trim().toLowerCase()
    const gradYearParam = req.nextUrl.searchParams.get('graduationYear')
    const gradYearFilter = gradYearParam ? Number(gradYearParam) : null
    const deadlineFilter = req.nextUrl.searchParams.get('deadline') ?? 'all'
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
      const isRestricted = eligibility.status === 'not_eligible'
      const isNew = !isRestricted && opp.status === 'published' && !app?.viewedAt
      const base = serializeDoc(opp)
      return {
        ...base,
        applicationUrl: isRestricted ? undefined : opp.applicationUrl,
        supportingDocuments: isRestricted ? [] : opp.supportingDocuments,
        contactInfo: isRestricted ? undefined : opp.contactInfo,
        announcements: isRestricted ? [] : opp.announcements,
        restricted: isRestricted,
        isNew,
        viewedAt: app?.viewedAt ? new Date(app.viewedAt).toISOString() : null,
        companyName: opp.companyName,
        title: opp.title,
        location: opp.location,
        roleCategory: opp.roleCategory,
        requiredSkills: opp.requiredSkills ?? [],
        workMode: opp.workMode,
        employmentType: opp.employmentType,
        status: opp.status,
        eligibleDegrees: opp.eligibleDegrees ?? [],
        eligibleBranches: opp.eligibleBranches ?? [],
        eligibleGraduationYears: opp.eligibleGraduationYears ?? [],
        applicationDeadline: opp.applicationDeadline ? new Date(opp.applicationDeadline).toISOString() : null,
        driveDate: opp.driveDate ? new Date(opp.driveDate).toISOString() : null,
        ctcMinLpa: opp.ctcMinLpa ?? null,
        ctcMaxLpa: opp.ctcMaxLpa ?? null,
        eligibility,
        application: app ? serializeDoc(app) : null,
      }
    })

    const unreadCount = enriched.filter((o) => o.isNew && o.eligibility.status === 'eligible').length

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
    if (companyFilter) {
      enriched = enriched.filter((o) => o.companyName.toLowerCase().includes(companyFilter))
    }
    if (locationFilter) {
      enriched = enriched.filter((o) => (o.location ?? '').toLowerCase().includes(locationFilter))
    }
    if (degreeFilter) {
      enriched = enriched.filter(
        (o) => (o.eligibleDegrees ?? []).length === 0 || (o.eligibleDegrees ?? []).some((d) => d.toLowerCase().includes(degreeFilter)),
      )
    }
    if (branchFilter) {
      enriched = enriched.filter(
        (o) => (o.eligibleBranches ?? []).length === 0 || (o.eligibleBranches ?? []).some((b) => b.toLowerCase().includes(branchFilter)),
      )
    }
    if (gradYearFilter && Number.isInteger(gradYearFilter)) {
      enriched = enriched.filter(
        (o) => (o.eligibleGraduationYears ?? []).length === 0 || (o.eligibleGraduationYears ?? []).includes(gradYearFilter),
      )
    }
    if (deadlineFilter === 'upcoming_7d') {
      const now = Date.now()
      const weekEnd = now + 7 * 24 * 60 * 60 * 1000
      enriched = enriched.filter((o) => o.applicationDeadline && new Date(o.applicationDeadline).getTime() >= now && new Date(o.applicationDeadline).getTime() <= weekEnd)
    } else if (deadlineFilter === 'upcoming_drives') {
      const now = Date.now()
      enriched = enriched.filter((o) => o.status === 'published' && o.driveDate && new Date(o.driveDate).getTime() >= now)
    } else if (deadlineFilter === 'expired') {
      const now = Date.now()
      enriched = enriched.filter((o) => o.status === 'closed' || (o.applicationDeadline && new Date(o.applicationDeadline).getTime() < now))
    } else if (deadlineFilter === 'open') {
      enriched = enriched.filter((o) => o.status === 'published')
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
      unreadCount,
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
    const action = String(body?.action ?? 'apply') as 'save' | 'unsave' | 'apply' | 'withdraw' | 'interested' | 'calendar_reminder' | 'track' | 'mark_viewed'

    if (!isValidObjectId(opportunityId)) {
      return NextResponse.json({ error: 'Invalid opportunityId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    const opp = await PlacementOpportunity.findById(opportunityId)
    if (!opp || !['published', 'closed'].includes(opp.status)) {
      return NextResponse.json({ error: 'Placement opportunity not found' }, { status: 404 })
    }

    let app = await PlacementApplication.findOne({ userId: auth.userId, opportunityId })

    if (action === 'mark_viewed') {
      if (!app) {
        app = await PlacementApplication.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          opportunityId,
          status: 'not_applied',
          saved: false,
          viewedAt: new Date(),
          history: [],
        })
      } else if (!app.viewedAt) {
        app.viewedAt = new Date()
        await app.save()
      }
      return NextResponse.json({ application: serializeDoc(app) })
    }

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

    if (action === 'track') {
      const studentProfile = await buildStudentEligibilityProfile(auth.userId)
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
        return NextResponse.json({ error: 'You do not meet the eligibility criteria for this opportunity.' }, { status: 403 })
      }

      const existingDrive = await PersonalPlacementDrive.findOne({
        userId: auth.userId,
        sourceOpportunityId: opp._id,
      })
      let drive
      if (existingDrive) {
        drive = existingDrive
      } else {
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        drive = await PersonalPlacementDrive.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          companyName: opp.companyName,
          roleTitle: opp.title,
          jobDescription: opp.description?.slice(0, 6000),
          applicationLink: opp.applicationUrl,
          applicationDeadline: opp.applicationDeadline ? new Date(opp.applicationDeadline).toISOString().slice(0, 10) : undefined,
          driveDate: opp.driveDate ? new Date(opp.driveDate).toISOString().slice(0, 10) : undefined,
          salaryOrStipend: opp.ctcDisplay,
          eligibilityCriteria: opp.otherEligibilityConditions,
          status: app && !['not_applied', 'withdrawn'].includes(app.status) ? 'applied' : 'interested',
          sourceOpportunityId: opp._id,
          followUpNextMorningDate: tomorrow,
          followUpStopped: false,
          lastUpdatedByUserAt: new Date(),
        })
      }
      return NextResponse.json({ personalDrive: serializeDoc(drive) }, { status: 201 })
    }

    if (opp.status === 'closed' || (opp.applicationDeadline && new Date(opp.applicationDeadline) < new Date())) {
      return NextResponse.json({ error: 'Applications for this placement drive are closed.' }, { status: 400 })
    }

    if (action === 'apply') {
      const studentProfile = await buildStudentEligibilityProfile(auth.userId)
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
        return NextResponse.json({ error: 'You do not meet the eligibility criteria for this opportunity.' }, { status: 403 })
      }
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

    let personalDrive = null
    if (nextStatus === 'applied') {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
      personalDrive = await PersonalPlacementDrive.findOneAndUpdate(
        { userId: auth.userId, sourceOpportunityId: opp._id },
        {
          $set: {
            companyName: opp.companyName,
            roleTitle: opp.title,
            jobDescription: opp.description?.slice(0, 6000),
            applicationLink: opp.applicationUrl,
            applicationDeadline: opp.applicationDeadline ? new Date(opp.applicationDeadline).toISOString().slice(0, 10) : undefined,
            driveDate: opp.driveDate ? new Date(opp.driveDate).toISOString().slice(0, 10) : undefined,
            salaryOrStipend: opp.ctcDisplay,
            eligibilityCriteria: opp.otherEligibilityConditions,
            status: 'applied',
            followUpNextMorningDate: tomorrow,
            followUpStopped: false,
            lastUpdatedByUserAt: new Date(),
          },
          $setOnInsert: {
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            sourceOpportunityId: opp._id,
          },
        },
        { upsert: true, new: true },
      )
    }

    return NextResponse.json({
      application: serializeDoc(app),
      personalDrive: personalDrive ? serializeDoc(personalDrive) : null,
    }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
