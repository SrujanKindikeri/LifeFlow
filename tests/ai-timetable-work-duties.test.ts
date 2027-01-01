import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
import AiConversation from '@/models/AiConversation'
import AiChatMessage from '@/models/AiChatMessage'
import AiPendingAction from '@/models/AiPendingAction'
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

import { POST as assistantPost } from '@/app/api/ai-assistant/route'
import { GET as workUpcomingGet } from '@/app/api/work/upcoming/route'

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
  await Promise.all([
    User.deleteMany({}),
    WorkUpcomingDuty.deleteMany({}),
    AiConversation.deleteMany({}),
    AiChatMessage.deleteMany({}),
    AiPendingAction.deleteMany({}),
  ])

  const user = await User.create({
    publicId: 'LF-TT00001',
    name: 'Timetable User',
    email: 'timetable@example.com',
    passwordHash: 'hash',
    accountStatus: 'active',
    emailVerified: true,
    timezone: 'Asia/Kolkata',
  })

  currentAuthUser = {
    userId: String(user._id),
    lifeFlowId: user.publicId,
    email: user.email,
    name: user.name,
  }

  vi.spyOn(contextMod, 'buildPersonalAiContext').mockResolvedValue({
    periodLabel: 'This Month',
    dataTransparency: {
      grantedAiFeatures: ['notes', 'tasks', 'expenses', 'academic'],
      sources: [],
    },
  } as unknown as Awaited<ReturnType<typeof contextMod.buildPersonalAiContext>>)
  vi.spyOn(providerMod, 'getAiProviderStatus').mockReturnValue({
    configured: true,
    provider: 'openai',
    model: 'gpt-4o-mini',
    message: 'Configured',
  } as unknown as ReturnType<typeof providerMod.getAiProviderStatus>)
})

describe('LifeFlow AI Timetable -> Work & Earnings Upcoming Duties', () => {
  it('parses the example markdown table, saves the Upcoming Duty in MongoDB, exposes it in /api/work/upcoming, and prevents duplicates', async () => {
    const exampleTable = [
      '| Date | Day | Time | Room |',
      '|---|---|---|---|',
      '| 02 Jan | Saturday | 2–4 PM | 8-307 |',
    ].join('\n')

    const aiRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: exampleTable, period: 'monthly' }),
      }),
    )
    expect(aiRes.status).toBe(200)
    const aiJson = await aiRes.json()
    expect(aiJson.workUpcomingUpdated).toBe(true)
    expect(aiJson.answer).toContain('Proctor Duty')
    expect(aiJson.answer).toContain('02 January 2027')
    expect(aiJson.answer).toContain('Saturday')
    expect(aiJson.answer).toContain('2:00 PM – 4:00 PM')
    expect(aiJson.answer).toContain('8-307')

    // Verify actual DB document & /api/work/upcoming refresh (no room in title, no duplicated description)
    const dutiesInDb = await WorkUpcomingDuty.find({ userId: currentAuthUser!.userId }).lean()
    expect(dutiesInDb).toHaveLength(1)
    expect(dutiesInDb[0].title).toBe('Proctor Duty')
    expect(dutiesInDb[0].scheduledDate).toBe('2027-01-02')
    expect(dutiesInDb[0].startTime).toBe('14:00')
    expect(dutiesInDb[0].endTime).toBe('16:00')
    expect(dutiesInDb[0].location).toBe('8-307')
    expect(dutiesInDb[0].description).toBe('')

    const workRes = await workUpcomingGet(
      new NextRequest('http://localhost/api/work/upcoming'),
    )
    expect(workRes.status).toBe(200)
    const workJson = await workRes.json()
    expect(workJson.upcomingDuties).toHaveLength(1)
    expect(workJson.upcomingDuties[0].title).toBe('Proctor Duty')
    expect(workJson.upcomingDuties[0].scheduledDate).toBe('2027-01-02')
    expect(workJson.upcomingDuties[0].location).toBe('8-307')
    expect(workJson.upcomingDuties[0].description).toBe('')

    // Duplicate submission must NOT create a second duty
    const dupRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: exampleTable, period: 'monthly' }),
      }),
    )
    expect(dupRes.status).toBe(200)
    const dupJson = await dupRes.json()
    expect(dupJson.workUpcomingUpdated).toBe(false)
    expect(dupJson.answer).toContain('already scheduled')
    expect(await WorkUpcomingDuty.countDocuments({ userId: currentAuthUser!.userId })).toBe(1)
  })

  it('asks for confirmation before saving multiple timetable rows and saves all upon confirmation', async () => {
    const multiTable = [
      '| Date | Day | Time | Room | Duty |',
      '|---|---|---|---|---|',
      '| 02 Jan | Saturday | 2–4 PM | 8-307 | Lab Duty |',
      '| 03 Jan | Sunday | 10:00 AM - 12:00 PM | 9-101 | Exam Hall |',
    ].join('\n')

    const aiRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: multiTable, period: 'monthly' }),
      }),
    )
    expect(aiRes.status).toBe(200)
    const aiJson = await aiRes.json()
    expect(aiJson.pendingAction).toBeTruthy()
    expect(aiJson.pendingAction.toolName).toBe('save_upcoming_duties_batch')
    // Not saved yet before confirmation
    expect(await WorkUpcomingDuty.countDocuments({ userId: currentAuthUser!.userId })).toBe(0)

    const confirmRes = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmPendingActionId: aiJson.pendingAction.id,
          decision: 'confirm',
          conversationId: aiJson.conversationId,
        }),
      }),
    )
    expect(confirmRes.status).toBe(200)
    const confirmJson = await confirmRes.json()
    expect(confirmJson.workUpcomingUpdated).toBe(true)

    const duties = await WorkUpcomingDuty.find({ userId: currentAuthUser!.userId })
      .sort({ scheduledDate: 1 })
      .lean()
    expect(duties).toHaveLength(2)
    expect(duties[0].scheduledDate).toBe('2027-01-02')
    expect(duties[0].title).toBe('Lab Duty')
    expect(duties[0].location).toBe('8-307')
    expect(duties[1].scheduledDate).toBe('2027-01-03')
    expect(duties[1].startTime).toBe('10:00')
    expect(duties[1].endTime).toBe('12:00')
    expect(duties[1].location).toBe('9-101')
  })

  it('asks for clarification when date or time is missing or ambiguous without guessing', async () => {
    const missingTime = [
      '| Date | Day | Room |',
      '|---|---|---|',
      '| 02 Jan | Saturday | 8-307 |',
    ].join('\n')

    const res1 = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: missingTime, period: 'monthly' }),
      }),
    )
    expect(res1.status).toBe(200)
    const json1 = await res1.json()
    expect(json1.answer.toLowerCase()).toContain('time')
    expect(await WorkUpcomingDuty.countDocuments({ userId: currentAuthUser!.userId })).toBe(0)

    const ambiguousDate = [
      '| Day | Time | Room |',
      '|---|---|---|',
      '| Saturday | 2–4 PM | 8-307 |',
    ].join('\n')

    const res2 = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: ambiguousDate, period: 'monthly' }),
      }),
    )
    expect(res2.status).toBe(200)
    const json2 = await res2.json()
    expect(json2.answer.toLowerCase()).toContain('date')
    expect(await WorkUpcomingDuty.countDocuments({ userId: currentAuthUser!.userId })).toBe(0)
  })

  it('preserves normal AI chat for unrelated questions', async () => {
    const agentSpy = vi
      .spyOn(orchestratorMod, 'runCentralLifeFlowAgent')
      .mockResolvedValueOnce({
        answer: 'Here is a summary of your recent notes.',
        mode: 'ai_provider',
        providerConfigured: true,
        configurationMessage: '',
        executedTools: [],
      })

    const res = await assistantPost(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Summarize my recent notes.', period: 'monthly' }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(agentSpy).toHaveBeenCalledTimes(1)
    expect(json.answer).toBe('Here is a summary of your recent notes.')
  })
})
