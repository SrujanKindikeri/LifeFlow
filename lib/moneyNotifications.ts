/**
 * lib/moneyNotifications.ts
 *
 * Strict ID-based email & in-app notification dispatcher for Money Tracking
 * and Shared Expenses (Group Bills).
 *
 * Security & correctness guarantees:
 *  1. Recipients are resolved strictly by ID (`personId` owned by sender, or
 *     server-verified `linkedUserId` -> `User` record in MongoDB).
 *  2. Frontend-provided emails or arbitrary recipient names are NEVER trusted.
 *  3. Email is delivered strictly to `targetUser.email` retrieved from MongoDB,
 *     and ONLY when `targetUser.emailVerified === true` and account is active.
 *  4. Deduplication is enforced BEFORE transport via unique `NotificationLog.key`.
 *  5. SMTP/email failures are caught cleanly, recorded in `NotificationLog`,
 *     and never roll back or corrupt saved financial records.
 */

import mongoose from 'mongoose'
import User from '@/models/User'
import Person from '@/models/Person'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import type { ScheduledNotificationType, NotificationDeliveryStatus } from '@/models/NotificationLog'
import { getNotificationService } from '@/lib/notifications'
import { getAppUrl } from '@/lib/env'
import {
  buildMoneyTrackingEventEmail,
  type MoneyTrackingEmailEventType,
} from '@/lib/auth/email-templates'
import logger from '@/lib/logger'

export interface DispatchMoneyNotificationParams {
  senderUserId: string
  senderLifeFlowId: string
  senderName: string
  /** Owned Person directory _id (preferred ID resolution gate). */
  recipientPersonId?: string | mongoose.Types.ObjectId | null
  /** Linked LifeFlow User _id (must originate server-side, e.g. from Person/GroupBill). */
  recipientUserId?: string | mongoose.Types.ObjectId | null
  eventType: MoneyTrackingEmailEventType
  entityType: 'money_record' | 'group_bill'
  entityId: string
  description: string
  amountFormatted: string
  currency: string
  paymentStatusLabel: string
  detailNote?: string
  /** Deterministic deduplication key preventing duplicate sends on retries. */
  dedupKey: string
  targetPath?: string
}

export interface MoneyNotificationDispatchResult {
  status: 'sent' | 'failed' | 'skipped' | 'duplicate'
  emailSent: boolean
  appSent: boolean
  recipientName?: string
  error?: string
  skipReason?: string
  notificationLogId?: string
}

export interface EntityNotificationStatus {
  status: NotificationDeliveryStatus
  type: ScheduledNotificationType
  errorMessage: string | null
  skipReason: string | null
  sentAt: string | null
  updatedAt: string
}

const EVENT_TO_LOG_TYPE: Record<MoneyTrackingEmailEventType, ScheduledNotificationType> = {
  person_added: 'MONEY_PERSON_ADDED',
  payment_assigned: 'MONEY_PAYMENT_ASSIGNED',
  payment_paid: 'MONEY_PAYMENT_PAID',
  payment_pending: 'MONEY_PAYMENT_PENDING',
  payment_overdue: 'MONEY_PAYMENT_OVERDUE',
  expense_updated: 'MONEY_EXPENSE_UPDATED',
  person_removed: 'MONEY_PERSON_REMOVED',
}

const EVENT_TO_INAPP_TITLE: Record<MoneyTrackingEmailEventType, string> = {
  person_added: 'Added to shared expense',
  payment_assigned: 'Payment assigned to you',
  payment_paid: 'Payment marked as paid',
  payment_pending: 'Payment marked as pending',
  payment_overdue: 'Payment overdue notice',
  expense_updated: 'Shared expense updated',
  person_removed: 'Removed from shared expense',
}

function stripHtmlForSnapshot(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?(p|div|br|tr|li|h[1-6]|section|article|header|footer|blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 2000)
}

function formatEventDateTime(now = new Date()): string {
  return now.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }) + ' UTC'
}

export async function dispatchMoneyEventNotification(
  params: DispatchMoneyNotificationParams,
): Promise<MoneyNotificationDispatchResult> {
  const {
    senderUserId,
    senderName,
    recipientPersonId,
    recipientUserId,
    eventType,
    entityId,
    description,
    amountFormatted,
    currency,
    paymentStatusLabel,
    detailNote,
    dedupKey,
    targetPath = '/app/money',
  } = params

  const logType = EVENT_TO_LOG_TYPE[eventType]
  const senderObjId = new mongoose.Types.ObjectId(senderUserId)
  const forDate = new Date().toISOString().slice(0, 10)

  // ── 1. Resolve authorized recipient strictly from DB IDs ──────────────────
  let personDisplayName: string | null = null
  let resolvedPersonIdStr: string | null = null
  let resolvedTargetUserId: mongoose.Types.ObjectId | null = null

  if (recipientPersonId) {
    const pidStr = recipientPersonId.toString()
    if (!mongoose.Types.ObjectId.isValid(pidStr)) {
      return { status: 'skipped', emailSent: false, appSent: false, skipReason: 'Invalid personId' }
    }
    // Authorization: Person must belong to the authenticated sender
    const personDoc = await Person.findOne({ _id: pidStr, userId: senderObjId })
      .select('_id name linkedUserId linkedLifeFlowId')
      .lean<{
        _id: mongoose.Types.ObjectId
        name: string
        linkedUserId?: mongoose.Types.ObjectId
        linkedLifeFlowId?: string
      }>()

    if (!personDoc) {
      return { status: 'skipped', emailSent: false, appSent: false, skipReason: 'Unauthorized or missing personId' }
    }

    personDisplayName = personDoc.name
    resolvedPersonIdStr = personDoc._id.toString()
    if (personDoc.linkedUserId) {
      resolvedTargetUserId = personDoc.linkedUserId
    } else if (personDoc.linkedLifeFlowId) {
      const byPublicId = await User.findOne({ publicId: personDoc.linkedLifeFlowId })
        .select('_id')
        .lean<{ _id: mongoose.Types.ObjectId }>()
      if (byPublicId) resolvedTargetUserId = byPublicId._id
    }
  } else if (recipientUserId) {
    const uidStr = recipientUserId.toString()
    if (!mongoose.Types.ObjectId.isValid(uidStr)) {
      return { status: 'skipped', emailSent: false, appSent: false, skipReason: 'Invalid recipientUserId' }
    }
    resolvedTargetUserId = new mongoose.Types.ObjectId(uidStr)
  }

  // No linked LifeFlow user ID -> skip without touching unverified manual emails
  if (!resolvedTargetUserId) {
    await NotificationLog.findOneAndUpdate(
      { key: dedupKey },
      {
        $setOnInsert: {
          key: dedupKey,
          userId: senderObjId,
          type: logType,
          forDate,
          scheduledAt: new Date(),
          status: 'skipped',
          skipReason: 'Person is not linked to a LifeFlow account ID',
          relatedEntityId: entityId,
          relatedPersonId: resolvedPersonIdStr,
          contentPreview: `${description} (${amountFormatted})`.slice(0, 200),
        },
      },
      { upsert: true },
    ).catch(() => undefined)
    return {
      status: 'skipped',
      emailSent: false,
      appSent: false,
      skipReason: 'Contact is not linked to a verified LifeFlow user ID',
    }
  }

  // Prevent notifying self
  if (resolvedTargetUserId.toString() === senderUserId) {
    return { status: 'skipped', emailSent: false, appSent: false, skipReason: 'Sender matches recipient' }
  }

  // ── 2. Fetch authorized User & verified email from MongoDB ────────────────
  const targetUser = await User.findById(resolvedTargetUserId)
    .select('_id publicId name email emailVerified accountStatus notificationPreferences emailNotifications')
    .lean<{
      _id: mongoose.Types.ObjectId
      publicId: string
      name: string
      email: string
      emailVerified: boolean
      accountStatus?: string
      notificationPreferences?: { spendingAlerts?: boolean }
      emailNotifications?: { enabled?: boolean; spendingAlerts?: boolean }
    }>()

  if (!targetUser || (targetUser.accountStatus ?? 'active') !== 'active') {
    return { status: 'skipped', emailSent: false, appSent: false, skipReason: 'Recipient user account inactive or not found' }
  }

  if (targetUser.emailVerified !== true || !targetUser.email) {
    await NotificationLog.findOneAndUpdate(
      { key: dedupKey },
      {
        $setOnInsert: {
          key: dedupKey,
          userId: senderObjId,
          recipientUserId: targetUser._id,
          type: logType,
          forDate,
          scheduledAt: new Date(),
          status: 'skipped',
          skipReason: 'Recipient email address is not verified',
          relatedEntityId: entityId,
          relatedPersonId: resolvedPersonIdStr,
          contentPreview: `${description} (${amountFormatted})`.slice(0, 200),
        },
      },
      { upsert: true },
    ).catch(() => undefined)
    return {
      status: 'skipped',
      emailSent: false,
      appSent: false,
      skipReason: 'Recipient email is not verified',
    }
  }

  // Canonical display name: People record name (within sender's context) -> User record fallback
  const canonicalRecipientName = personDisplayName?.trim() || targetUser.name
  const inAppTitle = EVENT_TO_INAPP_TITLE[eventType]
  const inAppMessage =
    `${senderName}: ${description} — ${amountFormatted} (${paymentStatusLabel}).` +
    (detailNote ? ` ${detailNote}` : '')

  // ── 3. Claim idempotency slot before dispatch ─────────────────────────────
  let logDoc: { _id: mongoose.Types.ObjectId } | null = null
  try {
    logDoc = await NotificationLog.create({
      key: dedupKey,
      userId: senderObjId,
      recipientUserId: targetUser._id,
      type: logType,
      forDate,
      scheduledAt: new Date(),
      status: 'pending',
      relatedEntityId: entityId,
      relatedPersonId: resolvedPersonIdStr,
      contentPreview: inAppMessage.slice(0, 200),
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('E11000') || msg.includes('duplicate key')) {
      return {
        status: 'duplicate',
        emailSent: false,
        appSent: false,
        recipientName: canonicalRecipientName,
        skipReason: 'Duplicate notification suppressed',
      }
    }
    logger.warn('[moneyNotifications] Failed to write idempotency log', { errorMessage: msg })
  }

  // ── 4. In-app notification (if enabled) ───────────────────────────────────
  let appSent = false
  if (targetUser.notificationPreferences?.spendingAlerts !== false) {
    try {
      await Notification.create({
        userId: targetUser._id,
        lifeFlowId: targetUser.publicId ?? '',
        title: inAppTitle.slice(0, 100),
        message: inAppMessage.slice(0, 500),
        type: 'expense',
        relatedPersonId: resolvedPersonIdStr && mongoose.Types.ObjectId.isValid(resolvedPersonIdStr)
          ? new mongoose.Types.ObjectId(resolvedPersonIdStr)
          : undefined,
        relatedEntityId: entityId,
      })
      appSent = true
    } catch (inAppErr) {
      logger.warn('[moneyNotifications] In-app notification failed', {
        errorMessage: inAppErr instanceof Error ? inAppErr.message : String(inAppErr),
      })
    }
  }

  // ── 5. Gmail / SMTP email notification ────────────────────────────────────
  let emailSent = false
  let emailError: string | undefined
  let skipReason: string | undefined

  if (targetUser.emailNotifications?.spendingAlerts === false) {
    skipReason = 'Recipient opted out of financial email alerts'
  } else {
    const emailContent = buildMoneyTrackingEventEmail({
      recipientName: canonicalRecipientName,
      senderName,
      eventType,
      description,
      amountFormatted,
      currency,
      paymentStatusLabel,
      dateTimeLabel: formatEventDateTime(),
      detailNote,
      appUrl: getAppUrl(),
      targetPath,
    })

    try {
      const notifier = await getNotificationService()
      const sendRes = await notifier.send({
        to: targetUser.email,
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
      })

      if (sendRes.ok) {
        emailSent = true
      } else {
        emailError = (sendRes.error ?? 'Email delivery failed').replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
      }
    } catch (sendErr) {
      emailError = (sendErr instanceof Error ? sendErr.message : 'Unexpected email transport failure')
        .replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
    }

    // Persist audit log status
    const finalStatus: NotificationDeliveryStatus = emailSent ? 'sent_to_smtp' : 'failed'
    if (logDoc) {
      await NotificationLog.updateOne(
        { _id: logDoc._id },
        {
          $set: {
            status: finalStatus,
            sentAt: emailSent ? new Date() : null,
            emailSubject: emailContent.subject.slice(0, 500),
            emailBodySnapshot: stripHtmlForSnapshot(emailContent.html),
            errorMessage: emailError ? emailError.slice(0, 500) : null,
          },
        },
      ).catch(() => undefined)
    }

    return {
      status: emailSent ? 'sent' : 'failed',
      emailSent,
      appSent,
      recipientName: canonicalRecipientName,
      error: emailError,
      notificationLogId: logDoc?._id.toString(),
    }
  }

  if (logDoc) {
    await NotificationLog.updateOne(
      { _id: logDoc._id },
      {
        $set: {
          status: 'skipped',
          skipReason: skipReason ?? 'Notification skipped',
        },
      },
    ).catch(() => undefined)
  }

  return {
    status: 'skipped',
    emailSent: false,
    appSent,
    recipientName: canonicalRecipientName,
    skipReason,
    notificationLogId: logDoc?._id.toString(),
  }
}

/**
 * Fetch the most recent notification log status per MoneyRecord / GroupBill ID
 * for displaying delivery status badges and error feedback in the UI.
 */
export async function getLatestMoneyNotificationStatuses(
  userId: string,
  entityIds: string[],
): Promise<Map<string, EntityNotificationStatus>> {
  const result = new Map<string, EntityNotificationStatus>()
  if (entityIds.length === 0) return result

  const logs = await NotificationLog.find({
    userId: new mongoose.Types.ObjectId(userId),
    relatedEntityId: { $in: entityIds },
  })
    .sort({ scheduledAt: -1 })
    .select('relatedEntityId status type errorMessage skipReason sentAt updatedAt')
    .lean<Array<{
      relatedEntityId?: string | null
      status: NotificationDeliveryStatus
      type: ScheduledNotificationType
      errorMessage?: string | null
      skipReason?: string | null
      sentAt?: Date | null
      updatedAt: Date
    }>>()

  for (const log of logs) {
    const eid = log.relatedEntityId
    if (!eid || result.has(eid)) continue
    result.set(eid, {
      status: log.status,
      type: log.type,
      errorMessage: log.errorMessage ?? null,
      skipReason: log.skipReason ?? null,
      sentAt: log.sentAt ? log.sentAt.toISOString() : null,
      updatedAt: log.updatedAt.toISOString(),
    })
  }

  return result
}
