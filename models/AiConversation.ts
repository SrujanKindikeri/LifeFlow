import mongoose, { Document, Model, Schema } from 'mongoose'

export const AI_CONVERSATION_RETENTION_DAYS = 30
export const AI_CONVERSATION_RETENTION_MS = AI_CONVERSATION_RETENTION_DAYS * 24 * 60 * 60 * 1000

export interface IAiConversation extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  title: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}

const AiConversationSchema = new Schema<IAiConversation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 140, default: 'New Chat' },
    createdAt: { type: Date, default: () => new Date(), immutable: true },
    expiresAt: {
      type: Date,
      required: true,
      immutable: true,
      default: () => new Date(Date.now() + AI_CONVERSATION_RETENTION_MS),
      index: true,
    },
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: 'aiconversations' },
)

AiConversationSchema.index({ userId: 1, expiresAt: 1, updatedAt: -1 })

const AiConversation: Model<IAiConversation> =
  mongoose.models.AiConversation ||
  mongoose.model<IAiConversation>('AiConversation', AiConversationSchema)

export default AiConversation
