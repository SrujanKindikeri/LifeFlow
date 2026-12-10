/**
 * models/AcademicVerificationCorrection.ts
 *
 * Stores admin-issued correction requests for academic profile verification.
 *
 * LIFECYCLE
 * ─────────
 * 1. Admin reviews a student's profile and identifies errors.
 * 2. Admin creates a correction request (this document).
 * 3. AcademicProfile.verificationStatus → 'changes_requested'.
 * 4. Email notification is queued (AcademicEmailDelivery document created).
 * 5. In-app notification is created for the student.
 * 6. Student makes corrections and resubmits.
 * 7. AcademicProfile.verificationStatus → 'resubmitted'.
 *
 * INVARIANTS
 * ──────────
 * • Correction request is NEVER deleted by an email failure.
 *   Email is best-effort; the student sees the request in-app regardless.
 * • Each correction request has a stable ID used as the email idempotency key.
 * • Correction items are stored inline (embedded array) for read efficiency.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export interface ICorrectionItem {
  field: string        // e.g. "enrollmentNumber", "universityName"
  issue: string        // Human-readable description (max 400 chars)
  suggestion?: string  // Optional admin hint
}

export type CorrectionStatus = 'open' | 'resolved' | 'closed'

export interface IAcademicVerificationCorrection extends Document {
  _id: mongoose.Types.ObjectId
  /** Student user ObjectId */
  userId: mongoose.Types.ObjectId
  /** Student public LifeFlow ID (LF-XXXXXXXX) */
  lifeFlowId: string
  /** AcademicProfile ObjectId */
  profileId: mongoose.Types.ObjectId
  /** AdminUser ObjectId string of the creator */
  createdByAdminId: string
  /** Display name of the creating admin (snapshot) */
  createdByAdminName: string
  /** Short overall message to the student (max 1000 chars) */
  message: string
  /** Specific field-level correction items */
  items: ICorrectionItem[]
  /** Lifecycle state of this correction request */
  status: CorrectionStatus
  createdAt: Date
  updatedAt: Date
}

const CorrectionItemSchema = new Schema<ICorrectionItem>(
  {
    field:      { type: String, required: true, trim: true, maxlength: 80  },
    issue:      { type: String, required: true, trim: true, maxlength: 400 },
    suggestion: { type: String, trim: true, maxlength: 400 },
  },
  { _id: false },
)

const AcademicVerificationCorrectionSchema = new Schema<IAcademicVerificationCorrection>(
  {
    userId:              { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId:          { type: String, required: true, index: true },
    profileId:           { type: Schema.Types.ObjectId, ref: 'AcademicProfile', required: true, index: true },
    createdByAdminId:    { type: String, required: true, maxlength: 64 },
    createdByAdminName:  { type: String, required: true, maxlength: 100 },
    message:             { type: String, required: true, trim: true, maxlength: 1000 },
    items:               { type: [CorrectionItemSchema], default: [] },
    status: {
      type:    String,
      enum:    ['open', 'resolved', 'closed'],
      default: 'open',
      index:   true,
    },
  },
  { timestamps: true },
)

AcademicVerificationCorrectionSchema.index({ userId: 1, createdAt: -1 })
AcademicVerificationCorrectionSchema.index({ profileId: 1, createdAt: -1 })

const AcademicVerificationCorrection: Model<IAcademicVerificationCorrection> =
  mongoose.models.AcademicVerificationCorrection ||
  mongoose.model<IAcademicVerificationCorrection>(
    'AcademicVerificationCorrection',
    AcademicVerificationCorrectionSchema,
  )

export default AcademicVerificationCorrection
