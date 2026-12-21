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
  baseWeeklyRateMinor: number
  baseMonthlyRateMinor: number
  weeklyWorkingDays: number
  standardWorkingHours: number
  defaultBreakMinutes: number
  currency: string
  regularPaymentDay: number
  saturdayMultiplier: number
  sundayMultiplier: number
  overtimeMultiplier: number
  holidayMultiplier: number
  customHolidayRateMinor?: number | null
  color: string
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
      enum: ['hourly', 'daily', 'weekly', 'monthly'],
      default: 'hourly',
    },
    baseHourlyRateMinor: { type: Number, default: 0, min: 0 },
    baseDailyRateMinor: { type: Number, default: 0, min: 0 },
    baseWeeklyRateMinor: { type: Number, default: 0, min: 0 },
    baseMonthlyRateMinor: { type: Number, default: 0, min: 0 },
    weeklyWorkingDays: { type: Number, default: 5, min: 1, max: 7 },
    standardWorkingHours: { type: Number, default: 8, min: 0.5, max: 24 },
    defaultBreakMinutes: { type: Number, default: 30, min: 0, max: 480 },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    regularPaymentDay: { type: Number, default: 1, min: 1, max: 31 },
    saturdayMultiplier: { type: Number, default: 1, min: 0, max: 10 },
    sundayMultiplier: { type: Number, default: 1, min: 0, max: 10 },
    overtimeMultiplier: { type: Number, default: 1, min: 0, max: 10 },
    holidayMultiplier: { type: Number, default: 1, min: 0, max: 10 },
    customHolidayRateMinor: { type: Number, default: null, min: 0 },
    color: { type: String, default: '#2563eb', maxlength: 20 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
)

WorkJobProfileSchema.index({ userId: 1, isActive: 1, createdAt: -1 })

const WorkJobProfile: Model<IWorkJobProfile> =
  mongoose.models.WorkJobProfile ||
  mongoose.model<IWorkJobProfile>('WorkJobProfile', WorkJobProfileSchema)

export default WorkJobProfile
