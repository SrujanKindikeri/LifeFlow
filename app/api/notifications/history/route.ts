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
import { connectDB }   from '@/lib/db'
import { requireAuth } from '@/lib/session'
import NotificationLog from '@/models/NotificationLog'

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

function serializeLog(entry: {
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
}) {
  return {
    _id:               entry._id.toString(),
    type:              entry.type,
    typeLabel:         TYPE_LABELS[entry.type] ?? entry.type,
    module:            TYPE_MODULE[entry.type] ?? 'general',
    scheduledAt:       entry.scheduledAt.toISOString(),
    sentAt:            entry.sentAt ? entry.sentAt.toISOString() : null,
    status:            entry.status,
    contentPreview:    entry.contentPreview || '',
    emailSubject:      entry.emailSubject   ?? null,
    emailBodySnapshot: entry.emailBodySnapshot ?? null,
    forDate:           entry.forDate,
    createdAt:         entry.createdAt.toISOString(),
    skipReason:        entry.skipReason ?? null,
  }
}

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)

    // ── Pagination ───────────────────────────────────────────────────────────
    const rawPage  = parseInt(searchParams.get('page')  ?? '1',  10)
    const rawLimit = parseInt(searchParams.get('limit') ?? '25', 10)
    const page     = Math.max(1, isNaN(rawPage)  ? 1  : rawPage)
    const limit    = Math.min(100, Math.max(1, isNaN(rawLimit) ? 25 : rawLimit))
    const skip     = (page - 1) * limit

    // ── Filters ──────────────────────────────────────────────────────────────
    const type    = searchParams.get('type')
    const status  = searchParams.get('status')
    const since   = searchParams.get('since')
    const channel = searchParams.get('channel')
    const moduleFilter = searchParams.get('module')

    // Build query — always scoped to authenticated user
    const query: Record<string, unknown> = { userId }
    if (type)   query.type   = type
    if (status) query.status = status
    if (since) {
      const sinceDate = new Date(since)
      if (!isNaN(sinceDate.getTime())) {
        query.scheduledAt = { $gte: sinceDate }
      }
    }
    // channel=email → only entries that have an emailSubject stored
    if (channel === 'email') {
      query.emailSubject = { $ne: null }
    }
    // module=notes|tasks|habits|projects|expenses|subscriptions|general|security
    // Translate module name to the set of type values it covers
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
        query.type = { $in: types }
      }
    }

    // ── Run count + page fetch in parallel ───────────────────────────────────
    const [total, entries] = await Promise.all([
      NotificationLog.countDocuments(query),
      NotificationLog.find(query)
        .select('type scheduledAt sentAt status contentPreview emailSubject emailBodySnapshot forDate createdAt skipReason')
        .sort({ scheduledAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ])

    return NextResponse.json({
      history: entries.map(serializeLog),
      total,
      page,
      limit,
      hasMore: skip + entries.length < total,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications/history GET]', error)
    return NextResponse.json({ error: 'Failed to fetch notification history' }, { status: 500 })
  }
}
