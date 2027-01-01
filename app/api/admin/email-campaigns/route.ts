import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import EmailCampaign from '@/models/EmailCampaign'
import EmailCampaignRecipient from '@/models/EmailCampaignRecipient'
import {
  getCampaignAudienceStats,
  launchEmailCampaign,
  NEW_YEAR_2027_CAMPAIGN_KEY,
  NEW_YEAR_2027_DESCRIPTION,
  NEW_YEAR_2027_NAME,
  NEW_YEAR_2027_SUBJECT,
  NEW_YEAR_2027_TEMPLATE,
  processEmailCampaignBatch,
  retryFailedCampaignRecipients,
  saveDraftCampaign,
  sendAdminTestEmail,
} from '@/lib/notifications/emailCampaignService'

export const dynamic = 'force-dynamic'

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save_draft'),
    campaignId: z.string().optional(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(400).optional(),
    subject: z.string().trim().min(2).max(200),
    bodyTemplate: z.string().trim().min(5).max(8000),
  }),
  z.object({
    action: z.literal('launch'),
    confirmed: z.literal(true),
    campaignId: z.string().optional(),
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(400).optional(),
    subject: z.string().trim().min(2).max(200).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000).optional(),
  }),
  z.object({
    action: z.literal('send_test'),
    testEmails: z.array(z.string().trim().email()).max(20).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    subject: z.string().trim().min(2).max(200).optional(),
    bodyTemplate: z.string().trim().min(5).max(8000).optional(),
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
    const admin = await requirePermission('notifications', 'view', { skipActivityUpdate: true })
    await connectDB()

    const campaignIdParam = req.nextUrl.searchParams.get('campaignId')?.trim() ?? ''
    const statusFilter = req.nextUrl.searchParams.get('status')?.trim() ?? 'all'
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? '1') || 1)
    const limit = 25

    const [audience, campaigns] = await Promise.all([
      getCampaignAudienceStats(),
      EmailCampaign.find().sort({ createdAt: -1 }).limit(15).lean(),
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

    return NextResponse.json({
      adminEmail: admin.email,
      adminName: admin.name,
      template: {
        campaignKey: NEW_YEAR_2027_CAMPAIGN_KEY,
        name: NEW_YEAR_2027_NAME,
        description: NEW_YEAR_2027_DESCRIPTION,
        subject: NEW_YEAR_2027_SUBJECT,
        bodyTemplate: NEW_YEAR_2027_TEMPLATE,
      },
      audience,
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
    const admin = await requirePermission('notifications', 'publish')
    const body = await req.json().catch(() => null)
    const parsed = actionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid campaign request payload', details: parsed.error.flatten() },
        { status: 400 },
      )
    }

    await connectDB()

    if (parsed.data.action === 'save_draft') {
      const campaign = await saveDraftCampaign({
        campaignId: parsed.data.campaignId,
        adminId: admin.adminId,
        adminName: admin.name,
        name: parsed.data.name,
        description: parsed.data.description,
        subject: parsed.data.subject,
        bodyTemplate: parsed.data.bodyTemplate,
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
        campaignKey: parsed.data.campaignId ? undefined : NEW_YEAR_2027_CAMPAIGN_KEY,
        name: parsed.data.name,
        description: parsed.data.description,
        subject: parsed.data.subject,
        bodyTemplate: parsed.data.bodyTemplate,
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
        bodyTemplate: parsed.data.bodyTemplate,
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
