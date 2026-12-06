import mongoose, { Document, Model, Schema } from 'mongoose'

export type AiOperationType =
  | 'assistant_chat'
  | 'document_classification'
  | 'document_extraction'
  | 'assignment_understanding'
  | 'syllabus_understanding'
  | 'flashcard_generation'
  | 'study_planning'
  | 'career_assistance'

export interface IAiUsageLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  requestId: string
  operation: AiOperationType
  provider: string
  modelName: string
  status: 'success' | 'error' | 'rate_limited' | 'unconfigured'
  latencyMs: number
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  errorCode?: string
  createdAt: Date
}

const AiUsageLogSchema = new Schema<IAiUsageLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestId: { type: String, required: true, index: true },
    operation: {
      type: String,
      enum: [
        'assistant_chat',
        'document_classification',
        'document_extraction',
        'assignment_understanding',
        'syllabus_understanding',
        'flashcard_generation',
        'study_planning',
        'career_assistance',
      ],
      required: true,
      index: true,
    },
    provider: { type: String, required: true, maxlength: 60 },
    modelName: { type: String, required: true, maxlength: 140 },
    status: {
      type: String,
      enum: ['success', 'error', 'rate_limited', 'unconfigured'],
      required: true,
    },
    latencyMs: { type: Number, required: true, min: 0 },
    promptTokens: { type: Number, min: 0 },
    completionTokens: { type: Number, min: 0 },
    totalTokens: { type: Number, min: 0 },
    errorCode: { type: String, maxlength: 80 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

AiUsageLogSchema.index({ userId: 1, createdAt: -1 })

const AiUsageLog: Model<IAiUsageLog> =
  mongoose.models.AiUsageLog || mongoose.model<IAiUsageLog>('AiUsageLog', AiUsageLogSchema)

export default AiUsageLog
