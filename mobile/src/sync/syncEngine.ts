import { apiRequest, ApiAuthError, ApiNetworkError } from '../api/client'
import type { MobileOfflineDatabase } from '../db/sqlite'
import { syncDeviceCalendarReminders } from '../calendar/engine'
import { syncDeviceHabitAndRoutineReminders } from '../habits/engine'
import type {
  CalendarEventRecord,
  HabitLogRecord,
  HabitRecord,
  NoteRecord,
  RoutineLogRecord,
  RoutineRecord,
  SyncEntityType,
  SyncState,
  TaskRecord,
  TransactionRecord,
} from '../types'

interface RemoteSyncResult {
  mutationId: string
  entityId: string
  serverId?: string
  status: 'accepted' | 'conflict' | 'rejected' | 'retryable'
  newRevision?: number
  serverRecord?: Record<string, unknown>
  serverUpdatedAt?: string
  reason?: string
}

interface RemotePullResponse {
  entityType: SyncEntityType
  records: Array<Record<string, unknown>>
  deletedIds?: string[]
  cursor: string | null
  hasMore: boolean
}

export class MobileSyncEngine {
  private readonly db: MobileOfflineDatabase
  private readonly requestFn: typeof apiRequest
  private inFlight: Promise<SyncState> | null = null
  private state: SyncState = {
    isOnline: true,
    phase: 'idle',
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
    lastError: null,
  }
  private listeners = new Set<(state: SyncState) => void>()

  constructor(params: { db: MobileOfflineDatabase; requestFn?: typeof apiRequest }) {
    this.db = params.db
    this.requestFn = params.requestFn ?? apiRequest
  }

  subscribe(listener: (state: SyncState) => void): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setOnline(online: boolean, userId?: string): void {
    this.state = {
      ...this.state,
      isOnline: online,
      pendingCount: userId ? this.db.countPendingMutations(userId) : this.state.pendingCount,
      conflictCount: userId ? this.db.countPendingConflicts(userId) : this.state.conflictCount,
    }
    this.emit()
  }

  getState(userId?: string): SyncState {
    if (!userId) return { ...this.state }
    return {
      ...this.state,
      pendingCount: this.db.countPendingMutations(userId),
      conflictCount: this.db.countPendingConflicts(userId),
      lastSyncedAt: this.db.getMeta(userId, 'lastSyncedAt') ?? this.state.lastSyncedAt,
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener({ ...this.state })
    }
  }

  async syncNow(userId: string): Promise<SyncState> {
    if (this.inFlight) return this.inFlight
    this.inFlight = this.runCycle(userId).finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private async runCycle(userId: string): Promise<SyncState> {
    this.state = {
      ...this.state,
      phase: 'syncing',
      pendingCount: this.db.countPendingMutations(userId),
      conflictCount: this.db.countPendingConflicts(userId),
      lastError: null,
    }
    this.emit()

    try {
      await this.pushDueMutations(userId)
      await this.pullEntityUpdates(userId, 'expense')
      await this.pullEntityUpdates(userId, 'note')
      await this.pullEntityUpdates(userId, 'task')
      await this.pullEntityUpdates(userId, 'calendarEvent')
      await this.pullEntityUpdates(userId, 'habit')
      await this.pullEntityUpdates(userId, 'habitLog')
      await this.pullEntityUpdates(userId, 'routine')
      await this.pullEntityUpdates(userId, 'routineLog')
      await syncDeviceCalendarReminders(this.db, userId).catch(() => undefined)
      await syncDeviceHabitAndRoutineReminders(
        this.db.listHabits(userId),
        this.db.listRoutines(userId),
      ).catch(() => undefined)

      const syncedAt = new Date().toISOString()
      this.db.setMeta(userId, 'lastSyncedAt', syncedAt)

      this.state = {
        isOnline: true,
        phase: 'idle',
        pendingCount: this.db.countPendingMutations(userId),
        conflictCount: this.db.countPendingConflicts(userId),
        lastSyncedAt: syncedAt,
        lastError: null,
      }
      this.emit()
      return { ...this.state }
    } catch (err) {
      const isNetwork = err instanceof ApiNetworkError
      this.state = {
        isOnline: !isNetwork,
        phase: isNetwork ? 'idle' : 'error',
        pendingCount: this.db.countPendingMutations(userId),
        conflictCount: this.db.countPendingConflicts(userId),
        lastSyncedAt: this.db.getMeta(userId, 'lastSyncedAt') ?? this.state.lastSyncedAt,
        lastError: isNetwork ? null : err instanceof Error ? err.message : 'Synchronization failed',
      }
      this.emit()
      return { ...this.state }
    }
  }

  private async pushDueMutations(userId: string): Promise<void> {
    for (let guard = 0; guard < 50; guard += 1) {
      const due = this.db.getDueMutations(userId, Date.now(), 25)
      if (due.length === 0) return

      const mutations = due.map((m) => ({
        mutationId: m.mutationId,
        entityType: m.entityType,
        entityId: m.entityId,
        op: m.operation,
        payload: m.payload,
        serverRevision: m.baseRevision,
      }))

      try {
        const res = await this.requestFn<{ results: RemoteSyncResult[] }>('/api/sync', {
          method: 'POST',
          body: { mutations },
          retries: 0,
        })

        const resultById = new Map<string, RemoteSyncResult>()
        for (const r of res.results ?? []) {
          resultById.set(r.mutationId, r)
        }

        let madeProgress = false
        for (const op of due) {
          const r = resultById.get(op.mutationId)
          if (!r) {
            this.db.scheduleMutationRetry(userId, op.mutationId, 'Missing server acknowledgement')
            continue
          }

          if (r.status === 'accepted') {
            madeProgress = true
            if (op.operation === 'create' && op.entityId.startsWith('local_') && r.serverId) {
              this.db.promoteLocalId(
                userId,
                op.entityType,
                op.entityId,
                r.serverId,
                r.newRevision ?? 1,
                r.serverUpdatedAt,
              )
            } else if (op.operation !== 'delete') {
              this.db.markEntitySynced(
                userId,
                op.entityType,
                op.entityId,
                r.newRevision ?? op.baseRevision + 1,
                r.serverUpdatedAt,
              )
            }
            this.db.ackMutation(userId, op.mutationId)
          } else if (r.status === 'conflict') {
            madeProgress = true
            this.db.recordConflict(
              userId,
              op.entityType,
              op.entityId,
              op.payload,
              r.serverRecord ?? {},
            )
            this.db.ackMutation(userId, op.mutationId)
          } else if (r.status === 'rejected') {
            madeProgress = true
            this.db.ackMutation(userId, op.mutationId)
          } else {
            const { exhausted } = this.db.scheduleMutationRetry(
              userId,
              op.mutationId,
              r.reason ?? 'Server rejected operation',
            )
            if (exhausted) {
              this.db.ackMutation(userId, op.mutationId)
            }
          }
        }

        if (!madeProgress) return
      } catch (err) {
        if (err instanceof ApiAuthError || err instanceof ApiNetworkError) {
          throw err
        }
        for (const op of due) {
          this.db.scheduleMutationRetry(
            userId,
            op.mutationId,
            err instanceof Error ? err.message : 'Sync push error',
          )
        }
        throw err
      }
    }
  }

  private async pullEntityUpdates(userId: string, entityType: SyncEntityType): Promise<void> {
    let cursor = this.db.getMeta(userId, `cursor:${entityType}`)
    let hasMore = true
    let pageGuard = 0

    while (hasMore && pageGuard < 20) {
      pageGuard += 1
      const qs = new URLSearchParams({ entityType, limit: '100' })
      if (cursor) qs.set('since', cursor)

      const res = await this.requestFn<RemotePullResponse>(`/api/sync/pull?${qs.toString()}`, {
        method: 'GET',
      })

      const rawRecords = res.records ?? []
      const deletedFromRecords = rawRecords
        .filter((r) => Boolean(r.deleted))
        .map((r) => String(r._id))
      const allDeleted = Array.from(new Set([...(res.deletedIds ?? []), ...deletedFromRecords]))
      if (allDeleted.length > 0) {
        this.db.applyRemoteTombstones(userId, entityType, allDeleted)
      }

      const activeRecords = rawRecords.filter((r) => !r.deleted)

      if (entityType === 'expense') {
        const items: TransactionRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          amount: Number(r.amount ?? 0),
          entryType: r.entryType === 'income' ? 'income' : 'expense',
          category: String(r.category ?? 'other') as TransactionRecord['category'],
          description: typeof r.description === 'string' ? r.description : undefined,
          date: String(r.date ?? new Date().toISOString().slice(0, 10)),
          paymentMethod: r.paymentMethod as TransactionRecord['paymentMethod'] | undefined,
          source: (r.source as TransactionRecord['source']) ?? 'personal',
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedTransactions(userId, items)
      } else if (entityType === 'task') {
        const items: TaskRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          title: String(r.title ?? ''),
          description: typeof r.description === 'string' ? r.description : undefined,
          completed: Boolean(r.completed),
          priority: (r.priority as TaskRecord['priority']) ?? 'medium',
          dueDate: typeof r.dueDate === 'string' ? r.dueDate : undefined,
          dueTime: typeof r.dueTime === 'string' ? r.dueTime : undefined,
          recurring: (r.recurring as TaskRecord['recurring']) ?? 'none',
          projectId: typeof r.projectId === 'string' ? r.projectId : null,
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedTasks(userId, items)
      } else if (entityType === 'calendarEvent') {
        const items: CalendarEventRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          title: String(r.title ?? ''),
          description: typeof r.description === 'string' ? r.description : undefined,
          category: (r.category as CalendarEventRecord['category']) ?? 'personal',
          color: typeof r.color === 'string' ? r.color : undefined,
          location: typeof r.location === 'string' ? r.location : undefined,
          startAt: String(r.startAt ?? r.createdAt ?? new Date().toISOString()),
          endAt: String(r.endAt ?? r.createdAt ?? new Date().toISOString()),
          startDate: String(r.startDate ?? new Date().toISOString().slice(0, 10)),
          endDate: String(r.endDate ?? r.startDate ?? new Date().toISOString().slice(0, 10)),
          startTime: typeof r.startTime === 'string' ? r.startTime : undefined,
          endTime: typeof r.endTime === 'string' ? r.endTime : undefined,
          allDay: Boolean(r.allDay),
          timezone: String(r.timezone ?? 'Asia/Kolkata'),
          attendees: Array.isArray(r.attendees) ? (r.attendees as CalendarEventRecord['attendees']) : [],
          recurrence:
            r.recurrence && typeof r.recurrence === 'object'
              ? (r.recurrence as CalendarEventRecord['recurrence'])
              : { frequency: 'none', interval: 1, daysOfWeek: [] },
          excludedDates: Array.isArray(r.excludedDates) ? (r.excludedDates as string[]) : [],
          seriesMasterId: typeof r.seriesMasterId === 'string' ? r.seriesMasterId : null,
          occurrenceDate: typeof r.occurrenceDate === 'string' ? r.occurrenceDate : null,
          reminderMinutesBefore: Array.isArray(r.reminderMinutesBefore)
            ? (r.reminderMinutesBefore as number[])
            : [15],
          remindersSent: Array.isArray(r.remindersSent) ? (r.remindersSent as string[]) : [],
          lastReminderStatus: typeof r.lastReminderStatus === 'string' ? r.lastReminderStatus : null,
          lastReminderAt: typeof r.lastReminderAt === 'string' ? r.lastReminderAt : null,
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedCalendarEvents(userId, items)
      } else if (entityType === 'habit') {
        const items: HabitRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          name: String(r.name ?? ''),
          icon: String(r.icon ?? '⭐'),
          description: typeof r.description === 'string' ? r.description : undefined,
          frequency: (r.frequency as HabitRecord['frequency']) ?? 'daily',
          target: Number(r.target ?? 1),
          category: (r.category as HabitRecord['category']) ?? 'other',
          scheduleType: (r.scheduleType as HabitRecord['scheduleType']) ?? 'daily',
          scheduledDays: Array.isArray(r.scheduledDays) ? (r.scheduledDays as number[]) : [],
          intervalDays: typeof r.intervalDays === 'number' ? r.intervalDays : undefined,
          startDate: typeof r.startDate === 'string' ? r.startDate : undefined,
          paused: Boolean(r.paused),
          preferredTime: typeof r.preferredTime === 'string' ? r.preferredTime : undefined,
          reminderEnabled: Boolean(r.reminderEnabled),
          reminderTime: typeof r.reminderTime === 'string' ? r.reminderTime : undefined,
          routineId: typeof r.routineId === 'string' ? r.routineId : null,
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedHabits(userId, items)
      } else if (entityType === 'habitLog') {
        const items: HabitLogRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          habitId: String(r.habitId ?? ''),
          date: String(r.date ?? ''),
          completed: Boolean(r.completed),
          status: (r.status as HabitLogRecord['status']) ?? (r.completed ? 'completed' : 'skipped'),
          value: typeof r.value === 'number' ? r.value : undefined,
          note: typeof r.note === 'string' ? r.note : undefined,
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedHabitLogs(userId, items)
      } else if (entityType === 'routine') {
        const items: RoutineRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          name: String(r.name ?? ''),
          type: (r.type as RoutineRecord['type']) ?? 'morning',
          description: typeof r.description === 'string' ? r.description : undefined,
          icon: String(r.icon ?? '🌅'),
          preferredTime: typeof r.preferredTime === 'string' ? r.preferredTime : undefined,
          reminderEnabled: Boolean(r.reminderEnabled),
          reminderTime: typeof r.reminderTime === 'string' ? r.reminderTime : undefined,
          scheduledDays: Array.isArray(r.scheduledDays) ? (r.scheduledDays as number[]) : [],
          paused: Boolean(r.paused),
          activities: Array.isArray(r.activities) ? (r.activities as RoutineRecord['activities']) : [],
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedRoutines(userId, items)
      } else if (entityType === 'routineLog') {
        const items: RoutineLogRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          routineId: String(r.routineId ?? ''),
          date: String(r.date ?? ''),
          entries: Array.isArray(r.entries) ? (r.entries as RoutineLogRecord['entries']) : [],
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedRoutineLogs(userId, items)
      } else {
        const items: NoteRecord[] = activeRecords.map((r) => ({
          _id: String(r._id),
          userId: String(r.userId ?? userId),
          title: String(r.title ?? ''),
          content: String(r.content ?? ''),
          tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
          pinned: Boolean(r.pinned),
          archived: Boolean(r.archived),
          projectId: typeof r.projectId === 'string' ? r.projectId : null,
          reminderAt: typeof r.reminderAt === 'string' ? r.reminderAt : null,
          serverRevision: Number(r.serverRevision ?? 0),
          syncStatus: 'synced',
          createdAt: String(r.createdAt ?? new Date().toISOString()),
          updatedAt: String(r.updatedAt ?? new Date().toISOString()),
        }))
        this.db.upsertSyncedNotes(userId, items)
      }

      if (res.cursor) {
        cursor = res.cursor
        this.db.setMeta(userId, `cursor:${entityType}`, res.cursor)
      }
      hasMore = Boolean(res.hasMore)
    }
  }
}
