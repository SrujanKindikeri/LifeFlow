import mongoose, { Document, Model, Schema } from 'mongoose'

export type MoneyDirection = 'given' | 'borrowed'
export type MoneyStatus = 'pending' | 'partially_paid' | 'paid' | 'overdue'

export interface IMoneyPerson {
  name: string
  phone?: string
  email?: string
  /**
   * The LifeFlow ID of the *contact* (the other party in the transaction),
   * if they have a registered LifeFlow account.
   * Renamed from `lifeFlowId` to avoid collision with the document-owner
   * `lifeFlowId` field on IMoneyRecord.
   */
  linkedLifeFlowId?: string
  /** Server-resolved LifeFlow User ObjectId for verified recipients. */
  linkedUserId?: mongoose.Types.ObjectId
}

/**
 * An additional amount added to an existing money record after creation.
 * Stored as an embedded array on MoneyRecord for history tracking.
 * originalAmountMinor is NEVER changed; totals are derived by summing
 * originalAmountMinor + sum(additionalAmounts[].amountMinor).
 */
export interface IMoneyAdditionalAmount {
  _id: mongoose.Types.ObjectId
  amountMinor: number   // paise
  reason: string        // what the additional money was for
  date: string          // YYYY-MM-DD
  note?: string
  createdAt: Date
}

export interface IMoneyRecord extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  /** Owner's LifeFlow ID (LF-XXXXXXXX). Sourced from User.publicId at creation. */
  lifeFlowId: string

  /**
   * Stable reference to the People directory entry for the other party.
   * Optional — absent on records created before this feature was added.
   * When set, the server resolves the current name/email from this record
   * rather than relying solely on the embedded person sub-document.
   */
  personId?: mongoose.Types.ObjectId

  person: IMoneyPerson
  direction: MoneyDirection

  /** Original amount in minor currency units (paise for INR). Never changes after creation. */
  originalAmountMinor: number
  currency: string

  /**
   * History of additional amounts added to this record after creation.
   * Total owed = originalAmountMinor + sum(additionalAmounts[].amountMinor).
   */
  additionalAmounts: IMoneyAdditionalAmount[]

  reason: string
  category?: string
  givenDate: string   // YYYY-MM-DD
  dueDate?: string    // YYYY-MM-DD — optional repayment deadline
  note?: string

  /** Computed & cached on every payment/amount mutation. Source of truth is payments. */
  status: MoneyStatus
  /** Monotonically-increasing revision counter — incremented on every sync write. */
  serverRevision: number
  /** MutationId of the last accepted sync mutation — used as an idempotency key. */
  lastMutationId?: string

  createdAt: Date
  updatedAt: Date
}

const MoneyPersonSchema = new Schema<IMoneyPerson>(
  {
    name:             { type: String, required: true, trim: true, maxlength: 100 },
    phone:            { type: String, trim: true, maxlength: 20 },
    email:            { type: String, trim: true, maxlength: 200 },
    /**
     * Stored as `lifeFlowId` in MongoDB for backward compatibility with
     * existing documents. The TypeScript interface uses `linkedLifeFlowId`
     * to distinguish this contact-link field from the document-owner field.
     */
    linkedLifeFlowId: { type: String, trim: true, maxlength: 20 },
    linkedUserId:     { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
)

const MoneyAdditionalAmountSchema = new Schema<IMoneyAdditionalAmount>(
  {
    amountMinor: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isInteger, message: 'Must be integer paise' },
    },
    reason:    { type: String, required: true, trim: true, maxlength: 500 },
    date:      { type: String, required: true },
    note:      { type: String, trim: true, maxlength: 1000 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
)

const MoneyRecordSchema = new Schema<IMoneyRecord>(
  {
    userId:              { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Owner's LifeFlow ID (LF-XXXXXXXX). Server-derived from authenticated session. */
    lifeFlowId:          { type: String, required: true, index: true },
    /**
     * Optional reference to the People directory entry for the other party.
     * When set, name/email are resolved from the linked Person document.
     * The embedded person sub-document is always populated for backward
     * compatibility and offline access.
     */
    personId:            { type: Schema.Types.ObjectId, ref: 'Person', index: true, sparse: true },
    person:              { type: MoneyPersonSchema, required: true },
    direction:           { type: String, enum: ['given', 'borrowed'], required: true },
    originalAmountMinor: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'Must be integer paise' } },
    currency:            { type: String, default: 'INR', maxlength: 5 },
    /** History of amounts added after initial creation. Immutable after insertion. */
    additionalAmounts:   { type: [MoneyAdditionalAmountSchema], default: [] },
    reason:              { type: String, required: true, trim: true, maxlength: 500 },
    category:            { type: String, trim: true, maxlength: 100 },
    givenDate:           { type: String, required: true },
    dueDate:             { type: String },
    note:                { type: String, trim: true, maxlength: 1000 },
    status:              { type: String, enum: ['pending', 'partially_paid', 'paid', 'overdue'], default: 'pending' },
    serverRevision:      { type: Number, default: 0 },
    lastMutationId:      { type: String, index: true, sparse: true },
  },
  { timestamps: true }
)

MoneyRecordSchema.index({ userId: 1, givenDate: -1 })
MoneyRecordSchema.index({ userId: 1, direction: 1, status: 1 })
MoneyRecordSchema.index({ userId: 1, 'person.name': 1 })
// Enables efficient lookup of all money records linked to a specific People entry.
MoneyRecordSchema.index({ userId: 1, personId: 1 }, { sparse: true })
MoneyRecordSchema.index({ userId: 1, 'person.linkedUserId': 1 }, { sparse: true })

const MoneyRecord: Model<IMoneyRecord> =
  mongoose.models.MoneyRecord || mongoose.model<IMoneyRecord>('MoneyRecord', MoneyRecordSchema)

export default MoneyRecord
