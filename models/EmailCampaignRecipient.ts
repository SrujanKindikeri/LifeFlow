import mongoose, { Document, Model, Schema } from 'mongoose'

export type CampaignRecipientStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'skipped'

export interface IEmailCampaignRecipient extends Document {
  _id: mongoose.Types.ObjectId
  campaignId: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  name: string
  email: string
  status: CampaignRecipientStatus
  attempts: number
  maxAttempts: number
  nextRetryAt: Date
  lastError: string | null
  messageId: string | null
  provider: string | null
  sentAt: Date | null
  deliveredAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const EmailCampaignRecipientSchema = new Schema<IEmailCampaignRecipient>(
  {
    campaignId: {
      type: Schema.Types.ObjectId,
      ref: 'EmailCampaign',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    status: {
      type: String,
      enum: ['pending', 'sending', 'sent', 'delivered', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    nextRetryAt: { type: Date, default: Date.now, index: true },
    lastError: { type: String, default: null },
    messageId: { type: String, default: null, index: true },
    provider: { type: String, default: null },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
  },
  { timestamps: true },
)

EmailCampaignRecipientSchema.index({ campaignId: 1, userId: 1 }, { unique: true })
EmailCampaignRecipientSchema.index({ campaignId: 1, status: 1, nextRetryAt: 1 })

const EmailCampaignRecipient: Model<IEmailCampaignRecipient> =
  (mongoose.models.EmailCampaignRecipient as Model<IEmailCampaignRecipient>) ||
  mongoose.model<IEmailCampaignRecipient>('EmailCampaignRecipient', EmailCampaignRecipientSchema)

export default EmailCampaignRecipient
