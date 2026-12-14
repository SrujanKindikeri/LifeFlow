import mongoose, { Document, Model, Schema } from 'mongoose'

export type EmailSuppressionReason =
  | 'hard_bounce'
  | 'spam_complaint'
  | 'repeated_bounce'
  | 'invalid_address'
  | 'manual_suppression'

export interface IEmailSuppression extends Document {
  _id: mongoose.Types.ObjectId
  email: string
  reason: EmailSuppressionReason
  detail?: string | null
  providerReference?: string | null
  bounceCount: number
  complaintCount: number
  suppressedAt: Date
  active: boolean
  createdAt: Date
  updatedAt: Date
}

const EmailSuppressionSchema = new Schema<IEmailSuppression>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    reason: {
      type: String,
      enum: ['hard_bounce', 'spam_complaint', 'repeated_bounce', 'invalid_address', 'manual_suppression'],
      required: true,
      index: true,
    },
    detail: { type: String, default: null, maxlength: 500 },
    providerReference: { type: String, default: null, maxlength: 256 },
    bounceCount: { type: Number, default: 0, min: 0 },
    complaintCount: { type: Number, default: 0, min: 0 },
    suppressedAt: { type: Date, default: Date.now, required: true },
    active: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
)

const EmailSuppression: Model<IEmailSuppression> =
  mongoose.models.EmailSuppression ||
  mongoose.model<IEmailSuppression>('EmailSuppression', EmailSuppressionSchema)

export default EmailSuppression
