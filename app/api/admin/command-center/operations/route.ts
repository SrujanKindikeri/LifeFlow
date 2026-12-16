import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import {
  handleAdminAuthError,
  hasRole,
  requireAdmin,
  verifyAdminPassword,
  writeAuditLog,
} from '@/lib/admin-auth'
import { runNotificationScheduler } from '@/lib/notificationScheduler'
import { runSubscriptionScheduler } from '@/lib/subscriptionScheduler'
import Announcement from '@/models/Announcement'
import AppSetting from '@/models/AppSetting'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'
import { invalidateSettingsCache } from '@/lib/settings'
import UserSession from '@/models/UserSession'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    const body = (await req.json().catch(() => ({}))) as {
      operation?: string
      confirm?: boolean
      adminPassword?: string
      maintenanceEnabled?: boolean
      desktopIntelligenceEnabled?: boolean
      announcement?: { title?: string; body?: string; type?: string }
      job?: 'notifications' | 'subscriptions'
      targetUserId?: string
    }

    const op = body.operation
    if (
      !op ||
      ![
        'toggle_maintenance',
        'toggle_desktop_intelligence',
        'create_announcement',
        'trigger_job',
        'record_backup_check',
        'revoke_user_sessions',
      ].includes(op)
    ) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Unsupported Command Center operation.' } },
        { status: 400 },
      )
    }

    if (body.confirm !== true) {
      return NextResponse.json(
        { error: { code: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation is required.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // Sensitive operations require admin+ or super_admin AND password re-verification
    if (
      op === 'toggle_maintenance' ||
      op === 'toggle_desktop_intelligence' ||
      op === 'trigger_job' ||
      op === 'revoke_user_sessions'
    ) {
      const minRole =
        op === 'toggle_maintenance' || op === 'toggle_desktop_intelligence' ? 'super_admin' : 'admin'
      if (!hasRole(admin.role, minRole)) {
        await writeAuditLog({
          actor: admin,
          action: 'setting_updated',
          result: 'denied',
          metadata: { operation: op, reason: 'insufficient_role' },
        })
        return NextResponse.json(
          { error: { code: 'FORBIDDEN', message: `Requires ${minRole} privileges.` } },
          { status: 403 },
        )
      }

      const reauthOk = await verifyAdminPassword(admin.adminId, body.adminPassword ?? '')
      if (!reauthOk) {
        await writeAuditLog({
          actor: admin,
          action: 'admin_reauth_failed',
          result: 'denied',
          metadata: { operation: op },
        })
        return NextResponse.json(
          { error: { code: 'REAUTH_REQUIRED', message: 'Current admin password verification failed.' } },
          { status: 403 },
        )
      }
      await writeAuditLog({
        actor: admin,
        action: 'admin_reauth_verified',
        result: 'success',
        metadata: { operation: op },
      })
    }

    if (op === 'toggle_maintenance') {
      const nextVal = Boolean(body.maintenanceEnabled)
      await AppSetting.findOneAndUpdate(
        { key: 'maintenance_mode' },
        {
          $set: {
            label: 'Maintenance Mode',
            description: 'Blocks regular user traffic while exempting administrators and health checks.',
            value: nextVal,
            valueType: 'boolean',
            lastChangedBy: admin.adminId,
          },
        },
        { upsert: true },
      )
      await writeAuditLog({
        actor: admin,
        action: 'setting_updated',
        result: 'success',
        target: { type: 'setting', id: 'maintenance_mode' },
        metadata: { value: nextVal },
      })
      return NextResponse.json({ ok: true, maintenanceMode: nextVal })
    }

    if (op === 'toggle_desktop_intelligence') {
      const nextVal = Boolean(body.desktopIntelligenceEnabled)
      const existing = await AppSetting.findOne({ key: 'desktop_intelligence_enabled' }).lean()
      const oldValue = existing?.value ?? 'true'
      await AppSetting.findOneAndUpdate(
        { key: 'desktop_intelligence_enabled' },
        {
          $set: {
            label: 'Desktop Intelligence',
            description:
              'Global enable/disable for desktop activity monitoring, application usage tracking, active/idle time collection, and desktop screen analytics. Does not affect Dynamic Island, Notes, Tasks, Habits, Expenses, or Focus timer.',
            value: String(nextVal),
            valueType: 'boolean',
            lastChangedBy: admin.adminId,
          },
        },
        { upsert: true },
      )
      invalidateSettingsCache()
      if (!nextVal) {
        await DesktopRemoteCommand.updateMany(
          {
            status: 'pending',
            commandType: { $in: ['pause_monitoring', 'resume_monitoring', 'refresh_analytics'] },
          },
          { $set: { status: 'expired', error: 'Desktop Intelligence disabled by administrator.' } },
        )
      }
      await writeAuditLog({
        actor: admin,
        action: 'setting_updated',
        result: 'success',
        target: { type: 'setting', id: 'desktop_intelligence_enabled' },
        metadata: { oldValue, newValue: String(nextVal), source: 'command_center' },
      })
      return NextResponse.json({ ok: true, desktopIntelligenceEnabled: nextVal })
    }

    if (op === 'create_announcement') {
      if (!hasRole(admin.role, 'admin')) {
        return NextResponse.json(
          { error: { code: 'FORBIDDEN', message: 'Requires admin role or higher.' } },
          { status: 403 },
        )
      }
      const title = body.announcement?.title?.trim() ?? ''
      const msgBody = body.announcement?.body?.trim() ?? ''
      const rawType = body.announcement?.type ?? 'info'
      const type: 'info' | 'warning' | 'success' | 'maintenance' =
        rawType === 'warning' || rawType === 'success' || rawType === 'maintenance' ? rawType : 'info'

      if (!title || !msgBody) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Title and message are required.' } },
          { status: 400 },
        )
      }

      const doc = await Announcement.create({
        title: title.slice(0, 140),
        body: msgBody.slice(0, 1500),
        type,
        status: 'published',
        createdBy: admin.adminId,
        createdByName: admin.name,
      })

      await writeAuditLog({
        actor: admin,
        action: 'announcement_created',
        result: 'success',
        target: { type: 'announcement', id: String(doc._id) },
        metadata: { type },
      })
      return NextResponse.json({ ok: true, announcementId: String(doc._id) }, { status: 201 })
    }

    if (op === 'trigger_job') {
      const job = body.job
      if (job === 'notifications') {
        const stats = await runNotificationScheduler(90)
        await writeAuditLog({
          actor: admin,
          action: 'system_job_triggered',
          result: 'success',
          target: { type: 'job', id: 'process-notifications' },
          metadata: { usersProcessed: stats.usersProcessed, totalSent: stats.totalSent },
        })
        return NextResponse.json({ ok: true, job, stats })
      }
      if (job === 'subscriptions') {
        const stats = await runSubscriptionScheduler()
        await writeAuditLog({
          actor: admin,
          action: 'system_job_triggered',
          result: 'success',
          target: { type: 'job', id: 'process-subscriptions' },
          metadata: { ...stats },
        })
        return NextResponse.json({ ok: true, job, stats })
      }
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Unsupported background job.' } },
        { status: 400 },
      )
    }

    if (op === 'record_backup_check') {
      if (!hasRole(admin.role, 'admin')) {
        return NextResponse.json(
          { error: { code: 'FORBIDDEN', message: 'Requires admin privileges.' } },
          { status: 403 },
        )
      }
      const timestamp = new Date().toISOString()
      await AppSetting.findOneAndUpdate(
        { key: 'last_backup_verified_at' },
        {
          $set: {
            label: 'Last Backup Verified At',
            description: 'Timestamp when an administrator verified database backup status.',
            value: timestamp,
            valueType: 'string',
            lastChangedBy: admin.adminId,
          },
        },
        { upsert: true },
      )
      await writeAuditLog({
        actor: admin,
        action: 'setting_updated',
        result: 'success',
        target: { type: 'setting', id: 'last_backup_verified_at' },
        metadata: { verifiedAt: timestamp },
      })
      return NextResponse.json({ ok: true, lastBackupVerifiedAt: timestamp })
    }

    if (op === 'revoke_user_sessions') {
      const targetUserId = body.targetUserId ?? ''
      if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Valid userId required.' } },
          { status: 400 },
        )
      }
      const now = new Date()
      const res = await UserSession.updateMany(
        { userId: new mongoose.Types.ObjectId(targetUserId), status: { $in: ['active', 'idle'] } },
        {
          $set: {
            status: 'revoked',
            revokedAt: now,
            revokedBy: admin.adminId,
            revokeReason: 'command_center_revoke',
          },
        },
      )
      await writeAuditLog({
        actor: admin,
        action: 'user_session_revoked',
        result: 'success',
        target: { type: 'user', id: targetUserId },
        metadata: { revokedCount: res.modifiedCount },
      })
      return NextResponse.json({ ok: true, revokedCount: res.modifiedCount })
    }

    return NextResponse.json({ error: { code: 'BAD_REQUEST', message: 'Invalid operation.' } }, { status: 400 })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
