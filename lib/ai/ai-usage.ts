import 'server-only'
import mongoose from 'mongoose'
import AiUsageLog, { type AiOperationType } from '@/models/AiUsageLog'

export async function recordAiUsage(params: {
  userId?: string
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
}): Promise<void> {
  if (!params.userId || !mongoose.isValidObjectId(params.userId)) return
  try {
    await AiUsageLog.create({
      userId: new mongoose.Types.ObjectId(params.userId),
      requestId: params.requestId,
      operation: params.operation,
      provider: params.provider,
      modelName: params.modelName || 'unconfigured',
      status: params.status,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      totalTokens: params.totalTokens,
      errorCode: params.errorCode,
    })
  } catch {
    // Never fail an AI request because usage telemetry could not be written
  }
}
