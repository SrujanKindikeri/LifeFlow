/**
 * GET /api/sync/pull — Delta pull endpoint.
 *
 * Returns records for one entity type that were updated after `since` (ISO timestamp).
 * The client paginates using the returned cursor until hasMore is false.
 *
 * Query params:
 *   entityType  — required, one of: note|task|habit|habitLog|expense|subscription|project
 *   since       — ISO timestamp (exclusive lower bound on updatedAt). Omit for full sync.
 *   limit       — default 100, max 200
 *
 * SECURITY
 * ────────
 * • Authentication via requireAuth() — userId from session, never from query param.
 * • Every query includes { userId } so users can only pull their own records.
 *
 * TOMBSTONES
 * ──────────
 * Currently this implementation uses a `deleted` field on the document itself
 * (soft-delete pattern). A future improvement is a dedicated TombstoneLog collection.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Note          from '@/models/Note'
import Task          from '@/models/Task'
import Habit         from '@/models/Habit'
import HabitLog      from '@/models/HabitLog'
import Expense       from '@/models/Expense'
import Subscription  from '@/models/Subscription'
import Project       from '@/models/Project'
import Person        from '@/models/Person'
import MoneyRecord   from '@/models/MoneyRecord'
import MoneyPayment  from '@/models/MoneyPayment'
import GroupBill     from '@/models/GroupBill'
import ProjectMessage from '@/models/ProjectMessage'
import ProjectMembership from '@/models/ProjectMembership'
import User          from '@/models/User'
import CalendarEvent from '@/models/CalendarEvent'
import Routine       from '@/models/Routine'
import RoutineLog    from '@/models/RoutineLog'
import AttendanceSession from '@/models/AttendanceSession'
import AcademicAssignment from '@/models/AcademicAssignment'
import StudySession  from '@/models/StudySession'
import FlashcardDeck from '@/models/FlashcardDeck'
import { maskEmail } from '@/lib/auth/email-templates'
import { serializeCalendarEvent } from '@/lib/calendar/server'
import { serializeDoc } from '@/lib/academic/server'
import { serializeHabit, serializeHabitLog, serializeRoutine, serializeRoutineLog } from '@/lib/habits/server'
import { pullTombstones } from '@/lib/sync/tombstones'
import {
  serializeGroupBillForSync,
  serializeMoneyPaymentForSync,
  serializeMoneyRecordForSync,
} from '@/lib/sync/syncHandlers'
import logger        from '@/lib/logger'
import type { SyncEntityType, SyncPullResponse } from '@/types/sync'

const MAX_LIMIT     = 200
const DEFAULT_LIMIT = 100

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const { searchParams } = req.nextUrl
    const entityType = searchParams.get('entityType') as SyncEntityType | null
    const since      = searchParams.get('since')
    const limitParam = parseInt(searchParams.get('limit') ?? String(DEFAULT_LIMIT), 10)
    const limit      = Math.min(isNaN(limitParam) ? DEFAULT_LIMIT : limitParam, MAX_LIMIT)

    if (!entityType || !isValidEntityType(entityType)) {
      return NextResponse.json({ error: 'entityType is required' }, { status: 400 })
    }

    const since_date: Date | undefined = since ? new Date(since) : undefined
    if (since_date && isNaN(since_date.getTime())) {
      return NextResponse.json({ error: 'Invalid since timestamp' }, { status: 400 })
    }
    const { records, cursor, hasMore } = await pullEntityTypeWithTombstones(entityType, userId, since_date, limit)

    const response: SyncPullResponse = { entityType, records, cursor, hasMore }
    return NextResponse.json(response)

  } catch (error) {
    if (error instanceof Error && (error.message === 'Unauthorized' || error.message === 'SessionExpired')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[sync/pull GET]', {
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Pull failed' }, { status: 500 })
  }
}

function isValidEntityType(t: string): t is SyncEntityType {
  return [
    'note',
    'task',
    'habit',
    'habitLog',
    'expense',
    'subscription',
    'project',
    'person',
    'moneyRecord',
    'moneyPayment',
    'groupBill',
    'projectMessage',
    'profileSettings',
    'calendarEvent',
    'routine',
    'routineLog',
    'attendanceRecord',
    'academicAssignment',
    'studySession',
    'flashcardDeck',
  ].includes(t)
}

// ─── Entity pull dispatch ─────────────────────────────────────────────────────

async function pullEntityTypeWithTombstones(
  entityType: SyncEntityType,
  userId: string,
  since: Date | undefined,
  limit: number,
): Promise<{ records: Record<string, unknown>[]; cursor: string | null; hasMore: boolean }> {
  const result = await pullEntityType(entityType, userId, since, limit)
  const tombstones = await pullTombstones({
    userId,
    entityType,
    since,
    limit,
  })

  if (tombstones.length === 0) return result

  // Do not emit a tombstone for an entity already overwritten by a newer active record
  const activeIds = new Set(result.records.map((r) => String(r._id)))
  const filteredTombstones = tombstones.filter((t) => !activeIds.has(t._id))
  // When active records are paginated (result.hasMore === true), never advance
  // the cursor past result.cursor — otherwise active records between
  // result.cursor and a newer tombstone would be skipped on the next page.
  const boundedTombstones =
    result.hasMore && result.cursor
      ? filteredTombstones.filter((t) => String(t.updatedAt ?? '') <= result.cursor!)
      : filteredTombstones

  const merged = [...result.records, ...boundedTombstones].sort((a, b) =>
    String(a.updatedAt ?? '').localeCompare(String(b.updatedAt ?? '')),
  )

  const newestCursor =
    result.hasMore && result.cursor
      ? result.cursor
      : merged.length > 0
        ? String(merged[merged.length - 1].updatedAt ?? result.cursor ?? '')
        : result.cursor

  return {
    records: merged,
    cursor: newestCursor || result.cursor,
    hasMore: result.hasMore,
  }
}

async function pullEntityType(
  entityType: SyncEntityType,
  userId: string,
  since: Date | undefined,
  limit: number,
): Promise<{ records: Record<string, unknown>[]; cursor: string | null; hasMore: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseQuery: Record<string, any> = { userId }
  if (since) baseQuery.updatedAt = { $gt: since }

  const fetchLimit = limit + 1

  switch (entityType) {
    case 'note': {
      const docs = await Note.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        title: d.title,
        content: d.content,
        tags: d.tags,
        pinned: d.pinned,
        archived: d.archived,
        projectId: d.projectId ? d.projectId.toString() : null,
        reminderAt: d.reminderAt ? (d.reminderAt instanceof Date ? d.reminderAt.toISOString() : new Date(String(d.reminderAt)).toISOString()) : null,
        reminderSent: d.reminderSent ?? false,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'task': {
      const docs = await Task.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        title: d.title,
        description: d.description,
        completed: d.completed,
        priority: d.priority,
        dueDate: d.dueDate,
        dueTime: d.dueTime,
        recurring: d.recurring,
        projectId: d.projectId ? d.projectId.toString() : null,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'habit': {
      const docs = await Habit.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeHabit)
    }

    case 'habitLog': {
      const docs = await HabitLog.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeHabitLog)
    }

    case 'expense': {
      // Only pull 'personal' expenses offline
      const expQuery = { ...baseQuery, source: 'personal' as const }
      const docs = await Expense.find(expQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        amount: d.amount,
        entryType: (d as { entryType?: string }).entryType ?? 'expense',
        category: d.category,
        description: d.description,
        date: d.date,
        paymentMethod: d.paymentMethod,
        source: d.source,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'subscription': {
      const docs = await Subscription.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        serviceName: d.serviceName,
        amountMinor: d.amountMinor,
        amount: d.amountMinor / 100,
        currency: d.currency,
        billingCycle: d.billingCycle,
        customIntervalDays: d.customIntervalDays,
        nextBillingDate: d.nextBillingDate,
        lastBillingDate: d.lastBillingDate ?? null,
        category: d.category,
        paymentMethod: d.paymentMethod,
        status: d.status,
        autoCreateExpense: d.autoCreateExpense,
        notes: d.notes,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'project': {
      const docs = await Project.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        title: d.title,
        description: d.description,
        status: d.status,
        dueDate: d.dueDate,
        color: d.color,
        collaborationEnabled: d.collaborationEnabled ?? false,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'person': {
      const docs = await Person.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId: d.userId.toString(),
        name: d.name,
        phone: d.phone,
        email: d.source === 'lifeflow' && d.email ? maskEmail(d.email) : d.email,
        linkedLifeFlowId: d.linkedLifeFlowId,
        source: d.source ?? 'manual',
        notes: d.notes,
        serverRevision: d.serverRevision ?? 0,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'moneyRecord': {
      const docs = await MoneyRecord.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeMoneyRecordForSync)
    }

    case 'moneyPayment': {
      const docs = await MoneyPayment.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeMoneyPaymentForSync)
    }

    case 'groupBill': {
      const docs = await GroupBill.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeGroupBillForSync)
    }

    case 'projectMessage': {
      const ownedIds = (await Project.find({ userId }).select('_id').lean()).map((p) => p._id)
      const memberIds = (await ProjectMembership.find({ userId }).select('projectId').lean()).map((m) => m.projectId)
      const allProjectIds = [...ownedIds, ...memberIds]
      if (allProjectIds.length === 0) return { records: [], cursor: null, hasMore: false }
      const msgQuery: Record<string, unknown> = { projectId: { $in: allProjectIds }, deleted: { $ne: true } }
      if (since) msgQuery.updatedAt = { $gt: since }
      const docs = await ProjectMessage.find(msgQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, (d) => ({
        _id: d._id.toString(),
        userId,
        projectId: d.projectId.toString(),
        senderId: d.senderId.toString(),
        senderName: d.senderName,
        senderLifeFlowId: d.senderLifeFlowId,
        text: d.text,
        idempotencyKey: d.idempotencyKey,
        serverRevision: 1,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }))
    }

    case 'profileSettings': {
      const profileQuery: Record<string, unknown> = { _id: userId }
      if (since) profileQuery.updatedAt = { $gt: since }
      const userDoc = await User.findOne(profileQuery)
        .select('_id publicId name email currency timezone appearancePreferences notificationPreferences createdAt updatedAt')
        .lean()
      if (!userDoc) return { records: [], cursor: null, hasMore: false }
      const record = {
        _id: userDoc._id.toString(),
        userId: userDoc._id.toString(),
        publicId: userDoc.publicId,
        name: userDoc.name,
        email: userDoc.email,
        currency: userDoc.currency ?? 'INR',
        timezone: userDoc.timezone ?? 'Asia/Kolkata',
        appearancePreferences: userDoc.appearancePreferences,
        notificationPreferences: userDoc.notificationPreferences,
        serverRevision: 1,
        createdAt: userDoc.createdAt.toISOString(),
        updatedAt: userDoc.updatedAt.toISOString(),
      }
      return { records: [record], cursor: record.updatedAt, hasMore: false }
    }

    case 'calendarEvent': {
      const docs = await CalendarEvent.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeCalendarEvent)
    }

    case 'routine': {
      const docs = await Routine.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeRoutine)
    }

    case 'routineLog': {
      const docs = await RoutineLog.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeRoutineLog)
    }

    case 'attendanceRecord': {
      const docs = await AttendanceSession.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeDoc)
    }

    case 'academicAssignment': {
      const docs = await AcademicAssignment.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeDoc)
    }

    case 'studySession': {
      const docs = await StudySession.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeDoc)
    }

    case 'flashcardDeck': {
      const docs = await FlashcardDeck.find(baseQuery).sort({ updatedAt: 1 }).limit(fetchLimit).lean()
      return paginate(docs, limit, serializeDoc)
    }

    default:
      return { records: [], cursor: null, hasMore: false }
  }
}

// ─── Pagination helper ────────────────────────────────────────────────────────

function paginate<T extends { updatedAt: Date }>(
  docs: T[],
  limit: number,
  serialise: (doc: T) => Record<string, unknown>,
): { records: Record<string, unknown>[]; cursor: string | null; hasMore: boolean } {
  const hasMore  = docs.length > limit
  const page     = docs.slice(0, limit)
  const records  = page.map(serialise)
  const lastDoc  = page[page.length - 1]
  const cursor   = lastDoc ? lastDoc.updatedAt.toISOString() : null
  return { records, cursor, hasMore }
}
