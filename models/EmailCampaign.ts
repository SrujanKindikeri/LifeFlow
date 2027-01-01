import mongoose, { Document, Model, Schema } from 'mongoose'

export type EmailCampaignStatus =
  | 'draft'
  | 'queued'
  | 'sending'
  | 'completed'
  | 'completed_with_errors'

export interface IEmailCampaign extends Document {
  _id: mongoose.Types.ObjectId
  campaignKey: string
  name: string
  description: string
  subject: string
  bodyTemplate: string
  status: EmailCampaignStatus
  isTestRun: boolean
  createdByAdminId: string
  createdByName: string
  totalRecipients: number
  pendingCount: number
  sentCount: number
  failedCount: number
  skippedCount: number
  startedAt: Date | null
  completedAt: Date | null
  lastProcessedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const EmailCampaignSchema = new Schema<IEmailCampaign>(
  {
    campaignKey: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    subject: { type: String, required: true },
    bodyTemplate: { type: String, required: true },
    status: {
      type: String,
      enum: ['draft', 'queued', 'sending', 'completed', 'completed_with_errors'],
      default: 'draft',
      index: true,
    },
    isTestRun: { type: Boolean, default: false },
    createdByAdminId: { type: String, required: true },
    createdByName: { type: String, required: true },
    totalRecipients: { type: Number, default: 0 },
    pendingCount: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    lastProcessedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

const EmailCampaign: Model<IEmailCampaign> =
  (mongoose.models.EmailCampaign as Model<IEmailCampaign>) ||
  mongoose.model<IEmailCampaign>('EmailCampaign', EmailCampaignSchema)

export default EmailCampaign
