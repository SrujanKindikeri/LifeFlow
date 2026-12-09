import mongoose, { Document, Model, Schema } from 'mongoose'

export type AuthOtpPurpose = 'login' | 'password_reset'
export type AuthAccountType = 'user' | 'admin'

export interface IAuthOtpChallenge extends Document {
  _id: mongoose.Types.ObjectId
  challengeId: string
  userId: string
  accountType: AuthAccountType
  email: string
  purpose: AuthOtpPurpose
  otpHash: string
  expiresAt: Date
  attemptCount: number
  maxAttempts: number
  resendCount: number
  maxResends: number
  resendWindowStart: Date
  lastSentAt: Date
  used: boolean
  consumedAt: Date | null
  verifiedTokenHash: string | null
  verifiedTokenExpiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const AuthOtpChallengeSchema = new Schema<IAuthOtpChallenge>(
  {
    challengeId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    accountType: {
      type: String,
      enum: ['user', 'admin'],
      required: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    purpose: {
      type: String,
      enum: ['login', 'password_reset'],
      required: true,
      index: true,
    },
    otpHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    attemptCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 5,
      min: 1,
    },
    resendCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxResends: {
      type: Number,
      default: 3,
      min: 1,
    },
    resendWindowStart: {
      type: Date,
      required: true,
    },
    lastSentAt: {
      type: Date,
      required: true,
    },
    used: {
      type: Boolean,
      default: false,
      index: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    verifiedTokenHash: {
      type: String,
      default: null,
      index: true,
    },
    verifiedTokenExpiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'auth_otp_challenges',
  },
)

// Automatically clean up old expired challenges after 24 hours
AuthOtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 })

const AuthOtpChallenge: Model<IAuthOtpChallenge> =
  mongoose.models.AuthOtpChallenge ||
  mongoose.model<IAuthOtpChallenge>('AuthOtpChallenge', AuthOtpChallengeSchema)

export default AuthOtpChallenge
