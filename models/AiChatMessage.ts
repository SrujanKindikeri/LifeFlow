import mongoose, { Document, Model, Schema } from 'mongoose'
import type { AssistantPeriod } from '@/lib/ai/context'

export type AiChatRole = 'user' | 'assistant'
export type AiChatMode = 'ai_provider' | 'summary' | 'unconfigured' | 'provider_error' | 'scoped_refusal'

export interface AiMessageAttachmentMeta {
  id: string
  name: string
  extension: string
  mimeType: string
  sizeBytes: number
}

export interface IAiChatMessage extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  conversationId?: mongoose.Types.ObjectId
  role: AiChatRole
  content: string
  period: AssistantPeriod
  mode?: AiChatMode
  editedAt?: Date
  attachments?: AiMessageAttachmentMeta[]
  expiresAt?: Date
  createdAt: Date
  updatedAt: Date
}

const AiMessageAttachmentSchema = new Schema<AiMessageAttachmentMeta>(
  {
    id: { type: String, required: true },
    name: { type: String, required: true, maxlength: 220 },
    extension: { type: String, required: true, maxlength: 16 },
    mimeType: { type: String, required: true, maxlength: 140 },
    sizeBytes: { type: Number, required: true, min: 0 },
  },
  { _id: false },
)

const AiChatMessageSchema = new Schema<IAiChatMessage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'AiConversation', index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 100000 },
    period: { type: String, enum: ['daily', 'weekly', 'monthly'], default: 'monthly' },
    mode: {
      type: String,
      enum: ['ai_provider', 'summary', 'unconfigured', 'provider_error', 'scoped_refusal'],
      default: undefined,
    },
    editedAt: { type: Date, default: undefined },
    attachments: { type: [AiMessageAttachmentSchema], default: undefined },
    expiresAt: { type: Date, index: true },
  },
  { timestamps: true, collection: 'aichatmessages' },
)

AiChatMessageSchema.index({ userId: 1, createdAt: 1 })
AiChatMessageSchema.index({ userId: 1, conversationId: 1, createdAt: 1 })

const existingAiMsgModel = mongoose.models.AiChatMessage as Model<IAiChatMessage> | undefined
if (
  existingAiMsgModel &&
  (!existingAiMsgModel.schema.path('editedAt') || !existingAiMsgModel.schema.path('attachments'))
) {
  delete mongoose.models.AiChatMessage
}

const AiChatMessage: Model<IAiChatMessage> =
  mongoose.models.AiChatMessage || mongoose.model<IAiChatMessage>('AiChatMessage', AiChatMessageSchema)

export default AiChatMessage
