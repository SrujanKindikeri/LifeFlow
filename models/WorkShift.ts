import mongoose, { Document, Model, Schema } from 'mongoose'
import type { WorkPaymentType } from '@/lib/work/earnings-engine'

export interface IWorkShift extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId?: mongoose.Types.ObjectId | null
  sourceUpcomingDutyId?: mongoose.Types.ObjectId | null
  dutyTitle?: string
  location?: string
  completedAt?: Date | null
  workDate: string
  paymentType: WorkPaymentType
  startTime: string
  endTime: string
  isOvernight: boolean
  breakMinutes: number
  netMinutes: number
  netHours: number
  quantity: number // Hours worked (if hourly) or Days worked (if daily)
  appliedRateMinor: number // Snapshotted rate at log time to preserve historical earnings
  calculatedEarningsMinor: number
  finalEarningsMinor: number
  currency: string
  notes?: string
  createdAt: Date
  updatedAt: Date
}

const WorkShiftSchema = new Schema<IWorkShift>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    jobProfileId: {
      type: Schema.Types.ObjectId,
      ref: 'WorkJobProfile',
      default: null,
      index: true,
    },
    sourceUpcomingDutyId: {
      type: Schema.Types.ObjectId,
      ref: 'WorkUpcomingDuty',
      default: null,
    },
    dutyTitle: { type: String, trim: true, maxlength: 160, default: '' },
    location: { type: String, trim: true, maxlength: 160, default: '' },
    completedAt: { type: Date, default: null },
    workDate: { type: String, required: true, maxlength: 10 },
    paymentType: {
      type: String,
      enum: ['hourly', 'daily'],
      default: 'hourly',
    },
    startTime: { type: String, required: true, maxlength: 5 },
    endTime: { type: String, required: true, maxlength: 5 },
    isOvernight: { type: Boolean, default: false },
    breakMinutes: { type: Number, default: 0, min: 0 },
    netMinutes: { type: Number, required: true, min: 1 },
    netHours: { type: Number, required: true, min: 0.01 },
    quantity: { type: Number, required: true, min: 0.1 },
    appliedRateMinor: { type: Number, required: true, min: 0 },
    calculatedEarningsMinor: { type: Number, required: true, min: 0 },
    finalEarningsMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
  },
  { timestamps: true },
)

WorkShiftSchema.index(
  { userId: 1, jobProfileId: 1, workDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sourceUpcomingDutyId: null,
      jobProfileId: { $type: 'objectId' },
    },
  },
)
WorkShiftSchema.index(
  { userId: 1, sourceUpcomingDutyId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sourceUpcomingDutyId: { $type: 'objectId' },
    },
  },
)
WorkShiftSchema.index({ userId: 1, workDate: -1 })

const WorkShift: Model<IWorkShift> =
  mongoose.models.WorkShift || mongoose.model<IWorkShift>('WorkShift', WorkShiftSchema)

export default WorkShift
