import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IDesktopDailyReportConfig extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  enabled: boolean
  deliveryEmail: string
  deliveryTime: string // "HH:MM" 24h
  timezone: string
  sections: {
    desktopUsage: boolean
    studyAnalytics: boolean
    tasksAndHabits: boolean
    academicPerformance: boolean
    aiRecommendations: boolean
    systemHealthWarnings: boolean
  }
  createdAt: Date
  updatedAt: Date
}

const DesktopDailyReportConfigSchema = new Schema<IDesktopDailyReportConfig>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    lifeFlowId: { type: String, required: true, index: true },
    enabled: { type: Boolean, default: false },
    deliveryEmail: { type: String, required: true, trim: true, maxlength: 200 },
    deliveryTime: { type: String, default: '08:00', match: /^([01]\d|2[0-3]):([0-5]\d)$/ },
    timezone: { type: String, default: 'Asia/Kolkata', maxlength: 80 },
    sections: {
      type: {
        desktopUsage: { type: Boolean, default: true },
        studyAnalytics: { type: Boolean, default: true },
        tasksAndHabits: { type: Boolean, default: true },
        academicPerformance: { type: Boolean, default: true },
        aiRecommendations: { type: Boolean, default: true },
        systemHealthWarnings: { type: Boolean, default: false },
      },
      default: () => ({}),
    },
  },
  { timestamps: true },
)

const DesktopDailyReportConfig: Model<IDesktopDailyReportConfig> =
  mongoose.models.DesktopDailyReportConfig ||
  mongoose.model<IDesktopDailyReportConfig>('DesktopDailyReportConfig', DesktopDailyReportConfigSchema)

export default DesktopDailyReportConfig
