/**
 * models/VerificationSubmission.ts
 *
 * Records the student's final submission of their academic verification form.
 * There is at most one VerificationSubmission per VerificationRequest — enforced
 * by the unique index on requestId.
 *
 * LIFECYCLE
 * ─────────
 * When a student submits their completed form:
 *   1. VerificationRequest.status is updated to 'submitted_pending_review'.
 *   2. A VerificationSubmission document is created with status 'pending_review'.
 *   3. An admin reviews and sets status to one of:
 *        'approved'          → VerificationRequest moves to 'verified'
 *        'rejected'          → VerificationRequest moves to 'rejected'
 *        'changes_requested' → VerificationRequest moves to 'changes_requested'
 *
 * SINGLETON GUARD
 * ───────────────
 * Uses the standard mongoose.models.X || mongoose.model(...) pattern.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Status enum ────────────────────────────────────────────────────────────────

export const SUBMISSION_STATUS_VALUES = [
  'pending_review',
  'under_review',
  'approved',
  'rejected',
  'changes_requested',
] as const

export type SubmissionStatus = (typeof SUBMISSION_STATUS_VALUES)[number]

// ── Document interface ─────────────────────────────────────────────────────────

export interface IVerificationSubmission extends Document {
  _id: mongoose.Types.ObjectId

  /** ObjectId of the VerificationRequest this submission belongs to (unique — one per request) */
  requestId: mongoose.Types.ObjectId

  /** ObjectId of the User (student) who submitted */
  userId: mongoose.Types.ObjectId

  /** UTC timestamp when the student submitted (defaults to now) */
  submittedAt: Date

  /** Current review status */
  status: SubmissionStatus

  /** UTC timestamp when an admin reviewed the submission. Null until reviewed. */
  reviewedAt: Date | null

  /** AdminUser ObjectId string of the admin who reviewed. Null until reviewed. */
  reviewedByAdminId: string | null

  /** Admin-written note explaining the review decision. Null until reviewed. */
  reviewNote: string | null

  createdAt: Date
  updatedAt: Date
}

// ── Schema ─────────────────────────────────────────────────────────────────────

const VerificationSubmissionSchema = new Schema<IVerificationSubmission>(
  {
    requestId: {
      type:     Schema.Types.ObjectId,
      ref:      'VerificationRequest',
      required: true,
      // unique index declared below
    },

    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    submittedAt: {
      type:    Date,
      default: Date.now,
    },

    status: {
      type:    String,
      enum:    SUBMISSION_STATUS_VALUES,
      default: 'pending_review',
      index:   true,
    },

    reviewedAt: {
      type:    Date,
      default: null,
    },

    reviewedByAdminId: {
      type:    String,
      default: null,
    },

    reviewNote: {
      type:      String,
      default:   null,
      maxlength: 1000,
    },
  },
  {
    timestamps: true,
  },
)

// ── Indexes ────────────────────────────────────────────────────────────────────

// One submission per request — enforced at DB level.
VerificationSubmissionSchema.index({ requestId: 1 }, { unique: true })

// Admin dashboard: sort by submission time descending per user.
VerificationSubmissionSchema.index({ userId: 1, submittedAt: -1 })

// ── Model ──────────────────────────────────────────────────────────────────────

const VerificationSubmission: Model<IVerificationSubmission> =
  mongoose.models.VerificationSubmission ||
  mongoose.model<IVerificationSubmission>('VerificationSubmission', VerificationSubmissionSchema)

export default VerificationSubmission
