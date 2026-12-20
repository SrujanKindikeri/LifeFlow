import mongoose, { Document, Model, Schema } from 'mongoose'
import type { ExpenseCategory } from './Expense'

export type BudgetStatus = 'active' | 'paused'
export type BudgetPeriodType = 'monthly' | 'weekly' | 'custom'
export type BudgetCategory = ExpenseCategory | 'all'

export interface IBudget extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  /** Owner's LifeFlow ID (LF-XXXXXXXX). Sourced from User.publicId at creation. */
  lifeFlowId: string
  name?: string
  category: BudgetCategory
  /** Budget limit in minor currency units (paise for INR). */
  amountMinor: number
  currency: string
  /**
   * Period key: YYYY-MM for monthly budgets, or `${periodType}:${startDate}:${endDate}`
   * for weekly/custom budgets so the existing {userId, category, month} unique index remains valid.
   */
  month: string
  periodType?: BudgetPeriodType
  startDate?: string // YYYY-MM-DD
  endDate?: string   // YYYY-MM-DD
  alertThresholds?: number[]
  notifyInApp?: boolean
  notifyEmail?: boolean
  spentMinor?: number
  triggeredThresholds?: number[]
  status: BudgetStatus
  createdAt: Date
  updatedAt: Date
}

const BudgetSchema = new Schema<IBudget>(
  {
    userId:      { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Owner's LifeFlow ID (LF-XXXXXXXX). Server-derived from authenticated session. */
    lifeFlowId:  { type: String, required: true, index: true },
    name:        { type: String, trim: true, maxlength: 100 },
    category: {
      type: String,
      enum: ['all', 'food', 'transport', 'shopping', 'bills', 'entertainment', 'education', 'health', 'subscriptions', 'other'],
      required: true,
    },
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Must be integer paise' },
    },
    currency:    { type: String, default: 'INR', maxlength: 5 },
    month:       { type: String, required: true }, // YYYY-MM or period key
    periodType:  { type: String, enum: ['monthly', 'weekly', 'custom'], default: 'monthly' },
    startDate:   { type: String },
    endDate:     { type: String },
    alertThresholds: { type: [Number], default: [75, 90, 100] },
    notifyInApp: { type: Boolean, default: true },
    notifyEmail: { type: Boolean, default: true },
    spentMinor:  { type: Number, default: 0 },
    triggeredThresholds: { type: [Number], default: [] },
    status: {
      type: String,
      enum: ['active', 'paused'],
      default: 'active',
    },
  },
  { timestamps: true }
)

// One budget per category per period key per user
BudgetSchema.index({ userId: 1, category: 1, month: 1 }, { unique: true })
BudgetSchema.index({ userId: 1, month: 1 })
BudgetSchema.index({ userId: 1, status: 1, startDate: 1, endDate: 1 })

const Budget: Model<IBudget> =
  mongoose.models.Budget || mongoose.model<IBudget>('Budget', BudgetSchema)

export default Budget
