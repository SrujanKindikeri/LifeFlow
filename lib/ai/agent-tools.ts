import 'server-only'
import { z } from 'zod'
import { isValidObjectId } from 'mongoose'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import Budget from '@/models/Budget'
import CalendarEvent from '@/models/CalendarEvent'
import CareerItem from '@/models/CareerItem'
import Expense, { type ExpenseCategory } from '@/models/Expense'
import FlashcardDeck from '@/models/FlashcardDeck'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Note from '@/models/Note'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import Task from '@/models/Task'
import VaultDocument from '@/models/VaultDocument'
import { calculateAttendanceSummary } from '@/lib/academic/engine'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile } from '@/lib/academic/placement-server'
import { clearSemesterTimetable, createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import { verifyVaultAiAccess } from '@/lib/vault/ai-permission'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import {
  careerAssistanceSchema,
  flashcardGenerationSchema,
  studyPlanSchema,
  syllabusUnderstandingSchema,
} from '@/lib/ai/ai-schemas'
import { localDateTimeToUtc, resolveEventColor } from '@/lib/calendar/engine'

export interface AgentToolContext {
  userId: string
  lifeFlowId: string
  confirmed?: boolean
}

export interface AgentToolResult {
  ok: boolean
  requiresConfirmation?: boolean
  confirmationSummary?: string
  affectedPreview?: string[]
  data?: Record<string, unknown>
  error?: string
}

const EXPENSE_CATEGORIES = [
  'food',
  'transport',
  'shopping',
  'bills',
  'entertainment',
  'education',
  'health',
  'subscriptions',
  'salary',
  'freelance',
  'investment',
  'gift',
  'other',
] as const

const BUDGET_CATEGORIES = [
  'food',
  'transport',
  'shopping',
  'bills',
  'entertainment',
  'education',
  'health',
  'subscriptions',
  'other',
] as const

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'search_user_records',
      description: 'Search across the authenticated user records (tasks, notes, expenses, budgets, subjects, assignments, exams, timetable, calendar, career, vault documents).',
      parameters: {
        type: 'object',
        properties: {
          module: {
            type: 'string',
            enum: ['all', 'tasks', 'notes', 'expenses', 'budgets', 'academic', 'timetable', 'calendar', 'career'],
          },
          query: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['module'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_task',
      description: 'Create a new task for the authenticated user.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          dueDate: { type: 'string', description: 'YYYY-MM-DD' },
          dueTime: { type: 'string', description: 'HH:MM' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_task',
      description: 'Update an existing task (completion status, title, priority, dueDate) by taskId or title match.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          titleMatch: { type: 'string' },
          title: { type: 'string' },
          completed: { type: 'boolean' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          dueDate: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_task',
      description: 'Delete a specific task or all completed tasks. Requires user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          titleMatch: { type: 'string' },
          deleteAllCompleted: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_note',
      description: 'Create a new personal note.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          pinned: { type: 'boolean' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_note',
      description: 'Update an existing note by noteId or titleMatch.',
      parameters: {
        type: 'object',
        properties: {
          noteId: { type: 'string' },
          titleMatch: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          pinned: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_note',
      description: 'Delete a note by noteId or titleMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          noteId: { type: 'string' },
          titleMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_expense_or_income',
      description: 'Record a new expense or income transaction.',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number' },
          entryType: { type: 'string', enum: ['expense', 'income'] },
          category: { type: 'string', enum: [...EXPENSE_CATEGORIES] },
          description: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
        },
        required: ['amount', 'category'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_budget',
      description: 'Create or update a monthly budget limit for a category. Requires confirmation if overwriting an existing budget.',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...BUDGET_CATEGORIES] },
          amount: { type: 'number' },
          month: { type: 'string', description: 'YYYY-MM' },
        },
        required: ['category', 'amount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_expense',
      description: 'Delete an expense or income record by expenseId or descriptionMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          expenseId: { type: 'string' },
          descriptionMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_calendar_event',
      description: 'Create a reminder or calendar event.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          startTime: { type: 'string', description: 'HH:MM' },
          endTime: { type: 'string', description: 'HH:MM' },
          category: { type: 'string', enum: ['personal', 'meeting', 'appointment', 'deadline', 'work', 'health', 'other'] },
          description: { type: 'string' },
        },
        required: ['title', 'date'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'log_habit',
      description: 'Log completion for a habit by habitId or nameMatch.',
      parameters: {
        type: 'object',
        properties: {
          habitId: { type: 'string' },
          nameMatch: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_attendance',
      description: 'Get deterministic attendance percentages and session counts for all subjects or a specific subjectCode.',
      parameters: {
        type: 'object',
        properties: {
          subjectCode: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_attendance',
      description: 'Record or correct attendance for a subject. Requires confirmation when modifying existing attendance.',
      parameters: {
        type: 'object',
        properties: {
          subjectCode: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          sessionLabel: { type: 'string' },
          status: { type: 'string', enum: ['present', 'absent', 'excused', 'cancelled', 'holiday'] },
          note: { type: 'string' },
        },
        required: ['subjectCode', 'status'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_academic_subject',
      description: 'Add a subject to the active semester.',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          name: { type: 'string' },
          credits: { type: 'number' },
        },
        required: ['code', 'name'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_assignment',
      description: 'Add a new assignment or project.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          dueDate: { type: 'string', description: 'YYYY-MM-DD' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'] },
          description: { type: 'string' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_assignment',
      description: 'Update an assignment status, title, or dueDate.',
      parameters: {
        type: 'object',
        properties: {
          assignmentId: { type: 'string' },
          titleMatch: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'submitted', 'graded'] },
          dueDate: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_assignment',
      description: 'Delete an assignment by assignmentId or titleMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          assignmentId: { type: 'string' },
          titleMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_timetable_slot',
      description: 'Add a timetable class slot and sync to LifeFlow Calendar.',
      parameters: {
        type: 'object',
        properties: {
          dayOfWeek: { type: 'string', description: 'Monday..Sunday' },
          startTime: { type: 'string', description: 'HH:MM' },
          endTime: { type: 'string', description: 'HH:MM' },
          subjectCode: { type: 'string' },
          roomNumber: { type: 'string' },
          classType: { type: 'string', enum: ['L', 'P', 'T'] },
          groupCode: { type: 'string' },
        },
        required: ['dayOfWeek', 'startTime', 'endTime', 'subjectCode'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_timetable',
      description: 'Delete all timetable entries for the active semester (or a single slot). Always requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          deleteAll: { type: 'boolean' },
          subjectCode: { type: 'string' },
          dayOfWeek: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_flashcards',
      description: 'Generate flashcards from a topic or study text and save them into a Smart Flashcards deck.',
      parameters: {
        type: 'object',
        properties: {
          deckTitle: { type: 'string' },
          sourceText: { type: 'string' },
          count: { type: 'number' },
        },
        required: ['deckTitle', 'sourceText'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_study_plan',
      description: 'Create a personalized study plan using the student subjects, timetable, exams, and assignments, and schedule sessions on Calendar.',
      parameters: {
        type: 'object',
        properties: {
          horizon: { type: 'string', enum: ['daily', 'weekly', 'exam_prep'] },
          focusNote: { type: 'string' },
          scheduleToCalendar: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'analyze_syllabus',
      description: 'Retrieve stored syllabus/exam topics (or provided text) and explain units, concepts, and revision steps.',
      parameters: {
        type: 'object',
        properties: {
          subjectCode: { type: 'string' },
          syllabusText: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'analyze_career_profile',
      description: 'Review the student Academic Profile, Career items, and active Placement Opportunities with deterministic eligibility and AI guidance.',
      parameters: {
        type: 'object',
        properties: {
          targetRole: { type: 'string' },
        },
      },
    },
  },
]

export const VAULT_PERMITTED_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'read_permitted_vault_documents',
    description:
      'Read ONLY the specific Document Vault files for which the user has explicitly granted active Vault AI permission.',
    parameters: {
      type: 'object',
      properties: {
        documentIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['documentIds'],
    },
  },
}

const BASE_TOOL_NAMES = new Set(AGENT_TOOL_DEFINITIONS.map((t) => t.function.name))

export function getAgentToolDefinitions(hasActiveVaultPermission: boolean) {
  return hasActiveVaultPermission
    ? [...AGENT_TOOL_DEFINITIONS, VAULT_PERMITTED_TOOL_DEFINITION]
    : AGENT_TOOL_DEFINITIONS
}

export function isAllowedAgentTool(name: string, hasActiveVaultPermission = false): boolean {
  if (name === 'read_permitted_vault_documents') return hasActiveVaultPermission
  return BASE_TOOL_NAMES.has(name)
}

export async function executeAgentTool(
  toolName: string,
  rawArgs: unknown,
  ctx: AgentToolContext & { allowVaultTool?: boolean },
): Promise<AgentToolResult> {
  if (!isAllowedAgentTool(toolName, Boolean(ctx.allowVaultTool || toolName === 'read_permitted_vault_documents'))) {
    return { ok: false, error: `Tool "${toolName}" is not in the allowlist.` }
  }
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>

  try {
    switch (toolName) {
      case 'search_user_records': {
        const mod = String(args.module || 'all')
        const q = String(args.query || '').trim().toLowerCase()
        const limit = Math.min(25, Math.max(1, Number(args.limit) || 10))
        const matchStr = (s?: string | null) => !q || (s ?? '').toLowerCase().includes(q)
        const out: Record<string, unknown> = {}

        if (mod === 'all' || mod === 'tasks') {
          const rows = await Task.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(30).lean()
          out.tasks = rows.filter((r) => matchStr(r.title) || matchStr(r.description)).slice(0, limit).map((r) => ({
            id: String(r._id),
            title: r.title,
            completed: r.completed,
            priority: r.priority,
            dueDate: r.dueDate,
          }))
        }
        if (mod === 'all' || mod === 'notes') {
          const rows = await Note.find({ userId: ctx.userId, archived: false }).sort({ updatedAt: -1 }).limit(30).lean()
          out.notes = rows.filter((r) => matchStr(r.title) || matchStr(r.content)).slice(0, limit).map((r) => ({
            id: String(r._id),
            title: r.title,
            pinned: r.pinned,
            snippet: r.content.slice(0, 120),
          }))
        }
        if (mod === 'all' || mod === 'expenses') {
          const rows = await Expense.find({ userId: ctx.userId }).sort({ date: -1, createdAt: -1 }).limit(30).lean()
          out.expenses = rows.filter((r) => matchStr(r.description) || matchStr(r.category)).slice(0, limit).map((r) => ({
            id: String(r._id),
            amount: r.amount,
            entryType: r.entryType,
            category: r.category,
            description: r.description,
            date: r.date,
          }))
        }
        if (mod === 'all' || mod === 'budgets') {
          const rows = await Budget.find({ userId: ctx.userId }).sort({ month: -1 }).limit(20).lean()
          out.budgets = rows.map((b) => ({
            id: String(b._id),
            category: b.category,
            limit: b.amountMinor / 100,
            month: b.month,
            status: b.status,
          }))
        }
        if (mod === 'all' || mod === 'academic') {
          const [subjects, assignments, exams] = await Promise.all([
            AcademicSubject.find({ userId: ctx.userId }).limit(20).lean(),
            AcademicAssignment.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(20).lean(),
            AcademicExam.find({ userId: ctx.userId }).sort({ date: 1 }).limit(20).lean(),
          ])
          out.subjects = subjects.filter((s) => matchStr(s.code) || matchStr(s.name)).map((s) => ({ id: String(s._id), code: s.code, name: s.name, credits: s.credits }))
          out.assignments = assignments.filter((a) => matchStr(a.title)).map((a) => ({ id: String(a._id), title: a.title, status: a.status, dueDate: a.dueDate }))
          out.exams = exams.filter((e) => matchStr(e.examName)).map((e) => ({ id: String(e._id), examName: e.examName, date: e.date }))
        }
        if (mod === 'all' || mod === 'timetable') {
          const slots = await AcademicTimetableEntry.find({ userId: ctx.userId }).sort({ dayOfWeek: 1, startTime: 1 }).lean()
          out.timetable = slots.filter((s) => matchStr(s.subjectCode) || matchStr(s.dayName)).slice(0, 30).map((s) => ({
            id: String(s._id),
            dayName: s.dayName,
            startTime: s.startTime,
            endTime: s.endTime,
            subjectCode: s.subjectCode,
            roomNumber: s.roomNumber,
            classType: s.classType,
          }))
        }
        if (mod === 'all' || mod === 'calendar') {
          const events = await CalendarEvent.find({ userId: ctx.userId }).sort({ startDate: 1 }).limit(20).lean()
          out.calendarEvents = events.filter((e) => matchStr(e.title)).map((e) => ({
            id: String(e._id),
            title: e.title,
            category: e.category,
            startDate: e.startDate,
            startTime: e.startTime,
          }))
        }
        return { ok: true, data: out }
      }

      case 'read_permitted_vault_documents': {
        const docIds = Array.isArray(args.documentIds)
          ? args.documentIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 5)
          : []
        if (docIds.length === 0) {
          return { ok: false, error: 'VAULT_PERMISSION_REQUIRED: No Vault document IDs specified.' }
        }
        const results: Array<{ id: string; title: string; extension: string; excerpt: string }> = []
        for (const docId of docIds) {
          const check = await verifyVaultAiAccess({ userId: ctx.userId, documentId: docId })
          if (!check.allowed) {
            return {
              ok: false,
              error: `VAULT_PERMISSION_REQUIRED: ${check.reason || 'Explicit permission required for this Vault document.'}`,
            }
          }
          const doc = await VaultDocument.findOne({ _id: docId, userId: ctx.userId, deleted: false })
            .select('+wrappedDek +textPreview title extension mimeType storageKey storageProvider')
            .lean()
          if (!doc) {
            return { ok: false, error: 'Document not found in your Vault.' }
          }
          let excerpt = doc.textPreview || ''
          if (!excerpt && doc.wrappedDek && doc.mimeType?.startsWith('text/')) {
            const dek = unwrapDocumentDek(doc.wrappedDek)
            const enc = await readEncryptedVaultBlob({
              userId: ctx.userId,
              storageKey: doc.storageKey,
              provider: doc.storageProvider,
            })
            excerpt = decryptVaultBuffer(enc, dek).toString('utf8').slice(0, 4000)
          }
          results.push({
            id: String(doc._id),
            title: doc.title,
            extension: doc.extension,
            excerpt: excerpt.slice(0, 4000),
          })
        }
        return { ok: true, data: { permittedDocuments: results } }
      }

      case 'create_task': {
        const schema = z.object({
          title: z.string().min(1).max(200),
          description: z.string().max(1000).optional(),
          priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
          dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          dueTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        })
        const parsed = schema.safeParse(args)
        if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
        const created = await Task.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          ...parsed.data,
          completed: false,
        })
        return { ok: true, data: { id: String(created._id), title: created.title, priority: created.priority, dueDate: created.dueDate } }
      }

      case 'update_task': {
        const taskId = typeof args.taskId === 'string' && isValidObjectId(args.taskId) ? args.taskId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const task = taskId
          ? await Task.findOne({ _id: taskId, userId: ctx.userId })
          : titleMatch
            ? await Task.findOne({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ createdAt: -1 })
            : await Task.findOne({ userId: ctx.userId }).sort({ createdAt: -1 })
        if (!task) return { ok: false, error: 'Matching task not found in your account.' }
        if (typeof args.title === 'string' && args.title.trim()) task.title = args.title.trim().slice(0, 200)
        if (typeof args.completed === 'boolean') task.completed = args.completed
        if (args.priority === 'low' || args.priority === 'medium' || args.priority === 'high') task.priority = args.priority
        if (typeof args.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate)) task.dueDate = args.dueDate
        task.serverRevision = (task.serverRevision ?? 0) + 1
        await task.save()
        return { ok: true, data: { id: String(task._id), title: task.title, completed: task.completed } }
      }

      case 'delete_task': {
        if (args.deleteAllCompleted === true) {
          const completed = await Task.find({ userId: ctx.userId, completed: true }).select('_id title').lean()
          if (completed.length === 0) return { ok: false, error: 'No completed tasks found to delete.' }
          if (!ctx.confirmed) {
            return {
              ok: true,
              requiresConfirmation: true,
              confirmationSummary: `Delete ${completed.length} completed task(s)?`,
              affectedPreview: completed.slice(0, 8).map((t) => t.title),
            }
          }
          const res = await Task.deleteMany({ userId: ctx.userId, completed: true })
          return { ok: true, data: { deletedCount: res.deletedCount } }
        }

        const taskId = typeof args.taskId === 'string' && isValidObjectId(args.taskId) ? args.taskId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const candidates = taskId
          ? await Task.find({ _id: taskId, userId: ctx.userId }).lean()
          : titleMatch
            ? await Task.find({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).limit(5).lean()
            : await Task.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(1).lean()

        if (candidates.length === 0) return { ok: false, error: 'No matching task found in your account.' }
        if (candidates.length > 1 && !taskId) {
          return {
            ok: false,
            error: `Multiple tasks match "${titleMatch}": ${candidates.map((c) => `"${c.title}"`).join(', ')}. Please specify which one.`,
          }
        }
        const target = candidates[0]
        if (!ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Delete task "${target.title}"?`,
            affectedPreview: [`Task: ${target.title}`],
          }
        }
        await Task.deleteOne({ _id: target._id, userId: ctx.userId })
        return { ok: true, data: { deletedId: String(target._id), title: target.title } }
      }

      case 'create_note': {
        const schema = z.object({
          title: z.string().min(1).max(100),
          content: z.string().max(10000).optional().default(''),
          tags: z.array(z.string().max(30)).optional().default([]),
          pinned: z.boolean().optional().default(false),
        })
        const parsed = schema.safeParse(args)
        if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
        const created = await Note.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          ...parsed.data,
        })
        return { ok: true, data: { id: String(created._id), title: created.title } }
      }

      case 'update_note': {
        const noteId = typeof args.noteId === 'string' && isValidObjectId(args.noteId) ? args.noteId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const note = noteId
          ? await Note.findOne({ _id: noteId, userId: ctx.userId })
          : titleMatch
            ? await Note.findOne({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ updatedAt: -1 })
            : await Note.findOne({ userId: ctx.userId }).sort({ updatedAt: -1 })
        if (!note) return { ok: false, error: 'Note not found in your account.' }
        if (typeof args.title === 'string' && args.title.trim()) note.title = args.title.trim().slice(0, 100)
        if (typeof args.content === 'string') note.content = args.content.slice(0, 10000)
        if (typeof args.pinned === 'boolean') note.pinned = args.pinned
        note.serverRevision = (note.serverRevision ?? 0) + 1
        await note.save()
        return { ok: true, data: { id: String(note._id), title: note.title } }
      }

      case 'delete_note': {
        const noteId = typeof args.noteId === 'string' && isValidObjectId(args.noteId) ? args.noteId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const note = noteId
          ? await Note.findOne({ _id: noteId, userId: ctx.userId }).lean()
          : titleMatch
            ? await Note.findOne({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ createdAt: -1 }).lean()
            : await Note.findOne({ userId: ctx.userId }).sort({ createdAt: -1 }).lean()
        if (!note) return { ok: false, error: 'Note not found in your account.' }
        if (!ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Delete note "${note.title}"?`,
            affectedPreview: [`Note: ${note.title}`],
          }
        }
        await Note.deleteOne({ _id: note._id, userId: ctx.userId })
        return { ok: true, data: { deletedId: String(note._id), title: note.title } }
      }

      case 'create_expense_or_income': {
        const schema = z.object({
          amount: z.number().positive(),
          entryType: z.enum(['expense', 'income']).optional().default('expense'),
          category: z.enum(EXPENSE_CATEGORIES),
          description: z.string().max(300).optional().default(''),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        })
        const parsed = schema.safeParse(args)
        if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
        const date = parsed.data.date || new Date().toISOString().slice(0, 10)
        const created = await Expense.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          amount: parsed.data.amount,
          entryType: parsed.data.entryType,
          category: parsed.data.category as ExpenseCategory,
          description: parsed.data.description,
          date,
        })
        return { ok: true, data: { id: String(created._id), amount: created.amount, entryType: created.entryType, category: created.category, date: created.date } }
      }

      case 'update_budget': {
        const schema = z.object({
          category: z.enum(BUDGET_CATEGORIES),
          amount: z.number().positive(),
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        })
        const parsed = schema.safeParse(args)
        if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
        const month = parsed.data.month || new Date().toISOString().slice(0, 7)
        const existing = await Budget.findOne({ userId: ctx.userId, category: parsed.data.category, month }).lean()
        if (existing && !ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Update ${parsed.data.category} budget for ${month} from ${existing.amountMinor / 100} to ${parsed.data.amount}?`,
            affectedPreview: [`Budget: ${parsed.data.category} (${month})`],
          }
        }
        const updated = await Budget.findOneAndUpdate(
          { userId: ctx.userId, category: parsed.data.category, month },
          {
            $set: {
              lifeFlowId: ctx.lifeFlowId,
              amountMinor: Math.round(parsed.data.amount * 100),
              status: 'active',
            },
          },
          { upsert: true, returnDocument: 'after' },
        )
        return { ok: true, data: { id: String(updated._id), category: updated.category, limit: updated.amountMinor / 100, month: updated.month } }
      }

      case 'delete_expense': {
        const expenseId = typeof args.expenseId === 'string' && isValidObjectId(args.expenseId) ? args.expenseId : null
        const descMatch = typeof args.descriptionMatch === 'string' ? args.descriptionMatch.trim() : ''
        const exp = expenseId
          ? await Expense.findOne({ _id: expenseId, userId: ctx.userId }).lean()
          : descMatch
            ? await Expense.findOne({ userId: ctx.userId, description: { $regex: descMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ createdAt: -1 }).lean()
            : await Expense.findOne({ userId: ctx.userId }).sort({ createdAt: -1 }).lean()
        if (!exp) return { ok: false, error: 'Financial record not found in your account.' }
        if (!ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Delete ${exp.entryType || 'expense'} of ${exp.amount} (${exp.category}${exp.description ? ` — ${exp.description}` : ''})?`,
            affectedPreview: [`${exp.date}: ${exp.amount} (${exp.category})`],
          }
        }
        await Expense.deleteOne({ _id: exp._id, userId: ctx.userId })
        return { ok: true, data: { deletedId: String(exp._id), amount: exp.amount } }
      }

      case 'create_calendar_event': {
        const schema = z.object({
          title: z.string().min(1).max(200),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          startTime: z.string().regex(/^\d{2}:\d{2}$/).optional().default('09:00'),
          endTime: z.string().regex(/^\d{2}:\d{2}$/).optional().default('10:00'),
          category: z.enum(['personal', 'meeting', 'appointment', 'deadline', 'work', 'health', 'other']).optional().default('personal'),
          description: z.string().max(1000).optional().default(''),
        })
        const parsed = schema.safeParse(args)
        if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
        const tz = 'Asia/Kolkata'
        const created = await CalendarEvent.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          title: parsed.data.title,
          description: parsed.data.description,
          category: parsed.data.category,
          color: resolveEventColor(parsed.data.category),
          startAt: localDateTimeToUtc(parsed.data.date, parsed.data.startTime, tz),
          endAt: localDateTimeToUtc(parsed.data.date, parsed.data.endTime, tz),
          startDate: parsed.data.date,
          endDate: parsed.data.date,
          startTime: parsed.data.startTime,
          endTime: parsed.data.endTime,
          allDay: false,
          timezone: tz,
          recurrence: { frequency: 'none', interval: 1, daysOfWeek: [] },
          excludedDates: [],
          reminderMinutesBefore: [30],
          remindersSent: [],
        })
        return { ok: true, data: { id: String(created._id), title: created.title, date: created.startDate, startTime: created.startTime } }
      }

      case 'log_habit': {
        const habitId = typeof args.habitId === 'string' && isValidObjectId(args.habitId) ? args.habitId : null
        const nameMatch = typeof args.nameMatch === 'string' ? args.nameMatch.trim() : ''
        const habit = habitId
          ? await Habit.findOne({ _id: habitId, userId: ctx.userId }).lean()
          : nameMatch
            ? await Habit.findOne({ userId: ctx.userId, name: { $regex: nameMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).lean()
            : await Habit.findOne({ userId: ctx.userId }).lean()
        if (!habit) return { ok: false, error: 'Habit not found in your account.' }
        const date = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
          ? args.date
          : new Date().toISOString().slice(0, 10)
        await HabitLog.findOneAndUpdate(
          { userId: ctx.userId, habitId: habit._id, date },
          { $set: { lifeFlowId: ctx.lifeFlowId, completed: true } },
          { upsert: true, returnDocument: 'after' },
        )
        return { ok: true, data: { habit: habit.name, date, completed: true } }
      }

      case 'get_attendance': {
        const codeFilter = typeof args.subjectCode === 'string' ? args.subjectCode.trim().toUpperCase() : ''
        const subjects = await AcademicSubject.find({
          userId: ctx.userId,
          ...(codeFilter ? { code: codeFilter } : {}),
        }).lean()
        const records = await AttendanceSession.find({ userId: ctx.userId }).lean()
        const normalized = records.map((r) => ({
          subjectId: String(r.subjectId),
          date: r.date,
          sessionLabel: r.sessionLabel,
          status: r.status,
        }))
        const summaries = subjects.map((s) => ({
          code: s.code,
          name: s.name,
          ...calculateAttendanceSummary(String(s._id), normalized),
        }))
        return { ok: true, data: { summaries } }
      }

      case 'update_attendance': {
        const code = String(args.subjectCode ?? '').trim().toUpperCase()
        const status = String(args.status ?? '') as 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday'
        if (!code || !['present', 'absent', 'excused', 'cancelled', 'holiday'].includes(status)) {
          return { ok: false, error: 'Valid subjectCode and status are required.' }
        }
        const subject = await AcademicSubject.findOne({ userId: ctx.userId, code }).lean()
        if (!subject) return { ok: false, error: `Subject ${code} not found in your Academic Manager.` }
        const date = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)
          ? args.date
          : new Date().toISOString().slice(0, 10)
        const sessionLabel = typeof args.sessionLabel === 'string' && args.sessionLabel.trim()
          ? args.sessionLabel.trim()
          : 'Session 1'
        const existing = await AttendanceSession.findOne({
          userId: ctx.userId,
          subjectId: subject._id,
          date,
          sessionLabel,
        })
        if (existing && !ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Change ${code} (${date} ${sessionLabel}) attendance from "${existing.status}" to "${status}"?`,
            affectedPreview: [`${code} · ${date} · ${sessionLabel}: ${existing.status} -> ${status}`],
          }
        }
        if (existing) {
          const prev = existing.status
          existing.status = status
          existing.auditHistory.push({ previousStatus: prev, newStatus: status, note: 'Updated via LifeFlow AI Agent', changedAt: new Date() })
          await existing.save()
          return { ok: true, data: { subjectCode: code, date, sessionLabel, status } }
        }
        await AttendanceSession.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          subjectId: subject._id,
          semesterId: subject.semesterId,
          date,
          sessionLabel,
          source: 'manual',
          status,
          auditHistory: [{ newStatus: status, note: 'Recorded via LifeFlow AI Agent', changedAt: new Date() }],
        })
        return { ok: true, data: { subjectCode: code, date, sessionLabel, status } }
      }

      case 'create_academic_subject': {
        const code = String(args.code ?? '').trim().toUpperCase()
        const name = String(args.name ?? '').trim()
        if (!code || !name) return { ok: false, error: 'Subject code and name are required.' }
        const activeSem = await AcademicSemester.findOne({ userId: ctx.userId, isActive: true }).lean()
        if (!activeSem) return { ok: false, error: 'No active semester found. Create a semester first.' }
        const existing = await AcademicSubject.findOne({ userId: ctx.userId, semesterId: activeSem._id, code }).lean()
        if (existing) return { ok: false, error: `Subject ${code} already exists in ${activeSem.name}.` }
        const created = await AcademicSubject.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          semesterId: activeSem._id,
          code,
          name,
          credits: Number(args.credits) || 3,
          subjectType: 'core',
          status: 'active',
        })
        return { ok: true, data: { id: String(created._id), code: created.code, name: created.name } }
      }

      case 'create_assignment': {
        const title = String(args.title ?? '').trim()
        if (!title) return { ok: false, error: 'Assignment title is required.' }
        const activeSem = await AcademicSemester.findOne({ userId: ctx.userId, isActive: true }).lean()
        if (!activeSem) return { ok: false, error: 'No active semester found.' }
        const created = await AcademicAssignment.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          semesterId: activeSem._id,
          title: title.slice(0, 180),
          dueDate: typeof args.dueDate === 'string' ? args.dueDate : undefined,
          priority: args.priority === 'low' || args.priority === 'high' ? args.priority : 'medium',
          description: typeof args.description === 'string' ? args.description : undefined,
          kind: 'assignment',
          status: 'pending',
        })
        return { ok: true, data: { id: String(created._id), title: created.title, dueDate: created.dueDate } }
      }

      case 'update_assignment': {
        const id = typeof args.assignmentId === 'string' && isValidObjectId(args.assignmentId) ? args.assignmentId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const doc = id
          ? await AcademicAssignment.findOne({ _id: id, userId: ctx.userId })
          : titleMatch
            ? await AcademicAssignment.findOne({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ createdAt: -1 })
            : await AcademicAssignment.findOne({ userId: ctx.userId }).sort({ createdAt: -1 })
        if (!doc) return { ok: false, error: 'Assignment not found in your account.' }
        if (
          args.status === 'pending' ||
          args.status === 'in_progress' ||
          args.status === 'submitted' ||
          args.status === 'evaluated' ||
          args.status === 'overdue'
        ) {
          doc.status = args.status
        }
        if (typeof args.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate)) doc.dueDate = args.dueDate
        await doc.save()
        return { ok: true, data: { id: String(doc._id), title: doc.title, status: doc.status, dueDate: doc.dueDate } }
      }

      case 'delete_assignment': {
        const id = typeof args.assignmentId === 'string' && isValidObjectId(args.assignmentId) ? args.assignmentId : null
        const titleMatch = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
        const doc = id
          ? await AcademicAssignment.findOne({ _id: id, userId: ctx.userId }).lean()
          : titleMatch
            ? await AcademicAssignment.findOne({ userId: ctx.userId, title: { $regex: titleMatch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }).sort({ createdAt: -1 }).lean()
            : await AcademicAssignment.findOne({ userId: ctx.userId }).sort({ createdAt: -1 }).lean()
        if (!doc) return { ok: false, error: 'Assignment not found in your account.' }
        if (!ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Delete assignment "${doc.title}"?`,
            affectedPreview: [`Assignment: ${doc.title}`],
          }
        }
        await AcademicAssignment.deleteOne({ _id: doc._id, userId: ctx.userId })
        return { ok: true, data: { deletedId: String(doc._id), title: doc.title } }
      }

      case 'update_timetable_slot': {
        const activeSem = await AcademicSemester.findOne({ userId: ctx.userId, isActive: true }).lean()
        const res = await createTimetableEntryWithCalendar({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          semesterId: activeSem ? String(activeSem._id) : null,
          dayOfWeek: String(args.dayOfWeek ?? ''),
          startTime: String(args.startTime ?? ''),
          endTime: String(args.endTime ?? ''),
          subjectCode: String(args.subjectCode ?? ''),
          roomNumber: typeof args.roomNumber === 'string' ? args.roomNumber : undefined,
          classType: typeof args.classType === 'string' ? args.classType : 'L',
          groupCode: typeof args.groupCode === 'string' ? args.groupCode : undefined,
        })
        if (res.skippedDuplicate) return { ok: false, error: 'This timetable slot already exists.' }
        return { ok: true, data: { id: String(res.entry?._id), dayName: res.entry?.dayName, subjectCode: res.entry?.subjectCode } }
      }

      case 'delete_timetable': {
        const activeSem = await AcademicSemester.findOne({ userId: ctx.userId, isActive: true }).lean()
        const entries = await AcademicTimetableEntry.find({
          userId: ctx.userId,
          ...(activeSem ? { semesterId: activeSem._id } : {}),
        }).lean()
        if (entries.length === 0) return { ok: false, error: 'No timetable entries found to delete.' }
        if (!ctx.confirmed) {
          return {
            ok: true,
            requiresConfirmation: true,
            confirmationSummary: `Delete all ${entries.length} timetable entries${activeSem ? ` for ${activeSem.name}` : ''} and their linked Calendar class events?`,
            affectedPreview: entries.slice(0, 6).map((e) => `${e.dayName} ${e.startTime}-${e.endTime}: ${e.subjectCode}`),
          }
        }
        const deletedCount = await clearSemesterTimetable({
          userId: ctx.userId,
          semesterId: activeSem ? String(activeSem._id) : null,
        })
        return { ok: true, data: { deletedCount } }
      }

      case 'generate_flashcards': {
        const deckTitle = String(args.deckTitle ?? 'Study Deck').trim().slice(0, 140)
        const sourceText = String(args.sourceText ?? '').trim().slice(0, 8000)
        const count = Math.min(20, Math.max(3, Number(args.count) || 8))
        if (sourceText.length < 10) return { ok: false, error: 'Provide source text or topic details to generate flashcards.' }

        const llmRes = await runCentralAiCompletion({
          userId: ctx.userId,
          operation: 'flashcard_generation',
          systemPrompt: 'Generate concise, high-utility university flashcards strictly from the provided text. Return valid JSON matching the schema.',
          userPrompt: `Deck: ${deckTitle}\nTarget card count: ${count}\nContent:\n"""\n${sourceText}\n"""`,
          schema: flashcardGenerationSchema,
          temperature: 0.25,
          maxTokens: 2000,
        })
        const cards = (llmRes.structured as z.infer<typeof flashcardGenerationSchema>).cards
        const todayYmd = new Date().toISOString().slice(0, 10)
        const deck = await FlashcardDeck.create({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          title: deckTitle,
          description: 'Generated via LifeFlow AI Agent',
          cards: cards.map((c, idx) => ({
            id: `card_${Date.now()}_${idx}`,
            front: c.front,
            back: c.back,
            topic: c.topic,
            aiGenerated: true,
            repetitions: 0,
            intervalDays: 1,
            easeFactor: 2.5,
            nextReviewDate: todayYmd,
            totalReviews: 0,
            correctReviews: 0,
          })),
        })
        return { ok: true, data: { deckId: String(deck._id), deckTitle: deck.title, cardsCreated: cards.length } }
      }

      case 'create_study_plan': {
        const horizon = args.horizon === 'daily' || args.horizon === 'exam_prep' ? args.horizon : 'weekly'
        const [subjects, exams, assignments, timetable] = await Promise.all([
          AcademicSubject.find({ userId: ctx.userId }).select('code name').lean(),
          AcademicExam.find({ userId: ctx.userId }).select('examName date startTime').lean(),
          AcademicAssignment.find({ userId: ctx.userId, status: { $ne: 'evaluated' } }).select('title dueDate priority').lean(),
          AcademicTimetableEntry.find({ userId: ctx.userId }).select('dayName startTime endTime subjectCode').lean(),
        ])
        const llmRes = await runCentralAiCompletion({
          userId: ctx.userId,
          operation: 'study_planning',
          systemPrompt: 'Create a realistic, non-overlapping study plan based ONLY on the student subjects, timetable, exams, and assignments. Return valid JSON.',
          userPrompt: `Horizon: ${horizon}\nFocus: ${String(args.focusNote ?? '')}\nToday: ${new Date().toISOString().slice(0, 10)}\nSubjects: ${JSON.stringify(subjects)}\nExams: ${JSON.stringify(exams)}\nAssignments: ${JSON.stringify(assignments)}\nTimetable: ${JSON.stringify(timetable)}`,
          schema: studyPlanSchema,
          temperature: 0.25,
          maxTokens: 2000,
        })
        const plan = llmRes.structured as z.infer<typeof studyPlanSchema>
        let scheduledCount = 0
        if (args.scheduleToCalendar !== false) {
          for (const s of plan.sessions.slice(0, 10)) {
            const startAt = localDateTimeToUtc(s.date, s.startTime, 'Asia/Kolkata')
            const endAt = new Date(startAt.getTime() + s.durationMinutes * 60_000)
            await CalendarEvent.create({
              userId: ctx.userId,
              lifeFlowId: ctx.lifeFlowId,
              title: `Study: ${s.title}`.slice(0, 190),
              description: s.priorityReason,
              category: 'personal',
              color: resolveEventColor('personal'),
              startAt,
              endAt,
              startDate: s.date,
              endDate: s.date,
              startTime: s.startTime,
              endTime: `${String(endAt.getUTCHours()).padStart(2, '0')}:${String(endAt.getUTCMinutes()).padStart(2, '0')}`,
              allDay: false,
              timezone: 'Asia/Kolkata',
              recurrence: { frequency: 'none', interval: 1, daysOfWeek: [] },
              excludedDates: [],
              reminderMinutesBefore: [15],
              remindersSent: [],
            })
            scheduledCount++
          }
        }
        return { ok: true, data: { rationale: plan.rationale, sessions: plan.sessions, scheduledToCalendar: scheduledCount } }
      }

      case 'analyze_syllabus': {
        const code = typeof args.subjectCode === 'string' ? args.subjectCode.trim().toUpperCase() : ''
        const exams = await AcademicExam.find({ userId: ctx.userId }).select('examName syllabusTopics').lean()
        const storedText = exams.map((e) => `${e.examName}: ${(e.syllabusTopics ?? []).map((t) => t.title).join(', ')}`).join('\n')
        const textToAnalyze = String(args.syllabusText ?? '').trim() || storedText
        if (!textToAnalyze) return { ok: false, error: 'No syllabus topics found in Exam Prep or provided text.' }
        const llmRes = await runCentralAiCompletion({
          userId: ctx.userId,
          operation: 'syllabus_understanding',
          systemPrompt: 'Explain the syllabus units, key concepts, and revision plan clearly without inventing topics. Return valid JSON.',
          userPrompt: `Subject: ${code || 'Course'}\nSyllabus:\n"""\n${textToAnalyze.slice(0, 8000)}\n"""`,
          schema: syllabusUnderstandingSchema,
          temperature: 0.2,
          maxTokens: 2000,
        })
        return { ok: true, data: llmRes.structured as Record<string, unknown> }
      }

      case 'analyze_career_profile': {
        const [profile, careerItems, eligibilityProfile, opps] = await Promise.all([
          AcademicProfile.findOne({ userId: ctx.userId }).select('degree department branch specialization expectedGraduationYear universityName').lean(),
          CareerItem.find({ userId: ctx.userId }).select('kind title category proficiency status').lean(),
          buildStudentEligibilityProfile(ctx.userId),
          PlacementOpportunity.find({ status: 'published' }).limit(10).lean(),
        ])
        const oppMatches = opps.map((o) => ({
          company: o.companyName,
          title: o.title,
          eligibility: evaluatePlacementEligibility(eligibilityProfile, o).status,
        }))
        const llmRes = await runCentralAiCompletion({
          userId: ctx.userId,
          operation: 'career_assistance',
          systemPrompt: 'Provide honest career guidance based ONLY on the student profile, career items, and placement matches. Never fabricate credentials. Return valid JSON.',
          userPrompt: `Target Role: ${String(args.targetRole ?? 'Software / Engineering Role')}\nProfile: ${JSON.stringify(profile ?? {})}\nCareer Items: ${JSON.stringify(careerItems)}\nActive Placement Matches: ${JSON.stringify(oppMatches)}`,
          schema: careerAssistanceSchema,
          temperature: 0.25,
          maxTokens: 1800,
        })
        return { ok: true, data: { guidance: llmRes.structured, placementMatches: oppMatches } }
      }

      default:
        return { ok: false, error: 'Unsupported tool.' }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Tool execution failed.' }
  }
}
