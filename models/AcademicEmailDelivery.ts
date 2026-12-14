/**
 * models/AcademicEmailDelivery.ts
 *
 * Persistent email delivery tracking for academic verification notifications.
 *
 * DESIGN
 * ──────
 * Uses LifeFlow's existing email provider (getNotificationService from
 * lib/notifications/index.ts).  One document per notification attempt.
 * Manual resends create a new document linked by correctionId — the original
 * is never deleted, preserving full history.
 *
 * DELIVERY STATUS LIFECYCLE
 * ─────────────────────────
 *   queued → sending → sent → delivered   (confirmed via webhook)
 *                     sent → bounced       (bounce webhook)
 *                     sent → failed        (permanent)
 *                   sending → failed       (transport error)
 *                   failed  → retrying     (temporary, eligible for retry)
 *                   retrying→ sending      (next attempt)
 *
 * IMPORTANT: 'sent' means SMTP/provider acceptance only.
 * 'delivered' requires a webhook confirmation from the provider.
 * If the provider cannot confirm delivery, status stays 'sent' and the
 * UI shows "Sent — Delivery Unconfirmed".
 *
 * SMTP has no delivery webhook support (delivery webhooks require a managed
 * email provider such as SendGrid or Resend).  For SMTP deployments the
 * status will never advance past 'sent'.
 *
 * Resend and SendGrid webhook support is noted inline in the provider files.
 * When the provider is 'resend' or 'sendgrid', configure the webhook URL:
 *   POST /api/webhooks/email-delivery
 *
 * PRIVACY
 * ───────
 * recipientEmailMasked is stored (not the raw address) for ordinary dashboard
 * views.  The raw email is derivable from userId → User.email but is never
 * stored here to minimise PII exposure in this operational collection.
 *
 * The full recipient address is used only at send time (read from User.email).
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export const EMAIL_DELIVERY_STATUSES = [
  'queued',
  'sending',
  'sent',
  'delivered',
  'bounced',
  'failed',
  'retrying',
] as const

export type EmailDeliveryStatus = (typeof EMAIL_DELIVERY_STATUSES)[number]

export type AcademicNotificationType = 'academic_correction_request' | 'academic_reupload_request' | 'academic_verified' | 'academic_rejected'

export interface IEmailDeliveryAttempt {
  attemptNumber: number
  timestamp: Date
  status: EmailDeliveryStatus
  providerMessageId: string | null
  errorMessage: string | null
}

export interface IAcademicEmailDelivery extends Document {
  _id: mongoose.Types.ObjectId
  /** Student user ObjectId */
  userId: mongoose.Types.ObjectId
  /** AcademicProfile ObjectId */
  profileId: mongoose.Types.ObjectId
  /** AcademicVerificationCorrection ObjectId (null for non-correction notifications) */
  correctionId: mongoose.Types.ObjectId | null
  /** Type of academic notification */
  notificationType: AcademicNotificationType
  /** Masked email, e.g. "s***@example.com" — for display only */
  recipientEmailMasked: string
  /** Email subject snapshot */
  emailSubject: string
  /** Provider message ID returned by SMTP/Resend/SendGrid on acceptance */
  providerMessageId: string | null
  /** Current delivery lifecycle status */
  status: EmailDeliveryStatus
  /** Idempotency key — prevents duplicate sends */
  idempotencyKey: string
  /** Whether this is a manual admin resend (vs. original send) */
  isResend: boolean
  /** AdminUser ObjectId string of the admin who triggered a manual resend */
  resentByAdminId: string | null
  /** Count of send attempts made for this record */
  attemptCount: number
  /** UTC timestamp of the last attempt */
  lastAttemptAt: Date | null
  /** UTC timestamp when first queued */
  queuedAt: Date | null
  /** UTC timestamp when sent (SMTP accepted) */
  sentAt: Date | null
  /** UTC timestamp when delivery confirmed via webhook */
  deliveredAt: Date | null
  /** UTC timestamp when bounce confirmed via webhook */
  bouncedAt: Date | null
  /** Next scheduled retry time (null = no retry scheduled) */
  nextRetryAt: Date | null
  /** Max attempts before transitioning to 'failed' permanently */
  maxAttempts: number
  /** Sanitised last error message (never contains credentials or tokens) */
  lastError: string | null
  /** Full attempt history for this record */
  attemptHistory: IEmailDeliveryAttempt[]
  createdAt: Date
  updatedAt: Date
}

function maskEmail(email: string): string {
  const idx = email.indexOf('@')
  if (idx < 1) return '***@***'
  const local = email.slice(0, idx)
  const domain = email.slice(idx)
  const visible = local.length > 2 ? local.slice(0, 1) : ''
  return `${visible}***${domain}`
}

export { maskEmail }

const EmailDeliveryAttemptSchema = new Schema<IEmailDeliveryAttempt>(
  {
    attemptNumber:     { type: Number, required: true },
    timestamp:         { type: Date, required: true },
    status:            { type: String, required: true },
    providerMessageId: { type: String, default: null, maxlength: 256 },
    errorMessage:      { type: String, default: null, maxlength: 500 },
  },
  { _id: false },
)

const AcademicEmailDeliverySchema = new Schema<IAcademicEmailDelivery>(
  {
    userId:    { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    profileId: { type: Schema.Types.ObjectId, ref: 'AcademicProfile', required: true, index: true },
    correctionId: { type: Schema.Types.ObjectId, ref: 'AcademicVerificationCorrection', default: null, index: true },
    notificationType: {
      type:     String,
      enum:     ['academic_correction_request', 'academic_reupload_request', 'academic_verified', 'academic_rejected'],
      required: true,
      index:    true,
    },
    recipientEmailMasked: { type: String, required: true, maxlength: 100 },
    emailSubject:         { type: String, required: true, maxlength: 500 },
    providerMessageId:    { type: String, default: null, maxlength: 256 },
    status: {
      type:    String,
      enum:    ['queued', 'sending', 'sent', 'delivered', 'bounced', 'failed', 'retrying'],
      default: 'queued',
      index:   true,
    },
    idempotencyKey:    { type: String, required: true, maxlength: 128 },
    isResend:          { type: Boolean, default: false },
    resentByAdminId:   { type: String, default: null, maxlength: 64 },
    attemptCount:      { type: Number, default: 0, min: 0 },
    lastAttemptAt:     { type: Date, default: null },
    queuedAt:          { type: Date, default: null },
    sentAt:            { type: Date, default: null },
    deliveredAt:       { type: Date, default: null },
    bouncedAt:         { type: Date, default: null },
    nextRetryAt:       { type: Date, default: null },
    maxAttempts:       { type: Number, default: 5, min: 1 },
    lastError:         { type: String, default: null, maxlength: 500 },
    attemptHistory: {
      type:    [EmailDeliveryAttemptSchema],
      default: [],
      _id:     false,
    },
  },
  { timestamps: true },
)

// Idempotency: each unique send attempt has one record
AcademicEmailDeliverySchema.index({ idempotencyKey: 1 }, { unique: true })

// Admin dashboard query: per-correction delivery history
AcademicEmailDeliverySchema.index({ correctionId: 1, createdAt: -1 })

// Retry queue: find records ready to retry
AcademicEmailDeliverySchema.index({ status: 1, nextRetryAt: 1 })

// Per-user delivery history
AcademicEmailDeliverySchema.index({ userId: 1, createdAt: -1 })

const AcademicEmailDelivery: Model<IAcademicEmailDelivery> =
  mongoose.models.AcademicEmailDelivery ||
  mongoose.model<IAcademicEmailDelivery>('AcademicEmailDelivery', AcademicEmailDeliverySchema)

export default AcademicEmailDelivery
