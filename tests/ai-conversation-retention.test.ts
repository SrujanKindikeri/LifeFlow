import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import { connectDB, closeDB } from '@/lib/db'
import AiConversation, { AI_CONVERSATION_RETENTION_MS } from '@/models/AiConversation'
import AiChatMessage from '@/models/AiChatMessage'
import {
  createConversationForUser,
  deleteConversationForUser,
  findActiveOwnedConversation,
  listActiveConversationsForUser,
  renameConversationForUser,
  runExpiredAiConversationCleanup,
} from '@/lib/ai/conversationRetention'
import { POST as cleanupJobPOST } from '@/app/api/jobs/cleanup-ai-conversations/route'

describe('LifeFlow AI — 30-Day Conversation Retention & Auto-Deletion', () => {
  let mongod: MongoMemoryServer | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    if (mongoose.connection.readyState === 1) {
      await AiChatMessage.deleteMany({})
      await AiConversation.deleteMany({})
    }
  })

  afterAll(async () => {
    await closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
  })

  async function ensureDb() {
    if (!mongod) mongod = await MongoMemoryServer.create()
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_ai_retention_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await connectDB()
  }

  it('sets immutable expiresAt = createdAt + 30 days and excludes expired chats from history', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()
    const now = new Date('2026-12-18T12:00:00.000Z')
    const oldCreatedAt = new Date(now.getTime() - 31 * 86_400_000)

    const freshConv = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-TEST1',
      title: 'Today Study Plan',
      now,
    })
    expect(freshConv.expiresAt.getTime() - freshConv.createdAt.getTime()).toBe(
      AI_CONVERSATION_RETENTION_MS,
    )

    const expiredConv = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-TEST1',
      title: '31-Day-Old Chat',
      now: oldCreatedAt,
    })

    // Updating updatedAt must not extend expiresAt
    await AiConversation.updateOne(
      { _id: freshConv._id },
      { $set: { updatedAt: new Date(now.getTime() + 60_000) } },
    )
    const reloaded = await AiConversation.findById(freshConv._id).lean()
    expect(reloaded?.expiresAt.getTime()).toBe(freshConv.expiresAt.getTime())

    const active = await listActiveConversationsForUser(userId, now)
    expect(active.map((c) => c._id)).toEqual([String(freshConv._id)])
    expect(
      await findActiveOwnedConversation({
        userId,
        conversationId: String(expiredConv._id),
        now,
      }),
    ).toBeNull()
  })

  it('enforces user ownership on read and manual deletion', async () => {
    await ensureDb()
    const userA = new mongoose.Types.ObjectId().toString()
    const userB = new mongoose.Types.ObjectId().toString()

    const convA = await createConversationForUser({
      userId: userA,
      lifeFlowId: 'LF-A',
      title: 'Private Notes Chat',
    })
    await AiChatMessage.create({
      userId: new mongoose.Types.ObjectId(userA),
      lifeFlowId: 'LF-A',
      conversationId: convA._id,
      role: 'user',
      content: 'My secret note',
      period: 'monthly',
      expiresAt: convA.expiresAt,
    })

    expect(
      await findActiveOwnedConversation({ userId: userB, conversationId: String(convA._id) }),
    ).toBeNull()
    const deniedRename = await renameConversationForUser({
      userId: userB,
      conversationId: String(convA._id),
      title: 'Hijacked',
    })
    expect(deniedRename.renamed).toBe(false)
    const allowedRename = await renameConversationForUser({
      userId: userA,
      conversationId: String(convA._id),
      title: 'Renamed Notes Chat',
    })
    expect(allowedRename.renamed).toBe(true)
    expect(allowedRename.title).toBe('Renamed Notes Chat')
    const deniedDelete = await deleteConversationForUser({
      userId: userB,
      conversationId: String(convA._id),
    })
    expect(deniedDelete.deleted).toBe(false)
    expect(await AiConversation.countDocuments({ _id: convA._id })).toBe(1)

    const allowedDelete = await deleteConversationForUser({
      userId: userA,
      conversationId: String(convA._id),
    })
    expect(allowedDelete.deleted).toBe(true)
    expect(allowedDelete.deletedMessages).toBe(1)
    expect(await AiConversation.countDocuments({ _id: convA._id })).toBe(0)
    expect(await AiChatMessage.countDocuments({ conversationId: convA._id })).toBe(0)
  })

  it('runs idempotent scheduled cleanup via /api/jobs/cleanup-ai-conversations', async () => {
    await ensureDb()
    vi.stubEnv('SCHEDULER_SECRET', 'test-scheduler-secret-32-chars-minimum')

    const userId = new mongoose.Types.ObjectId().toString()
    const now = new Date()
    const expiredDate = new Date(now.getTime() - 31 * 86_400_000)

    const activeConv = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-A',
      title: 'Active Chat',
      now,
    })
    const expiredConv = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-A',
      title: 'Expired Chat',
      now: expiredDate,
    })
    await AiChatMessage.create([
      {
        userId: new mongoose.Types.ObjectId(userId),
        lifeFlowId: 'LF-A',
        conversationId: activeConv._id,
        role: 'user',
        content: 'Keep me',
        period: 'monthly',
        expiresAt: activeConv.expiresAt,
      },
      {
        userId: new mongoose.Types.ObjectId(userId),
        lifeFlowId: 'LF-A',
        conversationId: expiredConv._id,
        role: 'user',
        content: 'Delete me',
        period: 'monthly',
        expiresAt: expiredConv.expiresAt,
      },
    ])

    const unauthReq = new NextRequest('http://localhost:3000/api/jobs/cleanup-ai-conversations', {
      method: 'POST',
    })
    expect((await cleanupJobPOST(unauthReq)).status).toBe(401)

    const authReq = new NextRequest('http://localhost:3000/api/jobs/cleanup-ai-conversations', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-scheduler-secret-32-chars-minimum' },
    })
    const res1 = await cleanupJobPOST(authReq)
    expect(res1.status).toBe(200)
    const body1 = (await res1.json()) as {
      ok: boolean
      deletedConversations: number
      deletedMessages: number
    }
    expect(body1.ok).toBe(true)
    expect(body1.deletedConversations).toBe(1)
    expect(body1.deletedMessages).toBe(1)

    // Repeat run is idempotent
    const res2 = await runExpiredAiConversationCleanup(now)
    expect(res2.ok).toBe(true)
    expect(res2.deletedConversations).toBe(0)
    expect(res2.deletedMessages).toBe(0)

    expect(await AiConversation.countDocuments({ _id: activeConv._id })).toBe(1)
    expect(await AiChatMessage.countDocuments({ conversationId: activeConv._id })).toBe(1)
  })
})
