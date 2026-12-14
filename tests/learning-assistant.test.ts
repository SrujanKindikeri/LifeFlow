import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/auth/rate-limit', () => ({
  checkAiAssistantLimit: vi.fn().mockReturnValue({ allowed: true }),
}))

let currentAuth: { userId: string; lifeFlowId: string; email: string } | null = null
vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuth) throw new Error('Unauthorized')
      return currentAuth
    }),
  }
})

let mockAiCallIndex = 0
vi.mock('@/lib/ai/ai-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/ai-client')>('@/lib/ai/ai-client')
  return {
    ...actual,
    runCentralAiCompletion: vi.fn(async (params: { schema?: unknown }) => {
      mockAiCallIndex += 1
      if (params.schema) {
        if (mockAiCallIndex % 2 === 1) {
          return {
            requestId: 'req-q',
            provider: 'nvidia',
            model: 'mock-nemotron',
            text: '{}',
            structured: {
              introNote: 'Let us test your understanding.',
              question: 'What is the base case in a recursive function?',
              topicTag: 'Recursion Base Case',
              difficulty: 'beginner',
              expectedKeyPoints: 'Stopping condition preventing infinite recursion.',
            },
          }
        }
        return {
          requestId: 'req-eval',
          provider: 'nvidia',
          model: 'mock-nemotron',
          text: '{}',
          structured: {
            isCorrect: false,
            feedback: 'Not quite — a base case is the stopping condition.',
            explanation: 'Without a base case, recursion continues until stack overflow.',
            nextQuestion: {
              question: 'Give an example of a base case for factorial(n).',
              topicTag: 'Recursion Base Case',
              difficulty: 'beginner',
              expectedKeyPoints: 'n <= 1 returns 1',
            },
          },
        }
      }
      // Return a 420-word response to test 300-word capping without mid-sentence cutoff
      const sentence = 'Dynamic programming breaks complex problems into overlapping subproblems and caches results. '
      return {
        requestId: 'req-text',
        provider: 'nvidia',
        model: 'mock-nemotron',
        text: sentence.repeat(35).trim(),
      }
    }),
  }
})

import User from '@/models/User'
import LearningSession from '@/models/LearningSession'
import Note from '@/models/Note'
import Task from '@/models/Task'
import Habit from '@/models/Habit'
import StudySession from '@/models/StudySession'
import Notification from '@/models/Notification'
import {
  LEARNING_MODES,
  WORD_LIMIT_OPTIONS,
  applyWordLimitPolicy,
  buildLearningSystemPrompt,
  getLearningMode,
} from '@/lib/ai/learning'
import { GET as getLearning, POST as postLearning, DELETE as deleteLearning } from '@/app/api/ai-assistant/learning/route'
import { POST as integratePost } from '@/app/api/ai-assistant/learning/integrate/route'

describe('LifeFlow AI – Personal Learning & Study Assistant', () => {
  let mongod: MongoMemoryServer

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  }, 60000)

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    mockAiCallIndex = 0
    await Promise.all([
      User.deleteMany({}),
      LearningSession.deleteMany({}),
      Note.deleteMany({}),
      Task.deleteMany({}),
      Habit.deleteMany({}),
      StudySession.deleteMany({}),
      Notification.deleteMany({}),
    ])
    const user = await User.create({
      name: 'Study User',
      email: 'study@example.com',
      passwordHash: 'hash',
      publicId: 'LF-STDY1234',
      emailVerified: true,
      accountStatus: 'active',
    })
    currentAuth = {
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      email: user.email,
    }
  })

  it('defines all 10 learning modes and all 5 word limit options', () => {
    expect(LEARNING_MODES).toHaveLength(10)
    expect(WORD_LIMIT_OPTIONS).toEqual([300, 500, 1000, 2000, 'unlimited'])
    const prompt = buildLearningSystemPrompt({
      mode: getLearningMode('exam_prep'),
      wordLimit: 1000,
      hasUploadedMaterial: true,
      sourceLabel: 'syllabus.pdf',
      weakTopics: ['Graph Traversal'],
    })
    expect(prompt).toContain('From Your Uploaded Material')
    expect(prompt).toContain('Graph Traversal')
  })

  it('enforces word limits without cutting off mid-sentence and leaves short answers untouched', () => {
    const shortRes = applyWordLimitPolicy('Recursion calls itself until reaching a base case.', 300)
    expect(shortRes.truncated).toBe(false)
    expect(shortRes.wordCount).toBe(8)

    const longSentence = 'Every tree traversal visits nodes systematically using recursion or a stack. '
    const longRes = applyWordLimitPolicy(longSentence.repeat(40), 300)
    expect(longRes.truncated).toBe(true)
    expect(longRes.wordCount).toBeLessThanOrEqual(305)
    expect(longRes.text).toContain('Ask me to **Continue**')
    // Must end sentence cleanly before separator
    const beforeDivider = longRes.text.split('\n\n---')[0].trim()
    expect(beforeDivider.endsWith('.')).toBe(true)
  })

  it('supports uploaded study material, word-limit updates, saved sessions, and one-question quizzes', async () => {
    // Update word limit preference to 300
    const prefRes = await postLearning(
      new NextRequest('http://localhost/api/ai-assistant/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_settings', wordLimit: 300 }),
      }),
    )
    expect(prefRes.status).toBe(200)

    // Upload TXT study notes and generate Study Notes (capped at 300 words)
    const form = new FormData()
    form.append('action', 'start')
    form.append('mode', 'study_notes')
    form.append('topic', 'Dynamic Programming')
    form.append('file', new File(['Memoization stores results of overlapping subproblems.'], 'dp.txt', { type: 'text/plain' }))

    const startRes = await postLearning(
      new NextRequest('http://localhost/api/ai-assistant/learning', {
        method: 'POST',
        body: form,
      }),
    )
    expect(startRes.status).toBe(200)
    const startJson = await startRes.json()
    expect(startJson.session.hasUploadedMaterial).toBe(true)
    expect(startJson.session.sourceLabel).toBe('dp.txt')
    expect(startJson.session.messages[1].truncated).toBe(true)

    // Start interactive Weak Areas quiz (1 question at a time)
    mockAiCallIndex = 0
    const quizStartRes = await postLearning(
      new NextRequest('http://localhost/api/ai-assistant/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start',
          mode: 'find_weak_areas',
          topic: 'Recursion',
        }),
      }),
    )
    expect(quizStartRes.status).toBe(200)
    const quizStartJson = await quizStartRes.json()
    expect(quizStartJson.session.quizState.activeQuestion?.question).toContain('base case')

    // Answer quiz question -> evaluates & records weak topic
    const evalRes = await postLearning(
      new NextRequest('http://localhost/api/ai-assistant/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'answer_quiz',
          sessionId: quizStartJson.session._id,
          answer: 'It is the first line of code',
        }),
      }),
    )
    expect(evalRes.status).toBe(200)
    const evalJson = await evalRes.json()
    expect(evalJson.evaluation.isCorrect).toBe(false)
    expect(evalJson.session.quizState.weakTopics[0].topic).toBe('Recursion Base Case')

    // Verify GET overview & session deletion
    const overviewRes = await getLearning(new NextRequest('http://localhost/api/ai-assistant/learning'))
    expect(overviewRes.status).toBe(200)
    const overviewJson = await overviewRes.json()
    expect(overviewJson.wordLimitPreference).toBe(300)
    expect(overviewJson.progress.totalSessions).toBe(2)
    expect(overviewJson.progress.weakTopics[0].topic).toBe('Recursion Base Case')

    const delRes = await deleteLearning(
      new NextRequest(`http://localhost/api/ai-assistant/learning?sessionId=${startJson.session._id}`, {
        method: 'DELETE',
      }),
    )
    expect(delRes.status).toBe(200)
  })

  it('requires explicit confirmation before integrating with Notes, Tasks, Habits, Planner, and Notifications', async () => {
    const unconfirmed = await integratePost(
      new NextRequest('http://localhost/api/ai-assistant/learning/integrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_task', title: 'Revise Recursion', confirmed: false }),
      }),
    )
    expect(unconfirmed.status).toBe(400)
    expect(await Task.countDocuments({})).toBe(0)

    for (const payload of [
      { action: 'save_note', confirmed: true, title: 'DP Notes', content: 'Memoization summary' },
      { action: 'create_task', confirmed: true, title: 'Solve 5 DP problems' },
      { action: 'create_habit', confirmed: true, title: 'Daily 30m Revision' },
      { action: 'schedule_revision', confirmed: true, title: 'DP Revision', topic: 'DP', dueDate: '2026-12-20' },
      { action: 'create_reminder', confirmed: true, title: 'Study Reminder', content: 'Review weak topics' },
    ]) {
      const res = await integratePost(
        new NextRequest('http://localhost/api/ai-assistant/learning/integrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
      )
      expect(res.status).toBe(200)
    }

    expect(await Note.countDocuments({})).toBe(1)
    expect(await Task.countDocuments({})).toBe(1)
    expect(await Habit.countDocuments({})).toBe(1)
    expect(await StudySession.countDocuments({})).toBe(1)
    expect(await Notification.countDocuments({})).toBe(1)
  })
})
