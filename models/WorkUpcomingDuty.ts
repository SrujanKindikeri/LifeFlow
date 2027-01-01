import mongoose, { Document, Model, Schema } from 'mongoose'

export type UpcomingDutyStatus = 'pending' | 'completed' | 'cancelled'
export type UpcomingDutyPriority = 'low' | 'medium' | 'high' | 'urgent'
export type DutyReminderTiming =
  | '15_min_before'
  | '1_hour_before'
  | '1_day_before'
  | 'custom'
  | 'none'

export interface IWorkUpcomingDuty extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  title: string
  description: string
  scheduledDate: string // YYYY-MM-DD
  startTime: string // HH:mm
  endTime: string // HH:mm
  location: string
  priority: UpcomingDutyPriority
  status: UpcomingDutyStatus
  recurrence: 'none' | 'weekly'
  reminderTiming: DutyReminderTiming
  customReminderMinutesBefore: number | null
  completedAt: Date | null
  lastNotifiedKey: string | null
  clientUpdatedAt: Date
  createdAt: Date
  updatedAt: Date
}

const WorkUpcomingDutySchema = new Schema<IWorkUpcomingDuty>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, default: '', trim: true, maxlength: 500 },
    scheduledDate: { type: String, required: true, maxlength: 10 },
    startTime: { type: String, required: true, maxlength: 5 },
    endTime: { type: String, default: '', maxlength: 5 },
    location: { type: String, default: '', trim: true, maxlength: 160 },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    recurrence: {
      type: String,
      enum: ['none', 'weekly'],
      default: 'none',
    },
    reminderTiming: {
      type: String,
      enum: ['15_min_before', '1_hour_before', '1_day_before', 'custom', 'none'],
      default: '1_hour_before',
    },
    customReminderMinutesBefore: { type: Number, default: null, min: 0 },
    completedAt: { type: Date, default: null },
    lastNotifiedKey: { type: String, default: null },
    clientUpdatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

WorkUpcomingDutySchema.index({ userId: 1, scheduledDate: 1, startTime: 1 })
WorkUpcomingDutySchema.index({ userId: 1, status: 1, scheduledDate: 1 })

const WorkUpcomingDuty: Model<IWorkUpcomingDuty> =
  mongoose.models.WorkUpcomingDuty ||
  mongoose.model<IWorkUpcomingDuty>('WorkUpcomingDuty', WorkUpcomingDutySchema)

export default WorkUpcomingDuty
