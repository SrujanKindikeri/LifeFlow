import type {
  ActivityRecord,
  BudgetSummary,
  DashboardPayload,
  MutationOp,
  NoteRecord,
  NotificationItem,
  PendingMutation,
  SyncEntityType,
  SyncStatus,
  TransactionRecord,
} from '../types'

export interface SqlDatabaseAdapter {
  execSync(sql: string): void
  runSync(sql: string, ...params: unknown[]): { changes: number; lastInsertRowId?: number }
  getFirstSync<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | null
  getAllSync<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[]
}

export function generateUuid(): string {
  const c = globalThis.crypto as { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } | undefined
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function newLocalEntityId(): string {
  return `local_${generateUuid()}`
}

export class MobileOfflineDatabase {
  private readonly db: SqlDatabaseAdapter

  constructor(adapter: SqlDatabaseAdapter) {
    this.db = adapter
    this.initSchema()
  }

  private initSchema(): void {
    this.db.execSync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS transactions (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        entry_type TEXT NOT NULL DEFAULT 'expense',
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        description TEXT,
        date TEXT NOT NULL,
        payment_method TEXT,
        source TEXT NOT NULL DEFAULT 'personal',
        server_revision INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'synced',
        deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id)
      );

      CREATE INDEX IF NOT EXISTS idx_tx_user_date
        ON transactions(user_id, deleted, date DESC);

      CREATE TABLE IF NOT EXISTS notes (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        server_revision INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'synced',
        deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id)
      );

      CREATE INDEX IF NOT EXISTS idx_notes_user_updated
        ON notes(user_id, deleted, pinned DESC, updated_at DESC);

      CREATE TABLE IF NOT EXISTS budgets (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        spent REAL NOT NULL DEFAULT 0,
        remaining REAL NOT NULL DEFAULT 0,
        pct INTEGER NOT NULL DEFAULT 0,
        over_budget INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'INR',
        month TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id)
      );

      CREATE TABLE IF NOT EXISTS notifications (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'general',
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id)
      );

      CREATE TABLE IF NOT EXISTS activities (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id)
      );

      CREATE TABLE IF NOT EXISTS dashboard_cache (
        user_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pending_mutations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        mutation_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        base_revision INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (user_id, mutation_id)
      );

      CREATE INDEX IF NOT EXISTS idx_outbox_due
        ON pending_mutations(user_id, next_retry_at, id);

      CREATE TABLE IF NOT EXISTS tombstones (
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (user_id, entity_type, entity_id)
      );

      CREATE TABLE IF NOT EXISTS sync_meta (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
      );

      CREATE TABLE IF NOT EXISTS conflicts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        local_json TEXT NOT NULL,
        server_json TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        resolution TEXT NOT NULL DEFAULT 'pending'
      );
    `)
  }

  // ── Sync metadata & cursors ─────────────────────────────────────────────────

  getMeta(userId: string, key: string): string | null {
    const row = this.db.getFirstSync<{ value: string }>(
      'SELECT value FROM sync_meta WHERE user_id = ? AND key = ?',
      userId,
      key,
    )
    return row?.value ?? null
  }

  setMeta(userId: string, key: string, value: string): void {
    this.db.runSync(
      `INSERT INTO sync_meta (user_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
      userId,
      key,
      value,
    )
  }

  // ── Transactions (Expenses & Income) ────────────────────────────────────────

  listTransactions(
    userId: string,
    filters?: {
      month?: string
      category?: string
      entryType?: 'expense' | 'income'
      search?: string
    },
  ): TransactionRecord[] {
    const rows = this.db.getAllSync<{
      user_id: string
      id: string
      entry_type: 'expense' | 'income'
      amount: number
      category: string
      description: string | null
      date: string
      payment_method: string | null
      source: 'personal' | 'group_bill' | 'subscription'
      server_revision: number
      sync_status: SyncStatus
      created_at: string
      updated_at: string
    }>(
      `SELECT * FROM transactions WHERE user_id = ? AND deleted = 0 ORDER BY date DESC, updated_at DESC`,
      userId,
    )

    return rows
      .map((r) => ({
        _id: r.id,
        userId: r.user_id,
        entryType: r.entry_type ?? 'expense',
        amount: r.amount,
        category: r.category as TransactionRecord['category'],
        description: r.description ?? undefined,
        date: r.date,
        paymentMethod: (r.payment_method ?? undefined) as TransactionRecord['paymentMethod'],
        source: r.source ?? 'personal',
        serverRevision: r.server_revision ?? 0,
        syncStatus: r.sync_status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }))
      .filter((item) => {
        if (filters?.month && !item.date.startsWith(filters.month)) return false
        if (filters?.category && item.category !== filters.category) return false
        if (filters?.entryType && item.entryType !== filters.entryType) return false
        if (filters?.search) {
          const q = filters.search.toLowerCase().trim()
          const hay = `${item.description ?? ''} ${item.category} ${item.date}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
  }

  upsertSyncedTransactions(userId: string, items: TransactionRecord[]): void {
    for (const item of items) {
      if (this.hasTombstone(userId, 'expense', item._id)) continue
      // Do not overwrite locally pending unsynced edits until pushed
      const existing = this.db.getFirstSync<{ sync_status: string }>(
        'SELECT sync_status FROM transactions WHERE user_id = ? AND id = ?',
        userId,
        item._id,
      )
      if (existing && existing.sync_status === 'pending_sync') continue

      this.db.runSync(
        `INSERT INTO transactions (
          user_id, id, entry_type, amount, category, description, date, payment_method,
          source, server_revision, sync_status, deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, ?, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET
          entry_type = excluded.entry_type,
          amount = excluded.amount,
          category = excluded.category,
          description = excluded.description,
          date = excluded.date,
          payment_method = excluded.payment_method,
          source = excluded.source,
          server_revision = excluded.server_revision,
          sync_status = 'synced',
          deleted = 0,
          updated_at = excluded.updated_at`,
        userId,
        item._id,
        item.entryType ?? 'expense',
        item.amount,
        item.category,
        item.description ?? null,
        item.date,
        item.paymentMethod ?? null,
        item.source ?? 'personal',
        item.serverRevision ?? 0,
        item.createdAt ?? new Date().toISOString(),
        item.updatedAt ?? new Date().toISOString(),
      )
    }
  }

  createTransactionOffline(
    userId: string,
    input: {
      amount: number
      entryType: 'expense' | 'income'
      category: TransactionRecord['category']
      description?: string
      date: string
      paymentMethod?: TransactionRecord['paymentMethod']
    },
  ): TransactionRecord {
    const id = newLocalEntityId()
    const nowIso = new Date().toISOString()

    this.db.runSync(
      `INSERT INTO transactions (
        user_id, id, entry_type, amount, category, description, date, payment_method,
        source, server_revision, sync_status, deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'personal', 0, 'pending_sync', 0, ?, ?)`,
      userId,
      id,
      input.entryType,
      input.amount,
      input.category,
      input.description ?? null,
      input.date,
      input.paymentMethod ?? null,
      nowIso,
      nowIso,
    )

    this.enqueueMutation(userId, 'expense', id, 'create', input, 0)

    return {
      _id: id,
      userId,
      entryType: input.entryType,
      amount: input.amount,
      category: input.category,
      description: input.description,
      date: input.date,
      paymentMethod: input.paymentMethod,
      source: 'personal',
      serverRevision: 0,
      syncStatus: 'pending_sync',
      createdAt: nowIso,
      updatedAt: nowIso,
    }
  }

  updateTransactionOffline(
    userId: string,
    id: string,
    patch: Partial<{
      amount: number
      entryType: 'expense' | 'income'
      category: TransactionRecord['category']
      description: string
      date: string
      paymentMethod: TransactionRecord['paymentMethod']
    }>,
  ): TransactionRecord | null {
    const existing = this.listTransactions(userId).find((t) => t._id === id)
    if (!existing) return null

    const nowIso = new Date().toISOString()
    const merged: TransactionRecord = {
      ...existing,
      ...patch,
      syncStatus: 'pending_sync',
      updatedAt: nowIso,
    }

    this.db.runSync(
      `UPDATE transactions
       SET entry_type = ?, amount = ?, category = ?, description = ?, date = ?,
           payment_method = ?, sync_status = 'pending_sync', updated_at = ?
       WHERE user_id = ? AND id = ?`,
      merged.entryType,
      merged.amount,
      merged.category,
      merged.description ?? null,
      merged.date,
      merged.paymentMethod ?? null,
      nowIso,
      userId,
      id,
    )

    if (id.startsWith('local_')) {
      this.coalesceLocalCreate(userId, 'expense', id, {
        amount: merged.amount,
        entryType: merged.entryType,
        category: merged.category,
        description: merged.description,
        date: merged.date,
        paymentMethod: merged.paymentMethod,
      })
    } else {
      this.enqueueMutation(userId, 'expense', id, 'update', patch, existing.serverRevision ?? 0)
    }

    return merged
  }

  deleteTransactionOffline(userId: string, id: string): void {
    const nowIso = new Date().toISOString()
    this.db.runSync(
      `UPDATE transactions SET deleted = 1, sync_status = 'pending_sync', updated_at = ? WHERE user_id = ? AND id = ?`,
      nowIso,
      userId,
      id,
    )
    this.recordTombstone(userId, 'expense', id, nowIso)

    if (id.startsWith('local_')) {
      this.db.runSync(
        `DELETE FROM pending_mutations WHERE user_id = ? AND entity_type = 'expense' AND entity_id = ?`,
        userId,
        id,
      )
      return
    }
    this.enqueueMutation(userId, 'expense', id, 'delete', {}, 0)
  }

  // ── Notes ───────────────────────────────────────────────────────────────────

  listNotes(
    userId: string,
    filters?: { search?: string; archived?: boolean; tag?: string },
  ): NoteRecord[] {
    const rows = this.db.getAllSync<{
      user_id: string
      id: string
      title: string
      content: string
      tags_json: string
      pinned: number
      archived: number
      server_revision: number
      sync_status: SyncStatus
      created_at: string
      updated_at: string
    }>(
      `SELECT * FROM notes WHERE user_id = ? AND deleted = 0 ORDER BY pinned DESC, updated_at DESC`,
      userId,
    )

    return rows
      .map((r) => ({
        _id: r.id,
        userId: r.user_id,
        title: r.title,
        content: r.content,
        tags: safeParseJson<string[]>(r.tags_json, []),
        pinned: r.pinned === 1,
        archived: r.archived === 1,
        serverRevision: r.server_revision ?? 0,
        syncStatus: r.sync_status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }))
      .filter((note) => {
        if (filters?.archived !== undefined && note.archived !== filters.archived) return false
        if (filters?.tag && !note.tags.includes(filters.tag)) return false
        if (filters?.search) {
          const q = filters.search.toLowerCase().trim()
          const hay = `${note.title} ${note.content} ${note.tags.join(' ')}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
  }

  upsertSyncedNotes(userId: string, items: NoteRecord[]): void {
    for (const item of items) {
      if (this.hasTombstone(userId, 'note', item._id)) continue
      const existing = this.db.getFirstSync<{ sync_status: string }>(
        'SELECT sync_status FROM notes WHERE user_id = ? AND id = ?',
        userId,
        item._id,
      )
      if (existing && existing.sync_status === 'pending_sync') continue

      this.db.runSync(
        `INSERT INTO notes (
          user_id, id, title, content, tags_json, pinned, archived,
          server_revision, sync_status, deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, ?, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET
          title = excluded.title,
          content = excluded.content,
          tags_json = excluded.tags_json,
          pinned = excluded.pinned,
          archived = excluded.archived,
          server_revision = excluded.server_revision,
          sync_status = 'synced',
          deleted = 0,
          updated_at = excluded.updated_at`,
        userId,
        item._id,
        item.title,
        item.content ?? '',
        JSON.stringify(item.tags ?? []),
        item.pinned ? 1 : 0,
        item.archived ? 1 : 0,
        item.serverRevision ?? 0,
        item.createdAt ?? new Date().toISOString(),
        item.updatedAt ?? new Date().toISOString(),
      )
    }
  }

  createNoteOffline(
    userId: string,
    input: { title: string; content: string; tags?: string[]; pinned?: boolean },
  ): NoteRecord {
    const id = newLocalEntityId()
    const nowIso = new Date().toISOString()
    const tags = input.tags ?? []
    const pinned = Boolean(input.pinned)

    this.db.runSync(
      `INSERT INTO notes (
        user_id, id, title, content, tags_json, pinned, archived,
        server_revision, sync_status, deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'pending_sync', 0, ?, ?)`,
      userId,
      id,
      input.title,
      input.content,
      JSON.stringify(tags),
      pinned ? 1 : 0,
      nowIso,
      nowIso,
    )

    this.enqueueMutation(
      userId,
      'note',
      id,
      'create',
      { title: input.title, content: input.content, tags, pinned, archived: false },
      0,
    )

    return {
      _id: id,
      userId,
      title: input.title,
      content: input.content,
      tags,
      pinned,
      archived: false,
      serverRevision: 0,
      syncStatus: 'pending_sync',
      createdAt: nowIso,
      updatedAt: nowIso,
    }
  }

  updateNoteOffline(
    userId: string,
    id: string,
    patch: Partial<{ title: string; content: string; tags: string[]; pinned: boolean; archived: boolean }>,
  ): NoteRecord | null {
    const existing = this.listNotes(userId).find((n) => n._id === id)
    if (!existing) return null
    const nowIso = new Date().toISOString()
    const merged: NoteRecord = {
      ...existing,
      ...patch,
      syncStatus: 'pending_sync',
      updatedAt: nowIso,
    }

    this.db.runSync(
      `UPDATE notes
       SET title = ?, content = ?, tags_json = ?, pinned = ?, archived = ?,
           sync_status = 'pending_sync', updated_at = ?
       WHERE user_id = ? AND id = ?`,
      merged.title,
      merged.content,
      JSON.stringify(merged.tags),
      merged.pinned ? 1 : 0,
      merged.archived ? 1 : 0,
      nowIso,
      userId,
      id,
    )

    if (id.startsWith('local_')) {
      this.coalesceLocalCreate(userId, 'note', id, {
        title: merged.title,
        content: merged.content,
        tags: merged.tags,
        pinned: merged.pinned,
        archived: merged.archived,
      })
    } else {
      this.enqueueMutation(userId, 'note', id, 'update', patch, existing.serverRevision ?? 0)
    }

    return merged
  }

  deleteNoteOffline(userId: string, id: string): void {
    const nowIso = new Date().toISOString()
    this.db.runSync(
      `UPDATE notes SET deleted = 1, sync_status = 'pending_sync', updated_at = ? WHERE user_id = ? AND id = ?`,
      nowIso,
      userId,
      id,
    )
    this.recordTombstone(userId, 'note', id, nowIso)

    if (id.startsWith('local_')) {
      this.db.runSync(
        `DELETE FROM pending_mutations WHERE user_id = ? AND entity_type = 'note' AND entity_id = ?`,
        userId,
        id,
      )
      return
    }
    this.enqueueMutation(userId, 'note', id, 'delete', {}, 0)
  }

  // ── Cached read views (Budgets, Notifications, Activities, Dashboard) ───────

  saveBudgets(userId: string, month: string, items: BudgetSummary[]): void {
    this.db.runSync('DELETE FROM budgets WHERE user_id = ? AND month = ?', userId, month)
    const nowIso = new Date().toISOString()
    for (const b of items) {
      this.db.runSync(
        `INSERT INTO budgets (
          user_id, id, category, amount, spent, remaining, pct, over_budget, currency, month, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        userId,
        b._id,
        b.category,
        b.amount,
        b.spent,
        b.remaining,
        b.pct,
        b.overBudget ? 1 : 0,
        b.currency,
        b.month,
        b.status ?? 'active',
        nowIso,
      )
    }
  }

  listBudgets(userId: string, month?: string): BudgetSummary[] {
    const rows = month
      ? this.db.getAllSync<Record<string, unknown>>(
          'SELECT * FROM budgets WHERE user_id = ? AND month = ? ORDER BY category ASC',
          userId,
          month,
        )
      : this.db.getAllSync<Record<string, unknown>>(
          'SELECT * FROM budgets WHERE user_id = ? ORDER BY category ASC',
          userId,
        )

    return rows.map((r) => ({
      _id: String(r.id),
      category: String(r.category) as BudgetSummary['category'],
      amount: Number(r.amount),
      spent: Number(r.spent),
      remaining: Number(r.remaining),
      pct: Number(r.pct),
      overBudget: Number(r.over_budget) === 1,
      currency: String(r.currency),
      month: String(r.month),
      status: (r.status as 'active' | 'paused') ?? 'active',
    }))
  }

  saveNotifications(userId: string, items: NotificationItem[]): void {
    for (const n of items) {
      this.db.runSync(
        `INSERT INTO notifications (user_id, id, title, message, type, read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO UPDATE SET
           title = excluded.title,
           message = excluded.message,
           type = excluded.type,
           read = excluded.read`,
        userId,
        n._id,
        n.title,
        n.message,
        n.type,
        n.read ? 1 : 0,
        n.createdAt,
      )
    }
  }

  listNotifications(userId: string): NotificationItem[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      userId,
    )
    return rows.map((r) => ({
      _id: String(r.id),
      userId: String(r.user_id),
      title: String(r.title),
      message: String(r.message),
      type: String(r.type) as NotificationItem['type'],
      read: Number(r.read) === 1,
      createdAt: String(r.created_at),
    }))
  }

  saveActivities(userId: string, items: ActivityRecord[]): void {
    for (const a of items) {
      this.db.runSync(
        `INSERT INTO activities (user_id, id, type, title, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, id) DO UPDATE SET
           type = excluded.type,
           title = excluded.title,
           metadata_json = excluded.metadata_json`,
        userId,
        a._id,
        a.type,
        a.title,
        a.metadata ? JSON.stringify(a.metadata) : null,
        a.createdAt,
      )
    }
  }

  listActivities(userId: string): ActivityRecord[] {
    const rows = this.db.getAllSync<Record<string, unknown>>(
      'SELECT * FROM activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
      userId,
    )
    return rows.map((r) => ({
      _id: String(r.id),
      type: String(r.type),
      title: String(r.title),
      metadata: r.metadata_json ? safeParseJson(String(r.metadata_json), undefined) : undefined,
      createdAt: String(r.created_at),
    }))
  }

  saveDashboardCache(userId: string, payload: DashboardPayload): void {
    this.db.runSync(
      `INSERT INTO dashboard_cache (user_id, payload_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
      userId,
      JSON.stringify(payload),
      new Date().toISOString(),
    )
  }

  getDashboardCache(userId: string): DashboardPayload | null {
    const row = this.db.getFirstSync<{ payload_json: string }>(
      'SELECT payload_json FROM dashboard_cache WHERE user_id = ?',
      userId,
    )
    if (!row) return null
    return safeParseJson<DashboardPayload | null>(row.payload_json, null)
  }

  // ── Outbox, Tombstones, Idempotency & Backoff ───────────────────────────────

  enqueueMutation(
    userId: string,
    entityType: SyncEntityType,
    entityId: string,
    operation: MutationOp,
    payload: Record<string, unknown>,
    baseRevision: number,
  ): string {
    const mutationId = generateUuid()
    const nowIso = new Date().toISOString()
    this.db.runSync(
      `INSERT INTO pending_mutations (
        user_id, mutation_id, entity_type, entity_id, operation, payload_json, base_revision, attempts, next_retry_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
      userId,
      mutationId,
      entityType,
      entityId,
      operation,
      JSON.stringify(payload),
      baseRevision,
      nowIso,
    )
    return mutationId
  }

  private coalesceLocalCreate(
    userId: string,
    entityType: SyncEntityType,
    entityId: string,
    fullPayload: Record<string, unknown>,
  ): void {
    const existing = this.db.getFirstSync<{ id: number }>(
      `SELECT id FROM pending_mutations
       WHERE user_id = ? AND entity_type = ? AND entity_id = ? AND operation = 'create'`,
      userId,
      entityType,
      entityId,
    )
    if (existing) {
      this.db.runSync(
        `UPDATE pending_mutations SET payload_json = ? WHERE id = ?`,
        JSON.stringify(fullPayload),
        existing.id,
      )
    } else {
      this.enqueueMutation(userId, entityType, entityId, 'create', fullPayload, 0)
    }
  }

  getDueMutations(userId: string, now = Date.now(), limit = 30): PendingMutation[] {
    const rows = this.db.getAllSync<{
      id: number
      user_id: string
      mutation_id: string
      entity_type: SyncEntityType
      entity_id: string
      operation: MutationOp
      payload_json: string
      base_revision: number
      attempts: number
      next_retry_at: number
      last_error: string | null
      created_at: string
    }>(
      `SELECT * FROM pending_mutations
       WHERE user_id = ? AND next_retry_at <= ?
       ORDER BY id ASC LIMIT ?`,
      userId,
      now,
      limit,
    )
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      mutationId: r.mutation_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      operation: r.operation,
      payload: safeParseJson<Record<string, unknown>>(r.payload_json, {}),
      baseRevision: r.base_revision,
      attempts: r.attempts,
      nextRetryAt: r.next_retry_at,
      lastError: r.last_error,
      createdAt: r.created_at,
    }))
  }

  countPendingMutations(userId: string): number {
    const row = this.db.getFirstSync<{ cnt: number }>(
      'SELECT COUNT(*) as cnt FROM pending_mutations WHERE user_id = ?',
      userId,
    )
    return Number(row?.cnt ?? 0)
  }

  ackMutation(userId: string, mutationId: string): void {
    this.db.runSync(
      'DELETE FROM pending_mutations WHERE user_id = ? AND mutation_id = ?',
      userId,
      mutationId,
    )
  }

  scheduleMutationRetry(
    userId: string,
    mutationId: string,
    reason: string,
    now = Date.now(),
  ): { attempts: number; nextRetryAt: number } {
    const row = this.db.getFirstSync<{ attempts: number }>(
      'SELECT attempts FROM pending_mutations WHERE user_id = ? AND mutation_id = ?',
      userId,
      mutationId,
    )
    const attempts = Number(row?.attempts ?? 0) + 1
    // Exponential backoff: 5s, 10s, 20s, 40s, ... capped at 5 minutes
    const backoffMs = Math.min(5 * 60_000, 5_000 * Math.pow(2, Math.min(6, attempts - 1)))
    const nextRetryAt = now + backoffMs
    this.db.runSync(
      `UPDATE pending_mutations
       SET attempts = ?, next_retry_at = ?, last_error = ?
       WHERE user_id = ? AND mutation_id = ?`,
      attempts,
      nextRetryAt,
      reason.slice(0, 240),
      userId,
      mutationId,
    )
    return { attempts, nextRetryAt }
  }

  promoteLocalId(
    userId: string,
    entityType: SyncEntityType,
    localId: string,
    serverId: string,
    newRevision: number,
    serverUpdatedAt?: string,
  ): void {
    const table = entityType === 'expense' ? 'transactions' : 'notes'
    const updatedAt = serverUpdatedAt ?? new Date().toISOString()
    this.db.runSync(
      `UPDATE ${table}
       SET id = ?, server_revision = ?, sync_status = 'synced', updated_at = ?
       WHERE user_id = ? AND id = ?`,
      serverId,
      newRevision,
      updatedAt,
      userId,
      localId,
    )
    this.db.runSync(
      `UPDATE pending_mutations
       SET entity_id = ?
       WHERE user_id = ? AND entity_type = ? AND entity_id = ?`,
      serverId,
      userId,
      entityType,
      localId,
    )
  }

  markEntitySynced(
    userId: string,
    entityType: SyncEntityType,
    entityId: string,
    newRevision: number,
    serverUpdatedAt?: string,
  ): void {
    const table = entityType === 'expense' ? 'transactions' : 'notes'
    this.db.runSync(
      `UPDATE ${table}
       SET server_revision = ?, sync_status = 'synced', updated_at = COALESCE(?, updated_at)
       WHERE user_id = ? AND id = ?`,
      newRevision,
      serverUpdatedAt ?? null,
      userId,
      entityId,
    )
  }

  applyRemoteTombstones(userId: string, entityType: SyncEntityType, deletedIds: string[]): void {
    const table = entityType === 'expense' ? 'transactions' : 'notes'
    const nowIso = new Date().toISOString()
    for (const id of deletedIds) {
      this.recordTombstone(userId, entityType, id, nowIso)
      this.db.runSync(
        `UPDATE ${table} SET deleted = 1, sync_status = 'synced', updated_at = ? WHERE user_id = ? AND id = ?`,
        nowIso,
        userId,
        id,
      )
    }
  }

  recordTombstone(
    userId: string,
    entityType: SyncEntityType,
    entityId: string,
    deletedAt = new Date().toISOString(),
  ): void {
    this.db.runSync(
      `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
      userId,
      entityType,
      entityId,
      deletedAt,
    )
  }

  hasTombstone(userId: string, entityType: SyncEntityType, entityId: string): boolean {
    const row = this.db.getFirstSync<{ entity_id: string }>(
      'SELECT entity_id FROM tombstones WHERE user_id = ? AND entity_type = ? AND entity_id = ?',
      userId,
      entityType,
      entityId,
    )
    return Boolean(row)
  }

  recordConflict(
    userId: string,
    entityType: SyncEntityType,
    entityId: string,
    localData: Record<string, unknown>,
    serverData: Record<string, unknown>,
  ): void {
    const table = entityType === 'expense' ? 'transactions' : 'notes'
    this.db.runSync(
      `UPDATE ${table} SET sync_status = 'conflict' WHERE user_id = ? AND id = ?`,
      userId,
      entityId,
    )
    this.db.runSync(
      `INSERT INTO conflicts (id, user_id, entity_type, entity_id, local_json, server_json, detected_at, resolution)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      generateUuid(),
      userId,
      entityType,
      entityId,
      JSON.stringify(localData),
      JSON.stringify(serverData),
      new Date().toISOString(),
    )
  }

  countPendingConflicts(userId: string): number {
    const row = this.db.getFirstSync<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM conflicts WHERE user_id = ? AND resolution = 'pending'`,
      userId,
    )
    return Number(row?.cnt ?? 0)
  }

  resolveConflictWithServer(userId: string, conflictId: string): void {
    const row = this.db.getFirstSync<{
      entity_type: SyncEntityType
      entity_id: string
      server_json: string
    }>(
      'SELECT entity_type, entity_id, server_json FROM conflicts WHERE id = ? AND user_id = ?',
      conflictId,
      userId,
    )
    if (!row) return
    const serverObj = safeParseJson<Record<string, unknown>>(row.server_json, {})
    if (row.entity_type === 'expense') {
      this.db.runSync(
        `UPDATE transactions SET sync_status = 'synced', amount = ?, category = ?, description = ?, date = ?, entry_type = ?, server_revision = ? WHERE user_id = ? AND id = ?`,
        Number(serverObj.amount ?? 0),
        String(serverObj.category ?? 'other'),
        typeof serverObj.description === 'string' ? serverObj.description : null,
        String(serverObj.date ?? new Date().toISOString().slice(0, 10)),
        serverObj.entryType === 'income' ? 'income' : 'expense',
        Number(serverObj.serverRevision ?? 1),
        userId,
        row.entity_id,
      )
    } else {
      this.db.runSync(
        `UPDATE notes SET sync_status = 'synced', title = ?, content = ?, pinned = ?, server_revision = ? WHERE user_id = ? AND id = ?`,
        String(serverObj.title ?? ''),
        String(serverObj.content ?? ''),
        serverObj.pinned ? 1 : 0,
        Number(serverObj.serverRevision ?? 1),
        userId,
        row.entity_id,
      )
    }
    this.db.runSync(`UPDATE conflicts SET resolution = 'keep_server' WHERE id = ? AND user_id = ?`, conflictId, userId)
  }

  clearUserData(userId: string): void {
    const tables = [
      'transactions',
      'notes',
      'budgets',
      'notifications',
      'activities',
      'dashboard_cache',
      'pending_mutations',
      'tombstones',
      'sync_meta',
      'conflicts',
    ]
    for (const t of tables) {
      this.db.runSync(`DELETE FROM ${t} WHERE user_id = ?`, userId)
    }
  }
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const DB_NAME = 'lifeflow_mobile.db'

interface NativeSqliteBridge {
  openDatabase(dbName: string): boolean
  execSync(dbName: string, sql: string): boolean
  runSync(dbName: string, sql: string, paramsJson: string): string
  getFirstSync(dbName: string, sql: string, paramsJson: string): string | null
  getAllSync(dbName: string, sql: string, paramsJson: string): string
}

let cachedDbInstance: MobileOfflineDatabase | null = null

export async function getMobileDatabase(): Promise<MobileOfflineDatabase> {
  if (cachedDbInstance) return cachedDbInstance
  const { NativeModules } = await import('react-native')
  const nativeDb = (NativeModules as { LifeFlowSqlite?: NativeSqliteBridge }).LifeFlowSqlite
  if (!nativeDb) {
    throw new Error('Native LifeFlowSqlite module is unavailable on this runtime.')
  }
  nativeDb.openDatabase(DB_NAME)
  cachedDbInstance = new MobileOfflineDatabase({
    execSync: (sql) => {
      nativeDb.execSync(DB_NAME, sql)
    },
    runSync: (sql, ...params) => {
      const raw = nativeDb.runSync(DB_NAME, sql, JSON.stringify(params))
      return JSON.parse(raw) as { changes: number; lastInsertRowId?: number }
    },
    getFirstSync: <T,>(sql: string, ...params: unknown[]) => {
      const raw = nativeDb.getFirstSync(DB_NAME, sql, JSON.stringify(params))
      if (!raw) return null
      return JSON.parse(raw) as T
    },
    getAllSync: <T,>(sql: string, ...params: unknown[]) => {
      const raw = nativeDb.getAllSync(DB_NAME, sql, JSON.stringify(params))
      return JSON.parse(raw) as T[]
    },
  })
  return cachedDbInstance
}
