import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { serializeDoc, syncAcademicCalendarEvent } from '@/lib/academic/server'
import { notifyPlacementUsers } from '@/lib/academic/placement-server'
import AcademicProfile from '@/models/AcademicProfile'
import PlacementApplication, { type PlacementApplicationStatus } from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

const ADMIN_UPDATABLE_STATUSES: PlacementApplicationStatus[] = [
  'applied',
  'shortlisted',
  'assessment_scheduled',
  'interview_scheduled',
  'selected',
  'rejected',
]

export async function GET(req: NextRequest) {
  try {
    await requirePlacementAdmin({ skipActivityUpdate: true })
    const opportunityId = req.nextUrl.searchParams.get('opportunityId')
    if (opportunityId && !isValidObjectId(opportunityId)) {
      return NextResponse.json({ error: 'Invalid opportunityId' }, { status: 400 })
    }

    await connectDB()
    const filter: Record<string, unknown> = { status: { $ne: 'not_applied' } }
    if (opportunityId) filter.opportunityId = opportunityId

    const apps = await PlacementApplication.find(filter).sort({ updatedAt: -1 }).limit(300).lean()
    const userIds = Array.from(new Set(apps.map((a) => a.userId)))
    const oppIds = Array.from(new Set(apps.map((a) => a.opportunityId)))

    // Expose ONLY authorized placement-relevant academic fields (never private expenses/vault/notes)
    const [profiles, opps] = await Promise.all([
      AcademicProfile.find({ userId: { $in: userIds } })
        .select('userId fullName enrollmentNumber degree department branch expectedGraduationYear universityName')
        .lean(),
      PlacementOpportunity.find({ _id: { $in: oppIds } }).select('title companyName').lean(),
    ])

    const profileMap = new Map(profiles.map((p) => [String(p.userId), p]))
    const oppMap = new Map(opps.map((o) => [String(o._id), o]))

    return NextResponse.json({
      applications: apps.map((a) => {
        const prof = profileMap.get(String(a.userId))
        const opp = oppMap.get(String(a.opportunityId))
        return {
          ...serializeDoc(a),
          student: prof
            ? {
                fullName: prof.fullName,
                enrollmentNumber: prof.enrollmentNumber,
                degree: prof.degree,
                branch: prof.branch || prof.department,
                expectedGraduationYear: prof.expectedGraduationYear,
                universityName: prof.universityName,
              }
            : null,
          opportunity: opp ? { title: opp.title, companyName: opp.companyName } : null,
        }
      }),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requirePlacementAdmin()
    const body = await req.json()
    const applicationId = String(body?.applicationId ?? '')
    const nextStatus = String(body?.status ?? '') as PlacementApplicationStatus
    if (!isValidObjectId(applicationId)) {
      return NextResponse.json({ error: 'Invalid applicationId' }, { status: 400 })
    }
    if (!ADMIN_UPDATABLE_STATUSES.includes(nextStatus)) {
      return NextResponse.json({ error: 'Invalid recruitment status' }, { status: 400 })
    }

    await connectDB()
    const app = await PlacementApplication.findById(applicationId)
    if (!app) return NextResponse.json({ error: 'Application not found' }, { status: 404 })

    const opp = await PlacementOpportunity.findById(app.opportunityId)
    if (!opp) return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 })

    app.status = nextStatus
    if (body?.adminRemarks !== undefined) app.adminRemarks = String(body.adminRemarks).trim().slice(0, 1000)
    if (body?.scheduledAssessmentAt) app.scheduledAssessmentAt = new Date(body.scheduledAssessmentAt)
    if (body?.scheduledInterviewAt) app.scheduledInterviewAt = new Date(body.scheduledInterviewAt)

    const scheduledDateIso =
      nextStatus === 'interview_scheduled' && app.scheduledInterviewAt
        ? app.scheduledInterviewAt.toISOString().slice(0, 10)
        : nextStatus === 'assessment_scheduled' && app.scheduledAssessmentAt
          ? app.scheduledAssessmentAt.toISOString().slice(0, 10)
          : null

    if (scheduledDateIso) {
      app.linkedCalendarEventId = await syncAcademicCalendarEvent({
        userId: String(app.userId),
        lifeFlowId: app.lifeFlowId,
        title: `${nextStatus === 'interview_scheduled' ? 'Interview' : 'Assessment'}: ${opp.companyName} — ${opp.title}`,
        description: app.adminRemarks || opp.location,
        category: 'appointment',
        date: scheduledDateIso,
        startTime: '10:00',
      })
    }

    app.history.push({
      status: nextStatus,
      note: body?.note ? String(body.note).slice(0, 500) : `Updated by Placement Admin (${admin.name})`,
      changedByRole: 'placement_admin',
      changedById: admin.adminId,
      at: new Date(),
    })
    await app.save()

    await notifyPlacementUsers({
      opportunity: opp,
      title: `${opp.companyName}: Application ${nextStatus.replace(/_/g, ' ')}`,
      message: `Your application for ${opp.title} is now "${nextStatus.replace(/_/g, ' ')}".${app.adminRemarks ? ` Note: ${app.adminRemarks}` : ''}`,
      targetUserIds: [String(app.userId)],
    })

    await writeAuditLog({
      actor: admin,
      action: 'announcement_updated',
      target: { type: 'placement_application', id: applicationId },
      metadata: { module: 'placement_application', status: nextStatus, opportunityId: String(opp._id) },
      result: 'success',
    })

    return NextResponse.json({ application: serializeDoc(app) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
