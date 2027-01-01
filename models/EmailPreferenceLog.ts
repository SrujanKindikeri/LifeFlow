import mongoose, { Document, Model, Schema } from 'mongoose'

export type EmailConsentStatus = 'not_set' | 'granted' | 'revoked'
export type EmailPreferenceSource =
  | 'email_preferences_page'
  | 'profile_settings'
  | 'unsubscribe_link'
  | 'public_opt_in'
  | 'api'

export interface IEmailPreferenceLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  userEmail: string
  previousEnabled: boolean
  newEnabled: boolean
  consentStatus: 'granted' | 'revoked'
  explicitConsent: boolean
  consentVersion: string
  consentText: string | null
  source: EmailPreferenceSource
  actorUserId: mongoose.Types.ObjectId | null
  ipAddress: string | null
  userAgent: string | null
  createdAt: Date
}

const EmailPreferenceLogSchema = new Schema<IEmailPreferenceLog>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    previousEnabled: { type: Boolean, required: true },
    newEnabled: { type: Boolean, required: true },
    consentStatus: {
      type: String,
      enum: ['granted', 'revoked'],
      required: true,
    },
    explicitConsent: { type: Boolean, required: true, default: false },
    consentVersion: { type: String, required: true, default: 'v1' },
    consentText: { type: String, default: null },
    source: {
      type: String,
      enum: ['email_preferences_page', 'profile_settings', 'unsubscribe_link', 'public_opt_in', 'api'],
      required: true,
      default: 'email_preferences_page',
    },
    actorUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
)

EmailPreferenceLogSchema.index({ userId: 1, createdAt: -1 })

const EmailPreferenceLog: Model<IEmailPreferenceLog> =
  mongoose.models.EmailPreferenceLog ||
  mongoose.model<IEmailPreferenceLog>('EmailPreferenceLog', EmailPreferenceLogSchema)

export default EmailPreferenceLog
