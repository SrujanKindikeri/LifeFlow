import mongoose, { Document, Model, Schema } from 'mongoose'
import type { WorkPaymentType } from '@/lib/work/earnings-engine'

export interface IWorkShift extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId: mongoose.Types.ObjectId
  workDate: string
  paymentType: WorkPaymentType
  quantity: number // Hours worked (if hourly) or Days worked (if daily)
  appliedRateMinor: number // Snapshotted rate at log time to preserve historical earnings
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
    jobProfileId: { type: Schema.Types.ObjectId, ref: 'WorkJobProfile', required: true, index: true },
    workDate: { type: String, required: true, maxlength: 10 },
    paymentType: {
      type: String,
      enum: ['hourly', 'daily'],
      default: 'hourly',
    },
    quantity: { type: Number, required: true, min: 0.1 },
    appliedRateMinor: { type: Number, required: true, min: 0 },
    finalEarningsMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
  },
  { timestamps: true },
)

WorkShiftSchema.index({ userId: 1, jobProfileId: 1, workDate: 1 }, { unique: true })
WorkShiftSchema.index({ userId: 1, workDate: -1 })

const WorkShift: Model<IWorkShift> =
  mongoose.models.WorkShift || mongoose.model<IWorkShift>('WorkShift', WorkShiftSchema)

export default WorkShift
