import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleAdminAuthError, hasRole, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import {
  createUpdateCampaign,
  getAdminCampaignsDashboard,
  runUpdateCampaignReminders,
  transitionUpdateCampaign,
} from '@/lib/releases/updateReminderScheduler'
import type { ReleasePlatform } from '@/models/AppRelease'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()
    const rawPlatform = req.nextUrl.searchParams.get('platform')
    const platform =
      rawPlatform === 'windows' || rawPlatform === 'android'
        ? (rawPlatform as ReleasePlatform)
        : undefined
    const data = await getAdminCampaignsDashboard(platform)
    return NextResponse.json(data)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: 'Insufficient permissions to create update campaigns.' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      releaseId?: unknown
      targetScope?: unknown
      targetUserIds?: unknown
      priority?: unknown
      mandatory?: unknown
      reminderIntervalMinutes?: unknown
    }

    const releaseId = typeof body.releaseId === 'string' ? body.releaseId.trim() : ''
    const targetScope = body.targetScope === 'selected' ? 'selected' : 'all'
    const targetUserIds = Array.isArray(body.targetUserIds)
      ? body.targetUserIds.map((id) => String(id).trim()).filter(Boolean)
      : []
    const priority =
      body.priority === 'urgent' || body.priority === 'high' || body.priority === 'normal'
        ? body.priority
        : undefined

    await connectDB()
    const res = await createUpdateCampaign({
      releaseId,
      targetScope,
      targetUserIds,
      priority,
      mandatory: typeof body.mandatory === 'boolean' ? body.mandatory : undefined,
      reminderIntervalMinutes:
        typeof body.reminderIntervalMinutes === 'number' ? body.reminderIntervalMinutes : 120,
      adminId: admin.adminId,
      adminName: admin.name,
    })

    await writeAuditLog({
      actor: admin,
      action: 'create_update_campaign',
      result: 'success',
      module: 'releases',
      target: { type: 'app_update_campaign', id: String(res.campaign._id) },
      metadata: {
        platform: res.campaign.platform,
        targetVersion: res.campaign.targetVersion,
        targetScope,
        eligibleDevices: res.eligibleDevices,
        notificationsSent: res.notificationsSent,
      },
    })

    const dashboard = await getAdminCampaignsDashboard()
    return NextResponse.json(
      {
        ok: true,
        eligibleDevices: res.eligibleDevices,
        notificationsSent: res.notificationsSent,
        notificationsFailed: res.notificationsFailed,
        ...dashboard,
      },
      { status: 201 },
    )
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Unauthorized')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: 'Insufficient permissions to manage update campaigns.' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: unknown
      campaignId?: unknown
    }

    await connectDB()

    if (body.action === 'retry_notifications') {
      const runRes = await runUpdateCampaignReminders(new Date())
      await writeAuditLog({
        actor: admin,
        action: 'retry_campaign_notifications',
        result: 'success',
        module: 'releases',
        target: { type: 'app_update_campaign', id: 'all_active' },
        metadata: runRes,
      })
      const dashboard = await getAdminCampaignsDashboard()
      return NextResponse.json({ ok: true, runRes, ...dashboard })
    }

    if (
      (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'disable') ||
      typeof body.campaignId !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Valid action (pause|resume|disable|retry_notifications) and campaignId are required.' },
        { status: 400 },
      )
    }

    const updated = await transitionUpdateCampaign({
      campaignId: body.campaignId,
      action: body.action,
    })

    await writeAuditLog({
      actor: admin,
      action: 'update_update_campaign',
      result: 'success',
      module: 'releases',
      target: { type: 'app_update_campaign', id: String(updated._id) },
      metadata: { status: updated.status, action: body.action },
    })

    const dashboard = await getAdminCampaignsDashboard()
    return NextResponse.json({ ok: true, ...dashboard })
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Unauthorized')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleAdminAuthError(err)
  }
}
