import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { getNotificationService } from '@/lib/notifications'
import { renderLifeFlowEmail } from '@/lib/email/design-system'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('notifications', 'edit')
    const body = await req.json().catch(() => ({}))
    const notificationId = String(body?.notificationId ?? '').trim()
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : 'Admin manual retry'

    if (!mongoose.Types.ObjectId.isValid(notificationId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Valid notificationId is required.' } },
        { status: 400 },
      )
    }

    await connectDB()
    const log = await NotificationLog.findById(notificationId)
    if (!log) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Notification log entry not found.' } },
        { status: 404 },
      )
    }

    if ((log.channel || 'email') !== 'email') {
      return NextResponse.json(
        { error: { code: 'UNSUPPORTED_CHANNEL', message: 'Only email delivery logs can be retried here.' } },
        { status: 400 },
      )
    }

    if (!['failed', 'deferred', 'dead_letter'].includes(log.status)) {
      return NextResponse.json(
        {
          error: {
            code: 'NOT_ELIGIBLE',
            message: `Cannot retry notification with status "${log.status}".`,
          },
        },
        { status: 409 },
      )
    }

    const user = await User.findById(log.userId).select('email name accountStatus').lean()
    if (!user?.email) {
      return NextResponse.json(
        { error: { code: 'NO_RECIPIENT', message: 'Recipient email address is unavailable.' } },
        { status: 400 },
      )
    }

    const now = new Date()
    const subject = log.emailSubject || `LifeFlow Notification (${log.type})`
    const bodyText = log.emailBodySnapshot || log.contentPreview || 'You have a new update on LifeFlow.'
    const rendered = renderLifeFlowEmail({
      subject,
      heading: subject,
      greeting: `Hello ${user.name || 'User'},`,
      intro: bodyText,
      footerReason: 'This email was retried by a LifeFlow administrator after a previous delivery failure.',
    })

    const svc = await getNotificationService()
    const res = await svc.send({
      to: user.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    })

    log.attempts += 1
    log.lastAttemptAt = now
    log.provider = res.provider ?? (process.env.EMAIL_PROVIDER ?? 'none').toLowerCase()
    if (res.messageId) log.providerMessageId = res.messageId
    log.retryHistory = [
      ...(log.retryHistory ?? []),
      {
        retriedByAdminId: admin.adminId,
        retriedAt: now,
        reason,
      },
    ]

    if (res.ok) {
      log.status = 'sent_to_smtp'
      log.sentAt = now
      log.errorMessage = null
      log.errorCategory = null
    } else {
      log.status = res.suppressed ? 'bounced' : 'failed'
      log.errorCategory = res.errorCategory ?? 'transient'
      log.errorMessage = res.error?.slice(0, 300) || 'Retry failed'
    }

    await log.save()

    await writeAuditLog({
      actor: admin,
      action: 'admin_notification_retried',
      module: 'notifications',
      result: res.ok ? 'success' : 'failure',
      target: { type: 'notification_log', id: String(log._id) },
      metadata: {
        notificationType: log.type,
        status: log.status,
        provider: log.provider,
        providerMessageId: log.providerMessageId,
        reason,
      },
    })

    return NextResponse.json({
      ok: res.ok,
      notificationId: String(log._id),
      status: log.status,
      provider: log.provider,
      providerMessageId: log.providerMessageId,
      error: res.ok ? null : log.errorMessage,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
