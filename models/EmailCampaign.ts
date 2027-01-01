import mongoose, { Document, Model, Schema } from 'mongoose'

export type EmailCampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'queued'
  | 'sending'
  | 'paused'
  | 'completed'
  | 'completed_with_errors'
  | 'cancelled'

export type EmailCampaignCategory = 'promotional' | 'service_announcement'

export interface RecipientSelectionConfig {
  mode: 'all' | 'selected' | 'filtered'
  selectedUserIds?: string[]
  accountStatus?: string
  registeredFrom?: string
  registeredTo?: string
  search?: string
}

export interface IEmailCampaign extends Document {
  _id: mongoose.Types.ObjectId
  campaignKey: string
  name: string
  occasion: string
  campaignCategory: EmailCampaignCategory
  description: string
  subject: string
  senderName: string
  senderEmail: string
  previewText: string
  logoUrl: string
  bodyTemplate: string
  htmlBody: string
  status: EmailCampaignStatus
  isTestRun: boolean
  createdByAdminId: string
  createdByName: string
  recipientSelection: RecipientSelectionConfig
  totalRecipients: number
  pendingCount: number
  sentCount: number
  deliveredCount: number
  failedCount: number
  skippedCount: number
  scheduledFor: Date | null
  startedAt: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  lastProcessedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const EmailCampaignSchema = new Schema<IEmailCampaign>(
  {
    campaignKey: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    occasion: { type: String, default: 'General Announcement', trim: true, maxlength: 100 },
    campaignCategory: {
      type: String,
      enum: ['promotional', 'service_announcement'],
      default: 'promotional',
    },
    description: { type: String, default: '' },
    subject: { type: String, required: true },
    senderName: { type: String, default: 'Team LifeFlow' },
    senderEmail: { type: String, default: '' },
    previewText: { type: String, default: '' },
    logoUrl: { type: String, default: '' },
    bodyTemplate: { type: String, required: true },
    htmlBody: { type: String, default: '' },
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'queued', 'sending', 'paused', 'completed', 'completed_with_errors', 'cancelled'],
      default: 'draft',
      index: true,
    },
    isTestRun: { type: Boolean, default: false },
    createdByAdminId: { type: String, required: true },
    createdByName: { type: String, required: true },
    recipientSelection: {
      type: Schema.Types.Mixed,
      default: { mode: 'all' },
    },
    totalRecipients: { type: Number, default: 0 },
    pendingCount: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    deliveredCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    scheduledFor: { type: Date, default: null, index: true },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    lastProcessedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

const EmailCampaign: Model<IEmailCampaign> =
  (mongoose.models.EmailCampaign as Model<IEmailCampaign>) ||
  mongoose.model<IEmailCampaign>('EmailCampaign', EmailCampaignSchema)

export default EmailCampaign
