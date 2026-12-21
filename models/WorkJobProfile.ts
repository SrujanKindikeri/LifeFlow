import mongoose, { Document, Model, Schema } from 'mongoose'
import type { WorkPaymentType } from '@/lib/work/earnings-engine'

export interface IWorkJobProfile extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  companyName: string
  jobTitle: string
  paymentType: WorkPaymentType
  baseHourlyRateMinor: number
  baseDailyRateMinor: number
  currency: string
  isActive: boolean
  createdAt: Date
  updatedAt: Date
}

const WorkJobProfileSchema = new Schema<IWorkJobProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    companyName: { type: String, required: true, trim: true, maxlength: 140 },
    jobTitle: { type: String, required: true, trim: true, maxlength: 140 },
    paymentType: {
      type: String,
      enum: ['hourly', 'daily'],
      default: 'hourly',
    },
    baseHourlyRateMinor: { type: Number, default: 0, min: 0 },
    baseDailyRateMinor: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
)

WorkJobProfileSchema.index({ userId: 1, isActive: 1, createdAt: -1 })

const WorkJobProfile: Model<IWorkJobProfile> =
  mongoose.models.WorkJobProfile ||
  mongoose.model<IWorkJobProfile>('WorkJobProfile', WorkJobProfileSchema)

export default WorkJobProfile
