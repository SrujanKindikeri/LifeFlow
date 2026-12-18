import mongoose from 'mongoose'
import AiConversation, { AI_CONVERSATION_RETENTION_MS } from '@/models/AiConversation'
import AiChatMessage from '@/models/AiChatMessage'
import logger from '@/lib/logger'

export interface SerializedConversation {
  _id: string
  title: string
  createdAt: string
  updatedAt: string
  expiresAt: string
}

export function computeConversationExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + AI_CONVERSATION_RETENTION_MS)
}

export function buildConversationTitle(question: string): string {
  const clean = question.replace(/\s+/g, ' ').trim()
  if (!clean) return 'New Chat'
  return clean.length > 72 ? `${clean.slice(0, 69)}...` : clean
}

export async function createConversationForUser(params: {
  userId: string
  lifeFlowId: string
  title?: string
  now?: Date
}): Promise<{
  _id: mongoose.Types.ObjectId
  title: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
}> {
  const createdAt = params.now ?? new Date()
  const expiresAt = computeConversationExpiresAt(createdAt)
  const doc = await AiConversation.create({
    userId: new mongoose.Types.ObjectId(params.userId),
    lifeFlowId: params.lifeFlowId,
    title: buildConversationTitle(params.title ?? 'New Chat'),
    createdAt,
    expiresAt,
  })
  return {
    _id: doc._id,
    title: doc.title,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    expiresAt: doc.expiresAt,
  }
}

export async function listActiveConversationsForUser(
  userId: string,
  now = new Date(),
): Promise<SerializedConversation[]> {
  const uid = new mongoose.Types.ObjectId(userId)
  const thirtyDaysAgo = new Date(now.getTime() - AI_CONVERSATION_RETENTION_MS)
  const rows = await AiConversation.find({
    userId: uid,
    expiresAt: { $gt: now },
    createdAt: { $gte: thirtyDaysAgo },
  })
    .sort({ updatedAt: -1, _id: -1 })
    .limit(100)
    .select('title createdAt updatedAt expiresAt')
    .lean()

  return rows.map((c) => ({
    _id: String(c._id),
    title: c.title,
    createdAt: c.createdAt instanceof Date ? c.createdAt.toISOString() : String(c.createdAt),
    updatedAt: c.updatedAt instanceof Date ? c.updatedAt.toISOString() : String(c.updatedAt),
    expiresAt: c.expiresAt instanceof Date ? c.expiresAt.toISOString() : String(c.expiresAt),
  }))
}

export async function findActiveOwnedConversation(params: {
  userId: string
  conversationId: string
  now?: Date
}) {
  if (!mongoose.Types.ObjectId.isValid(params.conversationId)) return null
  const now = params.now ?? new Date()
  return AiConversation.findOne({
    _id: new mongoose.Types.ObjectId(params.conversationId),
    userId: new mongoose.Types.ObjectId(params.userId),
    expiresAt: { $gt: now },
  })
    .select('_id title createdAt updatedAt expiresAt')
    .lean()
}

export async function renameConversationForUser(params: {
  userId: string
  conversationId: string
  title: string
  now?: Date
}): Promise<{ renamed: boolean; title?: string }> {
  if (!mongoose.Types.ObjectId.isValid(params.conversationId)) {
    return { renamed: false }
  }
  const cleanTitle = buildConversationTitle(params.title)
  if (!cleanTitle) return { renamed: false }
  const now = params.now ?? new Date()
  const updated = await AiConversation.findOneAndUpdate(
    {
      _id: new mongoose.Types.ObjectId(params.conversationId),
      userId: new mongoose.Types.ObjectId(params.userId),
      expiresAt: { $gt: now },
    },
    { $set: { title: cleanTitle } },
    { new: true },
  )
    .select('title')
    .lean()
  if (!updated) return { renamed: false }
  return { renamed: true, title: updated.title }
}

export async function deleteConversationForUser(params: {
  userId: string
  conversationId: string
}): Promise<{ deleted: boolean; deletedMessages: number }> {
  if (!mongoose.Types.ObjectId.isValid(params.conversationId)) {
    return { deleted: false, deletedMessages: 0 }
  }
  const uid = new mongoose.Types.ObjectId(params.userId)
  const cid = new mongoose.Types.ObjectId(params.conversationId)

  const conv = await AiConversation.findOneAndDelete({ _id: cid, userId: uid }).lean()
  if (!conv) {
    return { deleted: false, deletedMessages: 0 }
  }

  const msgRes = await AiChatMessage.deleteMany({ userId: uid, conversationId: cid })
  return {
    deleted: true,
    deletedMessages: msgRes.deletedCount ?? 0,
  }
}

export interface AiConversationCleanupReport {
  ok: boolean
  deletedConversations: number
  deletedMessages: number
  errors: number
  ranAt: string
}

/**
 * Idempotent scheduled cleanup: permanently deletes all AiConversation documents
 * whose expiresAt <= now along with their associated AiChatMessage documents.
 * Never logs conversation content or user PII.
 */
export async function runExpiredAiConversationCleanup(
  now = new Date(),
): Promise<AiConversationCleanupReport> {
  let deletedConversations = 0
  let deletedMessages = 0
  let errors = 0

  try {
    const expiredConvs = await AiConversation.find({ expiresAt: { $lte: now } })
      .select('_id')
      .lean()
    const expiredIds = expiredConvs.map((c) => c._id)

    if (expiredIds.length > 0) {
      const msgRes = await AiChatMessage.deleteMany({ conversationId: { $in: expiredIds } })
      deletedMessages += msgRes.deletedCount ?? 0

      const convRes = await AiConversation.deleteMany({
        _id: { $in: expiredIds },
        expiresAt: { $lte: now },
      })
      deletedConversations += convRes.deletedCount ?? 0
    }

    // Also clean up any standalone/legacy expired messages past 30 days
    const thirtyDaysAgo = new Date(now.getTime() - AI_CONVERSATION_RETENTION_MS)
    const orphanMsgRes = await AiChatMessage.deleteMany({
      $or: [
        { expiresAt: { $lte: now } },
        { conversationId: { $exists: false }, createdAt: { $lte: thirtyDaysAgo } },
      ],
    })
    deletedMessages += orphanMsgRes.deletedCount ?? 0

    logger.info('[ai-cleanup] Expired conversation cleanup completed', {
      deletedConversations,
      deletedMessages,
    })
  } catch (err) {
    errors += 1
    logger.error('[ai-cleanup] Expired conversation cleanup failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }

  return {
    ok: errors === 0,
    deletedConversations,
    deletedMessages,
    errors,
    ranAt: now.toISOString(),
  }
}
