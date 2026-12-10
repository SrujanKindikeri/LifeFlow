/**
 * models/EmailDeliveryEvent.ts
 *
 * Lightweight event log for email delivery lifecycle events tied to a
 * VerificationRequest.  One document per event (sent, delivered, bounced, failed).
 *
 * This is intentionally separate from AcademicEmailDelivery, which tracks
 * the full state machine of correction-request email sends.  This model
 * captures simple provider webhook events for the verification flow.
 *
 * SINGLETON GUARD
 * ───────────────
 * Uses the standard mongoose.models.X || mongoose.model(...) pattern.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Event types ────────────────────────────────────────────────────────────────

export const EMAIL_DELIVERY_EVENT_TYPES = [
  'sent',
  'delivered',
  'bounced',
  'failed',
] as const

export type EmailDeliveryEventType = (typeof EMAIL_DELIVERY_EVENT_TYPES)[number]

// ── Document interface ─────────────────────────────────────────────────────────

export interface IEmailDeliveryEvent extends Document {
  _id: mongoose.Types.ObjectId

  /** ObjectId of the VerificationRequest this event belongs to */
  requestId: mongoose.Types.ObjectId

  /** ObjectId of the User (student) the email was sent to */
  userId: mongoose.Types.ObjectId

  /** The delivery lifecycle event type */
  eventType: EmailDeliveryEventType

  /** UTC timestamp of the event (defaults to now) */
  timestamp: Date

  /**
   * Optional message ID or event ID returned by the email provider.
   * e.g. a Resend message ID, SendGrid event ID, or SMTP message ID.
   * Null if the provider did not return a reference.
   */
  providerReference: string | null

  createdAt: Date
  updatedAt: Date
}

// ── Schema ─────────────────────────────────────────────────────────────────────

const EmailDeliveryEventSchema = new Schema<IEmailDeliveryEvent>(
  {
    requestId: {
      type:     Schema.Types.ObjectId,
      ref:      'VerificationRequest',
      required: true,
      index:    true,
    },

    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    eventType: {
      type:     String,
      enum:     EMAIL_DELIVERY_EVENT_TYPES,
      required: true,
      index:    true,
    },

    timestamp: {
      type:    Date,
      default: Date.now,
      required: true,
    },

    providerReference: {
      type:      String,
      default:   null,
      maxlength: 256,
    },
  },
  {
    timestamps: true,
  },
)

// ── Indexes ────────────────────────────────────────────────────────────────────

// Fetch all events for a request, sorted by time.
EmailDeliveryEventSchema.index({ requestId: 1, timestamp: -1 })

// ── Model ──────────────────────────────────────────────────────────────────────

const EmailDeliveryEvent: Model<IEmailDeliveryEvent> =
  mongoose.models.EmailDeliveryEvent ||
  mongoose.model<IEmailDeliveryEvent>('EmailDeliveryEvent', EmailDeliveryEventSchema)

export default EmailDeliveryEvent
