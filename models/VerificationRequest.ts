/**
 * models/VerificationRequest.ts
 *
 * Tracks the full lifecycle of a student's academic verification request,
 * from the admin sending the initial email through to a final verdict
 * (verified or rejected).
 *
 * STATUS LIFECYCLE
 * ────────────────
 * not_requested → request_sent → email_delivery_unconfirmed | email_delivered
 *   → link_opened → in_progress → submitted_pending_review
 *   → under_review → verified | rejected | changes_requested
 *   → expired (from any active state if the token expires)
 *
 * SINGLETON GUARD
 * ───────────────
 * Uses the standard mongoose.models.X || mongoose.model(...) pattern
 * so hot-reloads in Next.js dev mode do not re-register the model.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Status enum ────────────────────────────────────────────────────────────────

export const VERIFICATION_REQUEST_STATUS_VALUES = [
  'not_requested',
  'request_sent',
  'email_delivery_unconfirmed',
  'email_delivered',
  'link_opened',
  'in_progress',
  'expired',
  'revoked',
  'submitted_pending_review',
  'under_review',
  'changes_requested',
  'verified',
  'rejected',
] as const

export type VerificationRequestStatus = (typeof VERIFICATION_REQUEST_STATUS_VALUES)[number]

// ── Document interface ─────────────────────────────────────────────────────────

export interface IVerificationRequest extends Document {
  _id: mongoose.Types.ObjectId

  /** ObjectId of the User (student) this request belongs to */
  userId: mongoose.Types.ObjectId

  /** ObjectId of the AcademicProfile being verified */
  profileId: mongoose.Types.ObjectId

  /**
   * Profile field names the admin marked as requiring attention.
   * e.g. ['enrollmentNumber', 'degree']
   */
  requiredProfileFields: string[]

  /**
   * Document types the student must upload.
   * e.g. ['student_id_front', 'marksheet']
   */
  requiredDocuments: string[]

  /** Free-text instructions from the admin shown to the student (max 2000 chars) */
  adminInstructions: string

  /** Current lifecycle status */
  status: VerificationRequestStatus

  /** AdminUser ObjectId string of the admin currently responsible. Null if unassigned. */
  assignedAdminId: string | null

  /** Number of verification link sends attempted for this request */
  attemptCount: number

  // ── Timestamps ─────────────────────────────────────────────────────────────

  /** When the verification email was sent (UTC). Null until sent. */
  emailSentAt: Date | null

  /** When email delivery was confirmed by webhook (UTC). Null until confirmed. */
  emailDeliveredAt: Date | null

  /** When the student first opened the verification link (UTC). Null until opened. */
  linkOpenedAt: Date | null

  /** When the student started filling in the form (UTC). Null until started. */
  submissionStartedAt: Date | null

  /** When the student submitted the completed form (UTC). Null until submitted. */
  submissionCompletedAt: Date | null

  /** When this request expired (UTC). Null unless expired. */
  expiredAt: Date | null

  /** Configured token expiry timestamp (UTC). */
  expiresAt?: Date | null

  /** When an admin revoked this invitation (UTC). */
  revokedAt?: Date | null

  createdAt: Date
  updatedAt: Date
}

// ── Schema ─────────────────────────────────────────────────────────────────────

const VerificationRequestSchema = new Schema<IVerificationRequest>(
  {
    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    profileId: {
      type:     Schema.Types.ObjectId,
      ref:      'AcademicProfile',
      required: true,
      index:    true,
    },

    requiredProfileFields: {
      type:    [String],
      default: [],
    },

    requiredDocuments: {
      type:    [String],
      default: [],
    },

    adminInstructions: {
      type:      String,
      default:   '',
      maxlength: 2000,
    },

    status: {
      type:    String,
      enum:    VERIFICATION_REQUEST_STATUS_VALUES,
      default: 'not_requested',
      index:   true,
    },

    assignedAdminId: {
      type:    String,
      default: null,
    },

    attemptCount: {
      type:    Number,
      default: 0,
    },

    emailSentAt:          { type: Date, default: null },
    emailDeliveredAt:     { type: Date, default: null },
    linkOpenedAt:         { type: Date, default: null },
    submissionStartedAt:  { type: Date, default: null },
    submissionCompletedAt:{ type: Date, default: null },
    expiredAt:            { type: Date, default: null },
    expiresAt:            { type: Date, default: null },
    revokedAt:            { type: Date, default: null },
  },
  {
    timestamps: true,
  },
)

// ── Model ──────────────────────────────────────────────────────────────────────

const VerificationRequest: Model<IVerificationRequest> =
  mongoose.models.VerificationRequest ||
  mongoose.model<IVerificationRequest>('VerificationRequest', VerificationRequestSchema)

export default VerificationRequest
