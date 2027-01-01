import mongoose, { Document, Model, Schema } from 'mongoose'

export type ExpectedEarningStatus = 'pending' | 'received' | 'overdue'
export type EarningReminderTiming = 'same_day' | '1_day_before' | 'custom' | 'none'

export interface IWorkExpectedEarning extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  amountMinor: number
  currency: string
  sourceName: string
  expectedDate: string // YYYY-MM-DD
  description: string
  status: ExpectedEarningStatus
  receivedAt: Date | null
  reminderTiming: EarningReminderTiming
  customReminderMinutesBefore: number | null
  reminderTime: string // HH:mm
  lastNotifiedKey: string | null
  clientUpdatedAt: Date
  createdAt: Date
  updatedAt: Date
}

const WorkExpectedEarningSchema = new Schema<IWorkExpectedEarning>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    sourceName: { type: String, required: true, trim: true, maxlength: 140 },
    expectedDate: { type: String, required: true, maxlength: 10 },
    description: { type: String, default: '', trim: true, maxlength: 400 },
    status: {
      type: String,
      enum: ['pending', 'received', 'overdue'],
      default: 'pending',
      index: true,
    },
    receivedAt: { type: Date, default: null },
    reminderTiming: {
      type: String,
      enum: ['same_day', '1_day_before', 'custom', 'none'],
      default: 'same_day',
    },
    customReminderMinutesBefore: { type: Number, default: null, min: 0 },
    reminderTime: { type: String, default: '09:00', maxlength: 5 },
    lastNotifiedKey: { type: String, default: null },
    clientUpdatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

WorkExpectedEarningSchema.index({ userId: 1, expectedDate: 1 })
WorkExpectedEarningSchema.index({ userId: 1, status: 1, expectedDate: 1 })

const WorkExpectedEarning: Model<IWorkExpectedEarning> =
  mongoose.models.WorkExpectedEarning ||
  mongoose.model<IWorkExpectedEarning>('WorkExpectedEarning', WorkExpectedEarningSchema)

export default WorkExpectedEarning
