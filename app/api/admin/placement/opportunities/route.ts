import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import {
  notifyPlacementRemovalOutbox,
  notifyPlacementUsers,
  syncPlacementOpportunityLifecycle,
} from '@/lib/academic/placement-server'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity, { type PlacementOpportunityStatus } from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

function parseLinesOrArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean)
  if (typeof raw === 'string') return raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  return []
}

function parseCsvOrArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean)
  if (typeof raw === 'string') return raw.split(',').map((x) => x.trim()).filter(Boolean)
  return []
}

function parseYearArray(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw.map(Number).filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100)
  if (typeof raw === 'string') {
    return raw.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 2000 && n <= 2100)
  }
  return []
}

export async function GET(req: NextRequest) {
  try {
    await requirePlacementAdmin({ skipActivityUpdate: true })
    await connectDB()
    await syncPlacementOpportunityLifecycle()

    const status = req.nextUrl.searchParams.get('status')
    const filter: Record<string, unknown> = { status: { $ne: 'deleted' } }
    if (status && ['draft', 'scheduled', 'published', 'closed', 'archived'].includes(status)) {
      filter.status = status
    }

    const opportunities = await PlacementOpportunity.find(filter).sort({ updatedAt: -1 }).lean()
    const oppIds = opportunities.map((o) => o._id)
    const appCounts = await PlacementApplication.aggregate([
      { $match: { opportunityId: { $in: oppIds }, status: { $ne: 'not_applied' } } },
      { $group: { _id: '$opportunityId', count: { $sum: 1 } } },
    ])
    const countMap = new Map(appCounts.map((r) => [String(r._id), r.count as number]))

    return NextResponse.json({
      opportunities: opportunities.map((o) => ({
        ...serializeDoc(o),
        applicationCount: countMap.get(String(o._id)) ?? 0,
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requirePermission('placement', 'create')
    const body = await req.json()
    const { validateOptionalWebsiteUrl, validatePublicApplicationUrl } = await import('@/lib/academic/placement-url')

    await connectDB()

    if (body?.action === 'duplicate' && body?.sourceId && isValidObjectId(body.sourceId)) {
      const src = await PlacementOpportunity.findById(body.sourceId).lean()
      if (!src) {
        return NextResponse.json({ error: 'Source placement opportunity not found.' }, { status: 404 })
      }
      const { _id: _omitId, createdAt: _omitCreated, updatedAt: _omitUpdated, ...rest } = src as unknown as Record<string, unknown>
      const duplicated = await PlacementOpportunity.create({
        ...rest,
        title: `${src.title} (Copy)`.slice(0, 180),
        status: 'draft',
        publishedAt: null,
        viewCount: 0,
        applyClickCount: 0,
        announcements: [],
        createdByAdminId: admin.adminId,
        updatedByAdminId: admin.adminId,
      })
      await writeAuditLog({
        actor: admin,
        action: 'placement_created',
        module: 'placement',
        target: { type: 'placement_opportunity', id: String(duplicated._id) },
        metadata: { module: 'placement_opportunity', duplicatedFrom: String(src._id), title: duplicated.title },
        result: 'success',
      })
      return NextResponse.json({ opportunity: serializeDoc(duplicated) }, { status: 201 })
    }

    const companyName = String(body?.companyName ?? '').trim()
    const title = String(body?.title ?? '').trim()
    const description = String(body?.description ?? '').trim()
    if (!companyName || !title || !description) {
      return NextResponse.json({ error: 'Company name, job title, and job description are required.' }, { status: 400 })
    }

    const applicationMethod: 'external' | 'internal' | 'email' = ['external', 'internal', 'email'].includes(body?.applicationMethod)
      ? body.applicationMethod
      : body?.applicationUrl
        ? 'external'
        : 'internal'

    let validatedAppUrl: string | undefined
    if (applicationMethod === 'external' || (body?.applicationUrl && String(body.applicationUrl).trim())) {
      const urlCheck = validatePublicApplicationUrl(body?.applicationUrl)
      if (!urlCheck.ok) {
        return NextResponse.json({ error: urlCheck.error }, { status: 400 })
      }
      validatedAppUrl = urlCheck.url
    }

    const websiteCheck = validateOptionalWebsiteUrl(body?.companyWebsite)
    if (!websiteCheck.ok) {
      return NextResponse.json({ error: websiteCheck.error }, { status: 400 })
    }

    const applicationEmail = body?.applicationEmail ? String(body.applicationEmail).trim() : undefined
    if (applicationMethod === 'email' && (!applicationEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicationEmail))) {
      return NextResponse.json({ error: 'Please provide a valid application email address.' }, { status: 400 })
    }

    const status = (['draft', 'scheduled', 'published', 'closed'].includes(body?.status)
      ? body.status
      : 'draft') as PlacementOpportunityStatus

    const created = await PlacementOpportunity.create({
      companyId: body?.companyId && isValidObjectId(body.companyId) ? body.companyId : null,
      companyName: companyName.slice(0, 160),
      companyLogoUrl: body?.companyLogoUrl ? String(body.companyLogoUrl).trim() : undefined,
      companyWebsite: websiteCheck.url || undefined,
      companyDescription: body?.companyDescription ? String(body.companyDescription).trim().slice(0, 2000) : undefined,
      industry: body?.industry ? String(body.industry).trim().slice(0, 120) : undefined,
      openingsCount: body?.openingsCount !== undefined && body.openingsCount !== '' ? Math.max(1, Number(body.openingsCount)) : null,
      title: title.slice(0, 180),
      description: description.slice(0, 8000),
      responsibilities: parseLinesOrArray(body?.responsibilities),
      additionalInstructions: body?.additionalInstructions ? String(body.additionalInstructions).trim().slice(0, 4000) : undefined,
      roleCategory: body?.roleCategory ? String(body.roleCategory).trim() : 'Software Engineering',
      location: body?.location ? String(body.location).trim() : 'India',
      workMode: ['onsite', 'hybrid', 'remote'].includes(body?.workMode) ? body.workMode : 'onsite',
      employmentType: ['full_time', 'internship', 'intern_to_fte', 'part_time', 'contract'].includes(body?.employmentType)
        ? body.employmentType
        : 'full_time',
      ctcDisplay: body?.ctcDisplay ? String(body.ctcDisplay).trim() : undefined,
      ctcMinLpa: body?.ctcMinLpa !== undefined && body.ctcMinLpa !== '' ? Number(body.ctcMinLpa) : null,
      ctcMaxLpa: body?.ctcMaxLpa !== undefined && body.ctcMaxLpa !== '' ? Number(body.ctcMaxLpa) : null,
      minCgpa: body?.minCgpa !== undefined && body.minCgpa !== '' ? Number(body.minCgpa) : null,
      maxCgpa: body?.maxCgpa !== undefined && body.maxCgpa !== '' ? Number(body.maxCgpa) : null,
      eligibleDegrees: parseCsvOrArray(body?.eligibleDegrees),
      eligibleBranches: parseCsvOrArray(body?.eligibleBranches),
      eligibleGraduationYears: parseYearArray(body?.eligibleGraduationYears),
      requiredSkills: parseCsvOrArray(body?.requiredSkills),
      maxActiveBacklogs: body?.maxActiveBacklogs !== undefined && body.maxActiveBacklogs !== '' ? Number(body.maxActiveBacklogs) : null,
      otherEligibilityConditions: body?.otherEligibilityConditions ? String(body.otherEligibilityConditions).trim() : undefined,
      selectionProcess: parseCsvOrArray(body?.selectionProcess),
      applicationOpenAt: body?.applicationOpenAt ? new Date(body.applicationOpenAt) : null,
      applicationDeadline: body?.applicationDeadline ? new Date(body.applicationDeadline) : null,
      driveDate: body?.driveDate ? new Date(body.driveDate) : null,
      applicationMethod,
      applicationUrl: validatedAppUrl,
      applicationEmail,
      internalApplyEnabled: applicationMethod === 'internal',
      contactInfo: body?.contactInfo ? String(body.contactInfo).trim() : undefined,
      supportingDocuments: Array.isArray(body?.supportingDocuments) ? body.supportingDocuments : [],
      status,
      publishedAt: status === 'published' ? new Date() : null,
      createdByAdminId: admin.adminId,
    })

    let notifiedCount = 0
    if (status === 'published') {
      notifiedCount = await notifyPlacementUsers({
        opportunity: created,
        title: `New Placement Drive: ${created.companyName}`,
        message: `${created.title} (${created.ctcDisplay || created.employmentType}) is now open for applications.`,
        onlyEligible: true,
      })
    }

    await writeAuditLog({
      actor: admin,
      action: status === 'published' ? 'placement_published' : 'placement_created',
      module: 'placement',
      target: { type: 'placement_opportunity', id: String(created._id) },
      metadata: { module: 'placement_opportunity', status, title: created.title, companyName: created.companyName, notifiedCount },
      result: 'success',
    })

    return NextResponse.json({ opportunity: serializeDoc(created), notifiedCount }, { status: 201 })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json()
    const targetAction =
      body?.status === 'published'
        ? 'publish'
        : body?.status === 'archived' || body?.action === 'archive' || body?.action === 'unarchive'
          ? 'archive'
          : 'edit'
    const admin = await requirePermission('placement', targetAction)
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid opportunity ID' }, { status: 400 })

    await connectDB()
    const opp = await PlacementOpportunity.findById(id)
    if (!opp || opp.status === 'deleted') {
      return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 })
    }

    const prevStatus = opp.status
    const prevDeadline = opp.applicationDeadline ? opp.applicationDeadline.toISOString() : null

    if (body?.action === 'unarchive') {
      if (opp.status !== 'archived') {
        return NextResponse.json({ error: 'Only archived placements can be unarchived.' }, { status: 400 })
      }
      const prev = opp.previousStatus
      const isExpired =
        Boolean(opp.applicationDeadline) && new Date(opp.applicationDeadline!).getTime() < Date.now()
      let restoredStatus: 'draft' | 'scheduled' | 'published' | 'closed' = 'draft'
      if (prev === 'closed' || (prev === 'published' && isExpired)) {
        restoredStatus = 'closed'
      } else if (prev === 'published' || prev === 'scheduled' || prev === 'draft') {
        restoredStatus = prev
      }
      opp.status = restoredStatus
      opp.previousStatus = null
      opp.archivedAt = null
      opp.archivedByAdminId = undefined
      opp.updatedByAdminId = admin.adminId
      await opp.save()

      await writeAuditLog({
        actor: admin,
        action: 'placement_unarchived',
        module: 'placement',
        target: { type: 'placement_opportunity', id },
        metadata: {
          module: 'placement_opportunity',
          restoredStatus,
          prevStatus,
          expiredClosed: prev === 'published' && isExpired,
        },
        result: 'success',
      })
      return NextResponse.json({ opportunity: serializeDoc(opp), restoredStatus })
    }

    if (body?.announcement?.title && body?.announcement?.message) {
      opp.announcements.push({
        id: `ann_${Date.now()}`,
        title: String(body.announcement.title).trim().slice(0, 160),
        message: String(body.announcement.message).trim().slice(0, 1500),
        createdAt: new Date(),
        createdBy: admin.name,
      })
      await opp.save()
      const apps = await PlacementApplication.find({ opportunityId: opp._id, status: { $nin: ['not_applied', 'withdrawn'] } })
        .select('userId')
        .lean()
      await notifyPlacementUsers({
        opportunity: opp,
        title: `${opp.companyName}: ${String(body.announcement.title).slice(0, 60)}`,
        message: String(body.announcement.message).slice(0, 400),
        targetUserIds: apps.map((a) => String(a.userId)),
      })
      await writeAuditLog({
        actor: admin,
        action: 'announcement_updated',
        target: { type: 'placement_announcement', id },
        metadata: { module: 'placement_announcement', title: body.announcement.title },
        result: 'success',
      })
      return NextResponse.json({ opportunity: serializeDoc(opp) })
    }

    const { validateOptionalWebsiteUrl, validatePublicApplicationUrl } = await import('@/lib/academic/placement-url')

    const strFields = [
      'companyName',
      'companyLogoUrl',
      'companyDescription',
      'industry',
      'title',
      'description',
      'additionalInstructions',
      'roleCategory',
      'location',
      'ctcDisplay',
      'otherEligibilityConditions',
      'applicationEmail',
      'contactInfo',
    ] as const
    for (const f of strFields) {
      if (body?.[f] !== undefined) {
        ;(opp as unknown as Record<string, unknown>)[f] = String(body[f]).trim() || undefined
      }
    }
    if (body?.companyWebsite !== undefined) {
      const websiteCheck = validateOptionalWebsiteUrl(body.companyWebsite)
      if (!websiteCheck.ok) {
        return NextResponse.json({ error: websiteCheck.error }, { status: 400 })
      }
      opp.companyWebsite = websiteCheck.url || undefined
    }
    if (body?.applicationMethod && ['external', 'internal', 'email'].includes(body.applicationMethod)) {
      opp.applicationMethod = body.applicationMethod
      opp.internalApplyEnabled = body.applicationMethod === 'internal'
    }
    if (body?.applicationUrl !== undefined || opp.applicationMethod === 'external') {
      const rawUrl = body?.applicationUrl !== undefined ? body.applicationUrl : opp.applicationUrl
      if (opp.applicationMethod === 'external' || (rawUrl && String(rawUrl).trim())) {
        const urlCheck = validatePublicApplicationUrl(rawUrl)
        if (!urlCheck.ok) {
          return NextResponse.json({ error: urlCheck.error }, { status: 400 })
        }
        opp.applicationUrl = urlCheck.url
      } else {
        opp.applicationUrl = undefined
      }
    }
    if (body?.openingsCount !== undefined) {
      opp.openingsCount = body.openingsCount === '' || body.openingsCount === null ? null : Math.max(1, Number(body.openingsCount))
    }
    if (Array.isArray(body?.supportingDocuments)) {
      opp.supportingDocuments = body.supportingDocuments
    }
    if (body?.workMode && ['onsite', 'hybrid', 'remote'].includes(body.workMode)) opp.workMode = body.workMode
    if (body?.employmentType) opp.employmentType = body.employmentType
    if (body?.minCgpa !== undefined) opp.minCgpa = body.minCgpa === '' || body.minCgpa === null ? null : Number(body.minCgpa)
    if (body?.maxCgpa !== undefined) opp.maxCgpa = body.maxCgpa === '' || body.maxCgpa === null ? null : Number(body.maxCgpa)
    if (body?.maxActiveBacklogs !== undefined) opp.maxActiveBacklogs = body.maxActiveBacklogs === '' || body.maxActiveBacklogs === null ? null : Number(body.maxActiveBacklogs)
    if (body?.eligibleDegrees !== undefined) opp.eligibleDegrees = parseCsvOrArray(body.eligibleDegrees)
    if (body?.eligibleBranches !== undefined) opp.eligibleBranches = parseCsvOrArray(body.eligibleBranches)
    if (body?.eligibleGraduationYears !== undefined) opp.eligibleGraduationYears = parseYearArray(body.eligibleGraduationYears)
    if (body?.responsibilities !== undefined) opp.responsibilities = parseLinesOrArray(body.responsibilities)
    if (body?.requiredSkills !== undefined) opp.requiredSkills = parseCsvOrArray(body.requiredSkills)
    if (body?.selectionProcess !== undefined) opp.selectionProcess = parseCsvOrArray(body.selectionProcess)
    if (body?.applicationOpenAt !== undefined) opp.applicationOpenAt = body.applicationOpenAt ? new Date(body.applicationOpenAt) : null
    if (body?.applicationDeadline !== undefined) opp.applicationDeadline = body.applicationDeadline ? new Date(body.applicationDeadline) : null
    if (body?.driveDate !== undefined) opp.driveDate = body.driveDate ? new Date(body.driveDate) : null
    if (body?.action === 'archive' || body?.status === 'archived') {
      if (opp.status !== 'archived') {
        if (['draft', 'scheduled', 'published', 'closed'].includes(opp.status)) {
          opp.previousStatus = opp.status as 'draft' | 'scheduled' | 'published' | 'closed'
        }
        opp.status = 'archived'
        opp.archivedAt = new Date()
        opp.archivedByAdminId = admin.adminId
      }
    } else if (body?.status && ['draft', 'scheduled', 'published', 'closed'].includes(body.status)) {
      opp.status = body.status
      if (body.status === 'published' && !opp.publishedAt) opp.publishedAt = new Date()
      if (body.status === 'draft') opp.publishedAt = null
    }
    opp.updatedByAdminId = admin.adminId
    await opp.save()

    if (prevStatus !== 'published' && opp.status === 'published') {
      await notifyPlacementUsers({
        opportunity: opp,
        title: `New Placement Drive: ${opp.companyName}`,
        message: `${opp.title} is now open for applications.`,
        onlyEligible: true,
        eventKey: 'published',
      })
    } else if (prevStatus === 'published' && opp.status === 'closed') {
      await notifyPlacementUsers({
        opportunity: opp,
        title: `Applications Closed: ${opp.companyName}`,
        message: `Applications for ${opp.title} are now closed.`,
        onlyEligible: true,
        eventKey: 'closed',
      })
    } else if (
      opp.status === 'published' &&
      prevDeadline !== (opp.applicationDeadline ? opp.applicationDeadline.toISOString() : null) &&
      opp.applicationDeadline
    ) {
      await notifyPlacementUsers({
        opportunity: opp,
        title: `Deadline Updated: ${opp.companyName}`,
        message: `Application deadline for ${opp.title} updated to ${opp.applicationDeadline.toISOString().slice(0, 10)}.`,
        onlyEligible: true,
        eventKey: `deadline_${opp.applicationDeadline.toISOString().slice(0, 10)}`,
      })
    }

    const patchAuditAction =
      prevStatus !== 'published' && opp.status === 'published'
        ? 'placement_published'
        : prevStatus !== 'closed' && opp.status === 'closed'
          ? 'placement_closed'
          : prevStatus !== 'archived' && opp.status === 'archived'
            ? 'placement_archived'
            : 'placement_edited'

    await writeAuditLog({
      actor: admin,
      action: patchAuditAction,
      module: 'placement',
      target: { type: 'placement_opportunity', id },
      metadata: { module: 'placement_opportunity', status: opp.status, prevStatus },
      result: 'success',
    })

    return NextResponse.json({ opportunity: serializeDoc(opp) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requirePermission('placement', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !isValidObjectId(id)) return NextResponse.json({ error: 'Invalid opportunity ID' }, { status: 400 })

    let bodyReason: string | undefined
    try {
      const parsedBody = await req.json()
      if (typeof parsedBody?.reason === 'string') {
        bodyReason = parsedBody.reason.trim().slice(0, 500) || undefined
      }
    } catch {
      // DELETE may be called without a JSON body; query param reason is also supported
    }
    const reason =
      bodyReason || req.nextUrl.searchParams.get('reason')?.trim().slice(0, 500) || undefined

    await connectDB()
    const opp = await PlacementOpportunity.findById(id)
    if (!opp || opp.status === 'deleted') {
      return NextResponse.json({ error: 'Opportunity not found or already deleted' }, { status: 404 })
    }

    // 1. Capture all affected applicants BEFORE changing placement state
    const affectedApps = await PlacementApplication.find({
      opportunityId: id,
      status: { $ne: 'not_applied' },
    })
      .select('userId')
      .lean()
    const recipientUserIds = Array.from(new Set(affectedApps.map((a) => String(a.userId))))

    // 2. Soft-delete placement atomically so repeated/concurrent deletes are blocked and history/analytics remain intact
    const now = new Date()
    const updated = await PlacementOpportunity.findOneAndUpdate(
      { _id: id, status: { $ne: 'deleted' } },
      {
        $set: {
          status: 'deleted',
          deletedAt: now,
          deletedByAdminId: admin.adminId,
          deletionReason: reason,
          updatedByAdminId: admin.adminId,
        },
      },
      { returnDocument: 'after' },
    )
    if (!updated) {
      return NextResponse.json({ error: 'Placement already deleted' }, { status: 409 })
    }

    // 3. Dispatch outbox notifications (Push/In-app + individual verified Email) safely
    let notificationSummary = {
      totalRecipients: recipientUserIds.length,
      inAppSent: 0,
      pushSent: 0,
      emailSentToSmtp: 0,
      emailSkipped: 0,
      emailFailed: 0,
      alreadyProcessed: 0,
    }
    let notificationWarning: string | undefined
    try {
      notificationSummary = await notifyPlacementRemovalOutbox({
        opportunity: opp,
        recipientUserIds,
        reason,
      })
      if (notificationSummary.emailFailed > 0) {
        notificationWarning = `Email notification failed for ${notificationSummary.emailFailed} student(s) and is queued for retry.`
      }
    } catch (notifyErr) {
      console.error('[placement/delete] Notification dispatch warning:', notifyErr instanceof Error ? notifyErr.message : String(notifyErr))
      notificationWarning = 'Placement deletion completed, but some notifications are pending.'
    }

    await writeAuditLog({
      actor: admin,
      action: 'placement_deleted',
      module: 'placement',
      target: { type: 'placement_opportunity', id },
      metadata: {
        module: 'placement_opportunity',
        title: opp.title,
        companyName: opp.companyName,
        reason: reason || null,
        affectedApplicants: recipientUserIds.length,
        notificationSummary,
        notificationWarning: notificationWarning || null,
      },
      result: 'success',
    })

    return NextResponse.json({
      deleted: true,
      affectedApplicants: recipientUserIds.length,
      notificationSummary,
      ...(notificationWarning ? { notificationWarning } : {}),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
