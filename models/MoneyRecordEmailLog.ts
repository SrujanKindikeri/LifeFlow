import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IMoneyRecordEmailLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  moneyRecordId: mongoose.Types.ObjectId
  recipientUserId: mongoose.Types.ObjectId
  recipientLifeFlowId: string
  recipientName: string
  recipientEmailMasked: string
  subject: string
  status: 'sent' | 'failed'
  messageId: string | null
  errorMessage: string | null
  sentAt: Date
  createdAt: Date
}

const MoneyRecordEmailLogSchema = new Schema<IMoneyRecordEmailLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    moneyRecordId: {
      type: Schema.Types.ObjectId,
      ref: 'MoneyRecord',
      required: true,
      index: true,
    },
    recipientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recipientLifeFlowId: { type: String, required: true, trim: true, maxlength: 24 },
    recipientName: { type: String, required: true, trim: true, maxlength: 120 },
    recipientEmailMasked: { type: String, required: true, trim: true, maxlength: 200 },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    status: { type: String, enum: ['sent', 'failed'], required: true },
    messageId: { type: String, default: null },
    errorMessage: { type: String, default: null },
    sentAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

MoneyRecordEmailLogSchema.index({ userId: 1, moneyRecordId: 1, sentAt: -1 })

const MoneyRecordEmailLog: Model<IMoneyRecordEmailLog> =
  mongoose.models.MoneyRecordEmailLog ||
  mongoose.model<IMoneyRecordEmailLog>('MoneyRecordEmailLog', MoneyRecordEmailLogSchema)

export default MoneyRecordEmailLog
