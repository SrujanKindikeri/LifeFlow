import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { connectDB, closeDB } from '@/lib/db'
import AiConversation from '@/models/AiConversation'
import AiChatMessage from '@/models/AiChatMessage'
import { createConversationForUser } from '@/lib/ai/conversationRetention'
import {
  buildConversationHistoryMessages,
  runCentralLifeFlowAgent,
} from '@/lib/ai/agent-orchestrator'

describe('LifeFlow AI — Continuous Multi-Turn Conversations & Context Isolation', () => {
  let mongod: MongoMemoryServer | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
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
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_ai_continuous_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    vi.stubEnv('NVIDIA_API_KEY', 'nvapi-test-continuous-key')
    vi.stubEnv('NVIDIA_BASE_URL', 'https://api.example.test/v1')
    vi.stubEnv('NVIDIA_MODEL', 'nvidia/test-model')
    await connectDB()
  }

  it('orders history chronologically and preserves recent turns within character budget', () => {
    const desc = [
      { role: 'assistant', content: 'Answer 3' },
      { role: 'user', content: 'Question 3' },
      { role: 'assistant', content: 'Answer 2' },
      { role: 'user', content: 'Question 2' },
      { role: 'assistant', content: 'Answer 1' },
      { role: 'user', content: 'Question 1' },
    ]
    const result = buildConversationHistoryMessages(desc, 16_000)
    expect(result).toEqual([
      { role: 'user', content: 'Question 1' },
      { role: 'assistant', content: 'Answer 1' },
      { role: 'user', content: 'Question 2' },
      { role: 'assistant', content: 'Answer 2' },
      { role: 'user', content: 'Question 3' },
      { role: 'assistant', content: 'Answer 3' },
    ])
  })

  it('passes only the active conversation history across 10+ turns and isolates New Chat / other chats', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()
    const uid = new mongoose.Types.ObjectId(userId)

    const capturedPayloads: Array<Array<{ role: string; content: string }>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          messages: Array<{ role: string; content: string }>
        }
        capturedPayloads.push(parsed.messages)
        const lastUser = parsed.messages[parsed.messages.length - 1]?.content ?? ''
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: `Echo: ${lastUser}` } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }),
    )

    // 1. New Chat (conversationId: null) starts with ZERO prior messages
    const turn1 = await runCentralLifeFlowAgent({
      userId,
      lifeFlowId: 'LF-MULTI',
      question: 'My project codename is Orion.',
      period: 'monthly',
      conversationId: null,
    })
    expect(turn1.mode).toBe('ai_provider')
    expect(capturedPayloads[0].map((m) => m.role)).toEqual(['system', 'user'])

    const convA = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-MULTI',
      title: 'Project Orion',
    })
    const initialExpiresAt = convA.expiresAt.getTime()

    await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: 'LF-MULTI',
        conversationId: convA._id,
        role: 'user',
        content: 'My project codename is Orion.',
        period: 'monthly',
        expiresAt: convA.expiresAt,
      },
      {
        userId: uid,
        lifeFlowId: 'LF-MULTI',
        conversationId: convA._id,
        role: 'assistant',
        content: turn1.answer,
        period: 'monthly',
        mode: 'ai_provider',
        expiresAt: convA.expiresAt,
      },
    ])

    // 2. Create a second separate conversation B to verify strict isolation
    const convB = await createConversationForUser({
      userId,
      lifeFlowId: 'LF-MULTI',
      title: 'Separate Chat B',
    })
    await AiChatMessage.create({
      userId: uid,
      lifeFlowId: 'LF-MULTI',
      conversationId: convB._id,
      role: 'user',
      content: 'Secret unrelated topic Zephyr.',
      period: 'monthly',
      expiresAt: convB.expiresAt,
    })

    // 3. Send 10 consecutive follow-up turns in convA without creating new conversations
    for (let turn = 2; turn <= 11; turn += 1) {
      const q = `Follow-up question #${turn} about Orion`
      const res = await runCentralLifeFlowAgent({
        userId,
        lifeFlowId: 'LF-MULTI',
        question: q,
        period: 'monthly',
        conversationId: String(convA._id),
      })
      expect(res.mode).toBe('ai_provider')

      const sent = capturedPayloads[capturedPayloads.length - 1]
      const contents = sent.map((m) => m.content)
      expect(contents.some((c) => c.includes('My project codename is Orion.'))).toBe(true)
      expect(contents.some((c) => c.includes('Zephyr'))).toBe(false)

      await AiChatMessage.create([
        {
          userId: uid,
          lifeFlowId: 'LF-MULTI',
          conversationId: convA._id,
          role: 'user',
          content: q,
          period: 'monthly',
          expiresAt: convA.expiresAt,
        },
        {
          userId: uid,
          lifeFlowId: 'LF-MULTI',
          conversationId: convA._id,
          role: 'assistant',
          content: res.answer,
          period: 'monthly',
          mode: 'ai_provider',
          expiresAt: convA.expiresAt,
        },
      ])
    }

    // Total conversations must still be exactly 2 (convA and convB)
    expect(await AiConversation.countDocuments({ userId: uid })).toBe(2)
    expect(await AiChatMessage.countDocuments({ conversationId: convA._id })).toBe(22)

    // ConvA expiresAt must remain unchanged
    const reloadedConvA = await AiConversation.findById(convA._id).lean()
    expect(reloadedConvA?.expiresAt.getTime()).toBe(initialExpiresAt)

    // 4. Switching to ConvB sends ONLY ConvB history (never Orion)
    await runCentralLifeFlowAgent({
      userId,
      lifeFlowId: 'LF-MULTI',
      question: 'Continue topic B',
      period: 'monthly',
      conversationId: String(convB._id),
    })
    const convBPayload = capturedPayloads[capturedPayloads.length - 1]
    expect(convBPayload.some((m) => m.content.includes('Zephyr'))).toBe(true)
    expect(convBPayload.some((m) => m.content.includes('Orion'))).toBe(false)

    // 5. Explicit New Chat (conversationId: null) has ZERO prior conversation context
    await runCentralLifeFlowAgent({
      userId,
      lifeFlowId: 'LF-MULTI',
      question: 'Brand new chat question',
      period: 'monthly',
      conversationId: null,
    })
    const newChatPayload = capturedPayloads[capturedPayloads.length - 1]
    expect(newChatPayload.map((m) => m.role)).toEqual(['system', 'user'])
  })

  it('does not leak provider_error into persisted assistant messages', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream error', { status: 500 })),
    )

    const res = await runCentralLifeFlowAgent({
      userId,
      lifeFlowId: 'LF-ERR',
      question: 'Will this fail cleanly?',
      period: 'monthly',
      conversationId: null,
    })
    expect(res.mode).toBe('provider_error')
    expect(await AiChatMessage.countDocuments({ userId })).toBe(0)
  })
})
