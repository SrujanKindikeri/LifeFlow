import mongoose, { Document, Model, Schema } from 'mongoose'
import type { WorkShiftType } from '@/lib/work/earnings-engine'

export interface IWorkShiftAuditEntry {
  previousEarningsMinor?: number
  newEarningsMinor: number
  reason: string
  changedAt: Date
}

export interface IWorkShift extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId: mongoose.Types.ObjectId
  workDate: string
  startTime: string
  endTime: string
  isOvernight: boolean
  breakMinutes: number
  netMinutes: number
  netHours: number
  shiftType: WorkShiftType
  calculatedEarningsMinor: number
  manualAdjustmentMinor: number
  adjustmentReason?: string
  finalEarningsMinor: number
  currency: string
  notes?: string
  calendarEventId?: mongoose.Types.ObjectId | null
  auditHistory: IWorkShiftAuditEntry[]
  createdAt: Date
  updatedAt: Date
}

const WorkShiftSchema = new Schema<IWorkShift>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    jobProfileId: { type: Schema.Types.ObjectId, ref: 'WorkJobProfile', required: true, index: true },
    workDate: { type: String, required: true, maxlength: 10 },
    startTime: { type: String, required: true, maxlength: 5 },
    endTime: { type: String, required: true, maxlength: 5 },
    isOvernight: { type: Boolean, default: false },
    breakMinutes: { type: Number, default: 0, min: 0 },
    netMinutes: { type: Number, required: true, min: 1 },
    netHours: { type: Number, required: true, min: 0.01 },
    shiftType: {
      type: String,
      enum: ['regular', 'overtime', 'extra_day', 'saturday', 'sunday', 'holiday'],
      default: 'regular',
    },
    calculatedEarningsMinor: { type: Number, required: true, min: 0 },
    manualAdjustmentMinor: { type: Number, default: 0 },
    adjustmentReason: { type: String, trim: true, maxlength: 240 },
    finalEarningsMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
    calendarEventId: { type: Schema.Types.ObjectId, ref: 'CalendarEvent', default: null },
    auditHistory: {
      type: [
        new Schema(
          {
            previousEarningsMinor: { type: Number },
            newEarningsMinor: { type: Number, required: true },
            reason: { type: String, required: true, maxlength: 240 },
            changedAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
)

WorkShiftSchema.index(
  { userId: 1, jobProfileId: 1, workDate: 1, startTime: 1, endTime: 1 },
  { unique: true },
)
WorkShiftSchema.index({ userId: 1, workDate: -1 })

const WorkShift: Model<IWorkShift> =
  mongoose.models.WorkShift || mongoose.model<IWorkShift>('WorkShift', WorkShiftSchema)

export default WorkShift
