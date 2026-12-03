import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IMoneyPayment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  /** Owner's LifeFlow ID (LF-XXXXXXXX). Sourced from User.publicId at creation. */
  lifeFlowId: string
  moneyRecordId: mongoose.Types.ObjectId

  /** Payment amount in minor currency units (paise for INR). */
  amountMinor: number

  paymentDate: string  // YYYY-MM-DD
  note?: string

  /**
   * Idempotency key supplied by the client to prevent duplicate payments on
   * network retry. Unique per userId.
   */
  idempotencyKey?: string
  /** Monotonically-increasing revision counter — incremented on every sync write. */
  serverRevision: number
  /** MutationId of the last accepted sync mutation — used as an idempotency key. */
  lastMutationId?: string

  createdAt: Date
  updatedAt: Date
}

const MoneyPaymentSchema = new Schema<IMoneyPayment>(
  {
    userId:        { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Owner's LifeFlow ID (LF-XXXXXXXX). Server-derived from authenticated session. */
    lifeFlowId:    { type: String, required: true, index: true },
    moneyRecordId: { type: Schema.Types.ObjectId, ref: 'MoneyRecord', required: true, index: true },
    amountMinor:   {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Must be integer paise' },
    },
    paymentDate:     { type: String, required: true },
    note:            { type: String, trim: true, maxlength: 500 },
    idempotencyKey:  { type: String, maxlength: 128 },
    serverRevision:  { type: Number, default: 0 },
    lastMutationId:  { type: String, index: true, sparse: true },
  },
  { timestamps: true }
)

// Prevent duplicate non-empty idempotency keys per user while allowing multiple
// payments that omit idempotencyKey.
MoneyPaymentSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
)
MoneyPaymentSchema.index({ moneyRecordId: 1, paymentDate: -1 })

const MoneyPayment: Model<IMoneyPayment> =
  mongoose.models.MoneyPayment || mongoose.model<IMoneyPayment>('MoneyPayment', MoneyPaymentSchema)

export default MoneyPayment
