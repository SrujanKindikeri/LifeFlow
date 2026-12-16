import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IDesktopDailyReportLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  reportDate: string // YYYY-MM-DD (the completed day being summarized)
  deliveryEmail: string
  status: 'pending' | 'smtp_accepted' | 'failed' | 'skipped'
  smtpAcceptedAt?: Date | null
  smtpMessageId?: string | null
  attempts: number
  lastError?: string | null
  createdAt: Date
  updatedAt: Date
}

const DesktopDailyReportLogSchema = new Schema<IDesktopDailyReportLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true },
    reportDate: { type: String, required: true, maxlength: 10 },
    deliveryEmail: { type: String, required: true, maxlength: 200 },
    status: {
      type: String,
      enum: ['pending', 'smtp_accepted', 'failed', 'skipped'],
      default: 'pending',
    },
    smtpAcceptedAt: { type: Date, default: null },
    smtpMessageId: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true },
)

DesktopDailyReportLogSchema.index({ userId: 1, reportDate: 1 }, { unique: true })

const DesktopDailyReportLog: Model<IDesktopDailyReportLog> =
  mongoose.models.DesktopDailyReportLog ||
  mongoose.model<IDesktopDailyReportLog>('DesktopDailyReportLog', DesktopDailyReportLogSchema)

export default DesktopDailyReportLog
