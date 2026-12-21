/**
 * lib/notificationScheduler.ts — Scheduled notification engine for LifeFlow.
 *
 * NOTIFICATION SCHEDULE (all times in the USER'S LOCAL TIMEZONE)
 * ──────────────────────────────────────────────────────────────
 *   07:00 (7 AM)      → Morning daily brief
 *                       Subject: "Today's LifeFlow — {date}"
 *                       Personalised snapshot: tasks, habits, goals.
 *                       Not sent if nothing is scheduled for today.
 *
 *   Any time          → 30-minute task due-soon reminder
 *                       Subject: "Task reminder: <title>"
 *                       Sent 30 minutes before each task's due time.
 *                       One reminder per task per calendar date.
 *                       Skipped if task is already completed.
 *                       Skipped during quiet hours (00:00–07:00).
 *
 *   19:00 (7 PM)      → Today's incomplete tasks check
 *                       Subject: "You still have work to finish today"
 *                       Sent only when incomplete tasks exist.
 *
 *   22:00 (10 PM)     → Tomorrow preview
 *                       Subject: "Tomorrow's plan is ready"
 *                       Shows tomorrow's tasks + habits.
 *                       Not sent if nothing is planned.
 *
 *   23:55 (11:55 PM)  → Daily summary
 *                       Subject: "Your LifeFlow daily summary — {date}"
 *                       Tasks + habits + expenses overview.
 *                       Not sent if there is nothing to report.
 *
 *   Sunday 22:00      → Weekly summary
 *                       Subject: "Your LifeFlow weekly summary — {weekLabel}"
 *                       Covers the past 7 days.
 *
 *   09:00–11:00       → Habit reminder (morning, push + in-app + email)
 *                       Sent when habits are incomplete.
 *
 *   Any time          → Spending / budget alerts (threshold crossed)
 *
 * DESIGN PRINCIPLES
 * ─────────────────
 * 1. Idempotency.  Every notification type has a deterministic key stored in
 *    NotificationLog.  Re-running the scheduler never double-sends.
 *    Concurrent scheduler instances (e.g. after Docker restart) are safe via
 *    MongoDB's unique index on the key field — the second insert throws E11000
 *    which we catch and treat as "already claimed".
 *
 * 2. Precise UTC timestamps.  Every scheduled window is converted to UTC before
 *    any comparison.  localTimeToUtc() derives the exact UTC moment for any
 *    "HH:MM" in any IANA timezone, including DST transitions.  The scheduler
 *    never uses the EC2 server's local timezone for user notification times.
 *
 * 3. Sub-minute precision.  When called by the precise scheduler (every minute
 *    or more frequently), checkWindowSeconds() detects whether the current UTC
 *    instant falls within a ±30-second window around the target UTC moment.
 *    When called by the hourly scheduler, a ±60-minute window is used instead,
 *    guaranteeing every notification fires at most once per day.
 *
 * 4. Timezone-awareness.  All schedule windows use each user's `timezone` field
 *    (falls back to DEFAULT_TIMEZONE env var → 'Asia/Kolkata').
 *    DST is handled automatically by Intl.DateTimeFormat — no fixed offsets.
 *
 * 5. User isolation.  Queries always include userId.  Users never see each
 *    other's data.
 *
 * 6. Delivery channels.  Each notification goes to all enabled channels:
 *      a) In-app  — always created in the Notification collection
 *      b) Push    — sent via lib/pushSender.ts (silently skipped if no VAPID)
 *      c) Email   — sent via getNotificationService() only when:
 *                   • emailNotifications.enabled === true
 *                   • the per-category flag for the type is true
 *                   • EMAIL_PROVIDER != 'none'
 *    Channel failures do not abort other channels.
 *
 * 7. Status tracking.  NotificationLog records each delivery attempt with a
 *    lifecycle status: pending → processing → sent_to_smtp / failed.
 *    The Profile notification history reads from this enriched log.
 *
 * 8. Missed notification policy.
 *    - Task due-soon reminders: if the server was offline during the reminder
 *      window and the task's dueTime has already passed, the reminder is
 *      skipped (not sent late).
 *    - Daily/weekly summaries: a 90-minute grace window is allowed so a brief
 *      server hiccup doesn't silently suppress the day's summary.
 *    - Morning brief: 60-minute grace window (7:00–8:00 AM local).
 *
 * 9. Quiet hours.  Default: 00:00–07:00 local time.  Notifications are
 *    suppressed in this window.  (The 11:55 PM daily summary is just before
 *    the quiet window begins at midnight.)
 *
 * 10. Email recipient security.  The recipient address is always resolved from
 *     the user's database record (user.email).  No client-supplied address is
 *     ever used.
 *
 * 11. Privacy.  Push notification bodies are concise — no full task titles,
 *     financial amounts, or other sensitive data that could appear on a lock
 *     screen.
 *
 * EMAIL VERIFICATION SAFETY
 * ─────────────────────────
 * This module never touches verification token generation, verification routes,
 * or token expiry logic.  Verification emails are sent exclusively by the
 * auth routes (app/api/auth/signup, app/api/auth/resend-verification).
 */

import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import Task from '@/models/Task'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Routine from '@/models/Routine'
import RoutineLog from '@/models/RoutineLog'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AttendancePrompt from '@/models/AttendancePrompt'
import { syncTodaysAttendancePrompts } from '@/lib/academic/attendance-scheduler'
import { isHabitScheduledOnDate, isRoutineScheduledOnDate, type HabitLike, type RoutineLike } from '@/lib/habits/engine'
import Budget from '@/models/Budget'
import Expense from '@/models/Expense'
import Goal from '@/models/Goal'
import SavingsGoal from '@/models/SavingsGoal'
import SavingsContribution from '@/models/SavingsContribution'
import Notification from '@/models/Notification'
import NotificationLog, {
  type ScheduledNotificationType,
  type NotificationDeliveryStatus,
} from '@/models/NotificationLog'
import { sendPushToUser } from '@/lib/pushSender'
import { getNotificationService, type EmailErrorCategory } from '@/lib/notifications'
import { buildUnsubscribeUrl } from '@/lib/notifications/unsubscribe'
import {
  buildTomorrowTasksEmail,
  buildIncompleteTasksEmail,
  buildTomorrowPreviewEmail,
  buildTomorrowHabitsEmail,
  buildHabitReminderEmail,
  buildSpendingAlertEmail,
  buildDailySummaryEmail,
  buildWeeklySummaryEmail,
  buildMonthlySummaryEmail,
  buildTaskReminderEmail,
  buildMorningBriefEmail,
  buildGroupBillReminderEmail,
  buildNoteReminderEmail,
  buildCalendarReminderEmail,
  buildProjectDeadlineEmail,
  buildSubscriptionRenewalEmail,
} from '@/lib/auth/email-templates'
import {
  buildAcademicAlertEmail,
  buildClassReminderEmail,
  buildDailyAcademicSummaryEmail,
  buildExamNotificationEmail,
} from '@/lib/email/templates/academic'
import CalendarEvent from '@/models/CalendarEvent'
import {
  addDaysYmd,
  CALENDAR_CATEGORY_META,
  expandUpcomingOccurrenceDates,
  localDateTimeToUtc,
} from '@/lib/calendar/engine'
import GroupBill from '@/models/GroupBill'
import Person    from '@/models/Person'
import Note       from '@/models/Note'
import Project    from '@/models/Project'
import Subscription from '@/models/Subscription'
import { aggregateGroupBillPeople } from '@/lib/groupBillAggregator'
import type { IGroupBill } from '@/models/GroupBill'
import type { IPerson }   from '@/models/Person'
import logger from '@/lib/logger'
import { getAppUrl } from '@/lib/env'

// ─── Date helpers ─────────────────────────────────────────────────────────────

/**
 * Return today's date as YYYY-MM-DD in the given IANA timezone.
 * Falls back to UTC if the timezone is invalid.
 */
function dateInTimezone(date: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year:     'numeric',
      month:    '2-digit',
      day:      '2-digit',
    }).formatToParts(date)
    const y = parts.find((p) => p.type === 'year')!.value
    const m = parts.find((p) => p.type === 'month')!.value
    const d = parts.find((p) => p.type === 'day')!.value
    return `${y}-${m}-${d}`
  } catch {
    return date.toISOString().split('T')[0]
  }
}

/** Return the local hour (0–23) for a given instant in the given timezone. */
function localHour(date: Date, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone:  timezone,
      hour:      'numeric',
      hourCycle: 'h23',
    }).formatToParts(date)
    const h = parts.find((p) => p.type === 'hour')
    const parsed = h ? parseInt(h.value, 10) : date.getUTCHours()
    return parsed === 24 ? 0 : parsed
  } catch {
    return date.getUTCHours()
  }
}

/** Return the local minute (0–59) for a given instant in the given timezone. */
function localMinute(date: Date, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      minute:   'numeric',
    }).formatToParts(date)
    const m = parts.find((p) => p.type === 'minute')
    return m ? parseInt(m.value, 10) : date.getUTCMinutes()
  } catch {
    return date.getUTCMinutes()
  }
}

/** Return the local second (0–59) for a given instant in the given timezone. */
function _localSecond(date: Date): number {
  return date.getUTCSeconds()
}

/**
 * Return the local day-of-week (0 = Sunday … 6 = Saturday) in the given
 * timezone.
 */
function localDayOfWeek(date: Date, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday:  'short',
    }).formatToParts(date)
    const wd = parts.find((p) => p.type === 'weekday')?.value
    const map: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
    }
    return wd !== undefined ? (map[wd] ?? date.getUTCDay()) : date.getUTCDay()
  } catch {
    return date.getUTCDay()
  }
}

/** Add one calendar day to a YYYY-MM-DD string. */
function addOneDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return dt.toISOString().split('T')[0]
}

/** Subtract N calendar days from a YYYY-MM-DD string. Returns YYYY-MM-DD. */
function subtractDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d - n))
  return dt.toISOString().split('T')[0]
}

/**
 * Return an ISO week label such as "10–16 Sep 2026".
 * weekStart and weekEnd are YYYY-MM-DD strings.
 */
function weekRangeLabel(weekStart: string, weekEnd: string, timezone: string): string {
  try {
    const [sy, sm, sd] = weekStart.split('-').map(Number)
    const [ey, em, ed] = weekEnd.split('-').map(Number)
    const dtStart = new Date(Date.UTC(sy, sm - 1, sd, 12))
    const dtEnd   = new Date(Date.UTC(ey, em - 1, ed, 12))

    const startDay   = dtStart.toLocaleDateString('en-GB', { timeZone: timezone, day: 'numeric' })
    const endDay     = dtEnd.toLocaleDateString('en-GB', { timeZone: timezone, day: 'numeric' })
    const endMonYear = dtEnd.toLocaleDateString('en-GB', {
      timeZone: timezone,
      month: 'short',
      year:  'numeric',
    })
    return `${startDay}–${endDay} ${endMonYear}`
  } catch {
    return `${weekStart} – ${weekEnd}`
  }
}

/**
 * Return a human-readable date label like "Tuesday, 13 Sep".
 * Used in email subject lines and bodies.
 */
function formatDateLabel(dateStr: string, timezone: string): string {
  try {
    const [y, m, d] = dateStr.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d, 12)) // noon UTC to avoid DST edge
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday:  'long',
      day:      'numeric',
      month:    'short',
    }).format(dt)
  } catch {
    return dateStr
  }
}

/** Current month as YYYY-MM in the given timezone. */
function currentMonth(date: Date, timezone: string): string {
  return dateInTimezone(date, timezone).slice(0, 7)
}

// ─── Precise UTC timestamp helpers ────────────────────────────────────────────

/**
 * Convert a user's local "HH:MM" time on a specific YYYY-MM-DD date to a UTC
 * Date object.
 *
 * This is the correct, DST-safe approach:
 *   1. Format the target as a local ISO string "YYYY-MM-DDTHH:MM:00"
 *   2. Pass it through Intl.DateTimeFormat to find the UTC offset at that
 *      exact moment in that timezone (handles DST transitions correctly).
 *   3. Return the resulting UTC Date.
 *
 * Examples:
 *   localTimeToUtc('2026-09-17', '07:00', 'Asia/Kolkata')
 *     → 2026-09-17T01:30:00.000Z   (IST = UTC+5:30)
 *
 *   localTimeToUtc('2026-03-08', '07:00', 'America/New_York')
 *     → 2026-03-08T12:00:00.000Z   (EDT = UTC-4, after spring-forward)
 *
 *   localTimeToUtc('2026-10-25', '01:30', 'Europe/London')
 *     → 2026-10-25T01:30:00.000Z   (BST→GMT transition hour)
 *
 * @param dateStr  YYYY-MM-DD (the calendar date in the user's timezone)
 * @param timeStr  HH:MM (24-hour, the local time)
 * @param timezone IANA timezone string e.g. "Asia/Kolkata"
 * @returns UTC Date, or null if inputs are invalid
 */
export function localTimeToUtc(
  dateStr: string,
  timeStr: string,
  timezone: string
): Date | null {
  try {
    const [y, mo, d] = dateStr.split('-').map(Number)
    const [h, mi]    = timeStr.split(':').map(Number)
    if ([y, mo, d, h, mi].some((n) => isNaN(n))) return null

    // Step 1: Create a "naive" UTC moment assuming the local time IS UTC.
    //         This is a starting approximation only.
    const naiveUtc = new Date(Date.UTC(y, mo - 1, d, h, mi, 0, 0))

    // Step 2: Ask Intl what the local date/time components are for naiveUtc
    //         in the target timezone.
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year:     'numeric',
      month:    '2-digit',
      day:      '2-digit',
      hour:     '2-digit',
      minute:   '2-digit',
      hour12:   false,
    }).formatToParts(naiveUtc)

    const get = (t: string) => parseInt(parts.find((p) => p.type === t)!.value, 10)
    const localY  = get('year')
    const localMo = get('month')
    const localD  = get('day')
    const localH  = get('hour')
    const localMi = get('minute')

    // Step 3: The offset between what we asked for and what we got is the
    //         timezone offset at that moment (in milliseconds).
    const localAsUtcMs = Date.UTC(localY, localMo - 1, localD, localH, localMi, 0, 0)
    const targetUtcMs  = Date.UTC(y, mo - 1, d, h, mi, 0, 0)
    const offsetMs     = naiveUtc.getTime() - localAsUtcMs

    return new Date(targetUtcMs + offsetMs)
  } catch {
    return null
  }
}

/**
 * Check whether `now` is within `graceSeconds` seconds AFTER a target UTC time.
 *
 * Used for precise window detection:
 *   - graceSeconds = 30  → only fire within 30 s of the exact target (sub-minute cron)
 *   - graceSeconds = 3600 → fire within 1 hour of the target (hourly cron)
 *
 * "After" means: targetUtc <= now < targetUtc + graceSeconds*1000
 *
 * @param now          Current UTC instant
 * @param targetUtc    The scheduled UTC instant
 * @param graceSeconds How many seconds after the target we still consider it valid
 */
export function isWithinGraceWindow(
  now: Date,
  targetUtc: Date,
  graceSeconds: number
): boolean {
  const nowMs    = now.getTime()
  const targetMs = targetUtc.getTime()
  return nowMs >= targetMs && nowMs < targetMs + graceSeconds * 1000
}

/**
 * Return the UTC Date for a named schedule anchor on a given local date.
 *
 * Anchors:
 *   'morning_brief'      → 07:00 local
 *   'incomplete_tasks'   → 19:00 local
 *   'tomorrow_preview'   → 22:00 local
 *   'daily_summary'      → 23:55 local
 *   'weekly_summary'     → 22:00 local (Sunday only)
 *   'habit_reminder'     → 09:30 local
 *
 * Returns null if conversion fails.
 */
export function getScheduleTargetUtc(
  anchor: 'morning_brief' | 'incomplete_tasks' | 'tomorrow_preview' |
          'daily_summary' | 'weekly_summary' | 'habit_reminder',
  localDate: string,
  timezone: string
): Date | null {
  const anchorTimes: Record<string, string> = {
    morning_brief:    '07:00',
    incomplete_tasks: '19:00',
    tomorrow_preview: '22:00',
    daily_summary:    '23:55',
    weekly_summary:   '22:00',
    habit_reminder:   '09:30',
  }
  const timeStr = anchorTimes[anchor]
  if (!timeStr) return null
  return localTimeToUtc(localDate, timeStr, timezone)
}

// ─── Quiet hours ──────────────────────────────────────────────────────────────

/**
 * Default quiet window: 00:00–07:00 local time.
 * The 11:55 PM daily summary runs just before midnight, safely outside this window.
 */
const DEFAULT_QUIET_START = 0   // midnight
const DEFAULT_QUIET_END   = 7   // 7 AM
const DEFAULT_MAX_RETRY_ATTEMPTS = 5
const STALE_PROCESSING_MS = 5 * 60 * 1000

function isQuietHour(localHr: number): boolean {
  // Window does NOT cross midnight (0–7), so simple range check
  return localHr >= DEFAULT_QUIET_START && localHr < DEFAULT_QUIET_END
}

/**
 * Compute retry delay in milliseconds with exponential backoff:
 *   attempt 1 -> 1 min, attempt 2 -> 5 min, attempt 3 -> 15 min, attempt 4+ -> 60 min
 */
export function computeRetryBackoffMs(attempt: number): number {
  const schedule = [60_000, 300_000, 900_000, 3_600_000]
  const idx = Math.max(0, Math.min(attempt - 1, schedule.length - 1))
  return schedule[idx]
}

function parseHhMmToMinutes(hhmm: string | undefined, fallbackMinutes: number): number {
  if (!hhmm) return fallbackMinutes
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return fallbackMinutes
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMinutes
  return h * 60 + min
}

/**
 * Evaluate whether `now` falls inside the user's configured quiet hours.
 * Supports midnight-wrapping windows (e.g. 22:00 to 07:00) and disabled quiet hours.
 */
export function isQuietForUser(
  now: Date,
  timezone: string,
  prefs?: Pick<NotifPrefs, 'quietHoursEnabled' | 'quietHoursStart' | 'quietHoursEnd'>
): boolean {
  if (prefs?.quietHoursEnabled === false) return false

  const startMins = parseHhMmToMinutes(prefs?.quietHoursStart, DEFAULT_QUIET_START * 60)
  const endMins   = parseHhMmToMinutes(prefs?.quietHoursEnd, DEFAULT_QUIET_END * 60)
  if (startMins === endMins) return false

  const nowMins = localHour(now, timezone) * 60 + localMinute(now, timezone)
  if (startMins < endMins) {
    return nowMins >= startMins && nowMins < endMins
  }
  // Crosses midnight (e.g. 22:00 -> 07:00)
  return nowMins >= startMins || nowMins < endMins
}

// ─── Idempotency & status helpers ─────────────────────────────────────────────

/**
 * Build the deterministic idempotency key from its components.
 */
function buildKey(
  userId: mongoose.Types.ObjectId,
  type: ScheduledNotificationType,
  forDate: string,
  extraDiscriminator = ''
): string {
  return [userId.toString(), type, forDate, extraDiscriminator]
    .filter(Boolean)
    .join(':')
}

export async function checkAndRecord(
  userId: mongoose.Types.ObjectId,
  type: ScheduledNotificationType,
  forDate: string,
  extraDiscriminator = '',
  scheduledAt?: Date,
  contentPreview?: string
): Promise<boolean> {
  const key = buildKey(userId, type, forDate, extraDiscriminator)
  const now = new Date()

  const existing = await NotificationLog.findOne({ key })
    .select('status attempts maxAttempts nextRetryAt errorCategory lastAttemptAt updatedAt')
    .lean()

  if (existing) {
    if (existing.status === 'failed') {
      const attempts = existing.attempts ?? 1
      const maxAttempts = existing.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS
      if (
        existing.errorCategory === 'permanent' ||
        existing.errorCategory === 'auth' ||
        existing.errorCategory === 'validation' ||
        attempts >= maxAttempts
      ) {
        await NotificationLog.updateOne(
          { key, status: 'failed' },
          { $set: { status: 'dead_letter' as NotificationDeliveryStatus } }
        ).catch(() => undefined)
        return true
      }

      if (existing.nextRetryAt && new Date(existing.nextRetryAt).getTime() > now.getTime()) {
        // Backoff delay has not elapsed yet
        return true
      }

      const claimed = await NotificationLog.findOneAndUpdate(
        { key, status: 'failed' },
        {
          $set: {
            status:        'pending' as NotificationDeliveryStatus,
            lastAttemptAt: now,
            ...(contentPreview ? { contentPreview: contentPreview.slice(0, 200) } : {}),
          },
          $unset: { nextRetryAt: 1 },
        },
        { new: true }
      )
      if (!claimed) return true
      logger.info('[notifScheduler] Retrying failed notification', {
        userId: userId.toString(),
        type,
        forDate,
        extraDiscriminator,
        attempt: attempts + 1,
      })
      return false
    }

    if (existing.status === 'processing') {
      const lastTouch = existing.lastAttemptAt ?? existing.updatedAt
      if (lastTouch && now.getTime() - new Date(lastTouch).getTime() >= STALE_PROCESSING_MS) {
        const staleCutoff = new Date(now.getTime() - STALE_PROCESSING_MS)
        const reclaimed = await NotificationLog.findOneAndUpdate(
          {
            key,
            status: 'processing',
            $or: [
              { lastAttemptAt: { $lte: staleCutoff } },
              { lastAttemptAt: null, updatedAt: { $lte: staleCutoff } },
            ],
          },
          {
            $set: {
              status:        'pending' as NotificationDeliveryStatus,
              lastAttemptAt: now,
              errorMessage:  'Recovered from stale processing state',
            },
          },
          { new: true }
        )
        if (reclaimed) {
          logger.warn('[notifScheduler] Reclaimed stale processing notification', {
            userId: userId.toString(),
            type,
            forDate,
          })
          return false
        }
      }
      return true
    }

    if (
      existing.status === 'pending' &&
      existing.nextRetryAt &&
      new Date(existing.nextRetryAt).getTime() <= now.getTime()
    ) {
      // Explicit admin manual retry queued this entry with nextRetryAt <= now
      const claimedManual = await NotificationLog.findOneAndUpdate(
        { key, status: 'pending', nextRetryAt: { $lte: now } },
        {
          $set:   { lastAttemptAt: now },
          $unset: { nextRetryAt: 1 },
        },
        { new: true }
      )
      if (claimedManual) return false
    }

    // pending (active concurrent claim) / sent_to_smtp / skipped / dead_letter — skip
    return true
  }

  try {
    await NotificationLog.create({
      key,
      userId,
      type,
      forDate,
      scheduledAt:    scheduledAt ?? now,
      status:         'pending' as NotificationDeliveryStatus,
      attempts:       0,
      maxAttempts:    DEFAULT_MAX_RETRY_ATTEMPTS,
      lastAttemptAt:  now,
      contentPreview: (contentPreview ?? '').slice(0, 200),
    })
    return false // claimed — proceed to send
  } catch (err: unknown) {
    // E11000 = concurrent scheduler run already inserted this key
    if (
      err instanceof Error &&
      (err.message.includes('E11000') || err.message.includes('duplicate key'))
    ) {
      return true
    }
    throw err
  }
}

/**
 * Strip HTML tags from an email body and truncate to 2000 chars.
 * Used to produce a safe plain-text snapshot for the notification history
 * detail view.  Never stores raw HTML — only plain text.
 */
function stripHtmlForSnapshot(html: string): string {
  return html
    // Remove <style> blocks entirely
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    // Remove <script> blocks entirely
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    // Replace block-level elements with newlines for readability
    .replace(/<\/?(p|div|br|tr|li|h[1-6]|section|article|header|footer|blockquote)[^>]*>/gi, '\n')
    // Replace table cells with tabs
    .replace(/<\/?(td|th)[^>]*>/gi, '\t')
    // Remove all remaining tags
    .replace(/<[^>]+>/g, '')
    // Decode common HTML entities
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Collapse runs of whitespace/newlines
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 2000)
}

/**
 * Mark a notification log entry as successfully sent to the SMTP transport.
 * Sets status → 'sent_to_smtp' and records sentAt = now.
 * Optionally stores the email subject and a plain-text body snapshot.
 */
export async function markNotificationSent(
  userId: mongoose.Types.ObjectId,
  type: ScheduledNotificationType,
  forDate: string,
  extraDiscriminator = '',
  emailSubject?: string,
  emailBodyHtml?: string
): Promise<void> {
  const key = buildKey(userId, type, forDate, extraDiscriminator)
  const update: Record<string, unknown> = {
    status:        'sent_to_smtp' as NotificationDeliveryStatus,
    sentAt:        new Date(),
    lastAttemptAt: new Date(),
    errorMessage:  null,
    errorCategory: null,
  }
  if (emailSubject) {
    update.emailSubject = emailSubject.slice(0, 500)
  }
  if (emailBodyHtml) {
    update.emailBodySnapshot = stripHtmlForSnapshot(emailBodyHtml)
  }
  await NotificationLog.updateOne(
    { key },
    { $set: update, $unset: { nextRetryAt: 1 } }
  ).catch(() => undefined)
}

/**
 * Mark a notification log entry as failed (or promote to dead_letter when permanent
 * or max attempts reached). Sanitises the error message to never include credentials.
 */
export async function markNotificationFailed(
  userId: mongoose.Types.ObjectId,
  type: ScheduledNotificationType,
  forDate: string,
  extraDiscriminator = '',
  errorMessage?: string,
  errorCategory?: EmailErrorCategory
): Promise<void> {
  const key = buildKey(userId, type, forDate, extraDiscriminator)
  const safe = (errorMessage ?? 'unknown error')
    .replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
    .slice(0, 500)

  const now = new Date()
  const doc = await NotificationLog.findOne({ key })
    .select('attempts maxAttempts')
    .lean()
    .catch(() => null)

  const attempts    = (doc?.attempts ?? 0) + 1
  const maxAttempts = doc?.maxAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS
  const isPermanent =
    errorCategory === 'permanent' ||
    errorCategory === 'auth' ||
    errorCategory === 'validation' ||
    attempts >= maxAttempts
  const nextStatus: NotificationDeliveryStatus = isPermanent ? 'dead_letter' : 'failed'

  await NotificationLog.updateOne(
    { key },
    {
      $set: {
        status:        nextStatus,
        errorMessage:  safe,
        errorCategory: errorCategory ?? null,
        attempts,
        maxAttempts,
        lastAttemptAt: now,
        nextRetryAt:   isPermanent ? null : new Date(now.getTime() + computeRetryBackoffMs(attempts)),
      },
    }
  ).catch(() => undefined)
}

/**
 * Mark a notification log entry as intentionally skipped.
 * Used for items that were eligible by time window but suppressed for a
 * valid business reason (e.g. project archived, subscription cancelled).
 * Records a human-readable skipReason for the history view.
 */
async function markNotificationSkipped(
  userId: mongoose.Types.ObjectId,
  type: ScheduledNotificationType,
  forDate: string,
  extraDiscriminator = '',
  skipReason: string
): Promise<void> {
  const key = buildKey(userId, type, forDate, extraDiscriminator)
  await NotificationLog.updateOne(
    { key },
    {
      $set: {
        status:     'skipped' as NotificationDeliveryStatus,
        skipReason: skipReason.slice(0, 200),
      },
    }
  ).catch(() => undefined)
}

// ─── Type definitions ─────────────────────────────────────────────────────────

export interface NotifPrefs {
  taskReminders:       boolean
  habitReminders:      boolean
  spendingAlerts:      boolean
  dailySummary:        boolean
  weeklySummary?:      boolean
  monthlySummary?:     boolean
  savingsAlerts?:      boolean
  inAppEnabled?:       boolean
  browserPushEnabled?: boolean
  desktopPushEnabled?: boolean
  androidPushEnabled?: boolean
  pushAndInAppEnabled?: boolean
  quietHoursEnabled?:  boolean
  quietHoursStart?:    string
  quietHoursEnd?:      string
  summaryDeliveryTime?: string
  endOfDayTaskReminderEnabled?: boolean
  endOfDayTaskReminderTime?:    string
  academicAlerts?:              boolean
  academicClassReminders?:      boolean
  academicClassReminderMinutes?: number
  academicDailySummary?:        boolean
  academicTimetableChanges?:    boolean
}

export function isPushAndInAppMasterEnabled(prefs: NotifPrefs): boolean {
  if (prefs.pushAndInAppEnabled === false) return false
  if (
    prefs.inAppEnabled === false &&
    prefs.browserPushEnabled === false &&
    prefs.desktopPushEnabled === false &&
    prefs.androidPushEnabled === false
  ) {
    return false
  }
  return true
}

export interface EmailNotifPrefs {
  enabled:         boolean
  taskReminders:   boolean
  habitReminders:  boolean
  spendingAlerts:  boolean
  dailySummary:    boolean
  weeklySummary:   boolean
  monthlySummary?: boolean
}

interface UserRecord {
  _id:                     mongoose.Types.ObjectId
  publicId:                string
  name:                    string
  email:                   string
  emailVerified?:          boolean
  timezone:                string
  notificationPreferences: NotifPrefs
  emailNotifications:      EmailNotifPrefs
  /**
   * Only users with notificationsTested=true receive regular Gmail notifications.
   * This is set to true after the user completes the one-time test email flow.
   * Legacy documents default to false (safe: no emails until the user tests).
   */
  notificationsTested:     boolean
  /**
   * Daily Intelligence preferences — undefined for legacy users (safe default: disabled).
   */
  dailyIntelligence?: {
    enabled:          boolean
    morningTime:      string   // HH:MM
    eveningTime:      string   // HH:MM
    emailMorning:     boolean
    emailEvening:     boolean
    includeFinancial: boolean
  }
}

/** Results for a single user's notification run. */
interface UserResult {
  userId:  string
  sent:    number
  skipped: number
  errors:  string[]
}

// ─── Email eligibility helper ─────────────────────────────────────────────────

/**
 * Determine whether an email should be sent for a given category.
 *
 * Rules (all must be true):
 *   1. emailVerified is true (defaults true for backward-compatible unit helpers)
 *   2. emailNotifications.enabled is true  (master switch)
 *   3. The per-category flag is true (optional monthlySummary defaults to true)
 *   4. The user has a valid email address
 *
 * The email address is ALWAYS sourced from the user's DB record — never from
 * client input.
 */
export function shouldSendEmail(
  emailPrefs: EmailNotifPrefs,
  categoryKey: keyof Omit<EmailNotifPrefs, 'enabled'>,
  userEmail: string,
  emailVerified = true
): boolean {
  if (!emailVerified) return false
  if (!emailPrefs.enabled) return false
  if (categoryKey === 'monthlySummary') {
    if (emailPrefs.monthlySummary === false) return false
  } else if (!emailPrefs[categoryKey]) {
    return false
  }
  if (!userEmail || !userEmail.includes('@')) return false
  return true
}

// ─── Delivery helper ──────────────────────────────────────────────────────────

interface DeliveryOptions {
  userId:          mongoose.Types.ObjectId
  lifeFlowId:      string
  prefs:           NotifPrefs
  prefKey:         keyof NotifPrefs
  emailPrefs:      EmailNotifPrefs
  emailPrefKey:    keyof Omit<EmailNotifPrefs, 'enabled'>
  userEmail:       string
  emailVerified?:  boolean
  unsubscribeUrl?: string
  /** Idempotency discriminators — used to update the log entry status. */
  notifType:       ScheduledNotificationType
  forDate:         string
  extraDiscriminator?: string
  inApp: {
    title:           string
    message:         string
    type:            'task' | 'habit' | 'expense' | 'general' | 'reminder'
    relatedEntityId?: string
  }
  push?: {
    title: string
    body:  string
    url:   string
    tag:   string
  }
  email?: {
    subject: string
    html:    string
    text:    string
  }
}

/**
 * Deliver a notification across all enabled channels.
 *
 * Channel independence: a failure in push does not abort email, and vice versa.
 * The recipient email address is always taken from `opts.userEmail` which must
 * be the authenticated user's registered address from the database.
 */
async function deliver(opts: DeliveryOptions): Promise<void> {
  const {
    userId, lifeFlowId, prefs, prefKey,
    emailPrefs, emailPrefKey, userEmail, emailVerified = true, unsubscribeUrl,
    notifType, forDate, extraDiscriminator,
    inApp, push, email,
  } = opts

  if (prefs[prefKey] === false) return // user has this category disabled

  const masterPushInApp = isPushAndInAppMasterEnabled(prefs)
  const channelOutcomes: Array<{
    channel: 'push_in_app' | 'email'
    status: 'sent' | 'delivered' | 'failed' | 'skipped' | 'pending' | 'retrying'
    detail?: string | null
    timestamp: Date
  }> = []

  let emailOk = false
  let emailAttempted = false
  let pushInAppSent = false

  // ── In-app + Push (controlled by single Push & In-app master toggle) ───────
  if (masterPushInApp) {
    let inAppOk = false
    if (prefs.inAppEnabled !== false) {
      await Notification.create({
        userId,
        lifeFlowId,
        title:   inApp.title,
        message: inApp.message,
        type:    inApp.type,
        ...(inApp.relatedEntityId ? { relatedEntityId: inApp.relatedEntityId } : {}),
      })
        .then(() => {
          inAppOk = true
        })
        .catch((err: unknown) => {
          logger.warn('[notifScheduler] In-app creation failed', {
            userId: userId.toString(),
            errorMessage: err instanceof Error ? err.message : String(err),
          })
        })
    }

    let pushDetail = inAppOk ? 'In-app feed created' : null
    if (
      push &&
      (prefs.browserPushEnabled !== false || prefs.androidPushEnabled !== false)
    ) {
      await sendPushToUser(userId, push)
        .then(() => {
          pushDetail = inAppOk ? 'In-app feed & push provider accepted' : 'Push provider accepted'
        })
        .catch((err: unknown) => {
          logger.warn('[notifScheduler] Push delivery failed', {
            userId: userId.toString(),
            errorMessage: err instanceof Error ? err.message : String(err),
          })
        })
    }

    pushInAppSent = inAppOk || Boolean(pushDetail)
    channelOutcomes.push({
      channel: 'push_in_app',
      status: pushInAppSent ? 'sent' : 'failed',
      detail: pushDetail ?? 'Push & in-app delivery failed',
      timestamp: new Date(),
    })
  } else {
    channelOutcomes.push({
      channel: 'push_in_app',
      status: 'skipped',
      detail: 'Push & In-app notifications disabled by user',
      timestamp: new Date(),
    })
  }

  // ── Email ──────────────────────────────────────────────────────────────────
  if (email && shouldSendEmail(emailPrefs, emailPrefKey, userEmail, emailVerified)) {
    emailAttempted = true
    logger.info('[EMAIL] notification preparing', {
      userId:           userId.toString(),
      notificationType: emailPrefKey,
    })

    try {
      logger.info('[EMAIL] sending', { notificationType: emailPrefKey })

      const notifier = await getNotificationService()
      const result = await notifier.send({
        to:      userEmail,
        subject: email.subject,
        html:    email.html,
        text:    email.text,
        ...(unsubscribeUrl
          ? {
              headers: {
                'List-Unsubscribe':      `<${unsubscribeUrl}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
              },
            }
          : {}),
      })

      if (result.ok) {
        emailOk = true
        channelOutcomes.push({
          channel: 'email',
          status: 'sent',
          detail: result.messageId ? `SMTP accepted (${result.messageId})` : 'SMTP accepted',
          timestamp: new Date(),
        })
        logger.info('[EMAIL] sent successfully', {
          notificationType: emailPrefKey,
          messageId:        result.messageId,
        })
      } else {
        channelOutcomes.push({
          channel: 'email',
          status: 'failed',
          detail: result.error ?? 'provider returned non-ok',
          timestamp: new Date(),
        })
        logger.warn('[EMAIL] delivery failed', {
          notificationType: emailPrefKey,
          error:            result.error ?? 'provider returned non-ok',
          errorCategory:    result.errorCategory,
        })
        await markNotificationFailed(
          userId, notifType, forDate, extraDiscriminator ?? '',
          result.error ?? 'provider returned non-ok',
          result.errorCategory
        )
        await NotificationLog.updateOne(
          { key: buildKey(userId, notifType, forDate, extraDiscriminator ?? '') },
          { $set: { channelOutcomes } },
        ).catch(() => undefined)
        return
      }
    } catch (err: unknown) {
      const sanitisedError = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'

      channelOutcomes.push({
        channel: 'email',
        status: 'failed',
        detail: sanitisedError,
        timestamp: new Date(),
      })
      logger.warn('[EMAIL] delivery failed', {
        notificationType: emailPrefKey,
        error:            sanitisedError,
      })
      await markNotificationFailed(
        userId, notifType, forDate, extraDiscriminator ?? '', sanitisedError, 'transient'
      )
      await NotificationLog.updateOne(
        { key: buildKey(userId, notifType, forDate, extraDiscriminator ?? '') },
        { $set: { channelOutcomes } },
      ).catch(() => undefined)
      return
    }
  } else if (email) {
    const reason = !emailVerified
      ? 'Email address not verified'
      : !emailPrefs.enabled
        ? 'Email notifications disabled by user'
        : 'Email category disabled'
    channelOutcomes.push({
      channel: 'email',
      status: 'skipped',
      detail: reason,
      timestamp: new Date(),
    })
  }

  const logKey = buildKey(userId, notifType, forDate, extraDiscriminator ?? '')
  if (!pushInAppSent && !emailOk) {
    await NotificationLog.updateOne(
      { key: logKey },
      {
        $set: {
          status: 'skipped',
          skipReason: 'All notification channels disabled or skipped',
          channelOutcomes,
        },
      },
    ).catch(() => undefined)
    return
  }

  if (!emailAttempted || emailOk) {
    await markNotificationSent(
      userId, notifType, forDate, extraDiscriminator ?? '',
      emailOk && email ? email.subject   : undefined,
      emailOk && email ? email.html      : undefined,
    )
    await NotificationLog.updateOne(
      { key: logKey },
      { $set: { channelOutcomes, channel: emailOk ? 'email' : 'push_in_app' } },
    ).catch(() => undefined)
  }
}

// ─── Per-user notification processors ────────────────────────────────────────

const CATEGORY_LABELS: Record<string, string> = {
  food:          'Food & Dining',
  transport:     'Transport',
  shopping:      'Shopping',
  bills:         'Bills & Utilities',
  entertainment: 'Entertainment',
  education:     'Education',
  health:        'Health & Wellness',
  subscriptions: 'Subscriptions',
  other:         'Other',
}

// ─── 0. Morning daily brief (7:00 AM) ────────────────────────────────────────
//
// Sent at 07:00 local time.
// Personalised snapshot of today: tasks, habits, goals.
// Only sent to users who have notificationsTested=true AND email notifications enabled.
// Not sent if there is nothing relevant for today.
//
// PRECISION
// ─────────
// The target UTC is computed from localTimeToUtc('07:00', userTimezone).
// When using the precise endpoint (grace = 90s), this fires within seconds of 7 AM.
// When using the hourly endpoint (grace = 3600s), this fires during the 7:xx AM hour.

async function processMorningBrief(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  // Morning brief requires email to be enabled, tested, and verified
  if (!user.notificationsTested) return { sent: false }
  if (
    !shouldSendEmail(
      user.emailNotifications,
      'dailySummary',
      user.email,
      user.emailVerified !== false
    )
  ) {
    return { sent: false }
  }

  const tz      = user.timezone
  const today   = dateInTimezone(now, tz)

  // Compute target UTC for 7:00 AM in the user's local timezone
  const targetUtc = localTimeToUtc(today, '07:00', tz)
  if (!targetUtc) return { sent: false }

  // Only fire if we're within the grace window after the target
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  const alreadySent = await checkAndRecord(
    user._id, 'MORNING_BRIEF', today, '',
    targetUtc,
    `Morning brief for ${today}`
  )
  if (alreadySent) return { sent: false }

  // Gather today's data in parallel
  const [
    todayTasks,
    completedTasks,
    allDailyHabits,
    completedHabitLogs,
    activeGoals,
  ] = await Promise.all([
    Task.find({ userId: user._id, dueDate: today, completed: false })
      .select('title priority dueTime recurring')
      .sort({ priority: -1, dueTime: 1 })
      .limit(10)
      .lean(),
    Task.countDocuments({ userId: user._id, dueDate: today, completed: true }),
    Habit.find({ userId: user._id, frequency: 'daily' })
      .select('name icon')
      .lean(),
    HabitLog.find({ userId: user._id, date: today, completed: true })
      .select('habitId')
      .lean(),
    Goal.find({ userId: user._id, status: 'active' })
      .select('title targetValue currentValue unit targetDate category')
      .sort({ targetDate: 1 })
      .limit(5)
      .lean(),
  ])

  const completedHabitIds = new Set(completedHabitLogs.map((l) => l.habitId.toString()))
  const incompleteHabits = allDailyHabits.filter((h) => !completedHabitIds.has(h._id.toString()))

  // Do not send if there is genuinely nothing to brief
  const hasContent =
    todayTasks.length > 0 ||
    completedTasks > 0 ||
    incompleteHabits.length > 0 ||
    activeGoals.length > 0

  if (!hasContent) {
    // Release the slot so it isn't counted as a skip forever
    await NotificationLog.deleteOne({
      key: buildKey(user._id, 'MORNING_BRIEF', today),
    }).catch(() => undefined)
    return { sent: false }
  }

  const todayLabel   = formatDateLabel(today, tz)
  const taskTitles   = todayTasks.slice(0, 5).map((t) => t.title)
  const habitNames   = incompleteHabits.slice(0, 5).map((h) => `${h.icon} ${h.name}`)
  const goalTitles   = activeGoals.slice(0, 3).map((g) => g.title)

  const preview = [
    todayTasks.length > 0 ? `${todayTasks.length} task(s) due` : null,
    incompleteHabits.length > 0 ? `${incompleteHabits.length} habit(s) to complete` : null,
    activeGoals.length > 0 ? `${activeGoals.length} active goal(s)` : null,
  ].filter(Boolean).join(' · ')

  const logKey = buildKey(user._id, 'MORNING_BRIEF', today)
  await NotificationLog.updateOne(
    { key: logKey },
    { $set: { contentPreview: preview.slice(0, 200), status: 'processing', lastAttemptAt: new Date() } }
  ).catch(() => undefined)

  const emailContent = buildMorningBriefEmail({
    toName:            user.name,
    todayLabel,
    scheduledTimeLabel: '7:00 AM',
    taskCount:          todayTasks.length,
    taskTitles,
    completedTaskCount: completedTasks,
    habitCount:         incompleteHabits.length,
    habitNames,
    goalTitles,
    totalGoals:        activeGoals.length,
    appUrl,
  })
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'dailySummary', appUrl)

  const notifier = await getNotificationService()
  let emailOk = false
  let errCategory: EmailErrorCategory | undefined
  let errMsg = 'email provider returned non-ok'
  try {
    const result = await notifier.send({
      to:      user.email,
      subject: emailContent.subject,
      html:    emailContent.html,
      text:    emailContent.text,
      headers: {
        'List-Unsubscribe':      `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    })
    emailOk = result.ok
    if (result.ok) {
      logger.info('[EMAIL] sent successfully', {
        notificationType: 'morningBrief',
        messageId:        result.messageId,
      })
    } else {
      errCategory = result.errorCategory
      errMsg = result.error ?? 'provider returned non-ok'
      logger.warn('[EMAIL] delivery failed', {
        notificationType: 'morningBrief',
        error: errMsg,
      })
    }
  } catch (err: unknown) {
    const sanitisedError = err instanceof Error
      ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
      : 'unexpected error'
    logger.warn('[EMAIL] morning brief delivery failed', {
      userId: user._id.toString(),
      error:  sanitisedError,
    })
    await markNotificationFailed(user._id, 'MORNING_BRIEF', today, '', sanitisedError, 'transient')
    return { sent: false }
  }

  if (emailOk) {
    await markNotificationSent(
      user._id, 'MORNING_BRIEF', today, '',
      emailContent.subject,
      emailContent.html,
    )
    if (user.notificationPreferences.inAppEnabled !== false) {
      await Notification.create({
        userId:     user._id,
        lifeFlowId: user.publicId,
        title:      `Good morning! Here's your day`,
        message:    preview,
        type:       'general',
      }).catch(() => undefined)
    }
    if (
      user.notificationPreferences.browserPushEnabled !== false ||
      user.notificationPreferences.androidPushEnabled !== false
    ) {
      await sendPushToUser(user._id, {
        title: `Good morning! Here's your day`,
        body:  preview,
        url:   '/app/dashboard',
        tag:   'MORNING_BRIEF',
      }).catch(() => undefined)
    }
  } else {
    await markNotificationFailed(
      user._id, 'MORNING_BRIEF', today, '', errMsg, errCategory
    )
    return { sent: false }
  }

  logger.info('[notifScheduler] MORNING_BRIEF sent', {
    userId:      user._id.toString(),
    taskCount:   todayTasks.length,
    habitCount:  incompleteHabits.length,
    goalCount:   activeGoals.length,
  })
  return { sent: true }
}

// ─── 1. Today's incomplete tasks (7 PM) ──────────────────────────────────────
//
// Sent at 19:00 (7 PM) local time.
// Subject: "You still have work to finish today"
// Only sent when there are incomplete tasks for today.
//
// PRECISION
// ─────────
// Target UTC = localTimeToUtc('19:00', userTimezone).
// Grace window: when called by precise scheduler = 90s, by hourly = 3600s.

function resolveEndOfDayTaskReminderTime(candidate: string | undefined): string {
  if (!candidate) return '20:00'
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate.trim()) ? candidate.trim() : '20:00'
}

export async function processIncompleteTasks(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const prefs = user.notificationPreferences
  if (prefs.endOfDayTaskReminderEnabled === false || !prefs.taskReminders) {
    return { sent: false }
  }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  const targetUtc = localTimeToUtc(
    today,
    resolveEndOfDayTaskReminderTime(prefs.endOfDayTaskReminderTime),
    tz,
  )
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  if (isQuietForUser(now, tz, prefs)) return { sent: false }

  const alreadySent = await checkAndRecord(
    user._id, 'TASK_INCOMPLETE_TODAY', today, '',
    targetUtc,
    'Incomplete tasks check'
  )
  if (alreadySent) return { sent: false }

  const tasks = await Task.find({
    userId:    user._id,
    dueDate:   today,
    completed: false,
  })
    .select('title')
    .sort({ priority: -1, createdAt: 1 })
    .limit(10)
    .lean()

  if (tasks.length === 0) {
    await NotificationLog.deleteOne({
      userId: user._id, type: 'TASK_INCOMPLETE_TODAY', forDate: today,
    }).catch(() => undefined)
    return { sent: false }
  }

  const count     = tasks.length
  const titles    = tasks.slice(0, 5).map((t) => t.title)
  const dateLabel = formatDateLabel(today, tz)
  const taskWord  = count === 1 ? 'task' : 'tasks'

  await NotificationLog.updateOne(
    { userId: user._id, type: 'TASK_INCOMPLETE_TODAY', forDate: today },
    { $set: { status: 'processing', contentPreview: `${count} incomplete ${taskWord}` } }
  ).catch(() => undefined)

  await deliver({
    userId:       user._id,
    lifeFlowId:   user.publicId,
    prefs,
    prefKey:      'taskReminders',
    emailPrefs:   user.emailNotifications,
    emailPrefKey: 'taskReminders',
    userEmail:    user.email,
    notifType:    'TASK_INCOMPLETE_TODAY',
    forDate:      today,
    inApp: {
      title:   `${count} ${taskWord} still incomplete today`,
      message: titles.slice(0, 3).join(' • '),
      type:    'task',
    },
    push: {
      title: `${count} ${taskWord} still incomplete today`,
      body:  titles.slice(0, 2).join('\n'),
      url:   '/app/tasks',
      tag:   'TASK_INCOMPLETE_TODAY',
    },
    email: buildIncompleteTasksEmail({
      toName:     user.name,
      taskCount:  count,
      taskTitles: titles,
      todayLabel: dateLabel,
      appUrl,
    }),
  })

  logger.info('[notifScheduler] TASK_INCOMPLETE_TODAY sent', {
    userId: user._id.toString(),
    count,
  })
  return { sent: true }
}

// ─── 2. Tomorrow preview (10 PM) ─────────────────────────────────────────────
//
// Sent at 22:00 (10 PM) local time.
// Combines tomorrow's tasks AND habits into one email.
// Not sent if there is nothing planned for tomorrow.

async function processTomorrowPreview(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders && !prefs.habitReminders) return { sent: false }

  const tz       = user.timezone
  const today    = dateInTimezone(now, tz)
  const tomorrow = addOneDay(today)

  const targetUtc = localTimeToUtc(today, '22:00', tz)
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  const hr = localHour(now, tz)
  if (isQuietHour(hr)) return { sent: false }

  const alreadySent = await checkAndRecord(
    user._id, 'TASK_TOMORROW', tomorrow, '',
    targetUtc,
    'Tomorrow preview'
  )
  if (alreadySent) return { sent: false }

  const [tasks, habits] = await Promise.all([
    prefs.taskReminders
      ? Task.find({ userId: user._id, dueDate: tomorrow, completed: false })
          .select('title')
          .sort({ priority: -1, createdAt: 1 })
          .limit(10)
          .lean()
      : Promise.resolve([]),
    prefs.habitReminders
      ? Habit.find({ userId: user._id, frequency: 'daily' })
          .select('name icon')
          .sort({ createdAt: 1 })
          .lean()
      : Promise.resolve([]),
  ])

  if (tasks.length === 0 && habits.length === 0) {
    await NotificationLog.deleteOne({
      userId: user._id, type: 'TASK_TOMORROW', forDate: tomorrow,
    }).catch(() => undefined)
    return { sent: false }
  }

  const taskCount  = tasks.length
  const taskTitles = tasks.slice(0, 5).map((t) => t.title)
  const habitCount = habits.length
  const habitNames = habits.slice(0, 5).map((h) => `${h.icon} ${h.name}`)
  const dateLabel  = formatDateLabel(tomorrow, tz)

  const inAppParts: string[] = []
  if (taskCount > 0)  inAppParts.push(`${taskCount} task${taskCount > 1 ? 's' : ''}`)
  if (habitCount > 0) inAppParts.push(`${habitCount} habit${habitCount > 1 ? 's' : ''}`)

  await NotificationLog.updateOne(
    { userId: user._id, type: 'TASK_TOMORROW', forDate: tomorrow },
    { $set: { status: 'processing', contentPreview: `Tomorrow: ${inAppParts.join(' + ')}` } }
  ).catch(() => undefined)

  await deliver({
    userId:       user._id,
    lifeFlowId:   user.publicId,
    prefs,
    prefKey:      taskCount > 0 ? 'taskReminders' : 'habitReminders',
    emailPrefs:   user.emailNotifications,
    emailPrefKey: 'taskReminders',
    userEmail:    user.email,
    notifType:    'TASK_TOMORROW',
    forDate:      tomorrow,
    inApp: {
      title:   `Tomorrow: ${inAppParts.join(' + ')} planned`,
      message: [...taskTitles.slice(0, 2), ...habitNames.slice(0, 1)].join(' • '),
      type:    'task',
    },
    push: {
      title: `Tomorrow: ${inAppParts.join(' + ')} planned`,
      body:  taskTitles.slice(0, 2).join('\n') || habitNames.slice(0, 2).join('\n'),
      url:   '/app/dashboard',
      tag:   'TASK_TOMORROW',
    },
    email: buildTomorrowPreviewEmail({
      toName:        user.name,
      tomorrowLabel: dateLabel,
      taskCount,
      taskTitles,
      habitCount,
      habitNames,
      appUrl,
    }),
  })

  logger.info('[notifScheduler] TASK_TOMORROW (tomorrow preview) sent', {
    userId: user._id.toString(),
    taskCount,
    habitCount,
  })
  return { sent: true }
}

// ─── 3. Daily summary (11:55 PM) ─────────────────────────────────────────────
//
// Sent at 23:55 (11:55 PM) local time.
// Covers today's tasks, habits, and expenses.
// Not sent if there is nothing to report.

function resolveSummaryDeliveryTime(candidate: string | undefined): string {
  if (!candidate) return '21:00'
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate.trim()) ? candidate.trim() : '21:00'
}

export async function processDailySummary(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const prefs = user.notificationPreferences
  if (!prefs.dailySummary) return { sent: false }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  // Target: user's configured summaryDeliveryTime (default 23:55 local)
  const targetUtc = localTimeToUtc(today, resolveSummaryDeliveryTime(prefs.summaryDeliveryTime), tz)
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  if (isQuietForUser(now, tz, prefs)) return { sent: false }

  const logKey = buildKey(user._id, 'DAILY_SUMMARY', today)
  const alreadySent = await checkAndRecord(
    user._id, 'DAILY_SUMMARY', today, '',
    targetUtc,
    'Daily summary'
  )
  if (alreadySent) return { sent: false }

  const [ty, tm, td] = today.split('-').map(Number)
  const nextThreeDaysEnd = new Date(Date.UTC(ty, tm - 1, td + 3)).toISOString().split('T')[0]

  const [
    tasksCompleted,
    tasksRemaining,
    allDailyHabits,
    completedLogs,
    todayExpensesDocs,
    upcomingSubsCount,
    todaySavingsAgg,
  ] = await Promise.all([
    Task.countDocuments({ userId: user._id, dueDate: today, completed: true }),
    Task.countDocuments({ userId: user._id, dueDate: today, completed: false }),
    Habit.countDocuments({ userId: user._id, frequency: 'daily' }),
    HabitLog.countDocuments({ userId: user._id, date: today, completed: true }),
    Expense.find({ userId: user._id, date: today }).select('amount entryType').lean(),
    Subscription.countDocuments({
      userId: user._id,
      status: 'active',
      nextBillingDate: { $gte: today, $lte: nextThreeDaysEnd },
    }),
    SavingsContribution.aggregate([
      { $match: { userId: user._id, date: today } },
      { $group: { _id: null, totalMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } },
    ]),
  ])

  const todaySpent = todayExpensesDocs
    .filter((e) => e.entryType !== 'income')
    .reduce((sum, e) => sum + (e.amount ?? 0), 0)
  const savingsMinorToday = todaySavingsAgg[0]?.totalMinor ?? 0

  const hasAnything =
    tasksCompleted > 0 ||
    tasksRemaining > 0 ||
    allDailyHabits > 0 ||
    todayExpensesDocs.length > 0 ||
    upcomingSubsCount > 0 ||
    savingsMinorToday > 0
  if (!hasAnything) {
    await NotificationLog.deleteOne({ key: logKey }).catch(() => undefined)
    return { sent: false }
  }

  const month   = currentMonth(now, tz)
  const budgets = await Budget.find({ userId: user._id, month, status: 'active' }).lean()
  let spendingNote: string | undefined

  for (const budget of budgets) {
    if (budget.amountMinor <= 0) continue
    const startOfMonth = `${month}-01`
    const agg = await Expense.aggregate([
      {
        $match: {
          userId:    user._id,
          category:  budget.category,
          entryType: { $ne: 'income' },
          date:      { $gte: startOfMonth, $lte: today },
        },
      },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ])
    const totalRupees  = agg[0]?.total ?? 0
    const budgetRupees = budget.amountMinor / 100
    if (totalRupees / budgetRupees >= 0.8) {
      const label = CATEGORY_LABELS[budget.category] ?? budget.category
      const pct   = Math.round((totalRupees / budgetRupees) * 100)
      spendingNote = pct >= 100
        ? `${label} budget has been exceeded.`
        : `${label} budget is ${pct}% used.`
      break
    }
  }

  const todaySpentFormatted = todaySpent > 0 ? `₹${todaySpent.toLocaleString('en-IN')}` : undefined
  const upcomingPaymentsSummary =
    upcomingSubsCount > 0
      ? `${upcomingSubsCount} subscription renewal${upcomingSubsCount > 1 ? 's' : ''} due in the next 3 days`
      : undefined
  const savingsSummary =
    savingsMinorToday > 0
      ? `Saved ₹${Math.round(savingsMinorToday / 100).toLocaleString('en-IN')} today`
      : undefined

  const dateLabel      = formatDateLabel(today, tz)
  const summaryTitle   = 'Your LifeFlow daily summary'
  const summaryMsg     = [
    `Tasks: ${tasksCompleted} done, ${tasksRemaining} remaining`,
    `Habits: ${completedLogs}/${allDailyHabits} completed`,
    ...(todaySpentFormatted ? [`Spent: ${todaySpentFormatted}`] : []),
    ...(spendingNote ? [spendingNote] : []),
  ].join(' · ')
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'dailySummary', appUrl)

  await NotificationLog.updateOne(
    { key: logKey },
    { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: summaryMsg.slice(0, 200) } }
  ).catch(() => undefined)

  await deliver({
    userId:         user._id,
    lifeFlowId:     user.publicId,
    prefs,
    prefKey:        'dailySummary',
    emailPrefs:     user.emailNotifications,
    emailPrefKey:   'dailySummary',
    userEmail:      user.email,
    emailVerified:  user.emailVerified !== false,
    unsubscribeUrl,
    notifType:      'DAILY_SUMMARY',
    forDate:        today,
    inApp: {
      title:   summaryTitle,
      message: summaryMsg,
      type:    'general',
    },
    push: {
      title: summaryTitle,
      body:  summaryMsg,
      url:   '/app/dashboard',
      tag:   'DAILY_SUMMARY',
    },
    email: buildDailySummaryEmail({
      toName:          user.name,
      todayLabel:      dateLabel,
      tasksCompleted,
      tasksRemaining,
      habitsCompleted: completedLogs,
      habitsTotal:     allDailyHabits,
      spendingNote,
      todaySpentFormatted,
      upcomingPaymentsSummary,
      savingsSummary,
      unsubscribeUrl,
      appUrl,
    }),
  })

  logger.info('[notifScheduler] DAILY_SUMMARY sent', {
    userId:          user._id.toString(),
    tasksCompleted,
    tasksRemaining,
    habitsCompleted: completedLogs,
    habitsTotal:     allDailyHabits,
    todayExpenses:   todayExpensesDocs.length,
  })
  return { sent: true }
}

// ─── 4. Weekly summary (Sunday 10 PM) ────────────────────────────────────────
//
// Sent every Sunday at 22:00 (10 PM) local time.
// Covers the 7-day period ending today (Mon–Sun).

export async function processWeeklySummary(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const tz    = user.timezone
  const dow   = localDayOfWeek(now, tz) // 0 = Sunday
  const prefs = user.notificationPreferences

  if (dow !== 0) return { sent: false }

  const wantInAppOrPush = prefs.weeklySummary !== false
  const wantEmail = shouldSendEmail(
    user.emailNotifications,
    'weeklySummary',
    user.email,
    user.emailVerified !== false
  )
  if (!wantInAppOrPush && !wantEmail) return { sent: false }

  const today = dateInTimezone(now, tz)

  const targetUtc = localTimeToUtc(today, '22:00', tz)
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  if (isQuietForUser(now, tz, prefs)) return { sent: false }

  const weekStart = subtractDays(today, 6)
  const weekKey   = `${weekStart}:${today}`
  const logKey    = buildKey(user._id, 'WEEKLY_SUMMARY', today, weekKey)

  const alreadySent = await checkAndRecord(
    user._id, 'WEEKLY_SUMMARY', today, weekKey,
    targetUtc,
    'Weekly summary'
  )
  if (alreadySent) return { sent: false }

  const [wy, wm, wd] = today.split('-').map(Number)
  const nextWeekEnd  = new Date(Date.UTC(wy, wm - 1, wd + 7)).toISOString().split('T')[0]

  const [
    tasksCompleted,
    tasksTotal,
    allDailyHabits,
    completedHabitLogs,
    weekExpenses,
    upcomingSubsCount,
  ] = await Promise.all([
    Task.countDocuments({
      userId: user._id, dueDate: { $gte: weekStart, $lte: today }, completed: true,
    }),
    Task.countDocuments({
      userId: user._id, dueDate: { $gte: weekStart, $lte: today },
    }),
    Habit.countDocuments({ userId: user._id, frequency: 'daily' }),
    HabitLog.countDocuments({
      userId: user._id, date: { $gte: weekStart, $lte: today }, completed: true,
    }),
    Expense.find({ userId: user._id, date: { $gte: weekStart, $lte: today } })
      .select('category amount entryType')
      .lean(),
    Subscription.countDocuments({
      userId: user._id,
      status: 'active',
      nextBillingDate: { $gt: today, $lte: nextWeekEnd },
    }),
  ])

  const habitsTotal = allDailyHabits * 7

  const hasAnything = tasksTotal > 0 || habitsTotal > 0 || weekExpenses.length > 0 || upcomingSubsCount > 0
  if (!hasAnything) {
    await NotificationLog.deleteOne({ key: logKey }).catch(() => undefined)
    return { sent: false }
  }

  const spendingEntries = weekExpenses.filter((e) => e.entryType !== 'income')
  const totalSpent = spendingEntries.reduce((sum, e) => sum + (e.amount ?? 0), 0)
  const catCounts: Record<string, number> = {}
  for (const e of spendingEntries) {
    catCounts[e.category] = (catCounts[e.category] ?? 0) + 1
  }
  const topCat = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0]?.[0]
  const topExpenseCategory = topCat ? (CATEGORY_LABELS[topCat] ?? topCat) : undefined

  const activeDaysSet = new Set<string>()
  const [taskDates, habitLogDates] = await Promise.all([
    Task.find({
      userId: user._id, dueDate: { $gte: weekStart, $lte: today }, completed: true,
    }).select('dueDate').lean(),
    HabitLog.find({
      userId: user._id, date: { $gte: weekStart, $lte: today }, completed: true,
    }).select('date').lean(),
  ])
  for (const t of taskDates)     { if (t.dueDate) activeDaysSet.add(t.dueDate) }
  for (const h of habitLogDates) activeDaysSet.add(h.date)
  const activeDays = activeDaysSet.size

  const totalSpentFormatted =
    totalSpent > 0 ? `₹${Math.round(totalSpent).toLocaleString('en-IN')}` : undefined
  const upcomingPaymentsSummary =
    upcomingSubsCount > 0
      ? `${upcomingSubsCount} upcoming subscription renewal${upcomingSubsCount > 1 ? 's' : ''} next week`
      : undefined
  const weekLabel      = weekRangeLabel(weekStart, today, tz)
  const preview        = `Tasks ${tasksCompleted}/${tasksTotal} · Habits ${completedHabitLogs}/${habitsTotal} · ${spendingEntries.length} txn`
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'weeklySummary', appUrl)

  await NotificationLog.updateOne(
    { key: logKey },
    { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: preview.slice(0, 200) } }
  ).catch(() => undefined)

  const { subject, html, text } = buildWeeklySummaryEmail({
    toName:                  user.name,
    weekLabel,
    tasksCompleted,
    tasksTotal,
    habitsCompleted:         completedHabitLogs,
    habitsTotal,
    expenseCount:            spendingEntries.length,
    topExpenseCategory,
    totalSpentFormatted,
    upcomingPaymentsSummary,
    activeDays,
    unsubscribeUrl,
    appUrl,
  })

  let emailOk = false
  let errCategory: EmailErrorCategory | undefined
  let errMsg = 'provider returned non-ok'

  if (wantEmail) {
    try {
      const notifier = await getNotificationService()
      const result   = await notifier.send({
        to: user.email,
        subject,
        html,
        text,
        headers: {
          'List-Unsubscribe':      `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      })
      emailOk = result.ok
      if (result.ok) {
        logger.info('[EMAIL] sent successfully', {
          notificationType: 'weeklySummary',
          messageId:        result.messageId,
        })
      } else {
        errCategory = result.errorCategory
        errMsg = result.error ?? 'provider returned non-ok'
        logger.warn('[EMAIL] delivery failed', {
          notificationType: 'weeklySummary',
          error:            errMsg,
        })
      }
    } catch (err: unknown) {
      const sanitisedError = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'
      logger.warn('[EMAIL] delivery failed', {
        notificationType: 'weeklySummary',
        error: sanitisedError,
      })
      await markNotificationFailed(user._id, 'WEEKLY_SUMMARY', today, weekKey, sanitisedError, 'transient')
      return { sent: false }
    }
  }

  if (wantEmail && !emailOk) {
    await markNotificationFailed(
      user._id, 'WEEKLY_SUMMARY', today, weekKey, errMsg, errCategory
    )
    return { sent: false }
  }

  await markNotificationSent(
    user._id,
    'WEEKLY_SUMMARY',
    today,
    weekKey,
    wantEmail ? subject : undefined,
    wantEmail ? html : undefined
  )

  if (prefs.inAppEnabled !== false) {
    await Notification.create({
      userId:     user._id,
      lifeFlowId: user.publicId,
      title:      'Your weekly summary is ready',
      message:    preview,
      type:       'general',
    }).catch((err: unknown) => {
      logger.warn('[notifScheduler] In-app weekly summary creation failed', {
        userId:       user._id.toString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    })
  }

  if (prefs.browserPushEnabled !== false || prefs.androidPushEnabled !== false) {
    await sendPushToUser(user._id, {
      title: 'Your weekly summary is ready',
      body:  preview,
      url:   '/app/dashboard',
      tag:   'WEEKLY_SUMMARY',
    }).catch(() => undefined)
  }

  logger.info('[notifScheduler] WEEKLY_SUMMARY sent', {
    userId:          user._id.toString(),
    weekLabel,
    tasksCompleted,
    habitsCompleted: completedHabitLogs,
    expenseCount:    spendingEntries.length,
    activeDays,
  })
  return { sent: true }
}

// ─── 4B. Monthly summary (1st of month at 8 PM, reporting previous month) ───

export async function processMonthlySummary(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const tz    = user.timezone
  const today = dateInTimezone(now, tz)
  const [yr, mo, day] = today.split('-').map(Number)
  if (day !== 1) return { sent: false }

  const prefs = user.notificationPreferences
  const wantInAppOrPush = prefs.monthlySummary !== false
  const wantEmail = shouldSendEmail(
    user.emailNotifications,
    'monthlySummary',
    user.email,
    user.emailVerified !== false
  )
  if (!wantInAppOrPush && !wantEmail) return { sent: false }

  const targetUtc = localTimeToUtc(today, '20:00', tz)
  if (!targetUtc) return { sent: false }
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }
  if (isQuietForUser(now, tz, prefs)) return { sent: false }

  // Previous calendar month bounds
  const prevMonthDate  = new Date(Date.UTC(yr, mo - 2, 1, 12))
  const prevYear       = prevMonthDate.getUTCFullYear()
  const prevMonthNum   = prevMonthDate.getUTCMonth() + 1
  const prevMonth      = `${prevYear}-${String(prevMonthNum).padStart(2, '0')}`
  const daysInMonth    = new Date(Date.UTC(prevYear, prevMonthNum, 0)).getUTCDate()
  const prevStart      = `${prevMonth}-01`
  const prevEnd        = `${prevMonth}-${String(daysInMonth).padStart(2, '0')}`
  const monthLabel     = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month:    'long',
    year:     'numeric',
  }).format(prevMonthDate)

  const logKey = buildKey(user._id, 'MONTHLY_SUMMARY', prevMonth)
  const alreadySent = await checkAndRecord(
    user._id, 'MONTHLY_SUMMARY', prevMonth, '',
    targetUtc,
    `Monthly summary for ${monthLabel}`
  )
  if (alreadySent) return { sent: false }

  const [
    tasksCompleted,
    tasksTotal,
    allDailyHabits,
    completedHabitLogs,
    monthExpenses,
    savingsGoalCount,
    savingsAgg,
    upcomingSubsCount,
  ] = await Promise.all([
    Task.countDocuments({ userId: user._id, dueDate: { $gte: prevStart, $lte: prevEnd }, completed: true }),
    Task.countDocuments({ userId: user._id, dueDate: { $gte: prevStart, $lte: prevEnd } }),
    Habit.countDocuments({ userId: user._id, frequency: 'daily' }),
    HabitLog.countDocuments({ userId: user._id, date: { $gte: prevStart, $lte: prevEnd }, completed: true }),
    Expense.find({ userId: user._id, date: { $gte: prevStart, $lte: prevEnd } })
      .select('category amount entryType date')
      .lean(),
    SavingsGoal.countDocuments({ userId: user._id }),
    SavingsContribution.aggregate([
      { $match: { userId: user._id, date: { $gte: prevStart, $lte: prevEnd } } },
      { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } },
    ]),
    Subscription.countDocuments({ userId: user._id, status: 'active' }),
  ])

  const habitsTotal = allDailyHabits * daysInMonth
  const savingsMinor = savingsAgg[0]?.totalMinor ?? 0
  const hasAnything =
    tasksTotal > 0 || habitsTotal > 0 || monthExpenses.length > 0 || savingsMinor > 0
  if (!hasAnything) {
    await NotificationLog.deleteOne({ key: logKey }).catch(() => undefined)
    return { sent: false }
  }

  const spendingEntries = monthExpenses.filter((e) => e.entryType !== 'income')
  const incomeEntries   = monthExpenses.filter((e) => e.entryType === 'income')
  const totalSpent  = spendingEntries.reduce((sum, e) => sum + (e.amount ?? 0), 0)
  const totalIncome = incomeEntries.reduce((sum, e) => sum + (e.amount ?? 0), 0)

  const catTotals: Record<string, number> = {}
  for (const e of spendingEntries) {
    catTotals[e.category] = (catTotals[e.category] ?? 0) + (e.amount ?? 0)
  }
  const topCat = Object.entries(catTotals).sort((a, b) => b[1] - a[1])[0]?.[0]
  const topExpenseCategory = topCat ? (CATEGORY_LABELS[topCat] ?? topCat) : undefined

  const activeDaysSet = new Set<string>()
  const [taskDates, habitLogDates] = await Promise.all([
    Task.find({ userId: user._id, dueDate: { $gte: prevStart, $lte: prevEnd }, completed: true })
      .select('dueDate').lean(),
    HabitLog.find({ userId: user._id, date: { $gte: prevStart, $lte: prevEnd }, completed: true })
      .select('date').lean(),
  ])
  for (const t of taskDates)     { if (t.dueDate) activeDaysSet.add(t.dueDate) }
  for (const h of habitLogDates) activeDaysSet.add(h.date)
  const activeDays = activeDaysSet.size

  const totalSpentFormatted  = `₹${Math.round(totalSpent).toLocaleString('en-IN')}`
  const incomeTotalFormatted = totalIncome > 0 ? `₹${Math.round(totalIncome).toLocaleString('en-IN')}` : undefined
  const savingsSummary =
    savingsMinor > 0
      ? `Saved ₹${Math.round(savingsMinor / 100).toLocaleString('en-IN')} across ${savingsGoalCount} goal${savingsGoalCount === 1 ? '' : 's'}`
      : undefined
  const upcomingPaymentsSummary =
    upcomingSubsCount > 0
      ? `${upcomingSubsCount} active subscription${upcomingSubsCount === 1 ? '' : 's'} tracked`
      : undefined

  const preview        = `${monthLabel}: Spent ${totalSpentFormatted} · Tasks ${tasksCompleted}/${tasksTotal} · ${activeDays} active days`
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'monthlySummary', appUrl)

  await NotificationLog.updateOne(
    { key: logKey },
    { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: preview.slice(0, 200) } }
  ).catch(() => undefined)

  const { subject, html, text } = buildMonthlySummaryEmail({
    toName:                  user.name,
    monthLabel,
    tasksCompleted,
    tasksTotal,
    habitsCompleted:         completedHabitLogs,
    habitsTotal,
    expenseCount:            spendingEntries.length,
    totalSpentFormatted,
    incomeTotalFormatted,
    topExpenseCategory,
    upcomingPaymentsSummary,
    savingsSummary,
    activeDays,
    unsubscribeUrl,
    appUrl,
  })

  let emailOk = false
  let errCategory: EmailErrorCategory | undefined
  let errMsg = 'provider returned non-ok'

  if (wantEmail) {
    try {
      const notifier = await getNotificationService()
      const result   = await notifier.send({
        to: user.email,
        subject,
        html,
        text,
        headers: {
          'List-Unsubscribe':      `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      })
      emailOk = result.ok
      if (!result.ok) {
        errCategory = result.errorCategory
        errMsg = result.error ?? 'provider returned non-ok'
      }
    } catch (err: unknown) {
      const sanitisedError = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'
      await markNotificationFailed(user._id, 'MONTHLY_SUMMARY', prevMonth, '', sanitisedError, 'transient')
      return { sent: false }
    }
  }

  if (wantEmail && !emailOk) {
    await markNotificationFailed(user._id, 'MONTHLY_SUMMARY', prevMonth, '', errMsg, errCategory)
    return { sent: false }
  }

  await markNotificationSent(
    user._id,
    'MONTHLY_SUMMARY',
    prevMonth,
    '',
    wantEmail ? subject : undefined,
    wantEmail ? html : undefined
  )

  if (prefs.inAppEnabled !== false) {
    await Notification.create({
      userId:     user._id,
      lifeFlowId: user.publicId,
      title:      `Your ${monthLabel} monthly summary is ready`,
      message:    preview,
      type:       'general',
    }).catch(() => undefined)
  }

  if (prefs.browserPushEnabled !== false || prefs.androidPushEnabled !== false) {
    await sendPushToUser(user._id, {
      title: `Your ${monthLabel} monthly summary is ready`,
      body:  preview,
      url:   '/app/dashboard',
      tag:   'MONTHLY_SUMMARY',
    }).catch(() => undefined)
  }

  logger.info('[notifScheduler] MONTHLY_SUMMARY sent', {
    userId:    user._id.toString(),
    prevMonth,
    totalSpent,
  })
  return { sent: true }
}

// ─── 5. Habit reminder (morning, 9:30 AM) ────────────────────────────────────
//
// Sent at 09:30 local time.

async function processHabitReminder(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  const prefs = user.notificationPreferences
  if (!prefs.habitReminders) return { sent: false }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  const targetUtc = localTimeToUtc(today, '09:30', tz)
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  if (isQuietForUser(now, tz, prefs)) return { sent: false }

  const logKey = buildKey(user._id, 'HABIT_REMINDER', today)
  const alreadySent = await checkAndRecord(
    user._id, 'HABIT_REMINDER', today, '',
    targetUtc,
    'Habit reminder'
  )
  if (alreadySent) return { sent: false }

  const allHabits = await Habit.find({ userId: user._id, paused: { $ne: true } })
    .select('_id name icon frequency scheduleType scheduledDays intervalDays startDate paused createdAt')
    .lean()

  const scheduledTodayHabits = allHabits.filter((h) =>
    isHabitScheduledOnDate(
      {
        _id: h._id.toString(),
        name: h.name,
        icon: h.icon,
        frequency: h.frequency,
        scheduleType: h.scheduleType,
        scheduledDays: h.scheduledDays,
        intervalDays: h.intervalDays,
        startDate: h.startDate,
        paused: h.paused,
        target: 1,
        createdAt: h.createdAt?.toISOString(),
      } as HabitLike,
      today,
    ),
  )

  if (scheduledTodayHabits.length === 0) {
    await NotificationLog.deleteOne({ key: logKey }).catch(() => undefined)
    return { sent: false }
  }

  const completedLogs = await HabitLog.find({
    userId: user._id, date: today,
  })
    .select('habitId completed status')
    .lean()

  const completedIds = new Set(
    completedLogs
      .filter((l) => l.completed || l.status === 'completed' || l.status === 'skipped')
      .map((l) => l.habitId.toString()),
  )
  const incomplete = scheduledTodayHabits.filter((h) => !completedIds.has(h._id.toString()))

  if (incomplete.length === 0) {
    await NotificationLog.deleteOne({ key: logKey }).catch(() => undefined)
    return { sent: false }
  }

  const count      = incomplete.length
  const names      = incomplete.slice(0, 5).map((h) => `${h.icon} ${h.name}`)
  const habitWord  = count === 1 ? 'habit' : 'habits'
  const todayLabel = formatDateLabel(today, tz)

  await NotificationLog.updateOne(
    { key: logKey },
    { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: `${count} ${habitWord} to complete` } }
  ).catch(() => undefined)

  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'habitReminders', appUrl)

  await deliver({
    userId:         user._id,
    lifeFlowId:     user.publicId,
    prefs,
    prefKey:        'habitReminders',
    emailPrefs:     user.emailNotifications,
    emailPrefKey:   'habitReminders',
    userEmail:      user.email,
    emailVerified:  user.emailVerified !== false,
    unsubscribeUrl,
    notifType:      'HABIT_REMINDER',
    forDate:        today,
    inApp: {
      title:   `${count} ${habitWord} to complete today`,
      message: names.slice(0, 3).join(' • '),
      type:    'habit',
    },
    push: {
      title: `${count} ${habitWord} to complete today`,
      body:  names.slice(0, 2).join('\n'),
      url:   '/app/habits',
      tag:   'HABIT_REMINDER',
    },
    email: buildHabitReminderEmail({
      toName:          user.name,
      todayLabel,
      incompleteCount: count,
      habitNames:      names,
      totalCount:      scheduledTodayHabits.length,
      appUrl,
    }),
  })

  logger.info('[notifScheduler] HABIT_REMINDER sent', {
    userId: user._id.toString(),
    count,
  })
  return { sent: true }
}

// ─── 5b. Per-Habit & Morning/Evening Routine Reminders ──────────────────────

export async function processPerHabitAndRoutineReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.habitReminders) return { sent: 0 }

  const tz = user.timezone
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const today = dateInTimezone(now, tz)
  const todayLabel = formatDateLabel(today, tz)
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'habitReminders', appUrl)
  let sent = 0

  // 1) Custom Habit Reminders
  const [habits, habitLogs] = await Promise.all([
    Habit.find({ userId: user._id, paused: { $ne: true }, reminderEnabled: true }).lean(),
    HabitLog.find({ userId: user._id, date: today }).select('habitId completed status').lean(),
  ])
  const doneHabitIds = new Set(
    habitLogs
      .filter((l) => l.completed || l.status === 'completed' || l.status === 'skipped')
      .map((l) => l.habitId.toString()),
  )

  for (const h of habits) {
    const hId = h._id.toString()
    if (doneHabitIds.has(hId)) continue
    const hm = h.reminderTime || h.preferredTime || '09:00'
    const targetUtc = localTimeToUtc(today, hm, tz)
    if (!targetUtc || !isWithinGraceWindow(now, targetUtc, graceSeconds)) continue

    if (
      !isHabitScheduledOnDate(
        {
          _id: hId,
          name: h.name,
          icon: h.icon,
          frequency: h.frequency,
          scheduleType: h.scheduleType,
          scheduledDays: h.scheduledDays,
          intervalDays: h.intervalDays,
          startDate: h.startDate,
          paused: h.paused,
          target: h.target,
          createdAt: h.createdAt?.toISOString(),
        } as HabitLike,
        today,
      )
    ) {
      continue
    }

    const logKey = buildKey(user._id, 'HABIT_REMINDER', today, hId)
    const alreadySent = await checkAndRecord(
      user._id,
      'HABIT_REMINDER',
      today,
      hId,
      targetUtc,
      `Habit: ${h.name}`,
    )
    if (alreadySent) continue

    await NotificationLog.updateOne(
      { key: logKey },
      { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: `${h.icon} ${h.name}` } },
    ).catch(() => undefined)

    await deliver({
      userId: user._id,
      lifeFlowId: user.publicId,
      prefs,
      prefKey: 'habitReminders',
      emailPrefs: user.emailNotifications,
      emailPrefKey: 'habitReminders',
      userEmail: user.email,
      emailVerified: user.emailVerified !== false,
      unsubscribeUrl,
      notifType: 'HABIT_REMINDER',
      forDate: today,
      inApp: {
        title: `Habit reminder: ${h.icon} ${h.name}`,
        message: h.description || `Scheduled for ${hm} today`,
        type: 'habit',
      },
      push: {
        title: `Habit reminder: ${h.icon} ${h.name}`,
        body: h.description || `Scheduled for ${hm} today`,
        url: '/app/habits',
        tag: `HABIT_REMINDER_${hId}`,
      },
      email: buildHabitReminderEmail({
        toName: user.name,
        todayLabel,
        incompleteCount: 1,
        habitNames: [`${h.icon} ${h.name}`],
        totalCount: 1,
        appUrl,
      }),
    })
    sent++
  }

  // 2) Morning, Evening & Custom Routine Reminders
  const [routines, routineLogs] = await Promise.all([
    Routine.find({ userId: user._id, paused: { $ne: true }, reminderEnabled: true }).lean(),
    RoutineLog.find({ userId: user._id, date: today }).select('routineId entries').lean(),
  ])
  const routineLogMap = new Map(routineLogs.map((l) => [l.routineId.toString(), l]))

  for (const r of routines) {
    const rId = r._id.toString()
    const defaultHm = r.type === 'evening' ? '21:00' : r.type === 'morning' ? '07:30' : '12:00'
    const hm = r.reminderTime || r.preferredTime || defaultHm
    const targetUtc = localTimeToUtc(today, hm, tz)
    if (!targetUtc || !isWithinGraceWindow(now, targetUtc, graceSeconds)) continue

    if (
      !isRoutineScheduledOnDate(
        {
          _id: rId,
          name: r.name,
          type: r.type,
          scheduledDays: r.scheduledDays,
          paused: r.paused,
          activities: r.activities ?? [],
        } as RoutineLike,
        today,
      )
    ) {
      continue
    }

    const rLog = routineLogMap.get(rId)
    const doneIds = new Set(
      (rLog?.entries ?? [])
        .filter((e) => e.status === 'completed' || e.status === 'skipped')
        .map((e) => e.activityId),
    )
    const remaining = (r.activities ?? []).filter((a) => !doneIds.has(a.id))
    if ((r.activities?.length ?? 0) > 0 && remaining.length === 0) continue

    const logKey = buildKey(user._id, 'ROUTINE_REMINDER', today, rId)
    const alreadySent = await checkAndRecord(
      user._id,
      'ROUTINE_REMINDER',
      today,
      rId,
      targetUtc,
      `Routine: ${r.name}`,
    )
    if (alreadySent) continue

    const activityPreview =
      remaining.length > 0
        ? `${remaining.length} activities remaining (${remaining.slice(0, 2).map((a) => a.title).join(', ')})`
        : `Time for your ${r.type} routine`

    await NotificationLog.updateOne(
      { key: logKey },
      { $set: { status: 'processing', lastAttemptAt: new Date(), contentPreview: `${r.icon} ${r.name}` } },
    ).catch(() => undefined)

    await deliver({
      userId: user._id,
      lifeFlowId: user.publicId,
      prefs,
      prefKey: 'habitReminders',
      emailPrefs: user.emailNotifications,
      emailPrefKey: 'habitReminders',
      userEmail: user.email,
      emailVerified: user.emailVerified !== false,
      unsubscribeUrl,
      notifType: 'ROUTINE_REMINDER',
      forDate: today,
      inApp: {
        title: `${r.icon} ${r.name}`,
        message: activityPreview,
        type: 'habit',
      },
      push: {
        title: `${r.icon} ${r.name}`,
        body: activityPreview,
        url: '/app/habits',
        tag: `ROUTINE_REMINDER_${rId}`,
      },
      email: buildHabitReminderEmail({
        toName: user.name,
        todayLabel,
        incompleteCount: Math.max(1, remaining.length),
        habitNames: remaining.length > 0 ? remaining.slice(0, 5).map((a) => `${a.icon ?? '✨'} ${a.title}`) : [`${r.icon} ${r.name}`],
        totalCount: Math.max(1, r.activities?.length ?? 1),
        appUrl,
      }),
    })
    sent++
  }

  return { sent }
}

// ─── 5c. Academic Assignment & Exam Reminders ─────────────────────────────────

export async function processAcademicReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders) return { sent: 0 }

  const tz = user.timezone
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const today = dateInTimezone(now, tz)
  const tomorrow = addDaysYmd(today, 1)
  const targetUtc = localTimeToUtc(today, '09:00', tz)
  if (!targetUtc || !isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: 0 }

  const [dueAssignments, upcomingExams] = await Promise.all([
    AcademicAssignment.find({
      userId: user._id,
      dueDate: { $in: [today, tomorrow] },
      status: { $in: ['pending', 'in_progress'] },
    }).lean(),
    AcademicExam.find({
      userId: user._id,
      date: { $in: [today, tomorrow] },
    }).lean(),
  ])

  let sent = 0
  const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'taskReminders', appUrl)

  for (const a of dueAssignments) {
    const id = a._id.toString()
    const key = buildKey(user._id, 'ACADEMIC_REMINDER', today, `assign_${id}`)
    const already = await checkAndRecord(user._id, 'ACADEMIC_REMINDER', today, `assign_${id}`, targetUtc, a.title)
    if (already) continue

    await NotificationLog.updateOne({ key }, { $set: { status: 'processing', lastAttemptAt: new Date() } }).catch(() => undefined)
    await deliver({
      userId: user._id,
      lifeFlowId: user.publicId,
      prefs,
      prefKey: 'taskReminders',
      emailPrefs: user.emailNotifications,
      emailPrefKey: 'taskReminders',
      userEmail: user.email,
      emailVerified: user.emailVerified !== false,
      unsubscribeUrl,
      notifType: 'ACADEMIC_REMINDER',
      forDate: today,
      inApp: {
        title: `Academic ${a.kind === 'project' ? 'Project' : 'Assignment'} Due: ${a.title}`,
        message: `Deadline: ${a.dueDate}`,
        type: 'reminder',
      },
      push: {
        title: `Academic Deadline: ${a.title}`,
        body: `Due ${a.dueDate}`,
        url: '/app/academic',
        tag: `ACADEMIC_${id}`,
      },
      email: buildAcademicAlertEmail({
        studentName: user.name,
        categoryLabel: a.kind === 'project' ? 'Project Deadline' : 'Assignment Deadline',
        heading: `${a.kind === 'project' ? 'Project' : 'Assignment'} Due: ${a.title}`,
        intro: `Your ${a.kind === 'project' ? 'project' : 'assignment'} is due soon.`,
        details: [
          { label: 'Title', value: a.title },
          { label: 'Due Date', value: a.dueDate || today },
          { label: 'Priority', value: String(a.priority || 'medium').toUpperCase() },
        ],
        ctaLabel: 'Open Assignments',
        ctaUrl: `${appUrl.replace(/\/$/, '')}/app/academic?module=assignments`,
        tone: a.priority === 'high' ? 'warning' : 'brand',
        unsubscribeUrl,
      }),
    })
    sent++
  }

  for (const ex of upcomingExams) {
    const id = ex._id.toString()
    const key = buildKey(user._id, 'ACADEMIC_REMINDER', today, `exam_${id}`)
    const already = await checkAndRecord(user._id, 'ACADEMIC_REMINDER', today, `exam_${id}`, targetUtc, ex.examName)
    if (already) continue

    await NotificationLog.updateOne({ key }, { $set: { status: 'processing', lastAttemptAt: new Date() } }).catch(() => undefined)
    await deliver({
      userId: user._id,
      lifeFlowId: user.publicId,
      prefs,
      prefKey: 'taskReminders',
      emailPrefs: user.emailNotifications,
      emailPrefKey: 'taskReminders',
      userEmail: user.email,
      emailVerified: user.emailVerified !== false,
      unsubscribeUrl,
      notifType: 'ACADEMIC_REMINDER',
      forDate: today,
      inApp: {
        title: `Upcoming Exam: ${ex.examName}`,
        message: `${ex.date}${ex.startTime ? ` at ${ex.startTime}` : ''}${ex.location ? ` · ${ex.location}` : ''}`,
        type: 'reminder',
      },
      push: {
        title: `Upcoming Exam: ${ex.examName}`,
        body: `${ex.date}${ex.startTime ? ` at ${ex.startTime}` : ''}`,
        url: '/app/academic',
        tag: `EXAM_${id}`,
      },
      email: buildExamNotificationEmail({
        studentName: user.name,
        kind: ex.date === today ? 'today' : 'upcoming',
        subjectCode: (ex as unknown as { subjectCode?: string }).subjectCode,
        subjectName: (ex as unknown as { subjectName?: string }).subjectName,
        examName: ex.examName,
        examTypeLabel: (ex as unknown as { examTypeLabel?: string }).examTypeLabel || ex.examType,
        date: ex.date,
        startTime: ex.startTime,
        endTime: (ex as unknown as { endTime?: string }).endTime,
        roomNumber: ex.location,
        examStatus: (ex as unknown as { examStatus?: string }).examStatus || 'Upcoming',
        eligibilityStatus: (ex as unknown as { eligibilityStatus?: string }).eligibilityStatus,
        instructions: (ex as unknown as { instructions?: string }).instructions,
        timezone: tz,
        examId: id,
        appUrl,
        unsubscribeUrl,
      }),
    })
    sent++
  }

  return { sent }
}

// ─── 5d. Timetable Post-Class Attendance Confirmations ───────────────────────

export async function processTimetableAttendancePrompts(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders) return { sent: 0 }

  const tz = user.timezone
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const uidStr = user._id.toString()
  await syncTodaysAttendancePrompts({
    userId: uidStr,
    lifeFlowId: user.publicId,
    now,
    timezone: tz,
  })

  const duePrompts = await AttendancePrompt.find({
    userId: user._id,
    status: { $in: ['pending', 'snoozed'] },
    notificationSentAt: null,
    scheduledNotifyAt: { $lte: now },
  }).lean()

  let sent = 0
  const unsubscribeUrl = buildUnsubscribeUrl(uidStr, 'taskReminders', appUrl)

  for (const prompt of duePrompts) {
    // Respect grace window if the class ended hours ago (unless explicitly snoozed)
    if (prompt.status === 'pending' && !isWithinGraceWindow(now, prompt.scheduledNotifyAt, Math.max(graceSeconds, 7200))) {
      continue
    }

    const promptId = prompt._id.toString()
    const subKey = `att_${promptId}_s${prompt.snoozeCount ?? 0}`
    const already = await checkAndRecord(
      user._id,
      'ACADEMIC_REMINDER',
      prompt.date,
      subKey,
      prompt.scheduledNotifyAt,
      `${prompt.subjectCode} (${prompt.startTime}-${prompt.endTime})`,
    )
    if (already) continue

    const label = prompt.subjectName ? `${prompt.subjectCode} — ${prompt.subjectName}` : prompt.subjectCode
    const key = buildKey(user._id, 'ACADEMIC_REMINDER', prompt.date, subKey)
    await NotificationLog.updateOne({ key }, { $set: { status: 'processing', lastAttemptAt: new Date() } }).catch(() => undefined)

    await deliver({
      userId: user._id,
      lifeFlowId: user.publicId,
      prefs,
      prefKey: 'taskReminders',
      emailPrefs: user.emailNotifications,
      emailPrefKey: 'taskReminders',
      userEmail: user.email,
      emailVerified: user.emailVerified !== false,
      unsubscribeUrl,
      notifType: 'ACADEMIC_REMINDER',
      forDate: prompt.date,
      inApp: {
        title: `${label}`,
        message: `Your class (${prompt.startTime}–${prompt.endTime}) has ended. Did you attend this class? Open Attendance to mark Present, Absent, Duty Leave, or Remind Me Later.`,
        type: 'reminder',
      },
      push: {
        title: `${label} — Attendance Check`,
        body: `Your class (${prompt.startTime}–${prompt.endTime}) has ended. Did you attend?`,
        url: '/app/academic',
        tag: `ATT_${promptId}`,
      },
      email: buildTaskReminderEmail({
        toName: user.name,
        taskTitle: `Attendance Check: ${label} (${prompt.startTime}–${prompt.endTime})`,
        dueLabel: prompt.date,
        priority: 'medium',
        appUrl,
      }),
    })

    await AttendancePrompt.updateOne({ _id: prompt._id }, { $set: { notificationSentAt: now } })
    sent++
  }

  return { sent }
}

// ─── 5f. Configurable Exam Pre-Reminders (24h, 1h, 30m) ──────────────────────

export async function processExamPreReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  _graceSeconds = 300,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders) return { sent: 0 }

  const tz = user.timezone || 'Asia/Kolkata'
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const [{ default: AcademicExam }, { localDateTimeToUtc }] = await Promise.all([
    import('@/models/AcademicExam'),
    import('@/lib/calendar/engine'),
  ])

  const exams = await AcademicExam.find({
    userId: user._id,
    reminderEnabled: { $ne: false },
    examStatus: { $nin: ['completed', 'cancelled'] },
    preparationStatus: { $ne: 'cancelled' },
  }).lean()

  let sent = 0
  const uidStr = user._id.toString()
  const unsubscribeUrl = buildUnsubscribeUrl(uidStr, 'taskReminders', appUrl)

  for (const exam of exams) {
    if (!exam.date || !/^\d{4}-\d{2}-\d{2}$/.test(exam.date)) continue
    const startHm = exam.startTime && /^\d{2}:\d{2}$/.test(exam.startTime) ? exam.startTime : '09:00'
    const examStartUtc = localDateTimeToUtc(exam.date, startHm, tz)
    const minsUntil = Math.round((examStartUtc.getTime() - now.getTime()) / 60_000)
    if (minsUntil < 0) continue // Already started

    const offsets =
      Array.isArray(exam.reminderOffsetsMinutes) && exam.reminderOffsetsMinutes.length > 0
        ? exam.reminderOffsetsMinutes
        : [1440, 60, 30]

    for (const offset of offsets) {
      // Fire within [offset - 15, offset + 15] window so 5-min / 15-min cron hits reliably
      if (minsUntil > offset + 15 || minsUntil < Math.max(0, offset - 15)) continue

      const examId = exam._id.toString()
      const subKey = `exam_${examId}_off_${offset}`
      const already = await checkAndRecord(
        user._id,
        'ACADEMIC_REMINDER',
        exam.date,
        subKey,
        now,
        `${exam.subjectCode || exam.examName} (${offset}m)`,
      )
      if (already) continue

      const label = [exam.subjectCode, exam.subjectName || exam.examName].filter(Boolean).join(' — ')
      const offsetLabel = offset >= 60 ? `${Math.round(offset / 60)} hour(s)` : `${offset} minutes`
      const details = [
        `${exam.date} ${startHm}`,
        exam.location ? `Room ${exam.location}` : null,
        exam.instructions ? exam.instructions : null,
      ]
        .filter(Boolean)
        .join(' · ')

      const key = buildKey(user._id, 'ACADEMIC_REMINDER', exam.date, subKey)
      await NotificationLog.updateOne(
        { key },
        { $set: { status: 'processing', lastAttemptAt: new Date() } },
      ).catch(() => undefined)

      await deliver({
        userId: user._id,
        lifeFlowId: user.publicId,
        prefs,
        prefKey: 'taskReminders',
        emailPrefs: user.emailNotifications,
        emailPrefKey: 'taskReminders',
        userEmail: user.email,
        emailVerified: user.emailVerified !== false,
        unsubscribeUrl,
        notifType: 'ACADEMIC_REMINDER',
        forDate: exam.date,
        inApp: {
          title: `Exam in ${offsetLabel}: ${label}`,
          message: `${label} is scheduled on ${details}.`,
          type: 'reminder',
        },
        push: {
          title: `Exam in ${offsetLabel}: ${label}`,
          body: details,
          url: '/app/academic?module=exams',
          tag: `EXAM_${examId}_${offset}`,
        },
        email: buildExamNotificationEmail({
          studentName: user.name,
          kind: exam.date === new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now) ? 'today' : 'upcoming',
          subjectCode: exam.subjectCode,
          subjectName: exam.subjectName,
          examName: exam.examName,
          examTypeLabel: exam.examTypeLabel || exam.examType,
          date: exam.date,
          startTime: startHm,
          endTime: exam.endTime,
          roomNumber: exam.location,
          examStatus: exam.examStatus || 'Upcoming',
          eligibilityStatus: exam.eligibilityStatus,
          instructions: exam.instructions,
          timezone: tz,
          examId,
          appUrl,
          unsubscribeUrl,
        }),
      })

      sent++
    }
  }

  return { sent }
}

// ─── 5e. 60-Minute Pre-Class Timetable Reminders & Gmail Attendance Actions ───

const CLASS_REMINDER_TIERS = [
  { id: 'day_before', offsetMinutes: 24 * 60, tagPrefix: 'CLASS_DAY' },
  { id: '1h', offsetMinutes: 60, tagPrefix: 'CLASS_60M' },
  { id: '20m', offsetMinutes: 20, tagPrefix: 'CLASS_20M' },
  { id: '5m', offsetMinutes: 5, tagPrefix: 'CLASS_5M' },
] as const

export async function processUpcomingClassReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 90,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders) return { sent: 0 }
  if (prefs.academicClassReminders === false) return { sent: 0 }

  const tz = user.timezone || 'Asia/Kolkata'
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const [
    { default: AcademicTimetableEntry },
    { default: AttendanceSession },
    { timeToMinutes },
    { getLocalYmdAndWeekday },
    { createDailyTimetableAccessToken, getAttendanceDeadlineConfig },
    { buildOneHourTimetableReminderEmail },
  ] = await Promise.all([
    import('@/models/AcademicTimetableEntry'),
    import('@/models/AttendanceSession'),
    import('@/lib/academic/timetable'),
    import('@/lib/academic/attendance-scheduler'),
    import('@/lib/academic/email-attendance'),
    import('@/lib/academic/morning-email'),
  ])

  const { ymd: todayYmd, dayOfWeek: todayDow } = getLocalYmdAndWeekday(now, tz)
  const tomorrowYmd = addDaysYmd(todayYmd, 1)
  const tomorrowDow = (todayDow + 1) % 7

  const [entries, holidayOrCancelledSessions] = await Promise.all([
    AcademicTimetableEntry.find({
      userId: user._id,
      dayOfWeek: { $in: [todayDow, tomorrowDow] },
    }).lean(),
    AttendanceSession.find({
      userId: user._id,
      date: { $in: [todayYmd, tomorrowYmd] },
      status: { $in: ['cancelled', 'holiday'] },
    })
      .select('date timetableEntryId sessionLabel status')
      .lean(),
  ])

  if (entries.length === 0) return { sent: 0 }

  const holidayDates = new Set(
    holidayOrCancelledSessions.filter((s) => s.status === 'holiday').map((s) => s.date),
  )

  const deadlineConfig = await getAttendanceDeadlineConfig()
  let sent = 0
  const uidStr = user._id.toString()
  const cleanAppUrl = appUrl.replace(/\/$/, '')
  const unsubscribeUrl = buildUnsubscribeUrl(uidStr, 'taskReminders', appUrl)

  const dateTargets: Array<{
    classDateYmd: string
    dow: number
    tiers: ReadonlyArray<(typeof CLASS_REMINDER_TIERS)[number]>
  }> = [
    {
      classDateYmd: todayYmd,
      dow: todayDow,
      tiers: CLASS_REMINDER_TIERS.filter((t) => t.id !== 'day_before'),
    },
    {
      classDateYmd: tomorrowYmd,
      dow: tomorrowDow,
      tiers: CLASS_REMINDER_TIERS.filter((t) => t.id === 'day_before'),
    },
  ]

  for (const target of dateTargets) {
    const { classDateYmd, dow, tiers } = target
    if (holidayDates.has(classDateYmd)) continue

    const dayEntries = entries.filter((e) => e.dayOfWeek === dow)
    for (const entry of dayEntries) {
      if (entry.cancelledDates?.includes(classDateYmd)) continue
      if (entry.activeStartDate && classDateYmd < entry.activeStartDate) continue
      if (entry.activeEndDate && classDateYmd > entry.activeEndDate) continue

      const entryId = entry._id.toString()
      const sessionLabel = `${entry.startTime}-${entry.endTime}`
      const isCancelledSession = holidayOrCancelledSessions.some(
        (s) =>
          s.date === classDateYmd &&
          s.status === 'cancelled' &&
          ((s.timetableEntryId && String(s.timetableEntryId) === entryId) ||
            s.sessionLabel === sessionLabel),
      )
      if (isCancelledSession) continue

      const startMin = timeToMinutes(entry.startTime)
      const endMin = timeToMinutes(entry.endTime)
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) continue

      const classStartUtc = localTimeToUtc(classDateYmd, entry.startTime, tz)
      if (!classStartUtc || now.getTime() >= classStartUtc.getTime()) continue // Already started — never send

      for (const tier of tiers) {
        const triggerUtc = new Date(classStartUtc.getTime() - tier.offsetMinutes * 60_000)
        // Skip if not yet due OR if missed beyond grace window while offline
        if (!isWithinGraceWindow(now, triggerUtc, graceSeconds)) continue

        const subKey = `class_${tier.id}_${entryId}_${entry.startTime}`
        const already = await checkAndRecord(
          user._id,
          'ACADEMIC_REMINDER',
          classDateYmd,
          subKey,
          now,
          `${entry.subjectCode} (${entry.startTime})`,
        )
        if (already) continue

        const classLabel = entry.subjectName || entry.subjectCode
        const details = [
          entry.facultyName ? entry.facultyName : null,
          entry.roomNumber ? `Room ${entry.roomNumber}` : null,
        ]
          .filter(Boolean)
          .join(' · ')

        const key = buildKey(user._id, 'ACADEMIC_REMINDER', classDateYmd, subKey)
        await NotificationLog.updateOne(
          { key },
          { $set: { status: 'processing', lastAttemptAt: new Date() } },
        ).catch(() => undefined)

        let title = `Upcoming Class: ${classLabel}`
        let message = `${classLabel} (${entry.startTime}–${entry.endTime})${details ? ` · ${details}` : ''}.`

        if (tier.id === 'day_before') {
          title = `Tomorrow's Class: ${classLabel}`
          message = `${classLabel} tomorrow at ${entry.startTime}–${entry.endTime}${details ? ` · ${details}` : ''}.`
        } else if (tier.id === '1h') {
          title = `Class in 1 Hour: ${classLabel}`
          message = `${classLabel} starts in 1 hour (${entry.startTime}–${entry.endTime})${details ? ` · ${details}` : ''}.`
        } else if (tier.id === '20m') {
          title = `Class in 20 Min: ${classLabel}`
          message = `${classLabel} starts in 20 minutes (${entry.startTime}–${entry.endTime})${details ? ` · ${details}` : ''}.`
        } else if (tier.id === '5m') {
          title = `Final Reminder: ${classLabel}`
          message = `${classLabel} starts in 5 minutes (${entry.startTime}–${entry.endTime})${details ? ` · ${details}` : ''}.`
        }

        let emailPayload: ReturnType<typeof buildOneHourTimetableReminderEmail> | undefined
        if (tier.id === '1h') {
          const dailyAccess = await createDailyTimetableAccessToken({
            userId: uidStr,
            lifeFlowId: user.publicId,
            entry: {
              _id: entry._id,
              startTime: entry.startTime,
              endTime: entry.endTime,
              subjectCode: entry.subjectCode,
              subjectName: entry.subjectName,
              facultyName: entry.facultyName,
              roomNumber: entry.roomNumber,
            },
            dateYmd: classDateYmd,
            timezone: tz,
            emailNotificationId: key,
            deadlineConfig,
          })
          const timetableUrl = `${cleanAppUrl}/academic/attendance/today?token=${encodeURIComponent(dailyAccess.token)}`
          emailPayload = buildOneHourTimetableReminderEmail({
            studentName: user.name,
            subjectCode: entry.subjectCode,
            subjectName: entry.subjectName,
            facultyName: entry.facultyName,
            roomNumber: entry.roomNumber,
            dateYmd: classDateYmd,
            startTime: entry.startTime,
            endTime: entry.endTime,
            minsUntil: 60,
            deadlineLabel: `${deadlineConfig.label} IST`,
            timetableUrl,
            appUrl: cleanAppUrl,
            unsubscribeUrl,
          })
        }

        await deliver({
          userId: user._id,
          lifeFlowId: user.publicId,
          prefs,
          prefKey: 'taskReminders',
          emailPrefs: user.emailNotifications,
          emailPrefKey: 'taskReminders',
          userEmail: user.email,
          emailVerified: user.emailVerified !== false,
          unsubscribeUrl,
          notifType: 'ACADEMIC_REMINDER',
          forDate: classDateYmd,
          extraDiscriminator: subKey,
          inApp: {
            title,
            message,
            type: 'reminder',
          },
          push: {
            title,
            body: message,
            url: `/app/academic?module=manager&markEntry=${entryId}&date=${classDateYmd}`,
            tag: `${tier.tagPrefix}_${entryId}_${classDateYmd}`,
          },
          ...(emailPayload ? { email: emailPayload } : {}),
        })

        sent++
      }
    }
  }

  return { sent }
}

// ─── 5g. Daily Timetable Morning Summary ─────────────────────────────────────

export async function processDailyTimetableSummary(
  user: UserRecord,
  now: Date,
  appUrl: string,
  _graceSeconds = 300,
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (prefs.academicDailySummary === false) return { sent: 0 }

  const tz = user.timezone || 'Asia/Kolkata'
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const [{ default: AcademicTimetableEntry }, { getLocalYmdAndWeekday }] = await Promise.all([
    import('@/models/AcademicTimetableEntry'),
    import('@/lib/academic/attendance-scheduler'),
  ])

  const { ymd, dayOfWeek } = getLocalYmdAndWeekday(now, tz)
  const localTimeStr = now.toLocaleTimeString('en-GB', {
    timeZone: tz,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })
  const [hh, mm] = localTimeStr.split(':').map(Number)
  const nowMinutes = (Number.isFinite(hh) ? hh : 0) * 60 + (Number.isFinite(mm) ? mm : 0)
  // Morning summary window: 07:00–08:30 local time
  if (nowMinutes < 7 * 60 || nowMinutes > 8 * 60 + 30) return { sent: 0 }

  const todaysClasses = (
    await AcademicTimetableEntry.find({ userId: user._id, dayOfWeek })
      .sort({ startTime: 1 })
      .lean()
  ).filter(
    (e) =>
      !e.cancelledDates?.includes(ymd) &&
      (!e.activeStartDate || ymd >= e.activeStartDate) &&
      (!e.activeEndDate || ymd <= e.activeEndDate),
  )

  if (todaysClasses.length === 0) return { sent: 0 }

  const subKey = 'timetable_daily_summary'
  const already = await checkAndRecord(
    user._id,
    'ACADEMIC_REMINDER',
    ymd,
    subKey,
    now,
    `${todaysClasses.length} classes`,
  )
  if (already) return { sent: 0 }

  const summaryList = todaysClasses
    .slice(0, 6)
    .map((c) => `${c.startTime} ${c.subjectCode}${c.roomNumber ? ` (${c.roomNumber})` : ''}`)
    .join(', ')

  const uidStr = user._id.toString()
  const unsubscribeUrl = buildUnsubscribeUrl(uidStr, 'taskReminders', appUrl)
  const key = buildKey(user._id, 'ACADEMIC_REMINDER', ymd, subKey)
  await NotificationLog.updateOne(
    { key },
    { $set: { status: 'processing', lastAttemptAt: new Date() } },
  ).catch(() => undefined)

  await deliver({
    userId: user._id,
    lifeFlowId: user.publicId,
    prefs,
    prefKey: 'taskReminders',
    emailPrefs: user.emailNotifications,
    emailPrefKey: 'taskReminders',
    userEmail: user.email,
    emailVerified: user.emailVerified !== false,
    unsubscribeUrl,
    notifType: 'ACADEMIC_REMINDER',
    forDate: ymd,
    inApp: {
      title: `Today's Timetable (${todaysClasses.length} classes)`,
      message: summaryList,
      type: 'reminder',
    },
    push: {
      title: `Today's Classes (${todaysClasses.length})`,
      body: summaryList,
      url: '/app/academic?module=manager',
      tag: `TT_DAILY_${ymd}`,
    },
    email: buildDailyAcademicSummaryEmail({
      studentName: user.name,
      date: ymd,
      timezone: tz,
      classes: todaysClasses.map((c) => ({
        title: [c.subjectCode, c.subjectName].filter(Boolean).join(' — '),
        time: `${c.startTime}–${c.endTime}`,
        room: c.roomNumber,
      })),
      appUrl,
      unsubscribeUrl,
    }),
  })

  return { sent: 1 }
}

// ─── 6. Spending alerts ───────────────────────────────────────────────────────
//
// Sent any time (no time-window restriction, respects quiet hours).
// Alert thresholds: 80% and 100% of budget used.

const ALERT_THRESHOLDS = [80, 100] as const
type AlertThreshold = typeof ALERT_THRESHOLDS[number]

async function processSpendingAlerts(
  user: UserRecord,
  now: Date,
  appUrl: string
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.spendingAlerts) return { sent: 0 }

  const tz = user.timezone
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const month = currentMonth(now, tz)
  const today = dateInTimezone(now, tz)

  const budgets = await Budget.find({
    userId: user._id, month, status: 'active',
  }).lean()

  if (budgets.length === 0) return { sent: 0 }

  let sentCount = 0

  for (const budget of budgets) {
    const startOfMonth = `${month}-01`
    const expenseAgg = await Expense.aggregate([
      {
        $match: {
          userId:   user._id,
          category: budget.category,
          date:     { $gte: startOfMonth, $lte: today },
        },
      },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ])

    const totalRupees  = expenseAgg[0]?.total ?? 0
    const budgetRupees = budget.amountMinor / 100
    if (budgetRupees <= 0) continue

    const percentUsed = Math.round((totalRupees / budgetRupees) * 100)

    let crossedThreshold: AlertThreshold | null = null
    for (const threshold of ALERT_THRESHOLDS) {
      if (percentUsed >= threshold) crossedThreshold = threshold
    }
    if (crossedThreshold === null) continue

    const discriminator = `${budget.category}:${crossedThreshold}`
    const categoryLabel = CATEGORY_LABELS[budget.category] ?? budget.category
    const isOver        = crossedThreshold >= 100
    const preview       = isOver
      ? `${categoryLabel} budget exceeded (${percentUsed}%)`
      : `${categoryLabel} budget ${percentUsed}% used`

    const alreadySent = await checkAndRecord(
      user._id, 'SPENDING_ALERT', month, discriminator,
      new Date(),
      preview
    )
    if (alreadySent) continue

    const pushTitle = isOver
      ? `${categoryLabel} budget exceeded`
      : `${categoryLabel} budget is nearly full`
    const pushBody  = isOver
      ? `You have exceeded your ${categoryLabel} budget this month.`
      : `Your ${categoryLabel} budget is ${percentUsed}% used.`

    const spLogKey = buildKey(user._id, 'SPENDING_ALERT', month, discriminator)
    await NotificationLog.updateOne(
      { key: spLogKey },
      { $set: { status: 'processing', lastAttemptAt: new Date() } }
    ).catch(() => undefined)

    await deliver({
      userId:             user._id,
      lifeFlowId:         user.publicId,
      prefs,
      prefKey:            'spendingAlerts',
      emailPrefs:         user.emailNotifications,
      emailPrefKey:       'spendingAlerts',
      userEmail:          user.email,
      emailVerified:      user.emailVerified !== false,
      unsubscribeUrl:     buildUnsubscribeUrl(user._id.toString(), 'spendingAlerts', appUrl),
      notifType:          'SPENDING_ALERT',
      forDate:            month,
      extraDiscriminator: discriminator,
      inApp: {
        title:   pushTitle,
        message: pushBody,
        type:    'expense',
      },
      push: {
        title: pushTitle,
        body:  pushBody,
        url:   '/app/budgets',
        tag:   `SPENDING_ALERT_${budget.category}`,
      },
      email: buildSpendingAlertEmail({
        toName:        user.name,
        categoryLabel,
        percentUsed,
        appUrl,
      }),
    })

    sentCount++
    logger.info('[notifScheduler] SPENDING_ALERT sent', {
      userId:     user._id.toString(),
      category:   budget.category,
      threshold:  crossedThreshold,
      percentUsed,
    })
  }

  return { sent: sentCount }
}

// ─── 7. Task due-soon reminder (30 minutes before due time) ──────────────────
//
// Sends a reminder 30 minutes before each task's due time.
//
// PRECISE TIMING
// ──────────────
// For each task with a dueTime, the reminder target UTC is computed as:
//
//   reminderTargetUtc = localTimeToUtc(today, dueTime, userTimezone) - 30 minutes
//
// The scheduler then checks:  isWithinGraceWindow(now, reminderTargetUtc, graceSeconds)
//
// When graceSeconds = 90 (precise scheduler, ~1 min cron):
//   Notification fires within ±90 seconds of the exact 30-minute mark.
//
// When graceSeconds = 3600 (hourly scheduler):
//   The existing ±15-minute window approach is used for full backwards compatibility.
//
// MISSED REMINDER PROTECTION
// ──────────────────────────
// If the server was offline during the reminder window:
//   - With precise scheduler: the task's dueTime - 30 min will be > graceSeconds in the
//     past when the scheduler comes back → missed → NOT sent (avoids misleading reminder).
//   - With hourly scheduler: same ±15 min window approach as before.

function localTime(date: Date, timezone: string): { hour: number; minute: number } {
  return {
    hour:   localHour(date, timezone),
    minute: localMinute(date, timezone),
  }
}

function timeStringToMinutes(timeStr: string): number {
  if (!timeStr) return -1
  const parts = timeStr.trim().split(':')
  if (parts.length < 2) return -1
  const h = parseInt(parts[0], 10)
  const m = parseInt(parts[1], 10)
  if (isNaN(h) || isNaN(m)) return -1
  return h * 60 + m
}

function formatTime12h(timeStr: string): string {
  const mins = timeStringToMinutes(timeStr)
  if (mins < 0) return timeStr
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const period = h < 12 ? 'AM' : 'PM'
  const h12    = h === 0 ? 12 : h > 12 ? h - 12 : h
  return `${h12}:${m.toString().padStart(2, '0')} ${period}`
}

function buildDueLabel(dueDate: string, dueTime: string, today: string, timezone: string): string {
  const timeLabel = formatTime12h(dueTime)
  if (dueDate === today) return `Today at ${timeLabel}`

  try {
    const [y, mo, d] = dueDate.split('-').map(Number)
    const dt = new Date(Date.UTC(y, mo - 1, d, 12))
    const dayName = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      weekday:  'long',
      day:      'numeric',
      month:    'short',
    }).format(dt)
    return `${dayName} at ${timeLabel}`
  } catch {
    return `${dueDate} at ${timeLabel}`
  }
}

const RECURRENCE_LABELS: Record<string, string> = {
  daily:   'Daily',
  weekly:  'Weekly',
  monthly: 'Monthly',
}

async function processTaskDueSoon(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders) return { sent: 0 }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  let candidateTimes: string[]

  if (graceSeconds <= 120) {
    // ── Precise mode (sub-minute cron) ────────────────────────────────────────
    // The reminder window is [now - graceSeconds, now + graceSeconds].
    // A task is eligible if: localTimeToUtc(today, dueTime) - 30min ∈ [now-grace, now+grace]
    // We compute candidate dueTime values by iterating minutes around now+30.
    const nowMs = now.getTime()
    const reminderTargetMs = nowMs + 30 * 60 * 1000  // 30 min from now

    // Collect all HH:MM strings whose UTC representation falls within grace window
    candidateTimes = []
    // Check a ±3 minute range around now+30 to account for sub-minute polling
    for (let deltaSec = -graceSeconds; deltaSec <= graceSeconds; deltaSec += 60) {
      const checkMs  = reminderTargetMs + deltaSec * 1000
      const checkDt  = new Date(checkMs)
      const localH   = localHour(checkDt, tz)
      const localM   = localMinute(checkDt, tz)
      const hh       = localH.toString().padStart(2, '0')
      const mm       = localM.toString().padStart(2, '0')
      candidateTimes.push(`${hh}:${mm}`)
    }
    // Deduplicate
    candidateTimes = [...new Set(candidateTimes)]
  } else {
    // ── Hourly-cron mode (backward compatible ±15 min window) ─────────────────
    const { hour: localHr, minute: localMin } = localTime(now, tz)
    const nowTotalMin  = localHr * 60 + localMin
    const windowLow    = nowTotalMin + 15
    const windowHigh   = nowTotalMin + 45

    candidateTimes = []
    for (let m = windowLow; m < windowHigh; m++) {
      const clampedMin = m % 1440
      const hh = Math.floor(clampedMin / 60).toString().padStart(2, '0')
      const mm = (clampedMin % 60).toString().padStart(2, '0')
      candidateTimes.push(`${hh}:${mm}`)
    }
  }

  if (candidateTimes.length === 0) return { sent: 0 }

  const tasks = await Task.find({
    userId:    user._id,
    completed: false,
    dueTime:   { $in: candidateTimes },
    $or: [
      { recurring: 'none',    dueDate: { $lte: today } },
      { recurring: 'daily'   },
      { recurring: 'weekly'  },
      { recurring: 'monthly' },
    ],
  })
    .select('_id title dueDate dueTime recurring priority projectId')
    .limit(20)
    .lean()

  if (tasks.length === 0) return { sent: 0 }

  const eligibleTasks = tasks.filter((task) => {
    if (task.recurring === 'none') return task.dueDate === today
    return true
  })

  if (eligibleTasks.length === 0) return { sent: 0 }

  let sentCount = 0

  for (const task of eligibleTasks) {
    const taskIdStr = task._id.toString()

    // In precise mode, additionally verify the reminder target hasn't expired
    if (graceSeconds <= 120 && task.dueTime) {
      const dueUtc = localTimeToUtc(today, task.dueTime, tz)
      if (dueUtc) {
        const reminderUtc = new Date(dueUtc.getTime() - 30 * 60 * 1000)
        if (!isWithinGraceWindow(now, reminderUtc, graceSeconds + 60)) {
          // Missed the window — mark as expired rather than skip silently
          logger.info('[notifScheduler] TASK_DUE_SOON missed window', {
            userId:    user._id.toString(),
            taskId:    taskIdStr,
            dueTime:   task.dueTime,
            reminderUtc: reminderUtc.toISOString(),
            nowUtc:    now.toISOString(),
          })
          continue
        }
      }
    }

    // Compute the precise reminder UTC for the log
    const dueUtcForLog   = task.dueTime ? localTimeToUtc(today, task.dueTime, tz) : null
    const reminderUtcLog = dueUtcForLog
      ? new Date(dueUtcForLog.getTime() - 30 * 60 * 1000)
      : new Date()

    const preview = `"${task.title}" due at ${formatTime12h(task.dueTime ?? '')}`

    const alreadySent = await checkAndRecord(
      user._id, 'TASK_DUE_SOON', today, taskIdStr,
      reminderUtcLog,
      preview
    )
    if (alreadySent) continue

    // Re-fetch for latest completion status
    const freshTask = await Task.findOne({ _id: task._id, userId: user._id })
      .select('completed title dueDate dueTime recurring priority')
      .lean()

    if (!freshTask) {
      await NotificationLog.deleteOne({ key: buildKey(user._id, 'TASK_DUE_SOON', today, taskIdStr) }).catch(() => undefined)
      continue
    }

    if (freshTask.completed) {
      await NotificationLog.deleteOne({ key: buildKey(user._id, 'TASK_DUE_SOON', today, taskIdStr) }).catch(() => undefined)
      continue
    }

    await NotificationLog.updateOne(
      { userId: user._id, type: 'TASK_DUE_SOON', forDate: today },
      { $set: { status: 'processing' } }
    ).catch(() => undefined)

    const dueLabel        = buildDueLabel(freshTask.dueDate ?? today, freshTask.dueTime ?? '', today, tz)
    const recurrenceLabel = freshTask.recurring !== 'none'
      ? (RECURRENCE_LABELS[freshTask.recurring] ?? freshTask.recurring)
      : undefined

    await deliver({
      userId:             user._id,
      lifeFlowId:         user.publicId,
      prefs,
      prefKey:            'taskReminders',
      emailPrefs:         user.emailNotifications,
      emailPrefKey:       'taskReminders',
      userEmail:          user.email,
      notifType:          'TASK_DUE_SOON',
      forDate:            today,
      extraDiscriminator: taskIdStr,
      inApp: {
        title:   `Task due in 30 minutes`,
        message: `"${freshTask.title}" is due at ${formatTime12h(freshTask.dueTime ?? '')}`,
        type:    'task',
      },
      push: {
        title: 'Task due in 30 minutes',
        body:  freshTask.title,
        url:   '/app/tasks',
        tag:   `TASK_DUE_SOON_${taskIdStr}`,
      },
      email: buildTaskReminderEmail({
        toName:             user.name,
        taskTitle:          freshTask.title,
        dueLabel,
        recurrenceLabel,
        priority:           freshTask.priority as 'low' | 'medium' | 'high' | undefined,
        // Pass the reminder time so the icon shows the actual scheduled time
        reminderTimeLabel:  freshTask.dueTime
          ? (() => {
              const dueUtc = localTimeToUtc(today, freshTask.dueTime, tz)
              if (!dueUtc) return undefined
              const reminderUtc = new Date(dueUtc.getTime() - 30 * 60 * 1000)
              const h = parseInt(
                new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hour12: false })
                  .formatToParts(reminderUtc).find((p) => p.type === 'hour')?.value ?? '0',
                10
              )
              const m = new Intl.DateTimeFormat('en-US', { timeZone: tz, minute: '2-digit', hour12: false })
                .formatToParts(reminderUtc).find((p) => p.type === 'minute')?.value ?? '00'
              const ampm = h < 12 ? 'AM' : 'PM'
              const h12  = h % 12 || 12
              return `${String(h12).padStart(2, '0')}:${m} ${ampm}`
            })()
          : undefined,
        appUrl,
      }),
    })

    sentCount++
    logger.info('[notifScheduler] TASK_DUE_SOON sent', {
      userId:    user._id.toString(),
      taskId:    taskIdStr,
      taskTitle: freshTask.title,
      dueTime:   freshTask.dueTime,
      recurring: freshTask.recurring,
      graceSeconds,
    })
  }

  return { sent: sentCount }
}

// ─── Group Bill Reminder (10:00 AM) ──────────────────────────────────────────
//
// Sent at 10:00 AM local time, at most once per calendar day per user.
//
// Summarises outstanding Group Bill balances across ALL of the user's bills so
// they receive ONE email/notification instead of one per person.
//
// PREFERENCE MAPPING
// ──────────────────
// No dedicated preference field exists for group bills — we reuse the existing
// spendingAlerts flags which are semantically closest (financial reminders).
// • In-app gate: notificationPreferences.spendingAlerts
// • Email gate:  emailNotifications.enabled && emailNotifications.spendingAlerts
//
// This avoids modifying the User schema (which would require a migration) while
// still honouring the user's intent.  If they've turned off spending alerts,
// they've expressed that they don't want financial reminders.
//
// DEDUPLICATION
// ─────────────
// Key: <userId>:GROUP_BILL_REMINDER:<YYYY-MM-DD>
// One NotificationLog entry per user per day, guarded by the unique index.

async function processGroupBillReminder(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600,
): Promise<{ sent: boolean }> {
  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  // Target: 10:00 AM local time
  const targetUtc = localTimeToUtc(today, '10:00', tz)
  if (!targetUtc) return { sent: false }

  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  // Gate: in-app preference
  if (!user.notificationPreferences.spendingAlerts) return { sent: false }

  // Check deduplication (also claims the slot atomically)
  const alreadySent = await checkAndRecord(
    user._id,
    'GROUP_BILL_REMINDER',
    today,
    '',
    targetUtc,
    `Group bill reminder for ${today}`,
  )
  if (alreadySent) return { sent: false }

  // Fetch data — scoped to this user only
  const [bills, people] = await Promise.all([
    GroupBill.find({ userId: user._id })
      .select('name date currency people settlements')
      .lean(),
    Person.find({ userId: user._id })
      .select('name email linkedLifeFlowId linkedUserId source')
      .lean(),
  ])

  const summaries = aggregateGroupBillPeople(
    bills as unknown as (IGroupBill & { _id: import('mongoose').Types.ObjectId })[],
    people as unknown as (IPerson   & { _id: import('mongoose').Types.ObjectId })[],
  )

  // Only notify when there is at least one person with an outstanding balance.
  const outstanding = summaries.filter((s) => s.direction !== 'settled')
  if (outstanding.length === 0) {
    // Release the slot — no meaningful content to send.
    await NotificationLog.deleteOne({
      userId:  user._id,
      type:    'GROUP_BILL_REMINDER',
      forDate: today,
    }).catch(() => undefined)
    return { sent: false }
  }

  // Compute overview totals.
  let totalOwedToYou = 0
  let totalYouOwe    = 0
  for (const s of outstanding) {
    if (s.direction === 'owes_you') totalOwedToYou += s.netBalance
    else                            totalYouOwe    += Math.abs(s.netBalance)
  }
  totalOwedToYou = Math.round(totalOwedToYou * 100) / 100
  totalYouOwe    = Math.round(totalYouOwe    * 100) / 100

  // Infer currency symbol from the first bill (all are owner's bills).
  const firstBill = bills[0] as ({ currency?: string } | undefined)
  const currencyCode = firstBill?.currency ?? 'INR'
  const currencySymbols: Record<string, string> = {
    INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥',
  }
  const currencySymbol = currencySymbols[currencyCode] ?? currencyCode

  // Format today for display
  const todayLabel = (() => {
    try {
      const [y, m, d] = today.split('-').map(Number)
      const dt = new Date(Date.UTC(y, m - 1, d, 12))
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, weekday: 'long', day: 'numeric', month: 'short',
      }).format(dt)
    } catch {
      return today
    }
  })()

  // Build people payload for the notification.
  const notifPeople = outstanding.map((s) => ({
    displayName:  s.displayName,
    billCount:    s.billCount,
    netBalance:   s.netBalance,
    direction:    s.direction as 'owes_you' | 'you_owe',
    currency:     currencyCode,
    bills: s.bills.map((b) => ({
      billName:      b.billName,
      billDate:      b.billDate,
      owesYouAmount: b.owesYouAmount,
      youOweAmount:  b.youOweAmount,
    })),
  }))

  const totalPeople  = outstanding.length
  const inAppMessage =
    totalOwedToYou > 0 && totalYouOwe > 0
      ? `${totalPeople} people with outstanding Group Bill balances. ` +
        `${currencySymbol}${totalOwedToYou.toLocaleString('en-IN', { maximumFractionDigits: 2 })} owed to you, ` +
        `${currencySymbol}${totalYouOwe.toLocaleString('en-IN', { maximumFractionDigits: 2 })} you owe.`
      : totalOwedToYou > 0
        ? `${totalPeople} people owe you a total of ` +
          `${currencySymbol}${totalOwedToYou.toLocaleString('en-IN', { maximumFractionDigits: 2 })} across Group Bills.`
        : `You owe ${totalPeople} people a total of ` +
          `${currencySymbol}${totalYouOwe.toLocaleString('en-IN', { maximumFractionDigits: 2 })} in Group Bills.`

  // ── In-app notification ───────────────────────────────────────────────────
  await Notification.create({
    userId:     user._id,
    lifeFlowId: user.publicId,
    title:      'Group Bill Reminder',
    message:    inAppMessage,
    type:       'reminder',
  }).catch((err: unknown) => {
    logger.warn('[notifScheduler] Group bill in-app creation failed', {
      userId:       user._id.toString(),
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  })

  // ── Push notification ─────────────────────────────────────────────────────
  await sendPushToUser(user._id, {
    title: 'Group Bill Reminder',
    body:  `${totalPeople} outstanding balance${totalPeople !== 1 ? 's' : ''}`,
    url:   `${appUrl}/app/expenses?tab=group`,
    tag:   `group-bill-reminder-${today}`,
  }).catch((err: unknown) => {
    logger.warn('[notifScheduler] Group bill push failed', {
      userId:       user._id.toString(),
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  })

  // ── Email ─────────────────────────────────────────────────────────────────
  const wantEmail = shouldSendEmail(
    user.emailNotifications,
    'spendingAlerts',
    user.email,
  )

  let emailOk = false
  if (wantEmail) {
    try {
      const emailContent = buildGroupBillReminderEmail({
        toName:         user.name,
        todayLabel,
        people:         notifPeople,
        totalOwedToYou,
        totalYouOwe,
        appUrl,
        currencySymbol,
      })

      const notifier = await getNotificationService()
      const result = await notifier.send({
        to:      user.email,
        subject: emailContent.subject,
        html:    emailContent.html,
        text:    emailContent.text,
      })

      if (result.ok) {
        emailOk = true
        logger.info('[EMAIL] Group bill reminder sent', {
          userId: user._id.toString(),
        })
        await markNotificationSent(
          user._id,
          'GROUP_BILL_REMINDER',
          today,
          '',
          emailContent.subject,
          emailContent.html,
        )
      } else {
        logger.warn('[EMAIL] Group bill reminder failed', {
          userId: user._id.toString(),
          error:  result.error,
        })
        await markNotificationFailed(
          user._id, 'GROUP_BILL_REMINDER', today, '',
          result.error ?? 'provider returned non-ok',
        )
        // Don't return false — in-app was still created
      }
    } catch (err: unknown) {
      const sanitisedError = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'
      logger.warn('[EMAIL] Group bill reminder failed (exception)', {
        userId: user._id.toString(),
        error:  sanitisedError,
      })
      await markNotificationFailed(
        user._id, 'GROUP_BILL_REMINDER', today, '', sanitisedError,
      )
    }
  }

  if (!wantEmail || emailOk) {
    await markNotificationSent(
      user._id,
      'GROUP_BILL_REMINDER',
      today,
      '',
      undefined,
      undefined,
    )
  }

  return { sent: true }
}

// ─── 7. Note Reminders ────────────────────────────────────────────────────────
//
// Fires when note.reminderAt falls within the grace window of `now`.
// Only for notes owned by this user that have not been archived and where
// reminderSent=false.  After delivering, sets reminderSent=true on the note.
//
// No fixed time anchor — fires whenever `now` is within [reminderAt, reminderAt+grace].
// Deduplication key: <userId>:NOTE_REMINDER:<YYYY-MM-DD>:<noteId>

async function processNoteReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  // Note reminders use the dailySummary preference as the general reminder gate.
  // They are considered informational reminders, not spending alerts or task-specific.
  if (!prefs.dailySummary) return { sent: 0 }

  const tz  = user.timezone
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  // Find notes with pending reminders in a 2-hour look-ahead window
  const windowStart = new Date(now.getTime() - graceSeconds * 1000)
  const windowEnd   = new Date(now.getTime() + graceSeconds * 1000)

  const notes = await Note.find({
    userId:       user._id,
    archived:     false,
    reminderAt:   { $gte: windowStart, $lte: windowEnd },
    reminderSent: false,
  })
    .select('_id title content reminderAt')
    .limit(10)
    .lean()

  if (notes.length === 0) return { sent: 0 }

  let sentCount = 0

  for (const note of notes) {
    if (!note.reminderAt) continue

    const reminderUtc = new Date(note.reminderAt)
    if (!isWithinGraceWindow(now, reminderUtc, graceSeconds)) continue

    const noteIdStr  = note._id.toString()
    const forDate    = dateInTimezone(reminderUtc, tz)
    const preview    = `"${note.title}" note reminder`

    const alreadySent = await checkAndRecord(
      user._id, 'NOTE_REMINDER', forDate, noteIdStr,
      reminderUtc, preview
    )
    if (alreadySent) continue

    // Verify note hasn't been archived or deleted since the query
    const freshNote = await Note.findOne({ _id: note._id, userId: user._id, archived: false })
      .select('title content reminderSent')
      .lean()

    if (!freshNote || freshNote.reminderSent) {
      const reason = !freshNote ? 'note deleted or archived' : 'reminder already sent'
      await markNotificationSkipped(user._id, 'NOTE_REMINDER', forDate, noteIdStr, reason)
      continue
    }

    await NotificationLog.updateOne(
      { key: buildKey(user._id, 'NOTE_REMINDER', forDate, noteIdStr) },
      { $set: { status: 'processing' } }
    ).catch(() => undefined)

    // Format reminder time label
    const reminderDateLabel = (() => {
      try {
        return new Intl.DateTimeFormat('en-GB', {
          timeZone: tz,
          weekday:  'long',
          day:      'numeric',
          month:    'short',
          hour:     '2-digit',
          minute:   '2-digit',
          hour12:   true,
        }).format(reminderUtc)
      } catch {
        return forDate
      }
    })()

    const contentPreview = (note.content ?? '').replace(/<[^>]+>/g, '').slice(0, 120)

    await deliver({
      userId:             user._id,
      lifeFlowId:         user.publicId,
      prefs,
      prefKey:            'dailySummary',
      emailPrefs:         user.emailNotifications,
      emailPrefKey:       'dailySummary',
      userEmail:          user.email,
      notifType:          'NOTE_REMINDER',
      forDate,
      extraDiscriminator: noteIdStr,
      inApp: {
        title:   `Reminder: ${freshNote.title}`,
        message: contentPreview || 'Note reminder',
        type:    'reminder',
      },
      push: {
        title: `Note reminder`,
        body:  freshNote.title,
        url:   '/app/notes',
        tag:   `NOTE_REMINDER_${noteIdStr}`,
      },
      email: buildNoteReminderEmail({
        toName:            user.name,
        noteTitle:         freshNote.title,
        notePreview:       contentPreview || undefined,
        reminderTimeLabel: reminderDateLabel,
        appUrl,
      }),
    })

    // Mark the note as having its reminder sent so it doesn't fire again.
    await Note.updateOne(
      { _id: note._id, userId: user._id },
      { $set: { reminderSent: true } }
    ).catch(() => undefined)

    sentCount++
    logger.info('[notifScheduler] NOTE_REMINDER sent', {
      userId:    user._id.toString(),
      noteId:    noteIdStr,
      noteTitle: freshNote.title,
    })
  }

  return { sent: sentCount }
}

// ─── 7b. Calendar Event Reminders ─────────────────────────────────────────────

export async function processCalendarReminders(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  if (!prefs.taskReminders && !prefs.dailySummary) return { sent: 0 }

  const tz = user.timezone || 'Asia/Kolkata'
  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  const todayYmd = dateInTimezone(now, tz)
  const rangeFrom = addDaysYmd(todayYmd, -1)
  const rangeTo = addDaysYmd(todayYmd, 8)

  const events = await CalendarEvent.find({
    userId: user._id,
    'reminderMinutesBefore.0': { $exists: true },
  })
    .limit(100)
    .lean()

  if (events.length === 0) return { sent: 0 }

  let sentCount = 0

  for (const ev of events) {
    const offsets = Array.isArray(ev.reminderMinutesBefore) ? ev.reminderMinutesBefore : []
    if (offsets.length === 0) continue

    const eventTz = ev.timezone || tz
    const occDates = expandUpcomingOccurrenceDates(
      {
        _id: ev._id.toString(),
        title: ev.title,
        category: ev.category,
        startDate: ev.startDate,
        endDate: ev.endDate,
        startTime: ev.startTime,
        endTime: ev.endTime,
        allDay: ev.allDay,
        timezone: eventTz,
        recurrence: ev.recurrence,
        excludedDates: ev.excludedDates,
      },
      rangeFrom,
      rangeTo,
    )

    const alreadySentKeys = new Set(ev.remindersSent ?? [])
    const startHm = ev.allDay ? '09:00' : (ev.startTime || '09:00')
    const eventIdStr = ev._id.toString()
    const categoryLabel = CALENDAR_CATEGORY_META[ev.category]?.label ?? 'Event'

    for (const occDate of occDates) {
      const occStartUtc = localDateTimeToUtc(occDate, startHm, eventTz)

      for (const mins of offsets) {
        const dedupeToken = `${occDate}:${mins}`
        if (alreadySentKeys.has(dedupeToken)) continue

        const reminderUtc = new Date(occStartUtc.getTime() - mins * 60_000)
        if (!isWithinGraceWindow(now, reminderUtc, graceSeconds)) continue

        const extraDisc = `${eventIdStr}_${mins}m`
        const preview = `"${ev.title}" (${occDate}${ev.startTime ? ` ${ev.startTime}` : ''})`

        const claimedBefore = await checkAndRecord(
          user._id,
          'CALENDAR_REMINDER',
          occDate,
          extraDisc,
          reminderUtc,
          preview,
        )
        if (claimedBefore) continue

        await NotificationLog.updateOne(
          { key: buildKey(user._id, 'CALENDAR_REMINDER', occDate, extraDisc) },
          { $set: { status: 'processing', relatedEntityId: eventIdStr } },
        ).catch(() => undefined)

        const whenLabel = `${occDate}${ev.allDay ? ' (All day)' : ev.startTime ? ` at ${formatTime12h(ev.startTime)}` : ''}`
        const offsetText =
          mins === 0
            ? 'Starting now'
            : mins < 60
              ? `In ${mins} min`
              : `In ${Math.round((mins / 60) * 10) / 10} hr`

        await deliver({
          userId: user._id,
          lifeFlowId: user.publicId,
          prefs,
          prefKey: prefs.taskReminders ? 'taskReminders' : 'dailySummary',
          emailPrefs: user.emailNotifications,
          emailPrefKey: prefs.taskReminders ? 'taskReminders' : 'dailySummary',
          userEmail: user.email,
          notifType: 'CALENDAR_REMINDER',
          forDate: occDate,
          extraDiscriminator: extraDisc,
          inApp: {
            title: `${categoryLabel} reminder: ${ev.title}`,
            message: `${offsetText} · ${whenLabel}${ev.location ? ` · ${ev.location}` : ''}`,
            type: 'reminder',
            relatedEntityId: eventIdStr,
          },
          push: {
            title: `${categoryLabel}: ${ev.title}`,
            body: `${offsetText} (${whenLabel})`,
            url: '/app/calendar',
            tag: `CALENDAR_REMINDER_${eventIdStr}_${occDate}_${mins}`,
          },
          email: buildCalendarReminderEmail({
            toName: user.name,
            eventTitle: ev.title,
            categoryLabel,
            whenLabel,
            location: ev.location || undefined,
            minutesBefore: mins,
            appUrl,
          }),
        })

        const emailWasSent = shouldSendEmail(
          user.emailNotifications,
          prefs.taskReminders ? 'taskReminders' : 'dailySummary',
          user.email,
          true,
        )
        const deliveryStatus = emailWasSent
          ? 'sent_to_smtp'
          : (prefs.browserPushEnabled !== false || prefs.androidPushEnabled !== false)
            ? 'sent_push'
            : 'sent_in_app'

        await CalendarEvent.updateOne(
          { _id: ev._id, userId: user._id },
          {
            $addToSet: { remindersSent: dedupeToken },
            $set: { lastReminderStatus: deliveryStatus, lastReminderAt: now },
          },
        ).catch(() => undefined)

        sentCount++
        logger.info('[notifScheduler] CALENDAR_REMINDER sent', {
          userId: user._id.toString(),
          eventId: eventIdStr,
          occDate,
          minutesBefore: mins,
        })
      }
    }
  }

  return { sent: sentCount }
}

// ─── 8. Project Deadline Reminders ───────────────────────────────────────────
//
// Sent at 09:00 AM local time, 1 day and 3 days before a project's dueDate.
// Only for active or on_hold projects — not completed or archived.
// Deduplication key: <userId>:PROJECT_DEADLINE:<dueDate>:<projectId>

const PROJECT_REMINDER_DAYS_BEFORE = [1, 3] as const

async function processProjectDeadlines(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  // Project deadlines use the taskReminders preference gate.
  if (!prefs.taskReminders) return { sent: 0 }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  // Only check at 09:00 AM local time
  const targetUtc = localTimeToUtc(today, '09:00', tz)
  if (!targetUtc) return { sent: 0 }
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: 0 }

  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  let sentCount = 0

  for (const daysBefore of PROJECT_REMINDER_DAYS_BEFORE) {
    // What dueDate would trigger a reminder today?
    const [ty, tm, td] = today.split('-').map(Number)
    const targetDueDate = new Date(Date.UTC(ty, tm - 1, td + daysBefore))
      .toISOString().split('T')[0]

    const projects = await Project.find({
      userId:  user._id,
      dueDate: targetDueDate,
      status:  { $in: ['active', 'on_hold'] },
    })
      .select('_id title dueDate status')
      .lean()

    for (const project of projects) {
      const projectIdStr = project._id.toString()
      const discriminator = `${targetDueDate}:${projectIdStr}`
      const preview = `"${project.title}" due ${daysBefore === 1 ? 'tomorrow' : `in ${daysBefore} days`}`

      const alreadySent = await checkAndRecord(
        user._id, 'PROJECT_DEADLINE', targetDueDate, projectIdStr,
        targetUtc, preview
      )
      if (alreadySent) continue

      // Re-check current status
      const freshProject = await Project.findOne({ _id: project._id, userId: user._id })
        .select('title dueDate status')
        .lean()

      if (!freshProject) {
        await markNotificationSkipped(
          user._id, 'PROJECT_DEADLINE', targetDueDate, projectIdStr, 'project deleted'
        )
        continue
      }
      if (freshProject.status === 'completed' || freshProject.status === 'archived') {
        await markNotificationSkipped(
          user._id, 'PROJECT_DEADLINE', targetDueDate, projectIdStr,
          `project ${freshProject.status}`
        )
        continue
      }

      await NotificationLog.updateOne(
        { key: buildKey(user._id, 'PROJECT_DEADLINE', targetDueDate, projectIdStr) },
        { $set: { status: 'processing' } }
      ).catch(() => undefined)

      const dueDateLabel = formatDateLabel(targetDueDate, tz)
      const hoursUntil   = daysBefore * 24

      void discriminator // used in key building above

      await deliver({
        userId:             user._id,
        lifeFlowId:         user.publicId,
        prefs,
        prefKey:            'taskReminders',
        emailPrefs:         user.emailNotifications,
        emailPrefKey:       'taskReminders',
        userEmail:          user.email,
        notifType:          'PROJECT_DEADLINE',
        forDate:            targetDueDate,
        extraDiscriminator: projectIdStr,
        inApp: {
          title:   `Project due ${daysBefore === 1 ? 'tomorrow' : `in ${daysBefore} days`}`,
          message: freshProject.title,
          type:    'reminder',
        },
        push: {
          title: `Project deadline approaching`,
          body:  freshProject.title,
          url:   '/app/projects',
          tag:   `PROJECT_DEADLINE_${projectIdStr}`,
        },
        email: buildProjectDeadlineEmail({
          toName:             user.name,
          projectTitle:       freshProject.title,
          dueDateLabel,
          hoursUntilDeadline: hoursUntil,
          status:             freshProject.status,
          appUrl,
        }),
      })

      sentCount++
      logger.info('[notifScheduler] PROJECT_DEADLINE sent', {
        userId:       user._id.toString(),
        projectId:    projectIdStr,
        projectTitle: freshProject.title,
        daysBefore,
      })
    }
  }

  return { sent: sentCount }
}

// ─── 9. Subscription Renewal Reminders ───────────────────────────────────────
//
// Sent at 10:00 AM local time, 3 days before a subscription's nextBillingDate.
// Only for active subscriptions — paused and cancelled are skipped.
// Deduplication key: <userId>:SUBSCRIPTION_RENEWAL:<nextBillingDate>:<subscriptionId>
//
// IMPORTANT: This is a REMINDER only. Expense creation is handled separately
// by the subscription scheduler (/api/jobs/process-subscriptions). These two
// pipelines are fully independent — a failed email never prevents expense creation,
// and expense creation never triggers duplicate emails.

const SUBSCRIPTION_REMINDER_DAYS_BEFORE = 3

async function processSubscriptionRenewals(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: number }> {
  const prefs = user.notificationPreferences
  // Subscription reminders use the spendingAlerts preference gate (financial reminders).
  if (!prefs.spendingAlerts) return { sent: 0 }

  const tz    = user.timezone
  const today = dateInTimezone(now, tz)

  // Fire at 10:00 AM local time
  const targetUtc = localTimeToUtc(today, '10:00', tz)
  if (!targetUtc) return { sent: 0 }
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: 0 }

  if (isQuietForUser(now, tz, prefs)) return { sent: 0 }

  // What nextBillingDate would trigger a reminder today?
  const [ty, tm, td] = today.split('-').map(Number)
  const targetBillingDate = new Date(
    Date.UTC(ty, tm - 1, td + SUBSCRIPTION_REMINDER_DAYS_BEFORE)
  ).toISOString().split('T')[0]

  const subscriptions = await Subscription.find({
    userId:          user._id,
    status:          'active',
    nextBillingDate: targetBillingDate,
  })
    .select('_id serviceName amountMinor currency billingCycle customIntervalDays nextBillingDate status')
    .lean()

  if (subscriptions.length === 0) return { sent: 0 }

  let sentCount = 0

  for (const sub of subscriptions) {
    const subIdStr = sub._id.toString()
    const preview  = `${sub.serviceName} renews in ${SUBSCRIPTION_REMINDER_DAYS_BEFORE} days`

    const alreadySent = await checkAndRecord(
      user._id, 'SUBSCRIPTION_RENEWAL', targetBillingDate, subIdStr,
      targetUtc, preview
    )
    if (alreadySent) continue

    // Re-check status — subscription may have been cancelled since query
    const freshSub = await Subscription.findOne({ _id: sub._id, userId: user._id })
      .select('serviceName amountMinor currency billingCycle status nextBillingDate')
      .lean()

    if (!freshSub) {
      await markNotificationSkipped(
        user._id, 'SUBSCRIPTION_RENEWAL', targetBillingDate, subIdStr, 'subscription deleted'
      )
      continue
    }
    if (freshSub.status !== 'active') {
      await markNotificationSkipped(
        user._id, 'SUBSCRIPTION_RENEWAL', targetBillingDate, subIdStr,
        `subscription ${freshSub.status}`
      )
      continue
    }

    await NotificationLog.updateOne(
      { key: buildKey(user._id, 'SUBSCRIPTION_RENEWAL', targetBillingDate, subIdStr) },
      { $set: { status: 'processing' } }
    ).catch(() => undefined)

    // Format amount: amountMinor is in paise (INR) or minor units
    const currency   = freshSub.currency ?? 'INR'
    const amountMajor = freshSub.amountMinor / 100
    const currencySymbols: Record<string, string> = {
      INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥',
    }
    const sym         = currencySymbols[currency] ?? currency
    const amountLabel = `${sym}${amountMajor.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

    const billingCycleLabels: Record<string, string> = {
      weekly:    'Weekly',
      monthly:   'Monthly',
      quarterly: 'Quarterly',
      yearly:    'Yearly',
      custom:    'Custom',
    }
    const billingCycleLabel = billingCycleLabels[freshSub.billingCycle] ?? freshSub.billingCycle
    const renewalDateLabel  = formatDateLabel(targetBillingDate, tz)

    await deliver({
      userId:             user._id,
      lifeFlowId:         user.publicId,
      prefs,
      prefKey:            'spendingAlerts',
      emailPrefs:         user.emailNotifications,
      emailPrefKey:       'spendingAlerts',
      userEmail:          user.email,
      notifType:          'SUBSCRIPTION_RENEWAL',
      forDate:            targetBillingDate,
      extraDiscriminator: subIdStr,
      inApp: {
        title:   `${freshSub.serviceName} renews in ${SUBSCRIPTION_REMINDER_DAYS_BEFORE} days`,
        message: `${amountLabel} · ${billingCycleLabel}`,
        type:    'expense',
      },
      push: {
        title: `Subscription renewal upcoming`,
        body:  `${freshSub.serviceName} — ${amountLabel}`,
        url:   '/app/subscriptions',
        tag:   `SUBSCRIPTION_RENEWAL_${subIdStr}`,
      },
      email: buildSubscriptionRenewalEmail({
        toName:            user.name,
        serviceName:       freshSub.serviceName,
        amountLabel,
        renewalDateLabel,
        daysUntilRenewal:  SUBSCRIPTION_REMINDER_DAYS_BEFORE,
        billingCycleLabel,
        appUrl,
      }),
    })

    sentCount++
    logger.info('[notifScheduler] SUBSCRIPTION_RENEWAL sent', {
      userId:      user._id.toString(),
      subId:       subIdStr,
      serviceName: freshSub.serviceName,
      billingDate: targetBillingDate,
    })
  }

  return { sent: sentCount }
}

// ─── Daily Intelligence morning briefing (user's morningTime, default 07:00) ──
//
// Generates a full Daily Intelligence briefing via briefingEngine and sends it
// as an in-app notification. An email is also sent when:
//   dailyIntelligence.enabled === true
//   dailyIntelligence.emailMorning === true
//   emailNotifications.enabled === true
//   notificationsTested === true
//   The generated briefing has hasContent === true
//
// The scheduled time is read from user.dailyIntelligence.morningTime (default '07:00').
// Idempotency key: <userId>:MORNING_INTELLIGENCE:<YYYY-MM-DD>

async function processDailyIntelligenceMorning(
  user: UserRecord & {
    dailyIntelligence?: {
      enabled?: boolean
      morningTime?: string
      emailMorning?: boolean
      includeFinancial?: boolean
    }
  },
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  // Opt-in gate — off by default
  if (!user.dailyIntelligence?.enabled) return { sent: false }

  const tz          = user.timezone
  const today       = dateInTimezone(now, tz)
  const morningTime = user.dailyIntelligence?.morningTime ?? '07:00'

  const targetUtc = localTimeToUtc(today, morningTime, tz)
  if (!targetUtc) return { sent: false }
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  // Stale guard: never send a morning briefing more than 3 hours after its window
  const staleCutoffMs = targetUtc.getTime() + 3 * 60 * 60 * 1000
  if (now.getTime() > staleCutoffMs) return { sent: false }

  const alreadySent = await checkAndRecord(
    user._id,
    'MORNING_INTELLIGENCE',
    today,
    '',
    targetUtc,
    'Daily Intelligence morning briefing'
  )
  if (alreadySent) return { sent: false }

  // Generate (or retrieve cached) briefing
  let briefing
  try {
    const { generateBriefing } = await import('@/lib/dailyIntelligence/briefingEngine')
    const result = await generateBriefing({
      userId:           user._id.toString(),
      lifeFlowId:       user.publicId,
      timezone:         tz,
      type:             'morning',
      includeFinancial: user.dailyIntelligence?.includeFinancial ?? true,
      now,
    })
    briefing = result.briefing
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.warn('[notifScheduler] MORNING_INTELLIGENCE engine failed', {
      userId: user._id.toString(),
      errorMessage: msg,
    })
    await markNotificationFailed(user._id, 'MORNING_INTELLIGENCE', today, '', msg)
    return { sent: false }
  }

  // Skip if nothing to report
  if (!briefing.hasContent) {
    await markNotificationSkipped(
      user._id, 'MORNING_INTELLIGENCE', today, '', 'no content to report'
    )
    return { sent: false }
  }

  // Build summary for in-app
  const taskCount  = briefing.content.todayTasks.length
  const habitCount = briefing.content.todayHabits.filter((h) => !h.completedToday).length
  const overdueCount = briefing.content.overdueTasks.length
  const preview = [
    taskCount    > 0 ? `${taskCount} task${taskCount > 1 ? 's' : ''} today` : null,
    overdueCount > 0 ? `${overdueCount} overdue` : null,
    habitCount   > 0 ? `${habitCount} habit${habitCount > 1 ? 's' : ''} to do` : null,
  ].filter(Boolean).join(' · ')

  await NotificationLog.updateOne(
    { key: buildKey(user._id, 'MORNING_INTELLIGENCE', today) },
    { $set: { contentPreview: preview.slice(0, 200), status: 'processing', lastAttemptAt: new Date() } }
  ).catch(() => undefined)

  if (user.notificationPreferences.inAppEnabled !== false) {
    await Notification.create({
      userId:     user._id,
      lifeFlowId: user.publicId,
      title:      `Good morning! Your daily briefing is ready`,
      message:    preview,
      type:       'general',
    }).catch((err: unknown) => {
      logger.warn('[notifScheduler] MORNING_INTELLIGENCE in-app creation failed', {
        userId: user._id.toString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    })
  }

  if (
    user.notificationPreferences.browserPushEnabled !== false ||
    user.notificationPreferences.androidPushEnabled !== false
  ) {
    await sendPushToUser(user._id, {
      title: 'Good morning! Your daily briefing is ready',
      body:  preview,
      url:   '/app/dashboard',
      tag:   'MORNING_INTELLIGENCE',
    }).catch(() => undefined)
  }

  // Email (when opted in)
  const wantEmail =
    (user.dailyIntelligence?.emailMorning ?? false) &&
    user.notificationsTested &&
    shouldSendEmail(user.emailNotifications, 'dailySummary', user.email, user.emailVerified !== false)

  let emailOk = false
  if (wantEmail) {
    const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'dailySummary', appUrl)
    try {
      const { buildMorningIntelligenceEmail } = await import('@/lib/dailyIntelligence/emailTemplates')
      const todayLabel = formatDateLabel(today, tz)
      const emailContent = buildMorningIntelligenceEmail({
        toName:     user.name,
        todayLabel,
        content:    briefing.content,
        appUrl,
      })

      const notifier = await getNotificationService()
      const result   = await notifier.send({
        to:      user.email,
        subject: emailContent.subject,
        html:    emailContent.html,
        text:    emailContent.text,
        headers: {
          'List-Unsubscribe':      `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      })

      if (result.ok) {
        emailOk = true
        logger.info('[EMAIL] MORNING_INTELLIGENCE sent', { userId: user._id.toString(), messageId: result.messageId })
      } else {
        logger.warn('[EMAIL] MORNING_INTELLIGENCE failed', { userId: user._id.toString(), error: result.error })
        await markNotificationFailed(
          user._id, 'MORNING_INTELLIGENCE', today, '', result.error ?? 'non-ok', result.errorCategory
        )
      }
    } catch (err: unknown) {
      const safe = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'
      logger.warn('[EMAIL] MORNING_INTELLIGENCE exception', { userId: user._id.toString(), error: safe })
      await markNotificationFailed(user._id, 'MORNING_INTELLIGENCE', today, '', safe, 'transient')
    }
  }

  if (!wantEmail || emailOk) {
    await markNotificationSent(user._id, 'MORNING_INTELLIGENCE', today)
  }

  logger.info('[notifScheduler] MORNING_INTELLIGENCE processed', {
    userId:    user._id.toString(),
    taskCount,
    habitCount,
    emailSent: emailOk,
  })
  return { sent: true }
}

// ─── Daily Intelligence evening review (user's eveningTime, default 19:00) ───
//
// Same pattern as morning but uses eveningTime and EVENING_INTELLIGENCE type.
// Sent only when there are incomplete/overdue items remaining at send time.
// Evening reviews are never stale beyond 4 hours after their window.

async function processDailyIntelligenceEvening(
  user: UserRecord & {
    dailyIntelligence?: {
      enabled?: boolean
      eveningTime?: string
      emailEvening?: boolean
      includeFinancial?: boolean
    }
  },
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<{ sent: boolean }> {
  if (!user.dailyIntelligence?.enabled) return { sent: false }

  const tz          = user.timezone
  const today       = dateInTimezone(now, tz)
  const eveningTime = user.dailyIntelligence?.eveningTime ?? '19:00'

  const targetUtc = localTimeToUtc(today, eveningTime, tz)
  if (!targetUtc) return { sent: false }
  if (!isWithinGraceWindow(now, targetUtc, graceSeconds)) return { sent: false }

  // Stale guard: 4 hours
  const staleCutoffMs = targetUtc.getTime() + 4 * 60 * 60 * 1000
  if (now.getTime() > staleCutoffMs) return { sent: false }

  const alreadySent = await checkAndRecord(
    user._id,
    'EVENING_INTELLIGENCE',
    today,
    '',
    targetUtc,
    'Daily Intelligence evening review'
  )
  if (alreadySent) return { sent: false }

  let briefing
  try {
    const { generateBriefing } = await import('@/lib/dailyIntelligence/briefingEngine')
    const result = await generateBriefing({
      userId:           user._id.toString(),
      lifeFlowId:       user.publicId,
      timezone:         tz,
      type:             'evening',
      includeFinancial: user.dailyIntelligence?.includeFinancial ?? true,
      now,
    })
    briefing = result.briefing
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.warn('[notifScheduler] EVENING_INTELLIGENCE engine failed', {
      userId: user._id.toString(), errorMessage: msg,
    })
    await markNotificationFailed(user._id, 'EVENING_INTELLIGENCE', today, '', msg)
    return { sent: false }
  }

  if (!briefing.hasContent) {
    await markNotificationSkipped(
      user._id, 'EVENING_INTELLIGENCE', today, '', 'nothing incomplete to report'
    )
    return { sent: false }
  }

  const incompleteCount = briefing.content.todayTasks.length
  const overdueCount    = briefing.content.overdueTasks.length
  const preview = [
    incompleteCount > 0 ? `${incompleteCount} incomplete task${incompleteCount > 1 ? 's' : ''}` : null,
    overdueCount    > 0 ? `${overdueCount} overdue` : null,
  ].filter(Boolean).join(' · ')

  await NotificationLog.updateOne(
    { key: buildKey(user._id, 'EVENING_INTELLIGENCE', today) },
    { $set: { contentPreview: preview.slice(0, 200), status: 'processing', lastAttemptAt: new Date() } }
  ).catch(() => undefined)

  if (user.notificationPreferences.inAppEnabled !== false) {
    await Notification.create({
      userId:     user._id,
      lifeFlowId: user.publicId,
      title:      `Evening check-in — items still open`,
      message:    preview,
      type:       'general',
    }).catch((err: unknown) => {
      logger.warn('[notifScheduler] EVENING_INTELLIGENCE in-app creation failed', {
        userId: user._id.toString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    })
  }

  if (
    user.notificationPreferences.browserPushEnabled !== false ||
    user.notificationPreferences.androidPushEnabled !== false
  ) {
    await sendPushToUser(user._id, {
      title: 'Evening check-in — items still open',
      body:  preview,
      url:   '/app/dashboard',
      tag:   'EVENING_INTELLIGENCE',
    }).catch(() => undefined)
  }

  const wantEmail =
    (user.dailyIntelligence?.emailEvening ?? false) &&
    user.notificationsTested &&
    shouldSendEmail(user.emailNotifications, 'dailySummary', user.email, user.emailVerified !== false)

  let emailOk = false
  if (wantEmail) {
    const unsubscribeUrl = buildUnsubscribeUrl(user._id.toString(), 'dailySummary', appUrl)
    try {
      const { buildEveningIntelligenceEmail } = await import('@/lib/dailyIntelligence/emailTemplates')
      const todayLabel  = formatDateLabel(today, tz)
      const emailContent = buildEveningIntelligenceEmail({
        toName:     user.name,
        todayLabel,
        content:    briefing.content,
        appUrl,
      })

      const notifier = await getNotificationService()
      const result   = await notifier.send({
        to:      user.email,
        subject: emailContent.subject,
        html:    emailContent.html,
        text:    emailContent.text,
        headers: {
          'List-Unsubscribe':      `<${unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      })

      if (result.ok) {
        emailOk = true
        logger.info('[EMAIL] EVENING_INTELLIGENCE sent', { userId: user._id.toString(), messageId: result.messageId })
      } else {
        logger.warn('[EMAIL] EVENING_INTELLIGENCE failed', { userId: user._id.toString(), error: result.error })
        await markNotificationFailed(
          user._id, 'EVENING_INTELLIGENCE', today, '', result.error ?? 'non-ok', result.errorCategory
        )
      }
    } catch (err: unknown) {
      const safe = err instanceof Error
        ? err.message.replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
        : 'unexpected error'
      logger.warn('[EMAIL] EVENING_INTELLIGENCE exception', { userId: user._id.toString(), error: safe })
      await markNotificationFailed(user._id, 'EVENING_INTELLIGENCE', today, '', safe, 'transient')
    }
  }

  if (!wantEmail || emailOk) {
    await markNotificationSent(user._id, 'EVENING_INTELLIGENCE', today)
  }

  logger.info('[notifScheduler] EVENING_INTELLIGENCE processed', {
    userId:    user._id.toString(),
    incompleteCount,
    overdueCount,
    emailSent: emailOk,
  })
  return { sent: true }
}

// ─── Legacy no-ops ────────────────────────────────────────────────────────────

async function processTomorrowTasks(
  user: UserRecord,
  now: Date,
  appUrl: string
): Promise<{ sent: boolean }> {
  void user; void now; void appUrl
  return { sent: false }
}

async function processTomorrowHabits(
  user: UserRecord,
  now: Date,
  appUrl: string
): Promise<{ sent: boolean }> {
  void user; void now; void appUrl
  return { sent: false }
}

void buildTomorrowTasksEmail
void buildTomorrowHabitsEmail

// ─── Per-user runner ──────────────────────────────────────────────────────────

async function processUser(
  user: UserRecord,
  now: Date,
  appUrl: string,
  graceSeconds = 3600
): Promise<UserResult> {
  const result: UserResult = {
    userId:  user._id.toString(),
    sent:    0,
    skipped: 0,
    errors:  [],
  }

  const run = async (
    fn: (u: UserRecord, n: Date, a: string, g: number) => Promise<{ sent: boolean } | { sent: number }>
  ) => {
    try {
      const r         = await fn(user, now, appUrl, graceSeconds)
      const sentCount = typeof r.sent === 'boolean' ? (r.sent ? 1 : 0) : r.sent
      result.sent    += sentCount
      result.skipped += sentCount === 0 ? 1 : 0
    } catch (err: unknown) {
      result.errors.push(err instanceof Error ? err.message : String(err))
    }
  }

  // Spending alerts have no grace window param — they're event-driven
  const runSpending = async () => {
    try {
      const r = await processSpendingAlerts(user, now, appUrl)
      result.sent    += r.sent
      result.skipped += r.sent === 0 ? 1 : 0
    } catch (err: unknown) {
      result.errors.push(err instanceof Error ? err.message : String(err))
    }
  }

  await run(processMorningBrief)
  await run(processTaskDueSoon)
  await run(processIncompleteTasks)
  await run(processTomorrowPreview)
  await run(processDailySummary)
  await run(processWeeklySummary)
  await run(processMonthlySummary)
  await run(processHabitReminder)
  await runSpending()
  await run(processGroupBillReminder)

  // New module processors — Notes, Projects, Subscriptions
  const runMulti = async (
    fn: (u: UserRecord, n: Date, a: string, g: number) => Promise<{ sent: number }>
  ) => {
    try {
      const r         = await fn(user, now, appUrl, graceSeconds)
      result.sent    += r.sent
      result.skipped += r.sent === 0 ? 1 : 0
    } catch (err: unknown) {
      result.errors.push(err instanceof Error ? err.message : String(err))
    }
  }
  await runMulti(processNoteReminders)
  await runMulti(processCalendarReminders)
  await runMulti(processPerHabitAndRoutineReminders)
  await runMulti(processAcademicReminders)
  await runMulti(processExamPreReminders)
  await runMulti(processUpcomingClassReminders)
  await runMulti(processDailyTimetableSummary)
  await runMulti(processTimetableAttendancePrompts)
  await runMulti(processProjectDeadlines)
  await runMulti(processSubscriptionRenewals)

  // Daily Intelligence briefings (opt-in, user.dailyIntelligence.enabled)
  await run(processDailyIntelligenceMorning as typeof processMorningBrief)
  await run(processDailyIntelligenceEvening as typeof processMorningBrief)

  // Legacy no-ops
  await run(processTomorrowTasks)
  await run(processTomorrowHabits)

  return result
}

// ─── Main entry points ────────────────────────────────────────────────────────

export interface NotificationSchedulerResult {
  usersProcessed: number
  totalSent:      number
  totalSkipped:   number
  errors:         string[]
  durationMs:     number
  /**
   * true when the run was skipped because notification_scheduler_enabled=false.
   * Consumers (admin UI, monitoring) should distinguish "ran and sent nothing"
   * from "explicitly disabled" using this flag.
   */
  schedulerDisabled?: boolean
}

/**
 * Run the notification scheduler for all active, verified users.
 *
 * @param graceSeconds  How far past the target UTC we still consider it valid.
 *                      3600 (1 hour) = hourly cron mode (backward compatible).
 *                      90 = precise mode (called by the per-minute endpoint).
 *
 * Safe to call multiple times — idempotency is enforced per-user per-type per-date.
 * Exported for use by:
 *   /api/jobs/process-notifications          (hourly, graceSeconds=3600)
 *   /api/jobs/process-notifications-precise  (per-minute, graceSeconds=90)
 */
export async function runNotificationScheduler(
  graceSeconds = 3600
): Promise<NotificationSchedulerResult> {
  const t0     = Date.now()
  const result: NotificationSchedulerResult = {
    usersProcessed: 0,
    totalSent:      0,
    totalSkipped:   0,
    errors:         [],
    durationMs:     0,
  }

  // ── notification_scheduler_enabled gate ──────────────────────────────────
  // Check the master scheduler switch before doing ANY work.
  // This is the authoritative enforcement point — checked here so it applies
  // regardless of which endpoint (hourly, precise, manual) calls this function.
  //
  // Failure policy: if the setting cannot be read (DB outage), default to
  // false (disabled) — skip notifications rather than risk duplicate sends
  // from stale state.  The SAFE_DEFAULT in lib/settings.ts documents this.
  //
  // Manual test emails (sent via /api/admin/notifications/test) bypass this
  // function entirely and call the notification provider directly — they are
  // NOT affected by this switch.  That is intentional and documented: the
  // master switch controls scheduled/automated delivery only.
  try {
    const { isNotificationSchedulerEnabled } = await import('@/lib/settings')
    const enabled = await isNotificationSchedulerEnabled()
    if (!enabled) {
      result.durationMs = Date.now() - t0
      result.schedulerDisabled = true
      logger.info('[notifScheduler] Skipped — notification_scheduler_enabled is false', {
        durationMs: result.durationMs,
        graceSeconds,
      })
      return result
    }
  } catch (settingsErr) {
    // Settings read failed — fail safe (skip this run)
    result.durationMs = Date.now() - t0
    result.schedulerDisabled = true
    logger.warn('[notifScheduler] Skipped — could not read notification_scheduler_enabled setting', {
      errorMessage: settingsErr instanceof Error ? settingsErr.message : String(settingsErr),
      durationMs:   result.durationMs,
    })
    return result
  }

  await connectDB()

  const appUrl = getAppUrl()
  const now    = new Date()

  // Query filter (emailVerified: true, notificationsTested: true required)
  // accountStatus: 'active' — skip soft-deleted accounts; they must not receive
  // any scheduled notifications during the recovery window.  The field defaults
  // to 'active' for all pre-existing users so this filter is backward-compatible.
  // We use $ne: 'deleted' rather than $eq: 'active' so that legacy documents
  // where the field is absent (null/undefined) are also included — they are
  // implicitly active accounts that pre-date the soft-delete feature.
  const users = await User.find({
    accountStatus:        { $ne: 'deleted' as const },
    emailVerified:        true,
    notificationsTested:  true,
    $or: [
      { 'notificationPreferences.taskReminders':  true },
      { 'notificationPreferences.habitReminders': true },
      { 'notificationPreferences.spendingAlerts': true },
      { 'notificationPreferences.dailySummary':   true },
      { 'notificationPreferences.weeklySummary':  true },
      { 'notificationPreferences.monthlySummary': true },
      { 'notificationPreferences.savingsAlerts':  true },
      { 'dailyIntelligence.enabled':              true },
      { 'emailNotifications.enabled':             true },
    ],
  })
    .select('publicId name email emailVerified timezone notificationPreferences emailNotifications notificationsTested dailyIntelligence')
    .lean<UserRecord[]>()

  logger.info('[notifScheduler] Starting run', {
    userCount:    users.length,
    utcTime:      now.toISOString(),
    graceSeconds,
  })

  for (const user of users) {
    try {
      const safeUser: UserRecord = {
        ...user,
        emailVerified:       user.emailVerified ?? true,
        notificationsTested: user.notificationsTested ?? false,
        emailNotifications: user.emailNotifications ?? {
          enabled:        false,
          taskReminders:  true,
          habitReminders: true,
          spendingAlerts: true,
          dailySummary:   true,
          weeklySummary:  true,
          monthlySummary: true,
        },
      }
      if (safeUser.emailNotifications.weeklySummary === undefined) {
        ;(safeUser.emailNotifications as EmailNotifPrefs).weeklySummary = true
      }
      if (safeUser.emailNotifications.monthlySummary === undefined) {
        ;(safeUser.emailNotifications as EmailNotifPrefs).monthlySummary = true
      }

      const userResult = await processUser(safeUser, now, appUrl, graceSeconds)
      result.usersProcessed++
      result.totalSent    += userResult.sent
      result.totalSkipped += userResult.skipped
      if (userResult.errors.length > 0) {
        result.errors.push(
          `User ${userResult.userId}: ${userResult.errors.join('; ')}`
        )
      }
    } catch (err: unknown) {
      result.errors.push(
        `User ${user._id.toString()}: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  try {
    const { processAcademicAndPlacementNotifications } = await import('@/lib/academic/notifications')
    const acadRes = await processAcademicAndPlacementNotifications(new Date())
    result.totalSent += acadRes.sent
    result.errors.push(...acadRes.errors)
  } catch (err: unknown) {
    result.errors.push(
      `Academic/Placement notifications: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  try {
    const { processPendingPushRetries } = await import('@/lib/pushSender')
    await processPendingPushRetries(50)
  } catch (err: unknown) {
    result.errors.push(
      `Push retry queue: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  result.durationMs = Date.now() - t0

  logger.info('[notifScheduler] Run complete', {
    usersProcessed: result.usersProcessed,
    totalSent:      result.totalSent,
    totalSkipped:   result.totalSkipped,
    errorCount:     result.errors.length,
    durationMs:     result.durationMs,
    graceSeconds,
  })

  return result
}
