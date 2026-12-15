import { extractSetCookieList, mergeCookieStrings } from './cookieUtils'
import { getDesktopDeviceId, postDesktopDeliveryAck } from './notificationPolicy'
import {
  DesktopSqliteStore,
  type DesktopEntityType,
  type DesktopSessionRecord,
  type DesktopSessionUser,
  type StoredOutboxRow,
} from './sqliteStore'

export const ALL_SYNC_ENTITY_TYPES: DesktopEntityType[] = [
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
]

export interface DesktopSyncState {
  online: boolean
  phase: 'idle' | 'pushing' | 'pulling' | 'error'
  pendingCount: number
  pendingNotifications: number
  lastSyncedAt: string | null
  lastError: string | null
  conflictCount: number
}

interface RemoteSyncResultItem {
  mutationId: string
  entityId: string
  serverId?: string
  status: 'accepted' | 'conflict' | 'rejected' | 'retryable'
  newRevision?: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serverRecord?: Record<string, any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serverData?: Record<string, any>
  serverUpdatedAt?: string
  reason?: string
}

interface RemotePullResponse {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  records: Array<Record<string, any>>
  cursor: string | null
  hasMore: boolean
}

export class DesktopSyncWorker {
  private readonly store: DesktopSqliteStore
  private remoteOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly onNetworkUnavailable?: (failedOrigin: string) => Promise<string | null>
  private readonly onNotificationsSynced?: () => void
  private timer: ReturnType<typeof setInterval> | null = null
  private inFlightBySid = new Map<string, Promise<DesktopSyncState>>()
  private state: DesktopSyncState = {
    online: true,
    phase: 'idle',
    pendingCount: 0,
    pendingNotifications: 0,
    lastSyncedAt: null,
    lastError: null,
    conflictCount: 0,
  }

  constructor(params: {
    store: DesktopSqliteStore
    remoteOrigin: string
    fetchImpl?: typeof fetch
    onNetworkUnavailable?: (failedOrigin: string) => Promise<string | null>
    onNotificationsSynced?: () => void
  }) {
    this.store = params.store
    this.remoteOrigin = params.remoteOrigin.replace(/\/$/, '')
    this.fetchImpl = params.fetchImpl ?? fetch
    this.onNetworkUnavailable = params.onNetworkUnavailable
    this.onNotificationsSynced = params.onNotificationsSynced
  }

  setRemoteOrigin(origin: string): void {
    this.remoteOrigin = origin.replace(/\/$/, '')
  }

  getState(userId?: string): DesktopSyncState {
    const uid = userId ?? this.store.getActiveSession()?.userId
    return {
      ...this.state,
      pendingCount: uid ? this.store.countPendingOutbox(uid) : 0,
      pendingNotifications: uid ? this.store.countPendingNotifications(uid) : 0,
      conflictCount: uid ? this.store.countPendingConflicts(uid) : 0,
    }
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      void this.syncNow()
    }, intervalMs)
    if (typeof this.timer.unref === 'function') {
      this.timer.unref()
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  async syncNow(sid?: string): Promise<DesktopSyncState> {
    if (this.store.isClosed()) return { ...this.state }
    const targetSid = sid ?? this.store.getActiveSession()?.sid
    const key = targetSid ?? '__active__'
    const existing = this.inFlightBySid.get(key)
    if (existing) return existing
    const promise = this.runSyncCycle(targetSid).finally(() => {
      this.inFlightBySid.delete(key)
    })
    this.inFlightBySid.set(key, promise)
    return promise
  }

  private async runSyncCycle(sid?: string): Promise<DesktopSyncState> {
    if (this.store.isClosed()) return { ...this.state }
    const session = sid
      ? this.store.getSessionBySid(sid)
      : this.store.getActiveSession()

    if (!session || !session.remoteCookieHeader) {
      return this.getState(session?.userId)
    }

    const userId = session.userId

    try {
      // 1. Verify remote session & check connectivity
      let authStatus = await this.verifyRemoteSession(session)
      if (authStatus === 'offline' && this.onNetworkUnavailable) {
        const nextOrigin = await this.onNetworkUnavailable(this.remoteOrigin).catch(() => null)
        if (nextOrigin && nextOrigin !== this.remoteOrigin) {
          this.setRemoteOrigin(nextOrigin)
          authStatus = await this.verifyRemoteSession(session)
        }
      }
      if (this.store.isClosed()) return { ...this.state }
      if (authStatus === 'offline') {
        this.state = {
          ...this.state,
          online: false,
          phase: 'idle',
          pendingCount: this.store.countPendingOutbox(userId),
          pendingNotifications: this.store.countPendingNotifications(userId),
          conflictCount: this.store.countPendingConflicts(userId),
        }
        return { ...this.state }
      }

      if (authStatus === 'server_error') {
        this.state = {
          ...this.state,
          online: true,
          phase: 'error',
          pendingCount: this.store.countPendingOutbox(userId),
          pendingNotifications: this.store.countPendingNotifications(userId),
          conflictCount: this.store.countPendingConflicts(userId),
        }
        return { ...this.state }
      }

      if (authStatus === 'unauthorized') {
        // Server explicitly rejected/revoked session -> enforce immediate local revocation
        this.store.revokeSessionBySid(session.sid)
        this.state = {
          online: true,
          phase: 'error',
          pendingCount: this.store.countPendingOutbox(userId),
          pendingNotifications: this.store.countPendingNotifications(userId),
          lastSyncedAt: this.state.lastSyncedAt,
          lastError: 'Session expired or revoked. Please sign in again.',
          conflictCount: this.store.countPendingConflicts(userId),
        }
        return { ...this.state }
      }

      this.state.online = true
      this.state.lastError = null

      // 2. Push queued outbox mutations sequentially in dependency-safe batches
      this.state.phase = 'pushing'
      await this.pushOutboxBatches(session)
      if (this.store.isClosed()) return { ...this.state }

      // 3. Flush queued Gmail notifications after parent financial operations resolve
      await this.flushNotificationOutbox(session)
      if (this.store.isClosed()) return { ...this.state }

      // 4. Pull incremental updates + tombstones across all 13 entity types
      this.state.phase = 'pulling'
      await this.pullAllEntities(session)
      await this.pullUnreadNotifications(session)
      if (this.store.isClosed()) return { ...this.state }

      this.state = {
        online: true,
        phase: 'idle',
        pendingCount: this.store.countPendingOutbox(userId),
        pendingNotifications: this.store.countPendingNotifications(userId),
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
        conflictCount: this.store.countPendingConflicts(userId),
      }
      return { ...this.state }
    } catch (err) {
      if (this.store.isClosed()) return { ...this.state }
      const msg = err instanceof Error ? err.message : String(err)
      const isOfflineErr = isNetworkError(err)
      this.state = {
        ...this.state,
        online: !isOfflineErr,
        phase: isOfflineErr ? 'idle' : 'error',
        pendingCount: this.store.countPendingOutbox(userId),
        pendingNotifications: this.store.countPendingNotifications(userId),
        lastError: isOfflineErr ? null : msg.slice(0, 240),
        conflictCount: this.store.countPendingConflicts(userId),
      }
      return { ...this.state }
    }
  }

  private persistRefreshedCookies(session: DesktopSessionRecord, remoteRes: Response): void {
    const setCookies = extractSetCookieList(remoteRes.headers)
    if (setCookies.length === 0) return
    const merged = mergeCookieStrings(session.remoteCookieHeader, setCookies)
    if (merged && merged !== session.remoteCookieHeader) {
      session.remoteCookieHeader = merged
      this.store.updateSessionCookie(session.sid, merged)
    }
  }

  private async verifyRemoteSession(
    session: DesktopSessionRecord,
  ): Promise<'ok' | 'unauthorized' | 'server_error' | 'offline'> {
    try {
      const res = await this.fetchImpl(`${this.remoteOrigin}/api/auth/me`, {
        method: 'GET',
        headers: {
          Cookie: session.remoteCookieHeader,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      })
      if (res.status === 401 || res.status === 403) {
        return 'unauthorized'
      }
      if (!res.ok) {
        return 'server_error'
      }
      this.persistRefreshedCookies(session, res)
      const data = (await res.json()) as { user?: Record<string, unknown> }
      if (data?.user && typeof data.user === 'object') {
        const u = data.user
        const refreshedUser: DesktopSessionUser = {
          ...session.user,
          userId: String(u._id ?? session.user.userId),
          lifeFlowId: String(u.publicId ?? session.user.lifeFlowId),
          name: String(u.name ?? session.user.name),
          email: String(u.email ?? session.user.email),
          avatar: typeof u.avatar === 'string' ? u.avatar : session.user.avatar,
          currency: typeof u.currency === 'string' ? u.currency : session.user.currency,
          timezone: typeof u.timezone === 'string' ? u.timezone : session.user.timezone,
          upiId: (u.upiId as string | null | undefined) ?? session.user.upiId ?? null,
          appearancePreferences:
            (u.appearancePreferences as Record<string, unknown> | undefined) ??
            session.user.appearancePreferences,
          notificationPreferences:
            (u.notificationPreferences as Record<string, unknown> | undefined) ??
            session.user.notificationPreferences,
          emailNotifications:
            (u.emailNotifications as Record<string, unknown> | undefined) ??
            session.user.emailNotifications,
          dailyIntelligence:
            (u.dailyIntelligence as Record<string, unknown> | undefined) ??
            session.user.dailyIntelligence,
        }
        this.store.updateSessionUser(session.sid, refreshedUser)
      }
      return 'ok'
    } catch {
      return 'offline'
    }
  }

  private async pushOutboxBatches(session: DesktopSessionRecord): Promise<void> {
    const userId = session.userId

    // Loop until no due operations remain or an offline/auth error occurs
    for (let guard = 0; guard < 100; guard++) {
      const due = this.store.getDueOutbox(userId, 50)
      if (due.length === 0) return

      const batch = sliceDependencySafeBatch(due, 30)
      const mutations = batch.map((op) => ({
        mutationId: op.mutationId,
        entityType: op.entityType,
        entityId: op.entityId,
        op: op.operation,
        payload: sanitizeSyncPayload(op.payload),
        serverRevision: op.baseRevision,
      }))

      const res = await this.fetchImpl(`${this.remoteOrigin}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: session.remoteCookieHeader,
        },
        body: JSON.stringify({ mutations }),
        signal: AbortSignal.timeout(20_000),
      })

      if (res.status === 401) {
        this.store.revokeSessionBySid(session.sid)
        throw new Error('Unauthorized during sync push')
      }

      if (res.status === 403) {
        for (const op of batch) {
          this.store.scheduleOutboxRetry(userId, op.mutationId, 'Forbidden (HTTP 403)')
        }
        throw new Error('Sync push rejected with HTTP 403')
      }

      this.persistRefreshedCookies(session, res)

      if (!res.ok) {
        for (const op of batch) {
          this.store.scheduleOutboxRetry(userId, op.mutationId, `HTTP ${res.status}`)
        }
        throw new Error(`Sync push failed with HTTP ${res.status}`)
      }

      const body = (await res.json()) as { results?: RemoteSyncResultItem[] }
      const resultMap = new Map<string, RemoteSyncResultItem>()
      for (const r of body.results ?? []) {
        resultMap.set(r.mutationId, r)
      }

      let anyAccepted = false

      for (const op of batch) {
        const result = resultMap.get(op.mutationId)
        if (!result) {
          this.store.scheduleOutboxRetry(userId, op.mutationId, 'Missing mutation ack')
          continue
        }

        if (result.status === 'accepted') {
          anyAccepted = true
          if (op.entityId.startsWith('local_') && result.serverId) {
            this.store.replaceLocalId(
              userId,
              op.entityType,
              op.entityId,
              result.serverId,
              result.newRevision ?? 1,
              result.serverUpdatedAt,
            )
          } else {
            this.store.markEntitySynced(
              userId,
              op.entityType,
              op.entityId,
              result.newRevision ?? op.baseRevision + 1,
              result.serverUpdatedAt,
            )
          }
          this.store.ackOutboxMutation(userId, op.mutationId)
        } else if (result.status === 'conflict') {
          const localEntity = this.store.getEntity(userId, op.entityType, op.entityId, true)
          this.store.recordConflict({
            userId,
            entityType: op.entityType,
            entityId: op.entityId,
            localData: localEntity ?? op.payload,
            serverData: result.serverRecord ?? result.serverData ?? {},
          })
          this.store.ackOutboxMutation(userId, op.mutationId)
        } else if (result.status === 'rejected') {
          // Permanent rejection (validation / not-found) — remove from outbox so it does not retry forever
          this.store.ackOutboxMutation(userId, op.mutationId)
          anyAccepted = true
        } else {
          // Retryable failure — schedule exponential backoff (capped at 8 attempts)
          const { exhausted } = this.store.scheduleOutboxRetry(
            userId,
            op.mutationId,
            result.reason ?? 'Retryable sync error',
          )
          if (exhausted) {
            this.store.ackOutboxMutation(userId, op.mutationId)
          }
        }
      }

      if (!anyAccepted && batch.length === due.length) {
        // Remaining items were conflicts or backoff-rescheduled
        return
      }
    }
  }

  private mapLocalNotificationEvent(
    rawEvent: string,
  ):
    | 'money_record_created'
    | 'money_record_updated'
    | 'money_amount_added'
    | 'money_payment_recorded'
    | 'money_marked_overdue'
    | 'group_bill_added'
    | 'group_bill_updated'
    | 'group_bill_settled'
    | 'group_bill_removed' {
    switch (rawEvent) {
      case 'person_added_record':
      case 'money_record_created':
        return 'money_record_created'
      case 'payment_marked_paid':
      case 'money_payment_recorded':
        return 'money_payment_recorded'
      case 'status_overdue':
      case 'money_marked_overdue':
        return 'money_marked_overdue'
      case 'money_amount_added':
        return 'money_amount_added'
      case 'added_to_shared_expense':
      case 'group_bill_added':
        return 'group_bill_added'
      case 'shared_expense_updated':
      case 'group_bill_updated':
        return 'group_bill_updated'
      case 'group_bill_settled':
        return 'group_bill_settled'
      case 'group_bill_removed':
        return 'group_bill_removed'
      default:
        return 'money_record_updated'
    }
  }

  private async flushNotificationOutbox(session: DesktopSessionRecord): Promise<void> {
    const userId = session.userId
    const due = this.store.getDueNotifications(userId, 20)
    // Only dispatch notifications whose financial entity already has its real server ID
    const ready = due.filter((item) => !item.entityId.startsWith('local_'))
    if (ready.length === 0) return

    const notifications = ready.map((item) => {
      const rawRecipientId =
        typeof item.metadata?.recipientPersonId === 'string'
          ? item.metadata.recipientPersonId
          : undefined
      const resolvedRecipientId = rawRecipientId
        ? this.store.resolveMappedId(userId, 'person', rawRecipientId)
        : undefined
      return {
        notificationId: item.id,
        entityType: item.entityType,
        entityId: item.entityId,
        eventType: this.mapLocalNotificationEvent(item.event),
        ...(resolvedRecipientId && !resolvedRecipientId.startsWith('local_')
          ? { recipientPersonId: resolvedRecipientId }
          : {}),
        metadata: item.metadata,
      }
    })

    const res = await this.fetchImpl(`${this.remoteOrigin}/api/sync/notifications`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: session.remoteCookieHeader,
      },
      body: JSON.stringify({ notifications }),
      signal: AbortSignal.timeout(20_000),
    })

    if (!res.ok) {
      for (const item of ready) {
        this.store.scheduleNotificationRetry(userId, item.id, `HTTP ${res.status}`)
      }
      return
    }

    const body = (await res.json()) as {
      results?: Array<{
        notificationId: string
        status: 'sent' | 'skipped' | 'duplicate' | 'failed'
        error?: string
      }>
    }

    for (const r of body.results ?? []) {
      if (r.status === 'sent' || r.status === 'skipped' || r.status === 'duplicate') {
        this.store.markNotificationDelivered(
          userId,
          r.notificationId,
          r.status === 'skipped' ? 'skipped' : 'sent',
        )
      } else {
        this.store.scheduleNotificationRetry(
          userId,
          r.notificationId,
          r.error ?? 'Email notification failed',
        )
      }
    }
  }

  private async pullAllEntities(session: DesktopSessionRecord): Promise<void> {
    const userId = session.userId

    for (const entityType of ALL_SYNC_ENTITY_TYPES) {
      let since = this.store.getCursor(userId, entityType)
      let hasMore = true

      while (hasMore) {
        const url = new URL(`${this.remoteOrigin}/api/sync/pull`)
        url.searchParams.set('entityType', entityType)
        url.searchParams.set('limit', '100')
        if (since) url.searchParams.set('since', since)

        const res = await this.fetchImpl(url.toString(), {
          method: 'GET',
          headers: {
            Cookie: session.remoteCookieHeader,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(20_000),
        })

        if (res.status === 401) {
          this.store.revokeSessionBySid(session.sid)
          throw new Error('Unauthorized during sync pull')
        }

        if (res.status === 403) {
          throw new Error(`Pull ${entityType} forbidden (HTTP 403)`)
        }

        this.persistRefreshedCookies(session, res)

        if (!res.ok) {
          throw new Error(`Pull ${entityType} HTTP ${res.status}`)
        }

        const data = (await res.json()) as RemotePullResponse
        this.store.upsertSyncedEntities(userId, entityType, data.records ?? [])
        if (data.cursor) {
          since = data.cursor
          this.store.setCursor(userId, entityType, data.cursor)
        }
        hasMore = Boolean(data.hasMore)
      }
    }
  }

  private registeredDeviceUsers = new Set<string>()
  private receivedAckNotifIds = new Set<string>()

  isDeviceRegisteredForUser(userId: string): boolean {
    return this.registeredDeviceUsers.has(userId)
  }

  async registerDesktopDeviceNow(): Promise<{ ok: boolean; deviceId: string | null }> {
    const session = this.store.getActiveSession()
    if (!session) return { ok: false, deviceId: null }
    await this.ensureWindowsDeviceRegistered(session)
    return {
      ok: this.registeredDeviceUsers.has(session.userId),
      deviceId: getDesktopDeviceId(session.userId),
    }
  }

  private async ensureWindowsDeviceRegistered(session: DesktopSessionRecord): Promise<void> {
    if (this.registeredDeviceUsers.has(session.userId)) return
    const deviceId = getDesktopDeviceId(session.userId)
    try {
      const res = await this.fetchImpl(`${this.remoteOrigin}/api/push-subscription`, {
        method: 'POST',
        headers: {
          Cookie: session.remoteCookieHeader,
          'Content-Type': 'application/json',
          'User-Agent': 'LifeFlowDesktop',
        },
        body: JSON.stringify({
          provider: 'electron-native',
          platform: 'windows',
          deviceId,
          deviceName: 'LifeFlow Windows Desktop',
        }),
        signal: AbortSignal.timeout(6_000),
      })
      if (res.ok) {
        this.registeredDeviceUsers.add(session.userId)
      }
    } catch {
      // Retry on next sync
    }
  }

  private async pullUnreadNotifications(session: DesktopSessionRecord): Promise<void> {
    try {
      await this.ensureWindowsDeviceRegistered(session)
      const res = await this.fetchImpl(
        `${this.remoteOrigin}/api/notifications?unread=true&limit=20`,
        {
          method: 'GET',
          headers: {
            Cookie: session.remoteCookieHeader,
            Accept: 'application/json',
            'User-Agent': 'LifeFlowDesktop',
          },
          signal: AbortSignal.timeout(8_000),
        },
      )
      if (!res.ok) return
      const data = (await res.json()) as { notifications?: Array<Record<string, unknown>> }
      if (Array.isArray(data.notifications) && data.notifications.length > 0) {
        this.store.upsertSyncedEntities(session.userId, 'notification', data.notifications)
        const deviceId = getDesktopDeviceId(session.userId)
        for (const item of data.notifications.slice(0, 10)) {
          const nid = typeof item._id === 'string' ? item._id : ''
          if (!nid || this.receivedAckNotifIds.has(nid)) continue
          this.receivedAckNotifIds.add(nid)
          void postDesktopDeliveryAck(
            this.remoteOrigin,
            session.remoteCookieHeader,
            nid,
            'device_received',
            deviceId,
            this.fetchImpl,
          )
        }
        this.onNotificationsSynced?.()
      }
    } catch {
      // Non-fatal: notification relay degrades gracefully offline
    }
  }
}

/**
 * Slice a batch so any newly created local_* entity is pushed and ID-resolved
 * BEFORE subsequent mutations or child entities referencing that local_* ID are sent.
 */
function sliceDependencySafeBatch(ops: StoredOutboxRow[], maxSize: number): StoredOutboxRow[] {
  const batch: StoredOutboxRow[] = []
  const createdLocalIdsInBatch = new Set<string>()

  for (const op of ops) {
    if (batch.length >= maxSize) break

    const refs = extractLocalForeignRefs(op)
    const dependsOnEarlierInBatch =
      createdLocalIdsInBatch.has(op.entityId) ||
      refs.some((ref) => createdLocalIdsInBatch.has(ref))

    if (dependsOnEarlierInBatch && batch.length > 0) {
      break
    }

    batch.push(op)
    if (op.operation === 'create' && op.entityId.startsWith('local_')) {
      createdLocalIdsInBatch.add(op.entityId)
    }
  }

  return batch
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanitizeSyncPayload(payload: Record<string, any>): Record<string, any> {
  const {
    _id: _discardId,
    userId: _discardUserId,
    lifeFlowId: _discardLfId,
    serverRevision: _discardRev,
    syncStatus: _discardStatus,
    deleted: _discardDeleted,
    lastSyncedAt: _discardLastSynced,
    createdAt: _discardCreatedAt,
    updatedAt: _discardUpdatedAt,
    ...rest
  } = payload ?? {}
  return rest
}

function extractLocalForeignRefs(op: StoredOutboxRow): string[] {
  const refs: string[] = []
  const p = op.payload ?? {}
  if (typeof p.personId === 'string' && p.personId.startsWith('local_')) refs.push(p.personId)
  if (typeof p.moneyRecordId === 'string' && p.moneyRecordId.startsWith('local_')) {
    refs.push(p.moneyRecordId)
  }
  if (typeof p.projectId === 'string' && p.projectId.startsWith('local_')) refs.push(p.projectId)
  if (typeof p.habitId === 'string' && p.habitId.startsWith('local_')) refs.push(p.habitId)
  if (Array.isArray(p.people)) {
    for (const item of p.people as Array<Record<string, unknown>>) {
      if (typeof item?.personId === 'string' && item.personId.startsWith('local_')) {
        refs.push(item.personId)
      }
    }
  }
  return refs
}

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const msg = err.message.toLowerCase()
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('eai_again') ||
    msg.includes('etimedout') ||
    msg.includes('network') ||
    err.name === 'TimeoutError' ||
    err.name === 'AbortError'
  )
}
