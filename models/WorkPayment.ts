import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IWorkPayment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  jobProfileId: mongoose.Types.ObjectId
  employerName: string
  receivedAmountMinor: number
  paymentDate: string
  currency: string
  notes?: string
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
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 6 },
    notes: { type: String, trim: true, maxlength: 400 },
    linkedExpenseIncomeId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
  },
  { timestamps: true },
)

WorkPaymentSchema.index({ userId: 1, paymentDate: -1 })
WorkPaymentSchema.index({ userId: 1, jobProfileId: 1, paymentDate: 1, receivedAmountMinor: 1 })

const WorkPayment: Model<IWorkPayment> =
  mongoose.models.WorkPayment || mongoose.model<IWorkPayment>('WorkPayment', WorkPaymentSchema)

export default WorkPayment
