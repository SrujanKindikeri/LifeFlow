import mongoose, { Document, Model, Schema } from 'mongoose'

export type PendingActionStatus = 'pending' | 'confirmed' | 'cancelled' | 'expired'

export interface IAiPendingAction extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  toolName: string
  args: Record<string, unknown>
  summary: string
  affectedPreview: string[]
  status: PendingActionStatus
  idempotencyKey?: string
  executionResult?: Record<string, unknown>
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const AiPendingActionSchema = new Schema<IAiPendingAction>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    toolName: { type: String, required: true, maxlength: 80 },
    args: { type: Schema.Types.Mixed, required: true },
    summary: { type: String, required: true, maxlength: 600 },
    affectedPreview: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'cancelled', 'expired'],
      default: 'pending',
      index: true,
    },
    idempotencyKey: { type: String, sparse: true },
    executionResult: { type: Schema.Types.Mixed },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
)

AiPendingActionSchema.index({ userId: 1, status: 1, createdAt: -1 })

const AiPendingAction: Model<IAiPendingAction> =
  mongoose.models.AiPendingAction ||
  mongoose.model<IAiPendingAction>('AiPendingAction', AiPendingActionSchema)

export default AiPendingAction
