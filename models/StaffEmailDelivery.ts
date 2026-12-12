/**
 * models/StaffEmailDelivery.ts
 *
 * Persistent email delivery tracking for staff account notifications.
 *
 * LIFECYCLE
 * ─────────
 *   queued → sending → sent
 *            sending → failed       (transient / timeout, eligible for retry)
 *            sending → dead_letter  (auth / permanent, no retry)
 *            failed  → sending      (retry attempt)
 *
 * IDEMPOTENCY
 * ───────────
 * idempotencyKey prevents duplicate sends within a calendar day.
 * Key format: sha256(adminId + ":" + notificationType + ":" + floor(Date.now()/86400000))
 *
 * PRIVACY
 * ───────
 * Raw email is stored here for operational purposes (delivery tracking).
 * errorMessage is sanitised before storage — no credentials or tokens.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export const STAFF_NOTIFICATION_TYPES = [
  'activation',
  'resend_activation',
  'reset_activation',
] as const

export type StaffNotificationType = (typeof STAFF_NOTIFICATION_TYPES)[number]

export const STAFF_DELIVERY_STATUSES = [
  'queued',
  'sending',
  'sent',
  'failed',
  'dead_letter',
] as const

export type StaffDeliveryStatus = (typeof STAFF_DELIVERY_STATUSES)[number]

export interface IStaffEmailDelivery extends Document {
  _id: mongoose.Types.ObjectId
  /** AdminUser ObjectId — the staff member this delivery is for */
  adminId: mongoose.Types.ObjectId
  /** Recipient email address */
  email: string
  /** Type of staff notification */
  notificationType: StaffNotificationType
  /** Delivery lifecycle status */
  status: StaffDeliveryStatus
  /** Number of send attempts made */
  attemptCount: number
  /** UTC timestamp of the last attempt */
  lastAttemptAt: Date | null
  /** UTC timestamp when next retry may be attempted (null = no retry scheduled) */
  nextRetryAt: Date | null
  /** Classified error category from SMTP provider */
  errorCategory: string | null
  /** Sanitised error message (never contains credentials or tokens) */
  errorMessage: string | null
  /** Idempotency key — sparse unique index prevents duplicate sends per day */
  idempotencyKey: string
  createdAt: Date
  updatedAt: Date
}

const StaffEmailDeliverySchema = new Schema<IStaffEmailDelivery>(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      ref: 'AdminUser',
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 255,
    },
    notificationType: {
      type: String,
      enum: ['activation', 'resend_activation', 'reset_activation'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['queued', 'sending', 'sent', 'failed', 'dead_letter'],
      default: 'queued',
      index: true,
    },
    attemptCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    nextRetryAt: {
      type: Date,
      default: null,
    },
    errorCategory: {
      type: String,
      default: null,
      maxlength: 64,
    },
    errorMessage: {
      type: String,
      default: null,
      maxlength: 500,
    },
    idempotencyKey: {
      type: String,
      maxlength: 128,
      unique: true,
      sparse: true,
    },
  },
  {
    timestamps: true,
    collection: 'staffemaildeliveries',
  },
)

// Admin dashboard: per-staff delivery history
StaffEmailDeliverySchema.index({ adminId: 1, createdAt: -1 })

// Retry queue: find records ready for retry
StaffEmailDeliverySchema.index({ status: 1, nextRetryAt: 1 })

const StaffEmailDelivery: Model<IStaffEmailDelivery> =
  mongoose.models.StaffEmailDelivery ||
  mongoose.model<IStaffEmailDelivery>('StaffEmailDelivery', StaffEmailDeliverySchema)

export default StaffEmailDelivery
