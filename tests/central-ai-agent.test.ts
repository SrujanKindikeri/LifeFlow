import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { executeAgentTool, isAllowedAgentTool } from '@/lib/ai/agent-tools'
import { confirmPendingAgentAction } from '@/lib/ai/agent-orchestrator'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AiPendingAction from '@/models/AiPendingAction'
import Budget from '@/models/Budget'
import CalendarEvent from '@/models/CalendarEvent'
import Expense from '@/models/Expense'
import FlashcardDeck from '@/models/FlashcardDeck'
import Note from '@/models/Note'
import Task from '@/models/Task'

let mongod: MongoMemoryServer

describe('LifeFlow — Central Personal AI Agent (CRUD, Security, Confirmation & Centralization)', () => {
  const userA = new mongoose.Types.ObjectId().toString()
  const userB = new mongoose.Types.ObjectId().toString()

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
    process.env.NVIDIA_API_KEY = 'nvapi-test-key'
    process.env.NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1'
    process.env.NVIDIA_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'

    await Promise.all([
      Task.deleteMany({}),
      Note.deleteMany({}),
      Expense.deleteMany({}),
      Budget.deleteMany({}),
      CalendarEvent.deleteMany({}),
      AcademicSemester.deleteMany({}),
      AcademicSubject.deleteMany({}),
      AcademicAssignment.deleteMany({}),
      AcademicTimetableEntry.deleteMany({}),
      AcademicProfile.deleteMany({}),
      FlashcardDeck.deleteMany({}),
      AiPendingAction.deleteMany({}),
    ])
  })

  it('removes separate AI Study / AI Career / Batch Import Docs modals from AcademicClient', () => {
    const academicClientSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/academic/AcademicClient.tsx'),
      'utf8',
    )
    expect(academicClientSrc).not.toContain('AcademicAiToolsModal')
    expect(academicClientSrc).not.toContain('DocumentIntelligencePanel')
    expect(academicClientSrc).toContain('lifeflow:open-assistant')
  })

  it('enforces tool allowlist and cross-account isolation on every CRUD operation', async () => {
    expect(isAllowedAgentTool('drop_database')).toBe(false)
    expect(isAllowedAgentTool('create_task')).toBe(true)

    const disallowed = await executeAgentTool('drop_database', {}, { userId: userA, lifeFlowId: 'LF-A' })
    expect(disallowed.ok).toBe(false)

    // User A creates a task and a note
    const tRes = await executeAgentTool(
      'create_task',
      { title: 'Submit OS Lab Report', priority: 'high' },
      { userId: userA, lifeFlowId: 'LF-A' },
    )
    expect(tRes.ok).toBe(true)
    const taskId = String(tRes.data?.id)

    // User B tries to update or delete User A's task -> MUST fail
    const crossUpdate = await executeAgentTool(
      'update_task',
      { taskId, completed: true },
      { userId: userB, lifeFlowId: 'LF-B' },
    )
    expect(crossUpdate.ok).toBe(false)

    const crossDelete = await executeAgentTool(
      'delete_task',
      { taskId },
      { userId: userB, lifeFlowId: 'LF-B', confirmed: true },
    )
    expect(crossDelete.ok).toBe(false)

    // User A's task remains intact
    const intact = await Task.findById(taskId).lean()
    expect(intact?.completed).toBe(false)
  })

  it('requires confirmation for destructive/high-impact actions and executes only after user approval', async () => {
    await executeAgentTool('create_task', { title: 'Clean Desk' }, { userId: userA, lifeFlowId: 'LF-A' })
    await executeAgentTool('update_task', { titleMatch: 'Clean Desk', completed: true }, { userId: userA, lifeFlowId: 'LF-A' })

    // Bulk delete completed tasks without confirmation -> returns requiresConfirmation=true
    const preview = await executeAgentTool(
      'delete_task',
      { deleteAllCompleted: true },
      { userId: userA, lifeFlowId: 'LF-A', confirmed: false },
    )
    expect(preview.ok).toBe(true)
    expect(preview.requiresConfirmation).toBe(true)
    expect(await Task.countDocuments({ userId: userA })).toBe(1)

    // Store pending action and verify User B cannot confirm User A's pending action
    const pending = await AiPendingAction.create({
      userId: userA,
      lifeFlowId: 'LF-A',
      toolName: 'delete_task',
      args: { deleteAllCompleted: true },
      summary: preview.confirmationSummary!,
      affectedPreview: preview.affectedPreview ?? [],
      status: 'pending',
      expiresAt: new Date(Date.now() + 600_000),
    })

    const crossConfirm = await confirmPendingAgentAction({
      userId: userB,
      lifeFlowId: 'LF-B',
      pendingActionId: String(pending._id),
      decision: 'confirm',
    })
    expect(crossConfirm.ok).toBe(false)

    // User A confirms -> executes deletion & prevents idempotent replay from failing
    const confirmed = await confirmPendingAgentAction({
      userId: userA,
      lifeFlowId: 'LF-A',
      pendingActionId: String(pending._id),
      decision: 'confirm',
      idempotencyKey: 'idem_1',
    })
    expect(confirmed.ok).toBe(true)
    expect(await Task.countDocuments({ userId: userA })).toBe(0)
  })

  it('handles ambiguous deletions safely without deleting anything', async () => {
    await executeAgentTool('create_task', { title: 'Math Homework 1' }, { userId: userA, lifeFlowId: 'LF-A' })
    await executeAgentTool('create_task', { title: 'Math Homework 2' }, { userId: userA, lifeFlowId: 'LF-A' })

    const res = await executeAgentTool(
      'delete_task',
      { titleMatch: 'Math Homework' },
      { userId: userA, lifeFlowId: 'LF-A', confirmed: true },
    )
    expect(res.ok).toBe(false)
    expect(res.error).toContain('Multiple tasks match')
    expect(await Task.countDocuments({ userId: userA })).toBe(2)
  })

  it('executes financial, academic, flashcard generation, study planning, and career tools', async () => {
    await AcademicSemester.create({
      userId: userA,
      lifeFlowId: 'LF-A',
      academicYear: '2026-27',
      name: 'Autumn 2026',
      isActive: true,
    })

    // Financial create + budget confirmation
    const exp = await executeAgentTool(
      'create_expense_or_income',
      { amount: 450, entryType: 'expense', category: 'food', description: 'Lunch' },
      { userId: userA, lifeFlowId: 'LF-A' },
    )
    expect(exp.ok).toBe(true)

    const bud = await executeAgentTool(
      'update_budget',
      { category: 'food', amount: 5000, month: '2026-12' },
      { userId: userA, lifeFlowId: 'LF-A' },
    )
    expect(bud.ok).toBe(true)

    // Academic subject + assignment + timetable
    expect((await executeAgentTool('create_academic_subject', { code: 'CSE316', name: 'Operating Systems', credits: 4 }, { userId: userA, lifeFlowId: 'LF-A' })).ok).toBe(true)
    expect((await executeAgentTool('create_assignment', { title: 'CPU Scheduling Sim', dueDate: '2026-12-20' }, { userId: userA, lifeFlowId: 'LF-A' })).ok).toBe(true)
    expect((await executeAgentTool('update_timetable_slot', { dayOfWeek: 'Monday', startTime: '09:00', endTime: '09:50', subjectCode: 'CSE316', roomNumber: '34-601', classType: 'L' }, { userId: userA, lifeFlowId: 'LF-A' })).ok).toBe(true)

    // Mock Nemotron for flashcards & study plan
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                cards: [
                  { front: 'What is a mutex?', back: 'A mutual exclusion lock.', cardType: 'definition', difficulty: 'easy', topic: 'Concurrency' },
                  { front: 'What is thrashing?', back: 'Excessive paging activity.', cardType: 'concept', difficulty: 'medium', topic: 'Memory' },
                  { front: 'What is Round Robin?', back: 'Time-sliced CPU scheduling.', cardType: 'qa', difficulty: 'easy', topic: 'Scheduling' },
                ],
              }),
            },
          }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                horizon: 'weekly',
                rationale: 'Focus on CSE316 CPU Scheduling Sim before deadline.',
                sessions: [
                  { title: 'CSE316 Revision', subjectCode: 'CSE316', date: '2026-12-08', startTime: '18:00', durationMinutes: 60, priorityReason: 'Upcoming assignment' },
                ],
              }),
            },
          }],
        }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const fc = await executeAgentTool(
      'generate_flashcards',
      { deckTitle: 'OS Unit 2', sourceText: 'Mutexes, CPU scheduling, and virtual memory paging concepts.' },
      { userId: userA, lifeFlowId: 'LF-A' },
    )
    expect(fc.ok).toBe(true)
    expect(fc.data?.cardsCreated).toBe(3)
    const savedDeck = await FlashcardDeck.findOne({ userId: userA }).lean()
    expect(savedDeck?.cards).toHaveLength(3)

    const sp = await executeAgentTool(
      'create_study_plan',
      { horizon: 'weekly', scheduleToCalendar: true },
      { userId: userA, lifeFlowId: 'LF-A' },
    )
    expect(sp.ok).toBe(true)
    expect(sp.data?.scheduledToCalendar).toBe(1)
  })
})
