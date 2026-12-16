import mongoose, { Document, Model, Schema } from 'mongoose'

export type FocusAppCategory = 'study' | 'productive' | 'distracted' | 'neutral'

export interface FocusAppBreakdownItem {
  appName: string
  category: FocusAppCategory
  seconds: number
}

export interface IDesktopFocusSummary extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  date: string // YYYY-MM-DD in user's timezone
  totalActiveSeconds: number
  productiveSeconds: number
  studySeconds: number
  websiteStudySeconds: number
  distractedSeconds: number
  idleSeconds: number
  completedFocusSessions: number
  totalInterruptions: number
  websiteTrackingEnabled: boolean
  appBreakdown: FocusAppBreakdownItem[]
  createdAt: Date
  updatedAt: Date
}

const FocusAppBreakdownSchema = new Schema<FocusAppBreakdownItem>(
  {
    appName: { type: String, required: true, trim: true, maxlength: 80 },
    category: {
      type: String,
      enum: ['study', 'productive', 'distracted', 'neutral'],
      default: 'neutral',
    },
    seconds: { type: Number, required: true, min: 0, max: 86400 },
  },
  { _id: false },
)

const DesktopFocusSummarySchema = new Schema<IDesktopFocusSummary>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    date: { type: String, required: true, maxlength: 10 },
    totalActiveSeconds: { type: Number, default: 0, min: 0, max: 86400 },
    productiveSeconds: { type: Number, default: 0, min: 0, max: 86400 },
    studySeconds: { type: Number, default: 0, min: 0, max: 86400 },
    websiteStudySeconds: { type: Number, default: 0, min: 0, max: 86400 },
    distractedSeconds: { type: Number, default: 0, min: 0, max: 86400 },
    idleSeconds: { type: Number, default: 0, min: 0, max: 86400 },
    completedFocusSessions: { type: Number, default: 0, min: 0, max: 500 },
    totalInterruptions: { type: Number, default: 0, min: 0, max: 500 },
    websiteTrackingEnabled: { type: Boolean, default: false },
    appBreakdown: { type: [FocusAppBreakdownSchema], default: [] },
  },
  { timestamps: true },
)

DesktopFocusSummarySchema.index({ userId: 1, date: 1 }, { unique: true })

const DesktopFocusSummary: Model<IDesktopFocusSummary> =
  mongoose.models.DesktopFocusSummary ||
  mongoose.model<IDesktopFocusSummary>('DesktopFocusSummary', DesktopFocusSummarySchema)

export default DesktopFocusSummary
