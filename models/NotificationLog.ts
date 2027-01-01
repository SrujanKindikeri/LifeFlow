/**
 * models/NotificationLog.ts — Idempotency / deduplication log for scheduled notifications.
 *
 * PURPOSE
 * ───────
 * The notification scheduler runs periodically (e.g. minutely or hourly via cron).
 * Without a deduplication mechanism the same reminder (e.g. "tomorrow's tasks")
 * would be re-sent on every scheduler run.
 *
 * This collection records each notification that has already been dispatched so
 * subsequent scheduler runs skip it.  A TTL index auto-expires old records after
 * 7 days so the collection stays small.
 *
 * IDEMPOTENCY KEY FORMAT
 * ──────────────────────
 * The `key` field is a deterministic string composed of:
 *
 *   <userId>:<notificationType>:<dateString>[:<extraDiscriminator>]
 *
 * Examples:
 *   "6630a1b2c3d4e5f6a7b8c9d0:TASK_TOMORROW:2026-09-13"
 *   "6630a1b2c3d4e5f6a7b8c9d0:TASK_INCOMPLETE_TODAY:2026-09-12"
 *   "6630a1b2c3d4e5f6a7b8c9d0:TASK_DUE_SOON:2026-09-16:<taskObjectId>"
 *   "6630a1b2c3d4e5f6a7b8c9d0:DAILY_SUMMARY:2026-09-12"
 *   "6630a1b2c3d4e5f6a7b8c9d0:WEEKLY_SUMMARY:2026-W37"
 *   "6630a1b2c3d4e5f6a7b8c9d0:SPENDING_ALERT:food:2026-09"
 *   "6630a1b2c3d4e5f6a7b8c9d0:MORNING_BRIEF:2026-09-17"
 *
 * STATUS LIFECYCLE
 * ────────────────
 * Each log entry tracks the full send lifecycle:
 *
 *   pending      → claimed by scheduler, not yet sent
 *   processing   → actively being sent (stale after >5 min = crashed worker)
 *   sent_to_smtp → successfully handed to the SMTP/email transport
 *   failed       → send attempt failed; see `errorMessage`
 *
 * USAGE
 * ─────
 * Before sending a notification:
 *   const alreadySent = await checkAndRecord(userId, type, forDate)
 *   if (alreadySent) return   // already dispatched — skip
 *
 * On success:
 *   await markNotificationSent(key)
 *
 * On failure:
 *   await markNotificationFailed(key, errorMessage)
 *
 * The unique index on `key` makes concurrent scheduler runs safe — the second
 * insert throws E11000 (duplicate key) which the caller catches and ignores.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export type ScheduledNotificationType =
  | 'TASK_TOMORROW'
  | 'TASK_INCOMPLETE_TODAY'
  | 'TASK_DUE_SOON'
  | 'HABIT_TOMORROW'
  | 'HABIT_REMINDER'
  | 'ROUTINE_REMINDER'
  | 'ACADEMIC_REMINDER'
  | 'SPENDING_ALERT'
  | 'DAILY_SUMMARY'
  | 'WEEKLY_SUMMARY'
  | 'MONTHLY_SUMMARY'
  | 'MORNING_BRIEF'
  | 'SAVINGS_GOAL_ALERT'
  | 'SECURITY_ALERT'
  | 'PASSWORD_RESET'
  /**
   * Daily reminder to the bill OWNER about outstanding Group Bill balances.
   * Sent at 10:00 AM local time when any person has an unsettled balance.
   * Key format: "<userId>:GROUP_BILL_REMINDER:<YYYY-MM-DD>"
   * Deduplication: one per owner per calendar day.
   * Channel gating: uses spendingAlerts preference (in-app + email).
   */
  | 'GROUP_BILL_REMINDER'
  /**
   * Manual reminder sent by the bill OWNER to a specific person (the recipient).
   * Triggered by the owner clicking "Send Reminder" in the Group Bill People Summary UI.
   * Key format: "<senderUserId>:GROUP_BILL_MANUAL_REMINDER:<YYYY-MM-DD>:<personKey>:<requestId>"
   * Deduplication: per request ID (prevents double-send on double-click).
   * Channel gating: uses spendingAlerts preference on the RECIPIENT's account.
   * The notification/email is delivered to the RECIPIENT, not the sender.
   */
  | 'GROUP_BILL_MANUAL_REMINDER'
  /**
   * Reminder for a note with an explicit reminderAt field.
   * Key format: "<userId>:NOTE_REMINDER:<YYYY-MM-DD>:<noteObjectId>"
   * Fires within the grace window of note.reminderAt UTC.
   * Only sent once per note.reminderAt value (reminderSent flag on Note prevents re-send).
   */
  | 'NOTE_REMINDER'
  /**
   * Reminder for a scheduled CalendarEvent (one-off or recurring occurrence).
   * Key format: "<userId>:CALENDAR_REMINDER:<occurrenceDate>:<eventObjectId>_<minutesBefore>m"
   */
  | 'CALENDAR_REMINDER'
  /**
   * Deadline reminder for an active project that has a dueDate set.
   * Sent 24 hours before the project's dueDate at 09:00 AM local time.
   * Key format: "<userId>:PROJECT_DEADLINE:<dueDate>:<projectObjectId>"
   * Only sent for active/on_hold projects; not for completed or archived.
   */
  | 'PROJECT_DEADLINE'
  /**
   * Upcoming subscription renewal reminder.
   * Sent 3 days before nextBillingDate at 10:00 AM local time.
   * Key format: "<userId>:SUBSCRIPTION_RENEWAL:<nextBillingDate>:<subscriptionObjectId>"
   * Only sent for active subscriptions; skipped for paused/cancelled.
   */
  | 'SUBSCRIPTION_RENEWAL'
  /**
   * Morning Daily Intelligence briefing.
   * Key format: "<userId>:MORNING_INTELLIGENCE:<YYYY-MM-DD>"
   * Sent at the user's configured morning intelligence time.
   */
  | 'MORNING_INTELLIGENCE'
  | 'WORK_UPCOMING_REMINDER'
  /**
   * Evening Daily Intelligence briefing.
   * Key format: "<userId>:EVENING_INTELLIGENCE:<YYYY-MM-DD>"
   * Sent at the user's configured evening intelligence time.
   */
  | 'EVENING_INTELLIGENCE'
  /** Money Tracking event notifications (ID-based recipient resolution). */
  | 'MONEY_PERSON_ADDED'
  | 'MONEY_PAYMENT_ASSIGNED'
  | 'MONEY_PAYMENT_PAID'
  | 'MONEY_PAYMENT_PENDING'
  | 'MONEY_PAYMENT_OVERDUE'
  | 'MONEY_EXPENSE_UPDATED'
  | 'MONEY_PERSON_REMOVED'
  | 'EXAM_ADVANCE_REMINDER'
  | 'EXAM_DAY_REMINDER'
  | 'STUDY_PLAN_REMINDER'
  | 'PLACEMENT_FOLLOWUP'
  | 'PLACEMENT_NEW_OPPORTUNITY'
  | 'PLACEMENT_OPPORTUNITY_REMOVED'
  | 'ACADEMIC_VERIFICATION_SUBMITTED'
  | 'ACADEMIC_VERIFICATION_RESUBMITTED'
  | 'ACADEMIC_VERIFICATION_APPROVED'
  | 'ACADEMIC_VERIFICATION_REJECTED'
  | 'ACADEMIC_VERIFICATION_CHANGES_REQUESTED'
  | 'APP_UPDATE_REMINDER'

export type NotificationDeliveryStatus =
  | 'pending'
  | 'processing'
  | 'sent_to_smtp'
  | 'delivered'
  | 'bounced'
  | 'rejected'
  | 'deferred'
  | 'complained'
  | 'failed'
  | 'dead_letter'
  | 'skipped'

export type ChannelOutcomeStatus = 'sent' | 'delivered' | 'failed' | 'skipped' | 'pending' | 'retrying'

export interface IChannelOutcome {
  channel: 'push_in_app' | 'email'
  status: ChannelOutcomeStatus
  detail?: string | null
  timestamp?: Date
}

export type NotificationErrorCategory =
  | 'transient'
  | 'permanent'
  | 'auth'
  | 'timeout'
  | 'validation'

export interface INotificationLog extends Document {
  _id: mongoose.Types.ObjectId
  /**
   * Deterministic idempotency key.
   * Format: "<userId>:<type>:<date>[:<extraDiscriminator>]"
   */
  key: string
  userId: mongoose.Types.ObjectId
  type: ScheduledNotificationType
  /** ISO date string of the "logical date" this notification is for. */
  forDate: string

  /**
   * UTC timestamp when this notification was scheduled to be delivered.
   * Derived from: user's local date + local time + user's IANA timezone.
   * Never computed from the EC2 server's local timezone.
   * e.g. 2026-09-17T01:30:00.000Z for a 7:00 AM IST notification.
   */
  scheduledAt: Date

  /**
   * UTC timestamp when the notification was actually handed to the transport
   * (SMTP, push, etc.).  Null until delivery completes.
   */
  sentAt: Date | null

  /**
   * Delivery lifecycle status.
   * pending      → claimed by scheduler, not yet sent
   * processing   → actively being sent
   * sent_to_smtp → successfully handed to SMTP/push transport
   * failed       → transport returned an error (eligible for retry within grace window)
   * skipped      → intentionally not sent (completed item, quiet hours, no content, etc.)
   */
  status: NotificationDeliveryStatus

  /** Short human-readable preview of the notification content (max 200 chars). */
  contentPreview: string

  /**
   * The email subject line that was sent to the user.
   * Stored at send time so the History view can show exactly what was sent,
   * even if the user's data changes later.
   * Null for non-email or pre-history notifications.
   */
  emailSubject: string | null

  /**
   * A safe snapshot of the email body — plain text, stripped of HTML tags,
   * truncated to 2000 chars.  Used to display "View email content" in the
   * notification history detail view without re-generating from current data.
   *
   * NEVER contains SMTP credentials, tokens, or server secrets.
   * HTML is stripped before storage; only plain text is saved.
   */
  emailBodySnapshot: string | null

  /**
   * Human-readable reason why this notification was skipped.
   * Only populated when status === 'skipped'.
   * Examples: "task already completed", "project archived", "subscription cancelled"
   * Never contains credentials or PII.
   */
  skipReason: string | null

  /** Error message if status === 'failed' or 'dead_letter'. Sanitised — never contains secrets. */
  errorMessage: string | null
  errorCategory?: NotificationErrorCategory | null
  channel?: 'email' | 'web_push' | 'android_push' | 'push_in_app'
  channelOutcomes?: IChannelOutcome[]
  provider?: string | null
  providerMessageId?: string | null
  providerResponse?: string | null
  attemptHistory?: Array<{
    attemptNumber: number
    timestamp: Date
    status: string
    errorMessage?: string | null
    providerResponse?: string | null
  }>
  retryHistory?: Array<{
    retriedByAdminId: string
    retriedAt: Date
    reason?: string | null
  }>
  attempts: number
  maxAttempts: number
  nextRetryAt: Date | null
  lastAttemptAt: Date | null
  /** Recipient LifeFlow user ObjectId for peer/money notifications. */
  recipientUserId?: mongoose.Types.ObjectId | null
  /** Linked MoneyRecord / GroupBill ObjectId string. */
  relatedEntityId?: string | null
  /** Linked Person ObjectId string. */
  relatedPersonId?: string | null
  createdAt: Date
  updatedAt: Date
}

const NotificationLogSchema = new Schema<INotificationLog>(
  {
    key:    { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type:   {
      type: String,
      enum: [
        'TASK_TOMORROW',
        'TASK_INCOMPLETE_TODAY',
        'TASK_DUE_SOON',
        'HABIT_TOMORROW',
        'HABIT_REMINDER',
        'ROUTINE_REMINDER',
        'ACADEMIC_REMINDER',
        'SPENDING_ALERT',
        'DAILY_SUMMARY',
        'WEEKLY_SUMMARY',
        'MONTHLY_SUMMARY',
        'MORNING_BRIEF',
        'SAVINGS_GOAL_ALERT',
        'SECURITY_ALERT',
        'PASSWORD_RESET',
        'GROUP_BILL_REMINDER',
        'GROUP_BILL_MANUAL_REMINDER',
        'NOTE_REMINDER',
        'CALENDAR_REMINDER',
        'PROJECT_DEADLINE',
        'SUBSCRIPTION_RENEWAL',
        'MORNING_INTELLIGENCE',
        'EVENING_INTELLIGENCE',
        'MONEY_PERSON_ADDED',
        'MONEY_PAYMENT_ASSIGNED',
        'MONEY_PAYMENT_PAID',
        'MONEY_PAYMENT_PENDING',
        'MONEY_PAYMENT_OVERDUE',
        'MONEY_EXPENSE_UPDATED',
        'MONEY_PERSON_REMOVED',
        'EXAM_ADVANCE_REMINDER',
        'EXAM_DAY_REMINDER',
        'STUDY_PLAN_REMINDER',
        'PLACEMENT_FOLLOWUP',
        'PLACEMENT_NEW_OPPORTUNITY',
        'PLACEMENT_OPPORTUNITY_REMOVED',
        'ACADEMIC_VERIFICATION_SUBMITTED',
        'ACADEMIC_VERIFICATION_RESUBMITTED',
        'ACADEMIC_VERIFICATION_APPROVED',
        'ACADEMIC_VERIFICATION_REJECTED',
        'ACADEMIC_VERIFICATION_CHANGES_REQUESTED',
        'APP_UPDATE_REMINDER',
        'WORK_UPCOMING_REMINDER',
      ],
      required: true,
    },
    forDate: { type: String, required: true },

    scheduledAt: {
      type:    Date,
      default: () => new Date(),   // defaults to now; callers should supply precise UTC
      index:   true,   // enables efficient "find due notifications" queries
    },
    sentAt: {
      type:    Date,
      default: null,
    },
    status: {
      type:    String,
      enum:    [
        'pending',
        'processing',
        'sent_to_smtp',
        'delivered',
        'bounced',
        'rejected',
        'deferred',
        'complained',
        'failed',
        'dead_letter',
        'skipped',
      ],
      default: 'pending',
      index:   true,    // filter by status in history queries
    },
    attempts: {
      type:    Number,
      default: 0,
      min:     0,
    },
    maxAttempts: {
      type:    Number,
      default: 5,
      min:     1,
    },
    nextRetryAt: {
      type:    Date,
      default: null,
    },
    lastAttemptAt: {
      type:    Date,
      default: null,
    },
    errorCategory: {
      type:    String,
      enum:    ['transient', 'permanent', 'auth', 'timeout', 'validation', null],
      default: null,
    },
    channel: {
      type:    String,
      enum:    ['email', 'web_push', 'android_push', 'push_in_app'],
      default: 'email',
      index:   true,
    },
    channelOutcomes: {
      type: [
        {
          channel:   { type: String, enum: ['push_in_app', 'email'], required: true },
          status:    { type: String, enum: ['sent', 'delivered', 'failed', 'skipped', 'pending', 'retrying'], required: true },
          detail:    { type: String, default: null, maxlength: 300 },
          timestamp: { type: Date, default: () => new Date() },
        },
      ],
      default: [],
      _id: false,
    },
    providerResponse: {
      type:      String,
      default:   null,
      maxlength: 500,
    },
    attemptHistory: {
      type: [
        {
          attemptNumber:    { type: Number, required: true },
          timestamp:        { type: Date, required: true },
          status:           { type: String, required: true },
          errorMessage:     { type: String, default: null },
          providerResponse: { type: String, default: null },
        },
      ],
      default: [],
      _id: false,
    },
    retryHistory: {
      type: [
        {
          retriedByAdminId: { type: String, required: true },
          retriedAt:        { type: Date, required: true },
          reason:           { type: String, default: null },
        },
      ],
      default: [],
      _id: false,
    },
    contentPreview: {
      type:      String,
      default:   '',
      maxlength: 200,
    },
    emailSubject: {
      type:      String,
      default:   null,
      maxlength: 500,
    },
    emailBodySnapshot: {
      type:      String,
      default:   null,
      maxlength: 2000,
    },
    provider: {
      type:      String,
      default:   null,
      maxlength: 64,
    },
    providerMessageId: {
      type:      String,
      default:   null,
      maxlength: 256,
      index:     true,
    },
    errorMessage: {
      type:    String,
      default: null,
    },
    skipReason: {
      type:    String,
      default: null,
    },
    recipientUserId: {
      type:    Schema.Types.ObjectId,
      ref:     'User',
      default: null,
    },
    relatedEntityId: {
      type:      String,
      default:   null,
      maxlength: 64,
    },
    relatedPersonId: {
      type:      String,
      default:   null,
      maxlength: 64,
    },
  },
  {
    timestamps: true,
  }
)

// Global unique key — duplicate inserts throw E11000, which callers catch.
NotificationLogSchema.index({ key: 1 }, { unique: true })

// Compound index for history queries by user, ordered by scheduled time (+ _id for cursor pagination).
NotificationLogSchema.index({ userId: 1, scheduledAt: -1 })
NotificationLogSchema.index({ userId: 1, scheduledAt: -1, _id: -1 })

// Compound index for per-entity Money Tracking notification status queries.
NotificationLogSchema.index({ userId: 1, relatedEntityId: 1, scheduledAt: -1 }, { sparse: true })

// Compound index for "find due notifications" queries:
//   find({ scheduledAt: { $lte: now }, status: 'pending' })
NotificationLogSchema.index({ status: 1, scheduledAt: 1 })
NotificationLogSchema.index({ status: 1, nextRetryAt: 1 })

// TTL index — MongoDB auto-removes documents older than 30 days.
// Longer retention than before (was 7 * 24 * 60 * 60 = 7 days) so notification
// history stays visible for a full calendar month.
NotificationLogSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 30 * 24 * 60 * 60 }
)

const NotificationLog: Model<INotificationLog> =
  mongoose.models.NotificationLog ||
  mongoose.model<INotificationLog>('NotificationLog', NotificationLogSchema)

export default NotificationLog
