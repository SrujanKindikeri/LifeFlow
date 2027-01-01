import 'server-only'
import { z } from 'zod'
import { isValidObjectId } from 'mongoose'
import {
  saveUpcomingDutiesForUser,
  type ParsedTimetableDuty,
} from '@/lib/work/timetable-duty-parser'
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
import Expense from '@/models/Expense'
import FlashcardDeck from '@/models/FlashcardDeck'
import GroupBill from '@/models/GroupBill'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import MoneyRecord from '@/models/MoneyRecord'
import Note from '@/models/Note'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import SavingsGoal from '@/models/SavingsGoal'
import Subscription from '@/models/Subscription'
import Task from '@/models/Task'
import VaultAiPermission, { VAULT_AI_OPERATIONS, type VaultAiOperation } from '@/models/VaultAiPermission'
import VaultDocument from '@/models/VaultDocument'
import { paiseToRupees } from '@/lib/moneyCalculator'
import { MONEY_TOOL_DEFINITIONS, executeMoneyAgentTool } from '@/lib/ai/money-tools'
import { calculateAttendanceSummary } from '@/lib/academic/engine'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile } from '@/lib/academic/placement-server'
import { clearSemesterTimetable, createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import { normalizeVaultAiOperation, verifyVaultAiAccess } from '@/lib/vault/ai-permission'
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
import { FEATURE_MAP, type LifeFlowFeatureKey } from '@/lib/features/catalog'
import { checkFeatureAiAccess, getGrantedAiFeatureSet, isFeatureEnabledForUser } from '@/lib/features/server'
import type { FeatureAiOperation } from '@/models/FeatureAiPermission'

export interface AgentToolContext {
  userId: string
  lifeFlowId: string
  confirmed?: boolean
}

export interface VaultPermissionRequestInfo {
  documents: Array<{ id: string; title: string; extension: string }>
  operation: VaultAiOperation
  purpose: string
  scope: 'request' | 'conversation'
}

export interface FeaturePermissionRequestInfo {
  featureKey: LifeFlowFeatureKey
  featureLabel: string
  operation: FeatureAiOperation
  purpose: string
  dataDescription: string
}

export interface AgentToolResult {
  ok: boolean
  requiresConfirmation?: boolean
  confirmationSummary?: string
  affectedPreview?: string[]
  requiresVaultPermission?: boolean
  vaultPermissionRequest?: VaultPermissionRequestInfo
  requiresFeaturePermission?: boolean
  featurePermissionRequest?: FeaturePermissionRequestInfo
  data?: Record<string, unknown>
  error?: string
}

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
            enum: ['all', 'tasks', 'notes', 'expenses', 'budgets', 'subscriptions', 'savings', 'money_records', 'group_bills', 'academic', 'timetable', 'calendar', 'career'],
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
  ...MONEY_TOOL_DEFINITIONS,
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
  {
    type: 'function' as const,
    function: {
      name: 'request_vault_access',
      description:
        'Check whether the user already granted permission for a Document Vault operation, or ask the user for explicit Allow/Deny permission before accessing any Vault document content.',
      parameters: {
        type: 'object',
        properties: {
          documentQuery: { type: 'string', description: 'Document title or keyword mentioned by the user' },
          documentIds: { type: 'array', items: { type: 'string' } },
          operation: { type: 'string', enum: VAULT_AI_OPERATIONS },
          purpose: { type: 'string', description: 'Clear explanation of why access is needed' },
          scope: { type: 'string', enum: ['request', 'conversation'] },
        },
        required: ['operation', 'purpose'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_upcoming_duty',
      description: 'Create an Upcoming Duty in Work & Earnings (preventing duplicates).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          scheduledDate: { type: 'string', description: 'YYYY-MM-DD' },
          startTime: { type: 'string', description: 'HH:mm' },
          endTime: { type: 'string', description: 'HH:mm' },
          location: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['title', 'scheduledDate', 'startTime'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'save_upcoming_duties_batch',
      description: 'Save a confirmed list of Upcoming Duties into Work & Earnings (preventing duplicates).',
      parameters: {
        type: 'object',
        properties: {
          duties: {
            type: 'array',
            items: { type: 'object' },
          },
        },
        required: ['duties'],
      },
    },
  },
]

export const VAULT_PERMITTED_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'read_permitted_vault_documents',
    description:
      'Read ONLY the specific Document Vault files for which the user has explicitly granted active Vault AI permission for the requested operation.',
    parameters: {
      type: 'object',
      properties: {
        documentIds: { type: 'array', items: { type: 'string' } },
        operation: { type: 'string', enum: VAULT_AI_OPERATIONS },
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

function resolveToolFeatureRequirement(
  toolName: string,
  args: Record<string, unknown>,
): { featureKey: LifeFlowFeatureKey; operation: FeatureAiOperation; purpose: string } | null {
  if (toolName === 'request_vault_access' || toolName === 'read_permitted_vault_documents') {
    // Vault enforces per-document VaultAiPermission; only feature-enable check runs here
    return null
  }
  if (toolName === 'search_user_records') {
    const mod = String(args.module || 'all')
    if (mod === 'all') return null
    const map: Record<string, LifeFlowFeatureKey> = {
      tasks: 'tasks',
      notes: 'notes',
      expenses: 'expenses',
      budgets: 'budgets',
      subscriptions: 'subscriptions',
      savings: 'savings',
      money_records: 'money_records',
      group_bills: 'money_records',
      academic: 'academic',
      timetable: 'academic',
      career: 'academic',
      calendar: 'calendar',
    }
    const fk = map[mod]
    return fk ? { featureKey: fk, operation: 'search', purpose: `Search your ${FEATURE_MAP.get(fk)?.label ?? mod} records` } : null
  }
  if (toolName.includes('task')) return { featureKey: 'tasks', operation: 'modify', purpose: 'Manage your tasks' }
  if (toolName.includes('note')) return { featureKey: 'notes', operation: 'modify', purpose: 'Manage your notes' }
  if (toolName.includes('habit')) return { featureKey: 'habits', operation: 'modify', purpose: 'Track your habits' }
  if (toolName.includes('calendar')) return { featureKey: 'calendar', operation: 'modify', purpose: 'Manage your calendar events' }
  if (toolName.includes('academic') || toolName.includes('timetable') || toolName.includes('attendance') || toolName.includes('flashcard') || toolName.includes('assignment') || toolName.includes('exam')) {
    return { featureKey: 'academic', operation: 'modify', purpose: 'Access or update your academic records' }
  }
  if (toolName.includes('budget')) return { featureKey: 'budgets', operation: toolName.startsWith('get_') || toolName.startsWith('list_') ? 'read' : 'modify', purpose: 'Access your budgets' }
  if (toolName.includes('subscription')) return { featureKey: 'subscriptions', operation: toolName.startsWith('get_') || toolName.startsWith('list_') ? 'read' : 'modify', purpose: 'Access your subscriptions' }
  if (toolName.includes('saving')) return { featureKey: 'savings', operation: toolName.startsWith('get_') || toolName.startsWith('list_') ? 'read' : 'modify', purpose: 'Access your savings goals' }
  if (toolName.includes('money') || toolName.includes('group_bill')) return { featureKey: 'money_records', operation: toolName.startsWith('get_') || toolName.startsWith('list_') ? 'read' : 'modify', purpose: 'Access your Money Tracker records' }
  if (toolName.includes('expense') || toolName.includes('income') || toolName.includes('financial')) {
    return { featureKey: 'expenses', operation: toolName.startsWith('get_') || toolName.startsWith('list_') ? 'read' : 'modify', purpose: 'Access your income and expenses' }
  }
  return null
}

export async function executeAgentTool(
  toolName: string,
  rawArgs: unknown,
  ctx: AgentToolContext & { allowVaultTool?: boolean },
): Promise<AgentToolResult> {
  if (!isAllowedAgentTool(toolName, Boolean(ctx.allowVaultTool))) {
    return { ok: false, error: `Tool "${toolName}" is not in the allowlist.` }
  }
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>

  if (toolName === 'request_vault_access' || toolName === 'read_permitted_vault_documents') {
    const vaultEnabled = await isFeatureEnabledForUser(ctx.userId, 'vault')
    if (!vaultEnabled) {
      return {
        ok: false,
        error: 'Document Vault is disabled in your Profile → My Features settings.',
      }
    }
  }

  const featureReq = resolveToolFeatureRequirement(toolName, args)
  if (featureReq) {
    const access = await checkFeatureAiAccess({
      userId: ctx.userId,
      lifeFlowId: ctx.lifeFlowId,
      featureKey: featureReq.featureKey,
      operation: featureReq.operation,
      purpose: featureReq.purpose,
    })
    if (!access.allowed) {
      const meta = FEATURE_MAP.get(featureReq.featureKey)
      if (access.reason === 'feature_disabled') {
        return {
          ok: false,
          error: `${meta?.label ?? featureReq.featureKey} is disabled in your Profile → My Features settings.`,
        }
      }
      return {
        ok: false,
        requiresFeaturePermission: true,
        featurePermissionRequest: {
          featureKey: featureReq.featureKey,
          featureLabel: meta?.label ?? featureReq.featureKey,
          operation: featureReq.operation,
          purpose: featureReq.purpose,
          dataDescription: meta?.aiDataDescription ?? 'records in this feature',
        },
        error: `AI access to ${meta?.label ?? featureReq.featureKey} is not granted.`,
      }
    }
  }

  try {
    const moneyRes = await executeMoneyAgentTool(toolName, args, ctx)
    if (moneyRes) return moneyRes

    switch (toolName) {
      case 'search_user_records': {
        const mod = String(args.module || 'all')
        const q = String(args.query || '').trim().toLowerCase()
        const limit = Math.min(25, Math.max(1, Number(args.limit) || 10))
        const matchStr = (s?: string | null) => !q || (s ?? '').toLowerCase().includes(q)
        const out: Record<string, unknown> = {}
        const grantedSet = mod === 'all' ? await getGrantedAiFeatureSet(ctx.userId) : null
        const canSearch = (k: LifeFlowFeatureKey) => (grantedSet ? grantedSet.has(k) : true)

        if ((mod === 'all' || mod === 'tasks') && canSearch('tasks')) {
          const rows = await Task.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(30).lean()
          out.tasks = rows.filter((r) => matchStr(r.title) || matchStr(r.description)).slice(0, limit).map((r) => ({
            id: String(r._id),
            title: r.title,
            completed: r.completed,
            priority: r.priority,
            dueDate: r.dueDate,
          }))
        }
        if ((mod === 'all' || mod === 'notes') && canSearch('notes')) {
          const rows = await Note.find({ userId: ctx.userId, archived: false }).sort({ updatedAt: -1 }).limit(30).lean()
          out.notes = rows.filter((r) => matchStr(r.title) || matchStr(r.content)).slice(0, limit).map((r) => ({
            id: String(r._id),
            title: r.title,
            pinned: r.pinned,
            snippet: r.content.slice(0, 120),
          }))
        }
        if ((mod === 'all' || mod === 'expenses') && canSearch('expenses')) {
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
        if ((mod === 'all' || mod === 'budgets') && canSearch('budgets')) {
          const rows = await Budget.find({ userId: ctx.userId }).sort({ month: -1 }).limit(20).lean()
          out.budgets = rows.map((b) => ({
            id: String(b._id),
            category: b.category,
            limit: b.amountMinor / 100,
            currency: b.currency,
            month: b.month,
            status: b.status,
          }))
        }
        if ((mod === 'all' || mod === 'subscriptions') && canSearch('subscriptions')) {
          const rows = await Subscription.find({ userId: ctx.userId }).sort({ nextBillingDate: 1 }).limit(25).lean()
          out.subscriptions = rows.filter((s) => matchStr(s.serviceName) || matchStr(s.category)).slice(0, limit).map((s) => ({
            id: String(s._id),
            serviceName: s.serviceName,
            amount: paiseToRupees(s.amountMinor),
            currency: s.currency,
            billingCycle: s.billingCycle,
            nextBillingDate: s.nextBillingDate,
            status: s.status,
          }))
        }
        if ((mod === 'all' || mod === 'savings') && canSearch('savings')) {
          const rows = await SavingsGoal.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(20).lean()
          out.savingsGoals = rows.filter((g) => matchStr(g.title)).slice(0, limit).map((g) => ({
            id: String(g._id),
            title: g.title,
            targetAmount: paiseToRupees(g.targetAmountMinor),
            currency: g.currency,
            targetDate: g.targetDate,
          }))
        }
        if ((mod === 'all' || mod === 'money_records') && canSearch('money_records')) {
          const rows = await MoneyRecord.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(20).lean()
          out.moneyRecords = rows.filter((r) => matchStr(r.person?.name) || matchStr(r.reason)).slice(0, limit).map((r) => ({
            id: String(r._id),
            personName: r.person?.name,
            direction: r.direction,
            originalAmount: paiseToRupees(r.originalAmountMinor),
            currency: r.currency,
            status: r.status,
            reason: r.reason,
          }))
        }
        if ((mod === 'all' || mod === 'group_bills') && canSearch('money_records')) {
          const rows = await GroupBill.find({ userId: ctx.userId }).sort({ date: -1 }).limit(20).lean()
          out.groupBills = rows.filter((b) => matchStr(b.name)).slice(0, limit).map((b) => ({
            id: String(b._id),
            name: b.name,
            total: b.total,
            currency: b.currency,
            date: b.date,
          }))
        }
        if ((mod === 'all' || mod === 'academic') && canSearch('academic')) {
          const [subjects, assignments, exams] = await Promise.all([
            AcademicSubject.find({ userId: ctx.userId }).limit(20).lean(),
            AcademicAssignment.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(20).lean(),
            AcademicExam.find({ userId: ctx.userId }).sort({ date: 1 }).limit(20).lean(),
          ])
          out.subjects = subjects.filter((s) => matchStr(s.code) || matchStr(s.name)).map((s) => ({ id: String(s._id), code: s.code, name: s.name, credits: s.credits }))
          out.assignments = assignments.filter((a) => matchStr(a.title)).map((a) => ({ id: String(a._id), title: a.title, status: a.status, dueDate: a.dueDate }))
          out.exams = exams.filter((e) => matchStr(e.examName)).map((e) => ({ id: String(e._id), examName: e.examName, date: e.date }))
        }
        if ((mod === 'all' || mod === 'timetable') && canSearch('academic')) {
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
        if ((mod === 'all' || mod === 'calendar') && canSearch('calendar')) {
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

      case 'request_vault_access': {
        const op = normalizeVaultAiOperation(args.operation)
        const purpose =
          (typeof args.purpose === 'string' && args.purpose.trim())
            ? args.purpose.trim().slice(0, 240)
            : `Perform ${op} on selected Document Vault file(s)`
        const scope: 'request' | 'conversation' = args.scope === 'conversation' ? 'conversation' : 'request'
        const rawIds = Array.isArray(args.documentIds)
          ? args.documentIds.map((id) => String(id).trim()).filter((id) => isValidObjectId(id)).slice(0, 10)
          : []
        const q = typeof args.documentQuery === 'string' ? args.documentQuery.trim().toLowerCase() : ''

        const ownedDocs = rawIds.length > 0
          ? await VaultDocument.find({ _id: { $in: rawIds }, userId: ctx.userId, deleted: false })
              .select('_id title extension')
              .lean()
          : await VaultDocument.find({ userId: ctx.userId, deleted: false })
              .sort({ updatedAt: -1 })
              .limit(50)
              .select('_id title extension')
              .lean()

        const matched = q
          ? ownedDocs.filter((d) => `${d.title}.${d.extension}`.toLowerCase().includes(q)).slice(0, 5)
          : ownedDocs.slice(0, 5)

        if (matched.length === 0) {
          return {
            ok: false,
            error: q
              ? `No Document Vault files matching "${q}" were found in your account.`
              : 'No documents found in your Document Vault.',
          }
        }

        const now = new Date()
        const activePerms = await VaultAiPermission.find({
          userId: ctx.userId,
          revoked: false,
          expiresAt: { $gt: now },
          allowedOperations: op,
        })
          .select('documentIds')
          .lean()
        const permittedSet = new Set(activePerms.flatMap((p) => p.documentIds))
        const missingDocs = matched.filter((d) => !permittedSet.has(String(d._id)))

        if (missingDocs.length === 0) {
          return {
            ok: true,
            data: {
              alreadyPermitted: true,
              documentIds: matched.map((d) => String(d._id)),
              operation: op,
            },
          }
        }

        return {
          ok: true,
          requiresVaultPermission: true,
          vaultPermissionRequest: {
            documents: missingDocs.map((d) => ({
              id: String(d._id),
              title: d.title,
              extension: d.extension,
            })),
            operation: op,
            purpose,
            scope,
          },
        }
      }

      case 'read_permitted_vault_documents': {
        const docIds = Array.isArray(args.documentIds)
          ? args.documentIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 5)
          : []
        const op = normalizeVaultAiOperation(args.operation)
        if (docIds.length === 0) {
          return { ok: false, error: 'VAULT_PERMISSION_REQUIRED: No Vault document IDs specified.' }
        }
        const results: Array<{ id: string; title: string; extension: string; excerpt: string }> = []
        for (const docId of docIds) {
          const check = await verifyVaultAiAccess({ userId: ctx.userId, documentId: docId, operation: op })
          if (!check.allowed) {
            const meta = isValidObjectId(docId)
              ? await VaultDocument.findOne({ _id: docId, userId: ctx.userId, deleted: false })
                  .select('_id title extension')
                  .lean()
              : null
            return {
              ok: false,
              ...(meta
                ? {
                    requiresVaultPermission: true,
                    vaultPermissionRequest: {
                      documents: [{ id: String(meta._id), title: meta.title, extension: meta.extension }],
                      operation: op,
                      purpose: `Perform "${op}" on ${meta.title}.${meta.extension}`,
                      scope: 'request' as const,
                    },
                  }
                : {}),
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

      case 'create_upcoming_duty': {
        const scheduledDate = String(args.scheduledDate ?? '').trim()
        const startTime = String(args.startTime ?? '').trim()
        const endTime = String(args.endTime ?? '').trim()
        const location = String(args.location ?? '').trim()
        const title = String(args.title ?? '').trim() || (location ? `Scheduled Duty (${location})` : 'Scheduled Duty')
        const description = String(args.description ?? '').trim()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate) || !/^\d{2}:\d{2}$/.test(startTime)) {
          return { ok: false, error: 'Valid scheduledDate (YYYY-MM-DD) and startTime (HH:mm) are required.' }
        }
        const saved = await saveUpcomingDutiesForUser({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          duties: [
            {
              scheduledDate,
              displayDate: scheduledDate,
              dayOfWeek: '',
              startTime,
              endTime,
              displayTime: endTime ? `${startTime} – ${endTime}` : startTime,
              location,
              title,
              description,
            },
          ],
        })
        return {
          ok: true,
          data: {
            createdCount: saved.created.length,
            duplicateCount: saved.duplicates.length,
            workUpcomingUpdated: saved.created.length > 0,
          },
        }
      }

      case 'save_upcoming_duties_batch': {
        const duties = Array.isArray(args.duties) ? (args.duties as ParsedTimetableDuty[]) : []
        if (duties.length === 0) {
          return { ok: false, error: 'No duties provided to save.' }
        }
        const saved = await saveUpcomingDutiesForUser({
          userId: ctx.userId,
          lifeFlowId: ctx.lifeFlowId,
          duties,
        })
        return {
          ok: true,
          data: {
            createdCount: saved.created.length,
            duplicateCount: saved.duplicates.length,
            workUpcomingUpdated: saved.created.length > 0,
          },
        }
      }

      default:
        return { ok: false, error: 'Unsupported tool.' }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Tool execution failed.' }
  }
}
