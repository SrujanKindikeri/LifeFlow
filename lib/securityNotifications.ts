/**
 * lib/securityNotifications.ts — Mandatory security notification policy dispatcher.
 *
 * Security notifications (password changes, 2FA toggles, unrecognized login alerts)
 * follow an intentional security policy:
 *  - They CANNOT be suppressed by marketing/summary/general notification opt-outs.
 *  - They ALWAYS persist an in-app Notification (`type: 'security'`).
 *  - They ALWAYS attempt push alerts to registered user devices.
 *  - They send an email to `user.email` ONLY when `user.emailVerified === true`.
 */

import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { sendPushToUser } from '@/lib/pushSender'
import { getNotificationService } from '@/lib/notifications'
import { buildSecurityAlertEmail } from '@/lib/auth/email-templates'
import { getAppUrl } from '@/lib/env'
import logger from '@/lib/logger'

export interface DispatchSecurityAlertParams {
  userId: string
  eventTitle: string
  eventDescription: string
  dedupKey?: string
}

export async function dispatchSecurityAlert(
  params: DispatchSecurityAlertParams,
): Promise<{ notified: boolean; emailSent: boolean }> {
  try {
    await connectDB()
    const user = await User.findById(params.userId)
      .select('_id publicId name email emailVerified timezone accountStatus')
      .lean<{
        _id: mongoose.Types.ObjectId
        publicId: string
        name: string
        email: string
        emailVerified: boolean
        timezone?: string
        accountStatus?: string
      } | null>()

    if (!user || (user.accountStatus ?? 'active') !== 'active') {
      return { notified: false, emailSent: false }
    }

    const now = new Date()
    const forDate = now.toISOString().slice(0, 10)
    const key =
      params.dedupKey ??
      `${user._id.toString()}:SECURITY_ALERT:${forDate}:${now.getTime()}`

    try {
      await NotificationLog.create({
        key,
        userId: user._id,
        type: 'SECURITY_ALERT',
        forDate,
        scheduledAt: now,
        status: 'processing',
        attempts: 1,
        lastAttemptAt: now,
        contentPreview: `${params.eventTitle}: ${params.eventDescription}`.slice(0, 200),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('E11000') || msg.includes('duplicate key')) {
        return { notified: false, emailSent: false }
      }
    }

    await Notification.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: params.eventTitle.slice(0, 100),
      message: params.eventDescription.slice(0, 500),
      type: 'security',
    }).catch(() => undefined)

    await sendPushToUser(user._id, {
      title: params.eventTitle,
      body: 'Open LifeFlow Security Settings to review this account action.',
      url: '/app/profile',
      tag: 'SECURITY_ALERT',
    }).catch(() => undefined)

    let emailSent = false
    if (user.emailVerified === true && user.email) {
      const tz = user.timezone || 'UTC'
      const timeLabel = now.toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: tz,
      })
      const emailContent = buildSecurityAlertEmail({
        toName: user.name,
        eventTitle: params.eventTitle,
        eventDescription: params.eventDescription,
        eventTimeLabel: `${timeLabel} (${tz})`,
        appUrl: getAppUrl(),
      })
      const notifier = await getNotificationService()
      const res = await notifier.send({
        to: user.email,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
      })

      if (res.ok) {
        emailSent = true
        await NotificationLog.updateOne(
          { key },
          {
            $set: {
              status: 'sent_to_smtp',
              sentAt: new Date(),
              emailSubject: emailContent.subject.slice(0, 500),
            },
          },
        ).catch(() => undefined)
      } else {
        await NotificationLog.updateOne(
          { key },
          {
            $set: {
              status: 'failed',
              errorCategory: res.errorCategory ?? 'transient',
              errorMessage: res.error ?? 'Security email delivery failed',
              nextRetryAt: new Date(Date.now() + 60_000),
            },
          },
        ).catch(() => undefined)
      }
    } else {
      await NotificationLog.updateOne(
        { key },
        {
          $set: {
            status: 'skipped',
            skipReason: 'Account email not verified — in-app security notice recorded',
          },
        },
      ).catch(() => undefined)
    }

    return { notified: true, emailSent }
  } catch (err) {
    logger.warn('[securityNotifications] Dispatch failed', {
      userId: params.userId,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return { notified: false, emailSent: false }
  }
}
