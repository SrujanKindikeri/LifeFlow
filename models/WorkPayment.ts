import mongoose, { Document, Model, Schema } from 'mongoose'
import type { WorkPaymentStatus } from '@/lib/work/earnings-engine'

export interface IWorkPayment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId: mongoose.Types.ObjectId
  employerName: string
  periodStart: string
  periodEnd: string
  expectedAmountMinor: number
  receivedAmountMinor: number
  paymentDate: string
  paymentMethod: 'upi' | 'cash' | 'card' | 'net_banking' | 'wallet' | 'other'
  status: WorkPaymentStatus
  currency: string
  notes?: string
  linkedExpenseIncomeId?: mongoose.Types.ObjectId | null
  dueCalendarEventId?: mongoose.Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const WorkPaymentSchema = new Schema<IWorkPayment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    jobProfileId: { type: Schema.Types.ObjectId, ref: 'WorkJobProfile', required: true, index: true },
    employerName: { type: String, required: true, trim: true, maxlength: 140 },
    periodStart: { type: String, required: true, maxlength: 10 },
    periodEnd: { type: String, required: true, maxlength: 10 },
    expectedAmountMinor: { type: Number, required: true, min: 0 },
    receivedAmountMinor: { type: Number, default: 0, min: 0 },
    paymentDate: { type: String, required: true, maxlength: 10 },
    paymentMethod: {
      type: String,
      enum: ['upi', 'cash', 'card', 'net_banking', 'wallet', 'other'],
      default: 'net_banking',
    },
    status: {
      type: String,
      enum: ['pending', 'partially_paid', 'paid'],
      default: 'pending',
    },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
    linkedExpenseIncomeId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    dueCalendarEventId: { type: Schema.Types.ObjectId, ref: 'CalendarEvent', default: null },
  },
  { timestamps: true },
)

WorkPaymentSchema.index({ userId: 1, paymentDate: -1 })
WorkPaymentSchema.index({ userId: 1, jobProfileId: 1, periodStart: 1, periodEnd: 1 })

const WorkPayment: Model<IWorkPayment> =
  mongoose.models.WorkPayment || mongoose.model<IWorkPayment>('WorkPayment', WorkPaymentSchema)

export default WorkPayment
