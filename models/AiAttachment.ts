import mongoose, { Document, Model, Schema } from 'mongoose'
import type { VaultStorageBackend } from '@/models/VaultDocument'

export interface IAiAttachment extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  conversationId?: mongoose.Types.ObjectId
  originalName: string
  extension: string
  mimeType: string
  sizeBytes: number
  storageKey: string
  storageBackend: VaultStorageBackend
  sha256: string
  extractedText?: string
  createdAt: Date
  updatedAt: Date
}

const AiAttachmentSchema = new Schema<IAiAttachment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'AiConversation', index: true },
    originalName: { type: String, required: true, maxlength: 220 },
    extension: { type: String, required: true, maxlength: 16 },
    mimeType: { type: String, required: true, maxlength: 140 },
    sizeBytes: { type: Number, required: true, min: 1 },
    storageKey: { type: String, required: true, unique: true },
    storageBackend: {
      type: String,
      enum: ['s3', 'local', 'mongodb-chunks'],
      default: 'mongodb-chunks',
    },
    sha256: { type: String, required: true },
    extractedText: { type: String, maxlength: 20_000 },
  },
  { timestamps: true, collection: 'aiattachments' },
)

AiAttachmentSchema.index({ userId: 1, createdAt: -1 })

const AiAttachment: Model<IAiAttachment> =
  mongoose.models.AiAttachment || mongoose.model<IAiAttachment>('AiAttachment', AiAttachmentSchema)

export default AiAttachment
