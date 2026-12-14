import crypto from 'node:crypto'
import mongoose, { Document, Model, Schema } from 'mongoose'

export type ConsentSignupSource = 'web' | 'windows' | 'android'
export type ConsentStatus = 'accepted' | 'superseded' | 'withdrawn'
export type ConsentEventType = 'signup' | 'reacceptance'
export type ConsentAccountType = 'user' | 'admin'

export interface ILegalConsent extends Document {
  consentRecordId: string
  userId: mongoose.Types.ObjectId
  accountType: ConsentAccountType
  termsVersion: string
  privacyVersion: string
  acceptedAt: Date
  consentStatus: ConsentStatus
  signupSource: ConsentSignupSource
  eventType: ConsentEventType
  createdAt: Date
  updatedAt: Date
}

export function generateConsentRecordId(): string {
  return `LFC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`
}

const LegalConsentSchema = new Schema<ILegalConsent>(
  {
    consentRecordId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      default: generateConsentRecordId,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    accountType: {
      type: String,
      enum: ['user', 'admin'],
      required: true,
      default: 'user',
    },
    termsVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
    },
    privacyVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
    },
    acceptedAt: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    consentStatus: {
      type: String,
      enum: ['accepted', 'superseded', 'withdrawn'],
      required: true,
      default: 'accepted',
      index: true,
    },
    signupSource: {
      type: String,
      enum: ['web', 'windows', 'android'],
      required: true,
      default: 'web',
    },
    eventType: {
      type: String,
      enum: ['signup', 'reacceptance'],
      required: true,
      default: 'signup',
    },
  },
  { timestamps: true },
)

LegalConsentSchema.index({ userId: 1, acceptedAt: -1 })

const LegalConsent: Model<ILegalConsent> =
  (mongoose.models.LegalConsent as Model<ILegalConsent>) ||
  mongoose.model<ILegalConsent>('LegalConsent', LegalConsentSchema)

export default LegalConsent
