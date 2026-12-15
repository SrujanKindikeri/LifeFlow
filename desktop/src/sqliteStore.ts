import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { decryptJson, encryptJson } from './crypto'

export type DesktopEntityType =
  | 'note'
  | 'task'
  | 'habit'
  | 'habitLog'
  | 'expense'
  | 'subscription'
  | 'project'
  | 'person'
  | 'moneyRecord'
  | 'moneyPayment'
  | 'groupBill'
  | 'projectMessage'
  | 'profileSettings'
  | 'calendarEvent'
  | 'routine'
  | 'routineLog'
  | 'attendanceRecord'
  | 'academicAssignment'
  | 'studySession'
  | 'flashcardDeck'
  | 'notification'

export type SyncStatus = 'synced' | 'pending' | 'sync_failed' | 'conflict'
export type MutationOp = 'create' | 'update' | 'delete'

export interface DesktopSessionUser {
  userId: string
  lifeFlowId: string
  name: string
  email: string
  role?: string
  avatar?: string
  currency?: string
  timezone?: string
  upiId?: string | null
  appearancePreferences?: Record<string, unknown>
  notificationPreferences?: Record<string, unknown>
  emailNotifications?: Record<string, unknown>
  dailyIntelligence?: Record<string, unknown>
  createdAt?: string
  updatedAt?: string
}

export interface DesktopSessionRecord {
  sid: string
  userId: string
  user: DesktopSessionUser
  remoteCookieHeader: string
  lastVerifiedAt: string
  offlineExpiresAt: string
  revoked: boolean
  createdAt: string
  updatedAt: string
}

export interface StoredEntityRow {
  entityId: string
  entityType: DesktopEntityType
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any>
  syncStatus: SyncStatus
  serverRevision: number
  deleted: boolean
  updatedAt: string
}

export interface StoredOutboxRow {
  id: number
  userId: string
  mutationId: string
  entityType: DesktopEntityType
  entityId: string
  operation: MutationOp
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>
  baseRevision: number
  queuedAt: string
  attempts: number
  nextRetryAt: string
  lastError: string | null
}

export interface StoredConflictRow {
  id: string
  userId: string
  entityType: DesktopEntityType
  entityId: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  localData: Record<string, any>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serverData: Record<string, any>
  detectedAt: string
  resolution: 'pending' | 'keep_local' | 'keep_server'
}

export interface StoredNotificationOutboxRow {
  id: string
  userId: string
  entityType: 'moneyRecord' | 'moneyPayment' | 'groupBill'
  entityId: string
  event: string
  metadata: Record<string, unknown>
  status: 'pending' | 'sent' | 'skipped' | 'failed'
  attempts: number
  nextRetryAt: string
  lastError: string | null
  createdAt: string
  updatedAt: string
}

interface SqliteStatementSync {
  run: (...params: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint }
  get: (...params: unknown[]) => Record<string, unknown> | undefined
  all: (...params: unknown[]) => Array<Record<string, unknown>>
}

interface SqliteDatabaseSync {
  exec: (sql: string) => void
  prepare: (sql: string) => SqliteStatementSync
  close: () => void
}

function openDatabaseSync(dbPath: string): SqliteDatabaseSync {
  // Loaded dynamically so desktop/tsconfig with @types/node@20 compiles cleanly while running on Node 24+ / Electron 45
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sqlite = require('node:sqlite') as {
    DatabaseSync: new (path: string) => SqliteDatabaseSync
  }
  return new sqlite.DatabaseSync(dbPath)
}

const OFFLINE_GRACE_MS = 14 * 24 * 60 * 60 * 1000 // 14 days for previously verified accounts

export class DesktopSqliteStore {
  private readonly db: SqliteDatabaseSync
  private readonly key: Buffer
  private closed = false
  private txDepth = 0

  constructor(dbPath: string, masterKey: Buffer) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.key = masterKey
    this.db = openDatabaseSync(dbPath)
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS desktop_sessions (
        sid TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        profile_enc TEXT NOT NULL,
        remote_cookie_enc TEXT NOT NULL,
        last_verified_at TEXT NOT NULL,
        offline_expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_desktop_sessions_user
        ON desktop_sessions(user_id, revoked);

      CREATE TABLE IF NOT EXISTS entities (
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        payload_enc TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'synced',
        server_revision INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, entity_type, entity_id)
      );

      CREATE INDEX IF NOT EXISTS idx_entities_user_type
        ON entities(user_id, entity_type, deleted);

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        mutation_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_enc TEXT NOT NULL,
        base_revision INTEGER NOT NULL DEFAULT 0,
        queued_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT NOT NULL,
        last_error TEXT,
        UNIQUE (user_id, mutation_id)
      );

      CREATE INDEX IF NOT EXISTS idx_sync_outbox_due
        ON sync_outbox(user_id, next_retry_at, id);

      CREATE TABLE IF NOT EXISTS sync_cursors (
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        last_pulled_at TEXT,
        last_pushed_at TEXT,
        PRIMARY KEY (user_id, entity_type)
      );

      CREATE TABLE IF NOT EXISTS sync_conflicts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        local_enc TEXT NOT NULL,
        server_enc TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        resolution TEXT NOT NULL DEFAULT 'pending'
      );

      CREATE INDEX IF NOT EXISTS idx_sync_conflicts_user
        ON sync_conflicts(user_id, resolution);

      CREATE TABLE IF NOT EXISTS tombstones (
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (user_id, entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS notification_outbox (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        event TEXT NOT NULL,
        metadata_enc TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at TEXT NOT NULL,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
        ON notification_outbox(user_id, status, next_retry_at);

      CREATE TABLE IF NOT EXISTS id_mappings (
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        local_id TEXT NOT NULL,
        server_id TEXT NOT NULL,
        PRIMARY KEY (user_id, entity_type, local_id)
      );

      CREATE TABLE IF NOT EXISTS kv_cache (
        user_id TEXT NOT NULL,
        cache_key TEXT NOT NULL,
        payload_enc TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, cache_key)
      );
    `)
  }

  isClosed(): boolean {
    return this.closed
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }

  withTransaction<T>(fn: () => T): T {
    const depth = this.txDepth
    const sp = `sp_${depth}`
    if (depth === 0) {
      this.db.exec('BEGIN IMMEDIATE')
    } else {
      this.db.exec(`SAVEPOINT ${sp}`)
    }
    this.txDepth++
    try {
      const result = fn()
      this.txDepth--
      if (depth === 0) {
        this.db.exec('COMMIT')
      } else {
        this.db.exec(`RELEASE SAVEPOINT ${sp}`)
      }
      return result
    } catch (err) {
      this.txDepth--
      try {
        if (depth === 0) {
          this.db.exec('ROLLBACK')
        } else {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`)
          this.db.exec(`RELEASE SAVEPOINT ${sp}`)
        }
      } catch {
        // Ignore secondary rollback failure
      }
      throw err
    }
  }

  // ── Session Management ──────────────────────────────────────────────────────

  createOrUpdateSession(params: {
    sid: string
    user: DesktopSessionUser
    remoteCookieHeader: string
    offlineGraceMs?: number
  }): DesktopSessionRecord {
    const now = new Date()
    const nowIso = now.toISOString()
    const expiresIso = new Date(
      now.getTime() + (params.offlineGraceMs ?? OFFLINE_GRACE_MS),
    ).toISOString()

    return this.withTransaction(() => {
      // One active desktop session slot for same sid; other users get clean separate sids
      const profileEnc = encryptJson(params.user, this.key)
      const cookieEnc = encryptJson({ cookie: params.remoteCookieHeader }, this.key)

      this.db
        .prepare(
          `INSERT INTO desktop_sessions (
            sid, user_id, profile_enc, remote_cookie_enc,
            last_verified_at, offline_expires_at, revoked, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
          ON CONFLICT(sid) DO UPDATE SET
            user_id = excluded.user_id,
            profile_enc = excluded.profile_enc,
            remote_cookie_enc = excluded.remote_cookie_enc,
            last_verified_at = excluded.last_verified_at,
            offline_expires_at = excluded.offline_expires_at,
            revoked = 0,
            updated_at = excluded.updated_at`,
        )
        .run(
          params.sid,
          params.user.userId,
          profileEnc,
          cookieEnc,
          nowIso,
          expiresIso,
          nowIso,
          nowIso,
        )

      return {
        sid: params.sid,
        userId: params.user.userId,
        user: params.user,
        remoteCookieHeader: params.remoteCookieHeader,
        lastVerifiedAt: nowIso,
        offlineExpiresAt: expiresIso,
        revoked: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
    })
  }

  getSessionBySid(sid: string): DesktopSessionRecord | null {
    if (!sid) return null
    const row = this.db
      .prepare('SELECT * FROM desktop_sessions WHERE sid = ?')
      .get(sid)
    if (!row) return null
    return this.decodeSessionRow(row)
  }

  getActiveSession(): DesktopSessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM desktop_sessions
         WHERE revoked = 0
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get()
    if (!row) return null
    const decoded = this.decodeSessionRow(row)
    if (!decoded) return null
    if (Date.now() > Date.parse(decoded.offlineExpiresAt)) {
      return null
    }
    return decoded
  }

  listActiveSessions(): DesktopSessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM desktop_sessions WHERE revoked = 0 ORDER BY updated_at DESC')
      .all()
    const out: DesktopSessionRecord[] = []
    for (const r of rows) {
      const dec = this.decodeSessionRow(r)
      if (dec && Date.now() <= Date.parse(dec.offlineExpiresAt)) {
        out.push(dec)
      }
    }
    return out
  }

  updateSessionUser(sid: string, user: DesktopSessionUser, remoteCookieHeader?: string): void {
    const existing = this.getSessionBySid(sid)
    if (!existing || existing.revoked) return
    const now = new Date()
    const nowIso = now.toISOString()
    const expiresIso = new Date(now.getTime() + OFFLINE_GRACE_MS).toISOString()
    const profileEnc = encryptJson(user, this.key)
    const cookieEnc = encryptJson(
      { cookie: remoteCookieHeader ?? existing.remoteCookieHeader },
      this.key,
    )
    this.db
      .prepare(
        `UPDATE desktop_sessions
         SET profile_enc = ?, remote_cookie_enc = ?, last_verified_at = ?, offline_expires_at = ?, updated_at = ?
         WHERE sid = ?`,
      )
      .run(profileEnc, cookieEnc, nowIso, expiresIso, nowIso, sid)
  }

  updateSessionCookie(sid: string, remoteCookieHeader: string): void {
    const existing = this.getSessionBySid(sid)
    if (!existing || existing.revoked) return
    if (remoteCookieHeader === existing.remoteCookieHeader) return
    const now = new Date()
    const nowIso = now.toISOString()
    const expiresIso = new Date(now.getTime() + OFFLINE_GRACE_MS).toISOString()
    const cookieEnc = encryptJson({ cookie: remoteCookieHeader }, this.key)
    this.db
      .prepare(
        `UPDATE desktop_sessions
         SET remote_cookie_enc = ?, last_verified_at = ?, offline_expires_at = ?, updated_at = ?
         WHERE sid = ?`,
      )
      .run(cookieEnc, nowIso, expiresIso, nowIso, sid)
  }

  revokeSessionBySid(sid: string): void {
    const nowIso = new Date().toISOString()
    this.db
      .prepare('UPDATE desktop_sessions SET revoked = 1, remote_cookie_enc = ?, updated_at = ? WHERE sid = ?')
      .run(encryptJson({ cookie: '' }, this.key), nowIso, sid)
  }

  revokeSessionsByUser(userId: string): void {
    const nowIso = new Date().toISOString()
    this.db
      .prepare('UPDATE desktop_sessions SET revoked = 1, remote_cookie_enc = ?, updated_at = ? WHERE user_id = ?')
      .run(encryptJson({ cookie: '' }, this.key), nowIso, userId)
  }

  private decodeSessionRow(row: Record<string, unknown>): DesktopSessionRecord | null {
    try {
      const revoked = Number(row.revoked) === 1
      if (revoked) return null
      const user = decryptJson<DesktopSessionUser>(String(row.profile_enc), this.key)
      const cookieObj = decryptJson<{ cookie: string }>(
        String(row.remote_cookie_enc),
        this.key,
      )
      return {
        sid: String(row.sid),
        userId: String(row.user_id),
        user,
        remoteCookieHeader: cookieObj.cookie ?? '',
        lastVerifiedAt: String(row.last_verified_at),
        offlineExpiresAt: String(row.offline_expires_at),
        revoked: false,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }
    } catch {
      return null
    }
  }

  // ── Entity CRUD & Outbox Queue ──────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  listEntities<T = Record<string, any>>(
    userId: string,
    entityType: DesktopEntityType,
    includeDeleted = false,
  ): Array<T & { _id: string; serverRevision: number; syncStatus: SyncStatus; deleted: boolean }> {
    const rows = includeDeleted
      ? this.db
          .prepare('SELECT * FROM entities WHERE user_id = ? AND entity_type = ?')
          .all(userId, entityType)
      : this.db
          .prepare('SELECT * FROM entities WHERE user_id = ? AND entity_type = ? AND deleted = 0')
          .all(userId, entityType)

    const result: Array<
      T & { _id: string; serverRevision: number; syncStatus: SyncStatus; deleted: boolean }
    > = []
    for (const row of rows) {
      const data = decryptJson<Record<string, unknown>>(String(row.payload_enc), this.key)
      result.push({
        ...(data as T),
        _id: String(row.entity_id),
        serverRevision: Number(row.server_revision ?? 0),
        syncStatus: String(row.sync_status) as SyncStatus,
        deleted: Number(row.deleted) === 1,
      })
    }
    return result
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getEntity<T = Record<string, any>>(
    userId: string,
    entityType: DesktopEntityType,
    entityId: string,
    includeDeleted = false,
  ): (T & { _id: string; serverRevision: number; syncStatus: SyncStatus; deleted: boolean }) | null {
    const row = includeDeleted
      ? this.db
          .prepare('SELECT * FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
          .get(userId, entityType, entityId)
      : this.db
          .prepare(
            'SELECT * FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ? AND deleted = 0',
          )
          .get(userId, entityType, entityId)

    if (!row) {
      // Check ID mapping in case caller queried with an older local_ id after background sync
      const mapped = this.resolveMappedId(userId, entityType, entityId)
      if (mapped && mapped !== entityId) {
        return this.getEntity<T>(userId, entityType, mapped, includeDeleted)
      }
      return null
    }

    const data = decryptJson<Record<string, unknown>>(String(row.payload_enc), this.key)
    return {
      ...(data as T),
      _id: String(row.entity_id),
      serverRevision: Number(row.server_revision ?? 0),
      syncStatus: String(row.sync_status) as SyncStatus,
      deleted: Number(row.deleted) === 1,
    }
  }

  resolveMappedId(
    userId: string,
    entityType: DesktopEntityType,
    id: string,
  ): string {
    if (!id.startsWith('local_')) return id
    const row = this.db
      .prepare(
        'SELECT server_id FROM id_mappings WHERE user_id = ? AND entity_type = ? AND local_id = ?',
      )
      .get(userId, entityType, id)
    return row ? String(row.server_id) : id
  }

  upsertSyncedEntities(
    userId: string,
    entityType: DesktopEntityType,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    records: Array<Record<string, any>>,
  ): void {
    if (records.length === 0) return

    this.withTransaction(() => {
      const pendingRows = this.db
        .prepare(
          'SELECT DISTINCT entity_id FROM sync_outbox WHERE user_id = ? AND entity_type = ?',
        )
        .all(userId, entityType)
      const pendingSet = new Set(pendingRows.map((r) => String(r.entity_id)))
      const nowIso = new Date().toISOString()

      for (const rec of records) {
        const entityId = String(rec._id)
        if (!entityId) continue

        if (rec.deleted) {
          this.db
            .prepare(
              `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
            )
            .run(userId, entityType, entityId, String(rec.updatedAt ?? nowIso))

          if (!pendingSet.has(entityId)) {
            this.db
              .prepare(
                'DELETE FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
              )
              .run(userId, entityType, entityId)
          }
          continue
        }

        // Respect local tombstone so an older pull page cannot resurrect a deleted item
        const hasTombstone = this.db
          .prepare(
            'SELECT 1 FROM tombstones WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
          )
          .get(userId, entityType, entityId)
        if (hasTombstone) continue

        // Do not clobber unpushed local mutations
        if (pendingSet.has(entityId)) continue

        const payloadEnc = encryptJson(rec, this.key)
        this.db
          .prepare(
            `INSERT INTO entities (
              user_id, entity_type, entity_id, payload_enc,
              sync_status, server_revision, deleted, updated_at
            ) VALUES (?, ?, ?, ?, 'synced', ?, 0, ?)
            ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET
              payload_enc = excluded.payload_enc,
              sync_status = CASE
                WHEN entities.sync_status = 'conflict' THEN 'conflict'
                ELSE 'synced'
              END,
              server_revision = excluded.server_revision,
              deleted = 0,
              updated_at = excluded.updated_at`,
          )
          .run(
            userId,
            entityType,
            entityId,
            payloadEnc,
            Number(rec.serverRevision ?? 0),
            String(rec.updatedAt ?? nowIso),
          )
      }
    })
  }

  /**
   * Perform an offline/local mutation atomically: updates encrypted entity row,
   * records tombstone on deletes, and enqueues compacted outbox operation.
   */
  queueLocalMutation(params: {
    userId: string
    entityType: DesktopEntityType
    entityId: string
    operation: MutationOp
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recordData: Record<string, any>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    outboxPayload: Record<string, any>
    baseRevision?: number
    enqueueOutbox?: boolean
  }): string {
    const nowIso = new Date().toISOString()
    const mutationId = crypto.randomUUID()

    this.withTransaction(() => {
      const existingRow = this.db
        .prepare(
          'SELECT server_revision FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
        )
        .get(params.userId, params.entityType, params.entityId)
      const baseRevision =
        params.baseRevision ?? (existingRow ? Number(existingRow.server_revision ?? 0) : 0)

      if (params.operation === 'delete') {
        this.db
          .prepare(
            `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
          )
          .run(params.userId, params.entityType, params.entityId, nowIso)

        this.db
          .prepare(
            `INSERT INTO entities (
              user_id, entity_type, entity_id, payload_enc,
              sync_status, server_revision, deleted, updated_at
            ) VALUES (?, ?, ?, ?, 'pending', ?, 1, ?)
            ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET
              payload_enc = excluded.payload_enc,
              sync_status = 'pending',
              deleted = 1,
              updated_at = excluded.updated_at`,
          )
          .run(
            params.userId,
            params.entityType,
            params.entityId,
            encryptJson({ ...params.recordData, deleted: true, updatedAt: nowIso }, this.key),
            baseRevision,
            nowIso,
          )
      } else {
        this.db
          .prepare(
            'DELETE FROM tombstones WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
          )
          .run(params.userId, params.entityType, params.entityId)

        this.db
          .prepare(
            `INSERT INTO entities (
              user_id, entity_type, entity_id, payload_enc,
              sync_status, server_revision, deleted, updated_at
            ) VALUES (?, ?, ?, ?, 'pending', ?, 0, ?)
            ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET
              payload_enc = excluded.payload_enc,
              sync_status = 'pending',
              deleted = 0,
              updated_at = excluded.updated_at`,
          )
          .run(
            params.userId,
            params.entityType,
            params.entityId,
            encryptJson({ ...params.recordData, updatedAt: nowIso }, this.key),
            baseRevision,
            nowIso,
          )
      }

      if (params.enqueueOutbox === false) return

      // Coalesce pending operations on the exact same entity inside the outbox cleanly
      const existingOutbox = this.db
        .prepare(
          'SELECT id, operation FROM sync_outbox WHERE user_id = ? AND entity_type = ? AND entity_id = ? ORDER BY id ASC LIMIT 1',
        )
        .get(params.userId, params.entityType, params.entityId)

      if (existingOutbox) {
        const existingOp = String(existingOutbox.operation) as MutationOp
        const outboxRowId = Number(existingOutbox.id)
        if (existingOp === 'create' && params.operation === 'delete') {
          // Never existed on server: remove outbox create & local tombstone cleanup suffices
          this.db.prepare('DELETE FROM sync_outbox WHERE user_id = ? AND id = ?').run(params.userId, outboxRowId)
          this.db
            .prepare('DELETE FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
            .run(params.userId, params.entityType, params.entityId)
          return
        }

        const mergedOp: MutationOp =
          existingOp === 'create' && params.operation === 'update'
            ? 'create'
            : params.operation
        this.db
          .prepare(
            `UPDATE sync_outbox
             SET mutation_id = ?, operation = ?, payload_enc = ?, queued_at = ?, next_retry_at = ?, last_error = NULL
             WHERE user_id = ? AND id = ?`,
          )
          .run(
            mutationId,
            mergedOp,
            encryptJson(params.outboxPayload, this.key),
            nowIso,
            nowIso,
            params.userId,
            outboxRowId,
          )
        return
      }

      this.db
        .prepare(
          `INSERT INTO sync_outbox (
            user_id, mutation_id, entity_type, entity_id, operation,
            payload_enc, base_revision, queued_at, attempts, next_retry_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          params.userId,
          mutationId,
          params.entityType,
          params.entityId,
          params.operation,
          encryptJson(params.outboxPayload, this.key),
          baseRevision,
          nowIso,
          nowIso,
        )
    })

    return mutationId
  }

  markEntitySynced(
    userId: string,
    entityType: DesktopEntityType,
    entityId: string,
    newRevision: number,
    serverUpdatedAt?: string,
  ): void {
    const existing = this.getEntity(userId, entityType, entityId, true)
    const nowIso = serverUpdatedAt ?? new Date().toISOString()
    if (!existing) return
    if (existing.deleted) {
      this.db
        .prepare('DELETE FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
        .run(userId, entityType, entityId)
      return
    }

    const updated = {
      ...existing,
      serverRevision: newRevision,
      syncStatus: 'synced' as const,
      updatedAt: nowIso,
    }
    this.db
      .prepare(
        `UPDATE entities
         SET payload_enc = ?, sync_status = 'synced', server_revision = ?, updated_at = ?
         WHERE user_id = ? AND entity_type = ? AND entity_id = ?`,
      )
      .run(
        encryptJson(updated, this.key),
        newRevision,
        nowIso,
        userId,
        entityType,
        entityId,
      )
  }

  /**
   * Atomically swap a local_* entity ID to its MongoDB serverId across:
   * - entities table & id_mappings
   * - child entity foreign keys (personId, moneyRecordId, projectId, groupBill.people[].personId)
   * - pending sync_outbox entries (entity_id and payload foreign keys)
   * - notification_outbox entries
   */
  replaceLocalId(
    userId: string,
    entityType: DesktopEntityType,
    localId: string,
    serverId: string,
    newRevision: number,
    serverUpdatedAt?: string,
  ): void {
    const nowIso = serverUpdatedAt ?? new Date().toISOString()

    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO id_mappings (user_id, entity_type, local_id, server_id)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, entity_type, local_id) DO UPDATE SET server_id = excluded.server_id`,
        )
        .run(userId, entityType, localId, serverId)

      const row = this.db
        .prepare(
          'SELECT * FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
        )
        .get(userId, entityType, localId)

      if (row) {
        const data = decryptJson<Record<string, unknown>>(String(row.payload_enc), this.key)
        const updated = {
          ...data,
          _id: serverId,
          serverRevision: newRevision,
          syncStatus: 'synced',
          updatedAt: nowIso,
        }
        this.db
          .prepare('DELETE FROM entities WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
          .run(userId, entityType, localId)
        this.db
          .prepare(
            `INSERT INTO entities (
              user_id, entity_type, entity_id, payload_enc,
              sync_status, server_revision, deleted, updated_at
            ) VALUES (?, ?, ?, ?, 'synced', ?, ?, ?)
            ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET
              payload_enc = excluded.payload_enc,
              sync_status = 'synced',
              server_revision = excluded.server_revision,
              updated_at = excluded.updated_at`,
          )
          .run(
            userId,
            entityType,
            serverId,
            encryptJson(updated, this.key),
            newRevision,
            Number(row.deleted ?? 0),
            nowIso,
          )
      }

      // Cascade foreign-key remapping in entities for this user
      const childTypes: DesktopEntityType[] =
        entityType === 'person'
          ? ['moneyRecord', 'groupBill']
          : entityType === 'moneyRecord'
            ? ['moneyPayment']
            : entityType === 'project'
              ? ['note', 'task', 'projectMessage']
              : entityType === 'habit'
                ? ['habitLog']
                : []

      for (const childType of childTypes) {
        const childRows = this.db
          .prepare('SELECT entity_id, payload_enc FROM entities WHERE user_id = ? AND entity_type = ?')
          .all(userId, childType)
        for (const cr of childRows) {
          const obj = decryptJson<Record<string, unknown>>(String(cr.payload_enc), this.key)
          let changed = false
          if (entityType === 'person') {
            if (obj.personId === localId) {
              obj.personId = serverId
              changed = true
            }
            if (Array.isArray(obj.people)) {
              for (const p of obj.people as Array<Record<string, unknown>>) {
                if (p.personId === localId) {
                  p.personId = serverId
                  changed = true
                }
              }
            }
          } else if (entityType === 'moneyRecord' && obj.moneyRecordId === localId) {
            obj.moneyRecordId = serverId
            changed = true
          } else if (entityType === 'project' && obj.projectId === localId) {
            obj.projectId = serverId
            changed = true
          } else if (entityType === 'habit' && obj.habitId === localId) {
            obj.habitId = serverId
            changed = true
          }
          if (changed) {
            this.db
              .prepare(
                'UPDATE entities SET payload_enc = ? WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
              )
              .run(encryptJson(obj, this.key), userId, childType, String(cr.entity_id))
          }
        }
      }

      // Remap pending outbox entries and their foreign keys
      const outboxRows = this.db
        .prepare('SELECT id, entity_id, payload_enc FROM sync_outbox WHERE user_id = ?')
        .all(userId)
      for (const ob of outboxRows) {
        const payload = decryptJson<Record<string, unknown>>(String(ob.payload_enc), this.key)
        let changed = false
        let newEntityId = String(ob.entity_id)
        if (newEntityId === localId) {
          newEntityId = serverId
          changed = true
        }
        if (payload.personId === localId) {
          payload.personId = serverId
          changed = true
        }
        if (payload.moneyRecordId === localId) {
          payload.moneyRecordId = serverId
          changed = true
        }
        if (payload.projectId === localId) {
          payload.projectId = serverId
          changed = true
        }
        if (payload.habitId === localId) {
          payload.habitId = serverId
          changed = true
        }
        if (Array.isArray(payload.people)) {
          for (const p of payload.people as Array<Record<string, unknown>>) {
            if (p.personId === localId) {
              p.personId = serverId
              changed = true
            }
          }
        }
        if (changed) {
          this.db
            .prepare('UPDATE sync_outbox SET entity_id = ?, payload_enc = ? WHERE id = ? AND user_id = ?')
            .run(newEntityId, encryptJson(payload, this.key), Number(ob.id), userId)
        }
      }

      // Remap notification outbox entityId
      this.db
        .prepare('UPDATE notification_outbox SET entity_id = ? WHERE user_id = ? AND entity_id = ?')
        .run(serverId, userId, localId)
    })
  }

  // ── Outbox Queries & Ack ────────────────────────────────────────────────────

  getDueOutbox(userId: string, limit = 30): StoredOutboxRow[] {
    const nowIso = new Date().toISOString()
    const rows = this.db
      .prepare(
        `SELECT * FROM sync_outbox
         WHERE user_id = ? AND next_retry_at <= ?
         ORDER BY id ASC
         LIMIT ?`,
      )
      .all(userId, nowIso, limit)

    return rows.map((row) => ({
      id: Number(row.id),
      userId: String(row.user_id),
      mutationId: String(row.mutation_id),
      entityType: String(row.entity_type) as DesktopEntityType,
      entityId: String(row.entity_id),
      operation: String(row.operation) as MutationOp,
      payload: decryptJson<Record<string, unknown>>(String(row.payload_enc), this.key),
      baseRevision: Number(row.base_revision ?? 0),
      queuedAt: String(row.queued_at),
      attempts: Number(row.attempts ?? 0),
      nextRetryAt: String(row.next_retry_at),
      lastError: row.last_error ? String(row.last_error) : null,
    }))
  }

  ackOutboxMutation(userId: string, mutationId: string): void {
    this.db
      .prepare('DELETE FROM sync_outbox WHERE user_id = ? AND mutation_id = ?')
      .run(userId, mutationId)
  }

  scheduleOutboxRetry(
    userId: string,
    mutationId: string,
    errorMessage: string,
  ): { attempts: number; exhausted: boolean } {
    const row = this.db
      .prepare('SELECT attempts FROM sync_outbox WHERE user_id = ? AND mutation_id = ?')
      .get(userId, mutationId)
    const attempts = (row ? Number(row.attempts ?? 0) : 0) + 1
    if (attempts >= 8) {
      return { attempts, exhausted: true }
    }
    const backoffMs = Math.min(2_000 * Math.pow(2, attempts - 1), 15 * 60 * 1000)
    const nextRetryAt = new Date(Date.now() + backoffMs).toISOString()
    this.db
      .prepare(
        'UPDATE sync_outbox SET attempts = ?, next_retry_at = ?, last_error = ? WHERE user_id = ? AND mutation_id = ?',
      )
      .run(attempts, nextRetryAt, errorMessage.slice(0, 300), userId, mutationId)
    return { attempts, exhausted: false }
  }

  countPendingOutbox(userId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM sync_outbox WHERE user_id = ?')
      .get(userId)
    return Number(row?.cnt ?? 0)
  }

  countPendingNotifications(userId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM notification_outbox WHERE user_id = ? AND status IN ('pending','failed')")
      .get(userId)
    return Number(row?.cnt ?? 0)
  }

  // ── Cursors ─────────────────────────────────────────────────────────────────

  getCursor(userId: string, entityType: DesktopEntityType): string | null {
    const row = this.db
      .prepare('SELECT last_pulled_at FROM sync_cursors WHERE user_id = ? AND entity_type = ?')
      .get(userId, entityType)
    return row?.last_pulled_at ? String(row.last_pulled_at) : null
  }

  setCursor(userId: string, entityType: DesktopEntityType, lastPulledAt: string): void {
    this.db
      .prepare(
        `INSERT INTO sync_cursors (user_id, entity_type, last_pulled_at, last_pushed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, entity_type) DO UPDATE SET last_pulled_at = excluded.last_pulled_at`,
      )
      .run(userId, entityType, lastPulledAt, new Date().toISOString())
  }

  // ── Conflicts ───────────────────────────────────────────────────────────────

  recordConflict(params: {
    userId: string
    entityType: DesktopEntityType
    entityId: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    localData: Record<string, any>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    serverData: Record<string, any>
  }): StoredConflictRow {
    const id = `${params.entityType}:${params.entityId}`
    const nowIso = new Date().toISOString()
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO sync_conflicts (
            id, user_id, entity_type, entity_id, local_enc, server_enc, detected_at, resolution
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
          ON CONFLICT(id) DO UPDATE SET
            local_enc = excluded.local_enc,
            server_enc = excluded.server_enc,
            detected_at = excluded.detected_at,
            resolution = 'pending'`,
        )
        .run(
          id,
          params.userId,
          params.entityType,
          params.entityId,
          encryptJson(params.localData, this.key),
          encryptJson(params.serverData, this.key),
          nowIso,
        )

      this.db
        .prepare(
          `UPDATE entities
           SET sync_status = 'conflict'
           WHERE user_id = ? AND entity_type = ? AND entity_id = ?`,
        )
        .run(params.userId, params.entityType, params.entityId)
    })

    return {
      id,
      userId: params.userId,
      entityType: params.entityType,
      entityId: params.entityId,
      localData: params.localData,
      serverData: params.serverData,
      detectedAt: nowIso,
      resolution: 'pending',
    }
  }

  listConflicts(userId: string, onlyPending = true): StoredConflictRow[] {
    const rows = onlyPending
      ? this.db
          .prepare("SELECT * FROM sync_conflicts WHERE user_id = ? AND resolution = 'pending' ORDER BY detected_at DESC")
          .all(userId)
      : this.db
          .prepare('SELECT * FROM sync_conflicts WHERE user_id = ? ORDER BY detected_at DESC')
          .all(userId)

    return rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      entityType: String(row.entity_type) as DesktopEntityType,
      entityId: String(row.entity_id),
      localData: decryptJson<Record<string, unknown>>(String(row.local_enc), this.key),
      serverData: decryptJson<Record<string, unknown>>(String(row.server_enc), this.key),
      detectedAt: String(row.detected_at),
      resolution: String(row.resolution) as 'pending' | 'keep_local' | 'keep_server',
    }))
  }

  resolveConflict(
    userId: string,
    conflictId: string,
    resolution: 'keep_local' | 'keep_server',
  ): StoredConflictRow | null {
    const row = this.db
      .prepare('SELECT * FROM sync_conflicts WHERE id = ? AND user_id = ?')
      .get(conflictId, userId)
    if (!row) return null

    const entityType = String(row.entity_type) as DesktopEntityType
    const entityId = String(row.entity_id)
    const localData = decryptJson<Record<string, unknown>>(String(row.local_enc), this.key)
    const serverData = decryptJson<Record<string, unknown>>(String(row.server_enc), this.key)
    const serverRevision = Number(serverData.serverRevision ?? 0)
    const nowIso = new Date().toISOString()

    this.withTransaction(() => {
      this.db
        .prepare('UPDATE sync_conflicts SET resolution = ? WHERE id = ? AND user_id = ?')
        .run(resolution, conflictId, userId)

      if (resolution === 'keep_server') {
        this.db
          .prepare(
            `UPDATE entities
             SET payload_enc = ?, sync_status = 'synced', server_revision = ?, deleted = ?, updated_at = ?
             WHERE user_id = ? AND entity_type = ? AND entity_id = ?`,
          )
          .run(
            encryptJson({ ...serverData, syncStatus: 'synced' }, this.key),
            serverRevision,
            serverData.deleted ? 1 : 0,
            String(serverData.updatedAt ?? nowIso),
            userId,
            entityType,
            entityId,
          )
        this.db
          .prepare('DELETE FROM sync_outbox WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
          .run(userId, entityType, entityId)
      } else {
        // Re-queue update with latest serverRevision as baseRevision so server accepts on next sync
        const updatedLocal = { ...localData, serverRevision, syncStatus: 'pending', updatedAt: nowIso }
        this.db
          .prepare(
            `UPDATE entities
             SET payload_enc = ?, sync_status = 'pending', server_revision = ?, updated_at = ?
             WHERE user_id = ? AND entity_type = ? AND entity_id = ?`,
          )
          .run(
            encryptJson(updatedLocal, this.key),
            serverRevision,
            nowIso,
            userId,
            entityType,
            entityId,
          )

        this.db
          .prepare('DELETE FROM sync_outbox WHERE user_id = ? AND entity_type = ? AND entity_id = ?')
          .run(userId, entityType, entityId)

        this.db
          .prepare(
            `INSERT INTO sync_outbox (
              user_id, mutation_id, entity_type, entity_id, operation,
              payload_enc, base_revision, queued_at, attempts, next_retry_at
            ) VALUES (?, ?, ?, ?, 'update', ?, ?, ?, 0, ?)`,
          )
          .run(
            userId,
            crypto.randomUUID(),
            entityType,
            entityId,
            encryptJson(updatedLocal, this.key),
            serverRevision,
            nowIso,
            nowIso,
          )
      }
    })

    return {
      id: String(row.id),
      userId,
      entityType,
      entityId,
      localData,
      serverData,
      detectedAt: String(row.detected_at),
      resolution,
    }
  }

  countPendingConflicts(userId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM sync_conflicts WHERE user_id = ? AND resolution = 'pending'")
      .get(userId)
    return Number(row?.cnt ?? 0)
  }

  // ── Gmail Notification Outbox ───────────────────────────────────────────────

  enqueueNotification(params: {
    userId: string
    entityType: 'moneyRecord' | 'moneyPayment' | 'groupBill'
    entityId: string
    event: string
    metadata: Record<string, unknown>
  }): StoredNotificationOutboxRow {
    const id = crypto.randomUUID()
    const nowIso = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO notification_outbox (
          id, user_id, entity_type, entity_id, event, metadata_enc,
          status, attempts, next_retry_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
      )
      .run(
        id,
        params.userId,
        params.entityType,
        params.entityId,
        params.event,
        encryptJson(params.metadata, this.key),
        nowIso,
        nowIso,
        nowIso,
      )

    return {
      id,
      userId: params.userId,
      entityType: params.entityType,
      entityId: params.entityId,
      event: params.event,
      metadata: params.metadata,
      status: 'pending',
      attempts: 0,
      nextRetryAt: nowIso,
      lastError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }
  }

  getDueNotifications(userId: string, limit = 20): StoredNotificationOutboxRow[] {
    const nowIso = new Date().toISOString()
    const rows = this.db
      .prepare(
        `SELECT * FROM notification_outbox
         WHERE user_id = ? AND status IN ('pending', 'failed') AND next_retry_at <= ? AND attempts < 8
         ORDER BY created_at ASC
         LIMIT ?`,
      )
      .all(userId, nowIso, limit)

    return rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      entityType: String(row.entity_type) as 'moneyRecord' | 'moneyPayment' | 'groupBill',
      entityId: String(row.entity_id),
      event: String(row.event),
      metadata: decryptJson<Record<string, unknown>>(String(row.metadata_enc), this.key),
      status: String(row.status) as 'pending' | 'sent' | 'skipped' | 'failed',
      attempts: Number(row.attempts ?? 0),
      nextRetryAt: String(row.next_retry_at),
      lastError: row.last_error ? String(row.last_error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }))
  }

  getLatestNotificationStatusMap(
    userId: string,
  ): Map<string, { status: 'pending' | 'sent' | 'skipped' | 'failed'; event: string; error?: string; sentAt?: string }> {
    const rows = this.db
      .prepare(
        'SELECT entity_id, event, status, last_error, updated_at FROM notification_outbox WHERE user_id = ? ORDER BY created_at ASC',
      )
      .all(userId)
    const map = new Map<
      string,
      { status: 'pending' | 'sent' | 'skipped' | 'failed'; event: string; error?: string; sentAt?: string }
    >()
    for (const row of rows) {
      map.set(String(row.entity_id), {
        status: String(row.status) as 'pending' | 'sent' | 'skipped' | 'failed',
        event: String(row.event),
        ...(row.last_error ? { error: String(row.last_error) } : {}),
        ...(String(row.status) === 'sent' ? { sentAt: String(row.updated_at) } : {}),
      })
    }
    return map
  }

  markNotificationDelivered(
    userId: string,
    id: string,
    status: 'sent' | 'skipped',
  ): void {
    const nowIso = new Date().toISOString()
    this.db
      .prepare(
        'UPDATE notification_outbox SET status = ?, last_error = NULL, updated_at = ? WHERE user_id = ? AND id = ?',
      )
      .run(status, nowIso, userId, id)
  }

  scheduleNotificationRetry(userId: string, id: string, errorMessage: string): void {
    const row = this.db
      .prepare('SELECT attempts FROM notification_outbox WHERE user_id = ? AND id = ?')
      .get(userId, id)
    const attempts = (row ? Number(row.attempts ?? 0) : 0) + 1
    const backoffMs = Math.min(5_000 * Math.pow(2, attempts - 1), 30 * 60 * 1000)
    const nowIso = new Date().toISOString()
    const nextRetryAt = new Date(Date.now() + backoffMs).toISOString()
    this.db
      .prepare(
        `UPDATE notification_outbox
         SET status = 'failed', attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(attempts, nextRetryAt, errorMessage.slice(0, 300), nowIso, userId, id)
  }

  // ── Key/Value Cache & Cleanup ───────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setCache<T = any>(userId: string, key: string, value: T): void {
    this.db
      .prepare(
        `INSERT INTO kv_cache (user_id, cache_key, payload_enc, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, cache_key) DO UPDATE SET
           payload_enc = excluded.payload_enc,
           updated_at = excluded.updated_at`,
      )
      .run(userId, key, encryptJson(value, this.key), new Date().toISOString())
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getCache<T = any>(userId: string, key: string): T | null {
    const row = this.db
      .prepare('SELECT payload_enc FROM kv_cache WHERE user_id = ? AND cache_key = ?')
      .get(userId, key)
    if (!row) return null
    try {
      return decryptJson<T>(String(row.payload_enc), this.key)
    } catch {
      return null
    }
  }

  clearAllUserOfflineData(userId: string): void {
    this.withTransaction(() => {
      for (const table of [
        'entities',
        'sync_outbox',
        'sync_cursors',
        'sync_conflicts',
        'tombstones',
        'notification_outbox',
        'id_mappings',
        'kv_cache',
      ]) {
        this.db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(userId)
      }
      this.revokeSessionsByUser(userId)
    })
  }
}
