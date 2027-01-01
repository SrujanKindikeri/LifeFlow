import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AiConversation from '@/models/AiConversation'
import AiChatMessage from '@/models/AiChatMessage'
import * as orchestratorMod from '@/lib/ai/agent-orchestrator'
import * as contextMod from '@/lib/ai/context'
import * as providerMod from '@/lib/ai/provider'

let currentAuthUser: {
  userId: string
  lifeFlowId: string
  email: string
  name: string
} | null = null

vi.mock('@/lib/session', () => ({
  requireAuth: vi.fn(async () => {
    if (!currentAuthUser) throw new Error('Unauthorized')
    return currentAuthUser
  }),
}))

vi.mock('@/models/SecurityEvent', () => ({
  recordSecurityEvent: vi.fn(async () => undefined),
}))

import {
  GET as assistantGet,
  POST as assistantPost,
  PATCH as assistantPatch,
} from '@/app/api/ai-assistant/route'

let mongod: MongoMemoryServer

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  vi.restoreAllMocks()
  currentAuthUser = {
    userId: new mongoose.Types.ObjectId().toString(),
    lifeFlowId: 'LF-AIEDIT01',
    email: 'aiedit@example.com',
    name: 'AI Edit User',
  }

  vi.spyOn(contextMod, 'buildPersonalAiContext').mockResolvedValue({
    periodLabel: 'This Month',
  } as unknown as Awaited<ReturnType<typeof contextMod.buildPersonalAiContext>>)
  vi.spyOn(providerMod, 'getAiProviderStatus').mockReturnValue({
    configured: true,
    provider: 'openai',
    model: 'gpt-4o-mini',
    message: 'Configured',
  } as unknown as ReturnType<typeof providerMod.getAiProviderStatus>)

  await Promise.all([
    AiConversation.deleteMany({}),
    AiChatMessage.deleteMany({}),
  ])
})

describe('LifeFlow AI Message Editing & Response Regeneration', () => {
  it('edits the latest user message, replaces the old AI response, and persists in MongoDB', async () => {
    const uid = new mongoose.Types.ObjectId(currentAuthUser!.userId)
    const conv = await AiConversation.create({
      userId: uid,
      lifeFlowId: currentAuthUser!.lifeFlowId,
      title: 'Budget Question',
    })

    const t1 = new Date('2027-01-01T10:00:00Z')
    const t2 = new Date('2027-01-01T10:00:05Z')
    const [u1, a1] = await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'user',
        content: 'What is 2 + 2?',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: t1,
      },
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'assistant',
        content: '2 + 2 equals 4.',
        period: 'monthly',
        mode: 'ai_provider',
        expiresAt: conv.expiresAt,
        createdAt: t2,
      },
    ])

    const agentSpy = vi
      .spyOn(orchestratorMod, 'runCentralLifeFlowAgent')
      .mockResolvedValue({
        answer: '3 + 5 equals 8.',
        mode: 'ai_provider',
        providerConfigured: true,
        configurationMessage: '',
        executedTools: [],
      })

    // Step 1: PATCH edits user message & removes old AI response
    const patchRes = await assistantPatch(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: String(u1._id),
          content: 'What is 3 + 5?',
          regenerate: false,
        }),
      }),
    )
    expect(patchRes.status).toBe(200)
    const patchJson = await patchRes.json()
    expect(patchJson.messages).toHaveLength(1)
    expect(patchJson.messages[0].content).toBe('What is 3 + 5?')
    expect(patchJson.messages[0].editedAt).toBeTruthy()
    expect(await AiChatMessage.findById(a1._id)).toBeNull()

    // Step 2: POST with stream: true & regenerate: true streams fresh response
    const postRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'What is 3 + 5?',
          period: 'monthly',
          conversationId: String(conv._id),
          regenerate: true,
          stream: true,
        }),
      }),
    )
    expect(postRes.status).toBe(200)
    expect(postRes.headers.get('content-type')).toContain('text/event-stream')
    const sseText = await postRes.text()
    expect(sseText).toContain('"type":"delta"')
    expect(sseText).toContain('"type":"done"')
    expect(sseText).toContain('3 + 5 equals 8.')

    expect(agentSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        question: 'What is 3 + 5?',
        conversationId: String(conv._id),
        regenerate: true,
      }),
    )

    // Step 3: Refreshing conversation (GET) retains updated message + new AI response
    const getRes = await assistantGet(
      new NextRequest(`http://localhost/api/ai-assistant?conversationId=${String(conv._id)}`),
    )
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.messages).toHaveLength(2)
    expect(getJson.messages[0].content).toBe('What is 3 + 5?')
    expect(getJson.messages[1].content).toBe('3 + 5 equals 8.')
  })

  it('invalidates subsequent branch messages when editing an older message and preserves unrelated conversations', async () => {
    const uid = new mongoose.Types.ObjectId(currentAuthUser!.userId)
    const conv = await AiConversation.create({
      userId: uid,
      lifeFlowId: currentAuthUser!.lifeFlowId,
      title: 'Branching Chat',
    })
    const otherConv = await AiConversation.create({
      userId: uid,
      lifeFlowId: currentAuthUser!.lifeFlowId,
      title: 'Unrelated Chat',
    })

    const [u1, a1, u2, a2] = await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'user',
        content: 'First prompt',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:00Z'),
      },
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'assistant',
        content: 'First answer',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:05Z'),
      },
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'user',
        content: 'Old follow-up',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:10Z'),
      },
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'assistant',
        content: 'Old follow-up answer',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:15Z'),
      },
    ])

    await AiChatMessage.create({
      userId: uid,
      lifeFlowId: currentAuthUser!.lifeFlowId,
      conversationId: otherConv._id,
      role: 'user',
      content: 'Keep this untouched',
      period: 'monthly',
      expiresAt: otherConv.expiresAt,
    })

    // Edit u1 (older message) -> a1, u2, a2 MUST all be removed
    const patchRes = await assistantPatch(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: String(u1._id),
          content: 'Updated first prompt',
          regenerate: false,
        }),
      }),
    )
    expect(patchRes.status).toBe(200)
    const patchJson = await patchRes.json()
    expect(patchJson.messages).toHaveLength(1)
    expect(patchJson.messages[0].content).toBe('Updated first prompt')

    expect(await AiChatMessage.findById(a1._id)).toBeNull()
    expect(await AiChatMessage.findById(u2._id)).toBeNull()
    expect(await AiChatMessage.findById(a2._id)).toBeNull()

    // Unrelated conversation is preserved
    const otherMsgs = await AiChatMessage.find({ conversationId: otherConv._id }).lean()
    expect(otherMsgs).toHaveLength(1)
    expect(otherMsgs[0].content).toBe('Keep this untouched')
  })

  it('preserves edited message on failed regeneration and allows safe retry', async () => {
    const uid = new mongoose.Types.ObjectId(currentAuthUser!.userId)
    const conv = await AiConversation.create({
      userId: uid,
      lifeFlowId: currentAuthUser!.lifeFlowId,
      title: 'Retry Chat',
    })
    const [u1] = await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'user',
        content: 'Original question',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:00Z'),
      },
      {
        userId: uid,
        lifeFlowId: currentAuthUser!.lifeFlowId,
        conversationId: conv._id,
        role: 'assistant',
        content: 'Original answer',
        period: 'monthly',
        expiresAt: conv.expiresAt,
        createdAt: new Date('2027-01-01T10:00:05Z'),
      },
    ])

    // Edit u1
    await assistantPatch(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: String(u1._id),
          content: 'Edited question for retry',
          regenerate: false,
        }),
      }),
    )

    // 1st regeneration fails (provider_error -> 502)
    vi.spyOn(orchestratorMod, 'runCentralLifeFlowAgent').mockResolvedValueOnce({
      answer: '',
      mode: 'provider_error',
      providerConfigured: true,
      providerError: 'Upstream timeout',
      configurationMessage: '',
      executedTools: [],
    })

    const failRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Edited question for retry',
          period: 'monthly',
          conversationId: String(conv._id),
          regenerate: true,
        }),
      }),
    )
    expect(failRes.status).toBe(502)

    // Edited message is still preserved in MongoDB
    const persisted = await AiChatMessage.findById(u1._id).lean()
    expect(persisted?.content).toBe('Edited question for retry')

    // Retry succeeds
    vi.spyOn(orchestratorMod, 'runCentralLifeFlowAgent').mockResolvedValueOnce({
      answer: 'Recovered fresh answer',
      mode: 'ai_provider',
      providerConfigured: true,
      configurationMessage: '',
      executedTools: [],
    })

    const retryRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'Edited question for retry',
          period: 'monthly',
          conversationId: String(conv._id),
          regenerate: true,
        }),
      }),
    )
    expect(retryRes.status).toBe(200)
    const retryJson = await retryRes.json()
    expect(retryJson.messages).toHaveLength(2)
    expect(retryJson.messages[1].content).toBe('Recovered fresh answer')
  })

  it('blocks editing other users messages and assistant messages', async () => {
    const otherUid = new mongoose.Types.ObjectId()
    const [otherUserMsg, ownAssistantMsg] = await AiChatMessage.create([
      {
        userId: otherUid,
        lifeFlowId: 'LF-OTHER01',
        role: 'user',
        content: 'Other user msg',
        period: 'monthly',
      },
      {
        userId: new mongoose.Types.ObjectId(currentAuthUser!.userId),
        lifeFlowId: currentAuthUser!.lifeFlowId,
        role: 'assistant',
        content: 'Assistant reply',
        period: 'monthly',
      },
    ])

    const res403 = await assistantPatch(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: String(otherUserMsg._id), content: 'Hacked' }),
      }),
    )
    expect(res403.status).toBe(403)

    const res400 = await assistantPatch(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: String(ownAssistantMsg._id), content: 'Edited reply' }),
      }),
    )
    expect(res400.status).toBe(400)
  })
})
