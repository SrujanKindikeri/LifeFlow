import mongoose, { Document, Model, Schema } from 'mongoose'

export type SystemIssueScope = 'user' | 'global'
export type SystemIssueType =
  | 'api_error'
  | 'database_error'
  | 'job_failure'
  | 'notification_worker_failure'
  | 'sync_failure'
  | 'email_delivery_error'
  | 'push_notification_error'
export type SystemIssueStatus = 'open' | 'reviewed' | 'resolved'

export interface ISystemIssue extends Document {
  _id: mongoose.Types.ObjectId
  scope: SystemIssueScope
  userId: mongoose.Types.ObjectId | null
  lifeFlowId: string | null
  category: 'personal' | 'expenses' | 'academic' | 'system'
  featureKey: string
  issueType: SystemIssueType
  errorCategory: string
  correlationId: string | null
  failureReason: string
  status: SystemIssueStatus
  reviewedByAdminId: string | null
  reviewedAt: Date | null
  resolutionNote: string | null
  history: Array<{
    action: string
    adminId: string
    note?: string | null
    timestamp: Date
  }>
  timestamp: Date
  createdAt: Date
  updatedAt: Date
}

const SystemIssueSchema = new Schema<ISystemIssue>(
  {
    scope: {
      type: String,
      enum: ['user', 'global'],
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    lifeFlowId: {
      type: String,
      default: null,
      index: true,
    },
    category: {
      type: String,
      enum: ['personal', 'expenses', 'academic', 'system'],
      default: 'system',
      index: true,
    },
    featureKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      index: true,
    },
    issueType: {
      type: String,
      enum: [
        'api_error',
        'database_error',
        'job_failure',
        'notification_worker_failure',
        'sync_failure',
        'email_delivery_error',
        'push_notification_error',
      ],
      required: true,
      index: true,
    },
    errorCategory: {
      type: String,
      default: 'unknown',
      maxlength: 64,
    },
    correlationId: {
      type: String,
      default: null,
      maxlength: 128,
    },
    failureReason: {
      type: String,
      required: true,
      maxlength: 400,
    },
    status: {
      type: String,
      enum: ['open', 'reviewed', 'resolved'],
      default: 'open',
      index: true,
    },
    reviewedByAdminId: {
      type: String,
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    resolutionNote: {
      type: String,
      default: null,
      maxlength: 500,
    },
    history: {
      type: [
        {
          action: { type: String, required: true },
          adminId: { type: String, required: true },
          note: { type: String, default: null },
          timestamp: { type: Date, required: true },
        },
      ],
      default: [],
      _id: false,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
    collection: 'system_issues',
  }
)

SystemIssueSchema.index({ scope: 1, status: 1, timestamp: -1 })
SystemIssueSchema.index({ userId: 1, timestamp: -1 })
SystemIssueSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 })

const SystemIssue: Model<ISystemIssue> =
  mongoose.models.SystemIssue ||
  mongoose.model<ISystemIssue>('SystemIssue', SystemIssueSchema)

export default SystemIssue
