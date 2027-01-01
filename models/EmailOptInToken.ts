import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IEmailOptInToken extends Document {
  _id: mongoose.Types.ObjectId
  tokenHash: string
  userId: mongoose.Types.ObjectId
  email: string
  consentText: string
  expiresAt: Date
  usedAt: Date | null
  requestedIp: string | null
  createdAt: Date
}

const EmailOptInTokenSchema = new Schema<IEmailOptInToken>(
  {
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    consentText: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
    requestedIp: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
)

EmailOptInTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 })

const EmailOptInToken: Model<IEmailOptInToken> =
  mongoose.models.EmailOptInToken ||
  mongoose.model<IEmailOptInToken>('EmailOptInToken', EmailOptInTokenSchema)

export default EmailOptInToken
