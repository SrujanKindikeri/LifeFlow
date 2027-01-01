import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireRole, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import EmailCampaign from '@/models/EmailCampaign'
import EmailCampaignRecipient from '@/models/EmailCampaignRecipient'
import {
  CAMPAIGN_TEMPLATES,
  cancelEmailCampaign,
  generateCampaignWithAi,
  getAllCampaignDirectoryUsers,
  getCampaignAudienceStats,
  getCampaignDashboardStats,
  launchEmailCampaign,
  NEW_YEAR_2027_CAMPAIGN_KEY,
  NEW_YEAR_2027_DESCRIPTION,
  NEW_YEAR_2027_NAME,
  NEW_YEAR_2027_SUBJECT,
  NEW_YEAR_2027_TEMPLATE,
  pauseEmailCampaign,
  processEmailCampaignBatch,
  renderCampaignEmail,
  resumeEmailCampaign,
  retryFailedCampaignRecipients,
  saveDraftCampaign,
  scheduleEmailCampaign,
  sendAdminTestEmail,
} from '@/lib/notifications/emailCampaignService'
import { sendEmailPreferenceInvitations } from '@/lib/notifications/emailPreferenceService'

export const dynamic = 'force-dynamic'

const recipientSelectionSchema = z
  .object({
    mode: z.enum(['all', 'selected', 'filtered']),
    selectedUserIds: z.array(z.string()).max(5000).optional(),
    accountStatus: z.string().max(32).optional(),
    registeredFrom: z.string().max(40).optional(),
    registeredTo: z.string().max(40).optional(),
    search: z.string().max(120).optional(),
  })
  .optional()

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ai_generate'),
    prompt: z.string().trim().min(3).max(800),
    occasion: z.string().trim().max(100).optional(),
  }),
  z.object({
    action: z.literal('save_draft'),
    campaignId: z.string().optional(),
    name: z.string().trim().min(2).max(120),
    occasion: z.string().trim().max(100).optional(),
    campaignCategory: z.enum(['promotional', 'service_announcement']).optional(),
    description: z.string().trim().max(400).optional(),
    subject: z.string().trim().min(2).max(200),
    senderName: z.string().trim().max(100).optional(),
    senderEmail: z.string().trim().email().or(z.literal('')).optional(),
    previewText: z.string().trim().max(250).optional(),
    logoUrl: z.string().trim().max(400).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000),
    htmlBody: z.string().max(20000).optional(),
    recipientSelection: recipientSelectionSchema,
  }),
  z.object({
    action: z.literal('schedule'),
    campaignId: z.string().optional(),
    name: z.string().trim().min(2).max(120),
    occasion: z.string().trim().max(100).optional(),
    campaignCategory: z.enum(['promotional', 'service_announcement']).optional(),
    description: z.string().trim().max(400).optional(),
    subject: z.string().trim().min(2).max(200),
    senderName: z.string().trim().max(100).optional(),
    senderEmail: z.string().trim().email().or(z.literal('')).optional(),
    previewText: z.string().trim().max(250).optional(),
    logoUrl: z.string().trim().max(400).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000),
    htmlBody: z.string().max(20000).optional(),
    recipientSelection: recipientSelectionSchema,
    scheduledFor: z.string().min(1),
  }),
  z.object({
    action: z.literal('preview'),
    subject: z.string().trim().max(200).optional(),
    previewText: z.string().trim().max(250).optional(),
    logoUrl: z.string().trim().max(400).optional(),
    bodyTemplate: z.string().trim().max(8000).optional(),
    htmlBody: z.string().max(20000).optional(),
    sampleName: z.string().trim().max(80).optional(),
    sampleEmail: z.string().trim().max(120).optional(),
    sampleRegistrationDate: z.string().trim().max(40).optional(),
  }),
  z.object({
    action: z.literal('launch'),
    confirmed: z.literal(true),
    campaignId: z.string().optional(),
    name: z.string().trim().min(2).max(120).optional(),
    occasion: z.string().trim().max(100).optional(),
    campaignCategory: z.enum(['promotional', 'service_announcement']).optional(),
    description: z.string().trim().max(400).optional(),
    subject: z.string().trim().min(2).max(200).optional(),
    senderName: z.string().trim().max(100).optional(),
    senderEmail: z.string().trim().email().or(z.literal('')).optional(),
    previewText: z.string().trim().max(250).optional(),
    logoUrl: z.string().trim().max(400).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000).optional(),
    htmlBody: z.string().max(20000).optional(),
    recipientSelection: recipientSelectionSchema,
  }),
  z.object({
    action: z.literal('send_test'),
    testEmails: z.array(z.string().trim().email()).max(20).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    subject: z.string().trim().min(2).max(200).optional(),
    previewText: z.string().trim().max(250).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000).optional(),
    htmlBody: z.string().max(20000).optional(),
  }),
  z.object({
    action: z.literal('cancel'),
    campaignId: z.string().min(1),
  }),
  z.object({
    action: z.literal('pause'),
    campaignId: z.string().min(1),
  }),
  z.object({
    action: z.literal('resume'),
    campaignId: z.string().min(1),
  }),
  z.object({
    action: z.literal('send_preference_invitations'),
    confirmed: z.literal(true),
    userIds: z.array(z.string().min(1)).min(1).max(100),
    customMessage: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('retry_failed'),
    campaignId: z.string().min(1),
  }),
  z.object({
    action: z.literal('process_batch'),
    campaignId: z.string().optional(),
  }),
])

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireRole('super_admin', { skipActivityUpdate: true })
    await connectDB()

    const view = req.nextUrl.searchParams.get('view')?.trim() ?? ''
    if (view === 'recipients_preview') {
      const search = req.nextUrl.searchParams.get('search')?.trim() ?? ''
      const accountStatus = req.nextUrl.searchParams.get('accountStatus')?.trim() || 'all'
      const emailVerified = req.nextUrl.searchParams.get('emailVerified')?.trim() || 'all'
      const emailNotifications = req.nextUrl.searchParams.get('emailNotifications')?.trim() || 'all'
      const eligibility = req.nextUrl.searchParams.get('eligibility')?.trim() || 'all'
      const registeredFrom = req.nextUrl.searchParams.get('registeredFrom')?.trim() || ''
      const registeredTo = req.nextUrl.searchParams.get('registeredTo')?.trim() || ''
      const campaignCategory =
        req.nextUrl.searchParams.get('campaignCategory') === 'service_announcement'
          ? 'service_announcement'
          : 'promotional'
      const dirPage = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? '1') || 1)
      const dirLimit = Math.max(1, Math.min(100, Number(req.nextUrl.searchParams.get('limit') ?? '25') || 25))

      const directory = await getAllCampaignDirectoryUsers({
        search,
        accountStatus,
        emailVerified,
        emailNotifications,
        eligibility,
        registeredFrom,
        registeredTo,
        campaignCategory,
        page: dirPage,
        limit: dirLimit,
      })

      return NextResponse.json(directory)
    }

    const campaignIdParam = req.nextUrl.searchParams.get('campaignId')?.trim() ?? ''
    const statusFilter = req.nextUrl.searchParams.get('status')?.trim() ?? 'all'
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? '1') || 1)
    const limit = 25

    const [audience, dashboardStats, campaigns] = await Promise.all([
      getCampaignAudienceStats(),
      getCampaignDashboardStats(),
      EmailCampaign.find().sort({ createdAt: -1 }).limit(20).lean(),
    ])

    const activeCampaign =
      (campaignIdParam && mongoose.Types.ObjectId.isValid(campaignIdParam)
        ? campaigns.find((c) => String(c._id) === campaignIdParam)
        : undefined) ??
      campaigns.find((c) => c.campaignKey === NEW_YEAR_2027_CAMPAIGN_KEY) ??
      campaigns[0] ??
      null

    let recipients: Array<Record<string, unknown>> = []
    let recipientTotal = 0

    if (activeCampaign) {
      const filter: Record<string, unknown> = { campaignId: activeCampaign._id }
      if (['pending', 'sending', 'sent', 'failed', 'skipped'].includes(statusFilter)) {
        filter.status = statusFilter
      }
      const [rows, total] = await Promise.all([
        EmailCampaignRecipient.find(filter)
          .sort({ updatedAt: -1, createdAt: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select('userId name email status attempts maxAttempts lastError sentAt updatedAt')
          .lean(),
        EmailCampaignRecipient.countDocuments(filter),
      ])
      recipients = rows.map((r) => ({
        _id: String(r._id),
        userId: String(r.userId),
        name: r.name,
        email: r.email,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.maxAttempts,
        lastError: r.lastError ?? null,
        sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null,
        updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
      }))
      recipientTotal = total
    }

    const format = req.nextUrl.searchParams.get('format')?.trim() ?? ''
    if (format === 'csv' && activeCampaign) {
      const exportRows = await EmailCampaignRecipient.find({ campaignId: activeCampaign._id })
        .sort({ createdAt: 1 })
        .select('name email status attempts maxAttempts sentAt deliveredAt lastError')
        .lean()
      const csvEscape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
      const header = 'Name,Email,Status,Attempts,SentAt,DeliveredAt,LastError'
      const lines = exportRows.map((r) =>
        [
          csvEscape(r.name),
          csvEscape(r.email),
          csvEscape(r.status),
          csvEscape(`${r.attempts}/${r.maxAttempts}`),
          csvEscape(r.sentAt ? new Date(r.sentAt).toISOString() : ''),
          csvEscape(r.deliveredAt ? new Date(r.deliveredAt).toISOString() : ''),
          csvEscape(r.lastError ?? ''),
        ].join(','),
      )
      return new NextResponse([header, ...lines].join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="campaign-${String(activeCampaign._id)}.csv"`,
        },
      })
    }

    return NextResponse.json({
      adminEmail: admin.email,
      adminName: admin.name,
      templates: CAMPAIGN_TEMPLATES,
      template: {
        campaignKey: NEW_YEAR_2027_CAMPAIGN_KEY,
        name: NEW_YEAR_2027_NAME,
        description: NEW_YEAR_2027_DESCRIPTION,
        subject: NEW_YEAR_2027_SUBJECT,
        bodyTemplate: NEW_YEAR_2027_TEMPLATE,
      },
      audience,
      dashboardStats,
      campaigns: campaigns.map((c) => ({
        ...c,
        _id: String(c._id),
      })),
      activeCampaign: activeCampaign ? { ...activeCampaign, _id: String(activeCampaign._id) } : null,
      recipients,
      pagination: {
        page,
        limit,
        total: recipientTotal,
        totalPages: Math.max(1, Math.ceil(recipientTotal / limit)),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireRole('super_admin')
    const body = await req.json().catch(() => null)
    const parsed = actionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid campaign request payload', details: parsed.error.flatten() },
        { status: 400 },
      )
    }

    await connectDB()

    if (parsed.data.action === 'ai_generate') {
      const generated = await generateCampaignWithAi({
        prompt: parsed.data.prompt,
        occasion: parsed.data.occasion,
      })
      return NextResponse.json({ ok: true, generated })
    }

    if (parsed.data.action === 'preview') {
      const rendered = renderCampaignEmail({
        userName: parsed.data.sampleName || admin.name,
        userEmail: parsed.data.sampleEmail || admin.email,
        registrationDate: parsed.data.sampleRegistrationDate || 'Jan 1, 2027',
        subject: parsed.data.subject,
        previewText: parsed.data.previewText,
        logoUrl: parsed.data.logoUrl,
        bodyTemplate: parsed.data.bodyTemplate,
        htmlBody: parsed.data.htmlBody,
      })
      return NextResponse.json({ ok: true, preview: rendered })
    }

    if (parsed.data.action === 'save_draft') {
      const campaign = await saveDraftCampaign({
        campaignId: parsed.data.campaignId,
        adminId: admin.adminId,
        adminName: admin.name,
        name: parsed.data.name,
        occasion: parsed.data.occasion,
        campaignCategory: parsed.data.campaignCategory,
        description: parsed.data.description,
        subject: parsed.data.subject,
        senderName: parsed.data.senderName,
        senderEmail: parsed.data.senderEmail,
        previewText: parsed.data.previewText,
        logoUrl: parsed.data.logoUrl,
        bodyTemplate: parsed.data.bodyTemplate,
        htmlBody: parsed.data.htmlBody,
        recipientSelection: parsed.data.recipientSelection,
      })

      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: {
          campaignKey: campaign.campaignKey,
          status: campaign.status,
          draftSaved: true,
        },
      })

      return NextResponse.json({
        ok: true,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'schedule') {
      const scheduledDate = new Date(parsed.data.scheduledFor)
      if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now()) {
        return NextResponse.json(
          { error: 'Scheduled date/time must be in the future.' },
          { status: 400 },
        )
      }

      const campaign = await scheduleEmailCampaign({
        campaignId: parsed.data.campaignId,
        adminId: admin.adminId,
        adminName: admin.name,
        name: parsed.data.name,
        occasion: parsed.data.occasion,
        campaignCategory: parsed.data.campaignCategory,
        description: parsed.data.description,
        subject: parsed.data.subject,
        senderName: parsed.data.senderName,
        senderEmail: parsed.data.senderEmail,
        previewText: parsed.data.previewText,
        logoUrl: parsed.data.logoUrl,
        bodyTemplate: parsed.data.bodyTemplate,
        htmlBody: parsed.data.htmlBody,
        recipientSelection: parsed.data.recipientSelection,
        scheduledFor: scheduledDate,
      })

      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: {
          campaignKey: campaign.campaignKey,
          scheduledFor: scheduledDate.toISOString(),
          totalRecipients: campaign.totalRecipients,
        },
      })

      return NextResponse.json({
        ok: true,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'cancel') {
      const campaign = await cancelEmailCampaign(parsed.data.campaignId)
      if (!campaign) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
      }

      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: { cancelled: true, campaignKey: campaign.campaignKey },
      })

      return NextResponse.json({
        ok: true,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'pause') {
      const campaign = await pauseEmailCampaign(parsed.data.campaignId)
      if (!campaign) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
      }
      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: { paused: true, campaignKey: campaign.campaignKey },
      })
      return NextResponse.json({
        ok: true,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'resume') {
      const campaign = await resumeEmailCampaign(parsed.data.campaignId)
      if (!campaign) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
      }
      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: { resumed: true, campaignKey: campaign.campaignKey },
      })
      void processEmailCampaignBatch({ campaignId: String(campaign._id), batchSize: 15 }).catch(() => undefined)
      return NextResponse.json({
        ok: true,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'send_preference_invitations') {
      const rl = checkRateLimit({
        key: `email-pref-invite:${admin.adminId}`,
        limit: 10,
        windowMs: 60_000,
      })
      if (!rl.allowed) {
        return NextResponse.json(
          { error: 'Too many invitation requests. Please wait a minute and try again.' },
          { status: 429 },
        )
      }

      const inviteResult = await sendEmailPreferenceInvitations({
        userIds: parsed.data.userIds,
        customMessage: parsed.data.customMessage,
      })

      await writeAuditLog({
        actor: admin,
        action: 'admin_email_preference_invitation_sent',
        module: 'notifications',
        target: { type: 'UserBatch', id: `${inviteResult.requested}_users` },
        result: inviteResult.failed > 0 && inviteResult.sent === 0 ? 'failure' : 'success',
        metadata: {
          requested: inviteResult.requested,
          sent: inviteResult.sent,
          skipped: inviteResult.skipped,
          failed: inviteResult.failed,
          userIds: parsed.data.userIds,
        },
      })

      return NextResponse.json({ ok: true, ...inviteResult })
    }

    if (parsed.data.action === 'launch') {
      const rl = checkRateLimit({
        key: `email-campaign-launch:${admin.adminId}`,
        limit: 5,
        windowMs: 60_000,
      })
      if (!rl.allowed) {
        return NextResponse.json(
          { error: 'Too many campaign launch requests. Please wait a minute and try again.' },
          { status: 429 },
        )
      }

      const { campaign, alreadyLaunched, newlyQueued } = await launchEmailCampaign({
        adminId: admin.adminId,
        adminName: admin.name,
        campaignId: parsed.data.campaignId,
        campaignKey:
          parsed.data.campaignId || parsed.data.name
            ? undefined
            : NEW_YEAR_2027_CAMPAIGN_KEY,
        name: parsed.data.name,
        occasion: parsed.data.occasion,
        campaignCategory: parsed.data.campaignCategory,
        description: parsed.data.description,
        subject: parsed.data.subject,
        senderName: parsed.data.senderName,
        senderEmail: parsed.data.senderEmail,
        previewText: parsed.data.previewText,
        logoUrl: parsed.data.logoUrl,
        bodyTemplate: parsed.data.bodyTemplate,
        htmlBody: parsed.data.htmlBody,
        recipientSelection: parsed.data.recipientSelection,
      })

      await writeAuditLog({
        actor: admin,
        action: 'announcement_published',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: {
          campaignKey: campaign.campaignKey,
          totalRecipients: campaign.totalRecipients,
          alreadyLaunched,
          newlyQueued,
        },
      })

      // Kick off first controlled batch asynchronously so admin request returns immediately
      void processEmailCampaignBatch({ campaignId: String(campaign._id), batchSize: 15 }).catch(() => undefined)

      return NextResponse.json({
        ok: true,
        alreadyLaunched,
        newlyQueued,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'send_test') {
      const rl = checkRateLimit({
        key: `email-campaign-test:${admin.adminId}`,
        limit: 10,
        windowMs: 60_000,
      })
      if (!rl.allowed) {
        return NextResponse.json(
          { error: 'Too many test email requests. Please wait a minute and try again.' },
          { status: 429 },
        )
      }

      const targetEmails =
        parsed.data.testEmails && parsed.data.testEmails.length > 0
          ? parsed.data.testEmails
          : [admin.email]

      const { campaign, batch } = await sendAdminTestEmail({
        adminId: admin.adminId,
        adminName: admin.name,
        adminEmail: admin.email,
        name: parsed.data.name,
        subject: parsed.data.subject,
        previewText: parsed.data.previewText,
        bodyTemplate: parsed.data.bodyTemplate,
        htmlBody: parsed.data.htmlBody,
        testEmails: targetEmails,
      })

      await writeAuditLog({
        actor: admin,
        action: 'notification_test_sent',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: {
          isTestRun: true,
          testCount: targetEmails.length,
        },
      })

      return NextResponse.json({
        ok: true,
        batch,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    if (parsed.data.action === 'retry_failed') {
      const { campaign, requeuedCount } = await retryFailedCampaignRecipients(parsed.data.campaignId)
      if (!campaign) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
      }

      await writeAuditLog({
        actor: admin,
        action: 'retry_campaign_notifications',
        module: 'notifications',
        target: { type: 'EmailCampaign', id: String(campaign._id) },
        result: 'success',
        metadata: { requeuedCount },
      })

      void processEmailCampaignBatch({ campaignId: String(campaign._id), batchSize: 15 }).catch(() => undefined)

      return NextResponse.json({
        ok: true,
        requeuedCount,
        campaign: { ...campaign.toObject(), _id: String(campaign._id) },
      })
    }

    const batch = await processEmailCampaignBatch({
      campaignId: parsed.data.campaignId,
      batchSize: 15,
    })

    return NextResponse.json({ ok: true, batch })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
