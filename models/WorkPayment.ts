import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IWorkPaymentAllocation {
  shiftId: mongoose.Types.ObjectId
  workDate: string
  allocatedMinor: number
}

export interface IWorkPayment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId: mongoose.Types.ObjectId
  employerName: string
  receivedAmountMinor: number
  paymentDate: string
  paymentMethod?: string
  nextPaymentDate?: string | null
  currency: string
  notes?: string
  allocations: IWorkPaymentAllocation[]
  linkedExpenseIncomeId?: mongoose.Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const WorkPaymentSchema = new Schema<IWorkPayment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    jobProfileId: { type: Schema.Types.ObjectId, ref: 'WorkJobProfile', required: true, index: true },
    employerName: { type: String, required: true, trim: true, maxlength: 140 },
    receivedAmountMinor: { type: Number, required: true, min: 1 },
    paymentDate: { type: String, required: true, maxlength: 10 },
    paymentMethod: { type: String, trim: true, maxlength: 40 },
    nextPaymentDate: { type: String, maxlength: 10, default: null },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
    allocations: {
      type: [
        new Schema(
          {
            shiftId: { type: Schema.Types.ObjectId, ref: 'WorkShift', required: true },
            workDate: { type: String, required: true, maxlength: 10 },
            allocatedMinor: { type: Number, required: true, min: 1 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    linkedExpenseIncomeId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
  },
  { timestamps: true },
)

WorkPaymentSchema.index({ userId: 1, paymentDate: -1 })
WorkPaymentSchema.index({ userId: 1, jobProfileId: 1, paymentDate: 1, receivedAmountMinor: 1 })

const WorkPayment: Model<IWorkPayment> =
  mongoose.models.WorkPayment || mongoose.model<IWorkPayment>('WorkPayment', WorkPaymentSchema)

export default WorkPayment
