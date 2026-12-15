/**
 * GET /api/notifications/history
 *
 * Returns the enriched notification delivery history for the authenticated user.
 * Reads from NotificationLog (dedup/status log) rather than the Notification
 * collection (in-app feed), so it shows SCHEDULED notifications with their
 * full delivery lifecycle — including pending, failed, and successfully sent.
 *
 * RESPONSE SHAPE
 * ──────────────
 * Each entry includes:
 *   - type              e.g. "TASK_DUE_SOON", "MORNING_BRIEF", "DAILY_SUMMARY"
 *   - typeLabel         Human-readable label
 *   - scheduledAt       UTC ISO when notification was scheduled to fire
 *   - sentAt            UTC ISO when it was handed to SMTP (null if not yet sent)
 *   - status            "pending" | "processing" | "sent_to_smtp" | "failed"
 *   - contentPreview    Short human-readable summary (≤200 chars)
 *   - emailSubject      The exact email subject that was sent (null for old entries)
 *   - emailBodySnapshot Plain-text snapshot of the email body (null for old entries)
 *   - forDate           The logical date this notification applies to (YYYY-MM-DD)
 *
 * PAGINATION
 * ──────────
 * ?page=N    Page number (1-indexed, default 1)
 * ?limit=N   Records per page (default 25, max 100)
 *
 * FILTERS
 * ───────
 * ?type=TYPE     Filter by notification type
 * ?status=S      Filter by delivery status
 * ?since=DATE    Only return entries with scheduledAt >= DATE (ISO string)
 * ?channel=email Filter to email-only entries (those with emailSubject set)
 *
 * SECURITY
 * ────────
 * - Authentication required — unauthenticated calls receive 401.
 * - Only returns log entries for the authenticated user.
 * - errorMessage is NEVER returned to the browser.
 * - No SMTP credentials, session secrets, or tokens are exposed.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB }   from '@/lib/db'
import { requireAuth } from '@/lib/session'
import NotificationLog from '@/models/NotificationLog'
import NotificationDelivery from '@/models/NotificationDelivery'
import Notification from '@/models/Notification'

/** Human-readable label for each notification type. */
const TYPE_LABELS: Record<string, string> = {
  MORNING_BRIEF:              'Morning Daily Brief',
  TASK_DUE_SOON:              'Task Reminder',
  TASK_INCOMPLETE_TODAY:      'Incomplete Tasks',
  TASK_TOMORROW:              'Tomorrow Preview',
  HABIT_REMINDER:             'Habit Reminder',
  ROUTINE_REMINDER:           'Routine Reminder',
  ACADEMIC_REMINDER:          'Academic Reminder',
  HABIT_TOMORROW:             'Tomorrow Habits',
  SPENDING_ALERT:             'Spending Alert',
  DAILY_SUMMARY:              'Daily Summary',
  WEEKLY_SUMMARY:             'Weekly Summary',
  MONTHLY_SUMMARY:            'Monthly Summary',
  SAVINGS_GOAL_ALERT:         'Savings Milestone',
  SECURITY_ALERT:             'Security Alert',
  MORNING_INTELLIGENCE:       'Morning Briefing',
  EVENING_INTELLIGENCE:       'Evening Check-in',
  GROUP_BILL_REMINDER:        'Group Bill Reminder',
  GROUP_BILL_MANUAL_REMINDER: 'Group Bill Manual Reminder',
  MONEY_EXPENSE_CREATED:      'Expense Email Receipt',
  MONEY_GROUP_BILL_CREATED:   'Group Bill Email Notice',
  MONEY_PAYMENT_SETTLED:      'Settlement Receipt',
  MONEY_SUBSCRIPTION_BILLED:  'Subscription Billing Receipt',
  NOTE_REMINDER:              'Note Reminder',
  CALENDAR_REMINDER:          'Calendar Reminder',
  PROJECT_DEADLINE:           'Project Deadline',
  SUBSCRIPTION_RENEWAL:       'Subscription Renewal',
}

/** Module this notification type belongs to — shown in the history UI. */
const TYPE_MODULE: Record<string, string> = {
  MORNING_BRIEF:              'general',
  TASK_DUE_SOON:              'tasks',
  TASK_INCOMPLETE_TODAY:      'tasks',
  TASK_TOMORROW:              'tasks',
  HABIT_REMINDER:             'habits',
  ROUTINE_REMINDER:           'habits',
  ACADEMIC_REMINDER:          'academic',
  HABIT_TOMORROW:             'habits',
  SPENDING_ALERT:             'expenses',
  DAILY_SUMMARY:              'general',
  WEEKLY_SUMMARY:             'general',
  MONTHLY_SUMMARY:            'general',
  SAVINGS_GOAL_ALERT:         'expenses',
  SECURITY_ALERT:             'security',
  MORNING_INTELLIGENCE:       'general',
  EVENING_INTELLIGENCE:       'general',
  GROUP_BILL_REMINDER:        'expenses',
  GROUP_BILL_MANUAL_REMINDER: 'expenses',
  MONEY_EXPENSE_CREATED:      'expenses',
  MONEY_GROUP_BILL_CREATED:   'expenses',
  MONEY_PAYMENT_SETTLED:      'expenses',
  MONEY_SUBSCRIPTION_BILLED:  'subscriptions',
  NOTE_REMINDER:              'notes',
  CALENDAR_REMINDER:          'calendar',
  PROJECT_DEADLINE:           'projects',
  SUBSCRIPTION_RENEWAL:       'subscriptions',
}

function sanitizeFailureReason(raw: string | null | undefined): string | null {
  if (!raw) return null
  return raw
    .replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
    .replace(/smtp:\/\/[^\s]+/gi, '[SMTP_URL]')
    .slice(0, 220)
}

function mapNormalizedStatus(
  status: string,
  channel: 'push_in_app' | 'email',
  attempts = 0,
  maxAttempts = 5,
  nextRetryAt: Date | null = null,
): {
  deliveryStatus: 'sent' | 'delivered' | 'failed' | 'skipped' | 'pending' | 'retrying'
  deliveryStatusLabel: string
} {
  if (status === 'delivered' || status === 'displayed' || status === 'clicked') {
    return {
      deliveryStatus: 'delivered',
      deliveryStatusLabel:
        status === 'clicked'
          ? 'Delivered (Clicked on device)'
          : status === 'displayed'
            ? 'Delivered (Displayed on OS)'
            : 'Delivered',
    }
  }
  if (status === 'sent' || status === 'sent_to_smtp' || status === 'provider_accepted' || status === 'sent_to_provider') {
    return {
      deliveryStatus: 'sent',
      deliveryStatusLabel:
        channel === 'email'
          ? 'SMTP accepted (awaiting inbox)'
          : 'Push provider accepted (awaiting OS display)',
    }
  }
  if (status === 'retrying' || (status === 'failed' && attempts < maxAttempts && nextRetryAt)) {
    return { deliveryStatus: 'retrying', deliveryStatusLabel: 'Retrying' }
  }
  if (status === 'failed' || status === 'dead_letter') {
    return {
      deliveryStatus: 'failed',
      deliveryStatusLabel: status === 'dead_letter' ? 'Failed (max retries)' : 'Failed',
    }
  }
  if (status === 'skipped') {
    return { deliveryStatus: 'skipped', deliveryStatusLabel: 'Skipped' }
  }
  return { deliveryStatus: 'pending', deliveryStatusLabel: 'Pending' }
}

function expandLogToChannelEntries(entry: {
  _id:               { toString(): string }
  type:              string
  scheduledAt:       Date
  sentAt:            Date | null
  status:            string
  contentPreview:    string
  emailSubject?:     string | null
  emailBodySnapshot?:string | null
  forDate:           string
  createdAt:         Date
  skipReason?:       string | null
  errorMessage?:     string | null
  attempts?:         number
  maxAttempts?:      number
  nextRetryAt?:      Date | null
  channel?:          string
  channelOutcomes?:  Array<{
    channel: 'push_in_app' | 'email'
    status: string
    detail?: string | null
    timestamp?: Date
  }>
}) {
  const base = {
    type:              entry.type,
    typeLabel:         TYPE_LABELS[entry.type] ?? entry.type,
    module:            TYPE_MODULE[entry.type] ?? 'general',
    scheduledAt:       entry.scheduledAt.toISOString(),
    sentAt:            entry.sentAt ? entry.sentAt.toISOString() : null,
    contentPreview:    entry.contentPreview || '',
    emailSubject:      entry.emailSubject ?? null,
    emailBodySnapshot: entry.emailBodySnapshot ?? null,
    forDate:           entry.forDate,
    createdAt:         entry.createdAt.toISOString(),
  }

  if (Array.isArray(entry.channelOutcomes) && entry.channelOutcomes.length > 0) {
    return entry.channelOutcomes.map((co, idx) => {
      const norm = mapNormalizedStatus(
        co.status,
        co.channel,
        entry.attempts ?? 0,
        entry.maxAttempts ?? 5,
        entry.nextRetryAt ?? null,
      )
      return {
        ...base,
        _id: `${entry._id.toString()}:${co.channel}:${idx}`,
        channel: co.channel,
        status: co.status === 'sent' && co.channel === 'email' ? 'sent_to_smtp' : co.status,
        deliveryStatus: norm.deliveryStatus,
        deliveryStatusLabel: norm.deliveryStatusLabel,
        sentAt: co.timestamp ? new Date(co.timestamp).toISOString() : base.sentAt,
        skipReason: norm.deliveryStatus === 'skipped' ? (co.detail || entry.skipReason || null) : null,
        failureReason: norm.deliveryStatus === 'failed' || norm.deliveryStatus === 'retrying'
          ? sanitizeFailureReason(co.detail || entry.errorMessage)
          : null,
      }
    })
  }

  const inferredChannel: 'push_in_app' | 'email' =
    entry.emailSubject || entry.channel === 'email' ? 'email' : 'push_in_app'
  const norm = mapNormalizedStatus(
    entry.status,
    inferredChannel,
    entry.attempts ?? 0,
    entry.maxAttempts ?? 5,
    entry.nextRetryAt ?? null,
  )

  return [
    {
      ...base,
      _id: entry._id.toString(),
      channel: inferredChannel,
      status: entry.status,
      deliveryStatus: norm.deliveryStatus,
      deliveryStatusLabel: norm.deliveryStatusLabel,
      skipReason: norm.deliveryStatus === 'skipped' ? (entry.skipReason ?? null) : null,
      failureReason: norm.deliveryStatus === 'failed' || norm.deliveryStatus === 'retrying'
        ? sanitizeFailureReason(entry.errorMessage)
        : null,
    },
  ]
}

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)

    // ── Pagination (cursor-based preferred, page fallback preserved) ─────────
    const rawPage  = parseInt(searchParams.get('page')  ?? '1',  10)
    const rawLimit = parseInt(searchParams.get('limit') ?? '20', 10)
    const page     = Math.max(1, isNaN(rawPage)  ? 1  : rawPage)
    const limit    = Math.min(100, Math.max(1, isNaN(rawLimit) ? 20 : rawLimit))
    const cursorParam = searchParams.get('cursor')?.trim() ?? ''
    const skip     = cursorParam ? 0 : (page - 1) * limit

    // ── Filters ──────────────────────────────────────────────────────────────
    const type    = searchParams.get('type')
    const status  = searchParams.get('status')
    const since   = searchParams.get('since')
    const channel = searchParams.get('channel')
    const moduleFilter = searchParams.get('module')

    // Build query — always scoped to authenticated user
    const baseQuery: Record<string, unknown> = { userId }
    if (type)   baseQuery.type   = type
    if (status === 'failed') {
      baseQuery.$or = [
        { status: { $in: ['failed', 'dead_letter'] } },
        { 'channelOutcomes.status': { $in: ['failed', 'retrying'] } },
      ]
    } else if (status) {
      baseQuery.$or = [
        { status },
        { 'channelOutcomes.status': status },
      ]
    }
    if (since) {
      const sinceDate = new Date(since)
      if (!isNaN(sinceDate.getTime())) {
        baseQuery.scheduledAt = { $gte: sinceDate }
      }
    }
    if (channel === 'email') {
      baseQuery.$and = [
        ...(Array.isArray(baseQuery.$and) ? (baseQuery.$and as Record<string, unknown>[]) : []),
        {
          $or: [
            { 'channelOutcomes.channel': 'email' },
            { emailSubject: { $ne: null } },
            { channel: 'email' },
          ],
        },
      ]
    } else if (channel === 'push_in_app') {
      baseQuery.$and = [
        ...(Array.isArray(baseQuery.$and) ? (baseQuery.$and as Record<string, unknown>[]) : []),
        {
          $or: [
            { 'channelOutcomes.channel': 'push_in_app' },
            { channel: { $in: ['web_push', 'android_push', 'push_in_app'] } },
          ],
        },
      ]
    }
    if (moduleFilter) {
      const moduleTypeMap: Record<string, string[]> = {
        tasks:         ['TASK_DUE_SOON', 'TASK_INCOMPLETE_TODAY', 'TASK_TOMORROW'],
        habits:        ['HABIT_REMINDER', 'ROUTINE_REMINDER', 'HABIT_TOMORROW'],
        academic:      ['ACADEMIC_REMINDER'],
        notes:         ['NOTE_REMINDER'],
        calendar:      ['CALENDAR_REMINDER'],
        projects:      ['PROJECT_DEADLINE'],
        expenses:      [
          'SPENDING_ALERT',
          'SAVINGS_GOAL_ALERT',
          'GROUP_BILL_REMINDER',
          'GROUP_BILL_MANUAL_REMINDER',
          'MONEY_EXPENSE_CREATED',
          'MONEY_GROUP_BILL_CREATED',
          'MONEY_PAYMENT_SETTLED',
        ],
        subscriptions: ['SUBSCRIPTION_RENEWAL', 'MONEY_SUBSCRIPTION_BILLED'],
        security:      ['SECURITY_ALERT'],
        general:       [
          'MORNING_BRIEF',
          'DAILY_SUMMARY',
          'WEEKLY_SUMMARY',
          'MONTHLY_SUMMARY',
          'MORNING_INTELLIGENCE',
          'EVENING_INTELLIGENCE',
        ],
      }
      const types = moduleTypeMap[moduleFilter.toLowerCase()]
      if (types && types.length > 0) {
        baseQuery.type = { $in: types }
      }
    }

    const pageQuery: Record<string, unknown> = { ...baseQuery }
    if (cursorParam) {
      const [isoPart, idPart] = cursorParam.split('::')
      const cursorDate = isoPart ? new Date(isoPart) : null
      if (cursorDate && !isNaN(cursorDate.getTime()) && idPart && mongoose.Types.ObjectId.isValid(idPart)) {
        const cursorOid = new mongoose.Types.ObjectId(idPart)
        pageQuery.$and = [
          ...(Array.isArray(pageQuery.$and) ? (pageQuery.$and as Record<string, unknown>[]) : []),
          {
            $or: [
              { scheduledAt: { $lt: cursorDate } },
              { scheduledAt: cursorDate, _id: { $lt: cursorOid } },
            ],
          },
        ]
      }
    }

    const [total, rawEntries] = await Promise.all([
      NotificationLog.countDocuments(baseQuery),
      NotificationLog.find(pageQuery)
        .select('type scheduledAt sentAt status contentPreview emailSubject emailBodySnapshot forDate createdAt skipReason errorMessage attempts maxAttempts nextRetryAt channel channelOutcomes')
        .sort({ scheduledAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit + 1)
        .lean(),
    ])

    const hasMore = rawEntries.length > limit
    const entries = hasMore ? rawEntries.slice(0, limit) : rawEntries
    const lastEntry = entries[entries.length - 1]
    const nextCursor =
      hasMore && lastEntry
        ? `${new Date(lastEntry.scheduledAt).toISOString()}::${String(lastEntry._id)}`
        : null

    let expanded = entries.flatMap(expandLogToChannelEntries)
    if (channel === 'email' || channel === 'push_in_app') {
      expanded = expanded.filter((item) => item.channel === channel)
    }

    // Include real-time per-device push/OS deliveries on initial page load
    if (!cursorParam && page === 1 && channel !== 'email' && status !== 'skipped') {
      const deliveryQuery: Record<string, unknown> = { userId }
      if (status === 'failed') {
        deliveryQuery.status = { $in: ['failed', 'dead_lettered'] }
      }
      const rawDeliveries = await NotificationDelivery.find(deliveryQuery)
        .sort({ updatedAt: -1 })
        .limit(20)
        .lean()
      if (rawDeliveries.length > 0) {
        const notifIds = Array.from(new Set(rawDeliveries.map((d) => d.notificationId.toString())))
        const notifs = await Notification.find({ _id: { $in: notifIds }, userId })
          .select('title message type category createdAt')
          .lean()
        const notifMap = new Map(notifs.map((n) => [n._id.toString(), n]))

        const pushEntries = rawDeliveries.map((d) => {
          const n = notifMap.get(d.notificationId.toString())
          const dStatus = d.status
          const mapped =
            dStatus === 'displayed' || dStatus === 'clicked' || dStatus === 'device_received'
              ? {
                  deliveryStatus: 'delivered' as const,
                  deliveryStatusLabel:
                    dStatus === 'clicked'
                      ? `Delivered (${d.platform} · Clicked)`
                      : dStatus === 'displayed'
                        ? `Delivered (${d.platform} · Displayed on OS)`
                        : `Delivered (${d.platform} · Received by device)`,
                }
              : dStatus === 'provider_accepted' || dStatus === 'sent_to_provider'
                ? {
                    deliveryStatus: 'sent' as const,
                    deliveryStatusLabel: `Provider accepted (${d.platform}/${d.provider} · awaiting OS display)`,
                  }
                : dStatus === 'retrying'
                  ? { deliveryStatus: 'retrying' as const, deliveryStatusLabel: `Retrying (${d.platform}/${d.provider})` }
                  : dStatus === 'failed' || dStatus === 'dead_lettered'
                    ? {
                        deliveryStatus: 'failed' as const,
                        deliveryStatusLabel:
                          dStatus === 'dead_lettered'
                            ? `Failed (${d.platform} · max retries)`
                            : `Failed (${d.platform}/${d.provider})`,
                      }
                    : {
                        deliveryStatus: 'pending' as const,
                        deliveryStatusLabel: `Queued for ${d.platform} (${d.provider})`,
                      }

          const ts = (d.clickedAt ?? d.displayedAt ?? d.deviceReceivedAt ?? d.providerAcceptedAt ?? d.lastAttemptAt ?? d.createdAt) as Date
          return {
            _id: `delivery:${d._id.toString()}`,
            type: n?.type ? `PUSH_${String(n.type).toUpperCase()}` : 'PUSH_NOTIFICATION',
            typeLabel: n?.title ? `${n.title} (${d.platform.toUpperCase()})` : `OS Notification (${d.platform.toUpperCase()})`,
            module: n?.category || n?.type || 'general',
            scheduledAt: new Date(d.createdAt).toISOString(),
            sentAt: ts ? new Date(ts).toISOString() : null,
            contentPreview: n?.message || `Platform: ${d.platform} · Provider: ${d.provider}`,
            emailSubject: null,
            emailBodySnapshot: null,
            forDate: new Date(d.createdAt).toISOString().slice(0, 10),
            createdAt: new Date(d.createdAt).toISOString(),
            channel: 'push_in_app' as const,
            status: dStatus,
            deliveryStatus: mapped.deliveryStatus,
            deliveryStatusLabel: mapped.deliveryStatusLabel,
            skipReason: null,
            failureReason: d.failureReason ? sanitizeFailureReason(d.failureReason) : null,
          }
        })

        expanded = [...pushEntries, ...expanded].sort(
          (a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime(),
        )
      }
    }
    if (status === 'failed') {
      expanded = expanded.filter((item) => item.deliveryStatus === 'failed' || item.deliveryStatus === 'retrying')
    } else if (status === 'skipped') {
      expanded = expanded.filter((item) => item.deliveryStatus === 'skipped')
    }

    return NextResponse.json({
      history: expanded,
      total,
      page,
      limit,
      hasMore,
      nextCursor,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications/history GET]', error)
    return NextResponse.json({ error: 'Failed to fetch notification history' }, { status: 500 })
  }
}
