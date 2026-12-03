import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// @ts-expect-error -- node:sqlite is built-in in Node 22+ even when @types/node is v20
import { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_DEV_ANDROID_API_URL,
  DEFAULT_PRODUCTION_API_URL,
  isHttpsUrl,
  isLoopbackOrPrivateDevUrl,
  resolveApiBaseUrl,
  validateApiUrl,
} from '../src/config/env'
import {
  ApiAuthError,
  ApiForbiddenError,
  ApiNetworkError,
  apiRequest,
  setConfiguredApiOverrideUrl,
  setOnSessionExpiredListener,
} from '../src/api/client'
import { secureStorage } from '../src/security/secureStorage'
import { MobileOfflineDatabase, type SqlDatabaseAdapter } from '../src/db/sqlite'
import { MobileSyncEngine } from '../src/sync/syncEngine'
import { EXPENSE_CATEGORY_META, formatMoney } from '../src/theme/tokens'

function createNodeSqliteAdapter(): SqlDatabaseAdapter {
  const nativeDb = new DatabaseSync(':memory:')
  return {
    execSync(sql: string) {
      nativeDb.exec(sql)
    },
    runSync(sql: string, ...params: unknown[]) {
      const stmt = nativeDb.prepare(sql)
      const res = stmt.run(...(params as Array<null | number | string>))
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowId: Number(res.lastInsertRowid ?? 0),
      }
    },
    getFirstSync<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | null {
      const stmt = nativeDb.prepare(sql)
      const row = stmt.get(...(params as Array<null | number | string>))
      return (row ?? null) as T | null
    },
    getAllSync<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
      const stmt = nativeDb.prepare(sql)
      return stmt.all(...(params as Array<null | number | string>)) as T[]
    },
  }
}

describe('LifeFlow Android Environment & Production URL Security', () => {
  it('uses AWS EC2 IP in release mode and emulator bridge in dev mode', () => {
    expect(resolveApiBaseUrl({ isDev: false, envUrl: null, runtimeOverrideUrl: null })).toBe(
      DEFAULT_PRODUCTION_API_URL,
    )
    expect(resolveApiBaseUrl({ isDev: true, envUrl: null, runtimeOverrideUrl: null })).toBe(
      DEFAULT_DEV_ANDROID_API_URL,
    )
  })

  it('rejects localhost and emulator loopback URLs in release builds', () => {
    expect(isLoopbackOrPrivateDevUrl('localhost')).toBe(true)
    expect(isLoopbackOrPrivateDevUrl('127.0.0.1')).toBe(true)
    expect(isLoopbackOrPrivateDevUrl('10.0.2.2')).toBe(true)

    expect(
      resolveApiBaseUrl({ isDev: false, envUrl: 'http://localhost:3000' }),
    ).toBe(DEFAULT_PRODUCTION_API_URL)

    expect(
      resolveApiBaseUrl({ isDev: false, runtimeOverrideUrl: 'http://127.0.0.1:3000' }),
    ).toBe(DEFAULT_PRODUCTION_API_URL)
  })

  it('supports HTTPS custom production domains without modification', () => {
    const resolved = resolveApiBaseUrl({
      isDev: false,
      envUrl: 'https://api.lifeflow.example/',
    })
    expect(resolved).toBe('https://api.lifeflow.example')
    expect(isHttpsUrl(resolved)).toBe(true)
    expect(isHttpsUrl(DEFAULT_PRODUCTION_API_URL)).toBe(false)
  })

  it('rejects invalid URL schemes or embedded credentials', () => {
    expect(() => validateApiUrl('')).toThrow()
    expect(() => validateApiUrl('ftp://52.65.104.110')).toThrow()
    expect(() => validateApiUrl('https://user:pass@lifeflow.example')).toThrow()
  })
})

describe('Mobile API Client, Bearer Session Rotation & 401 Protection', () => {
  beforeEach(async () => {
    await secureStorage.clearAuthCredentials()
    await setConfiguredApiOverrideUrl(DEFAULT_PRODUCTION_API_URL)
    setOnSessionExpiredListener(null)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setOnSessionExpiredListener(null)
  })

  it('sends X-LifeFlow-Client header, attaches Bearer token, and rotates returned tokens', async () => {
    await secureStorage.setSessionToken('initial-sealed-token')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ active: true, sessionToken: 'rotated-sealed-token' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )

    const res = await apiRequest<{ active: boolean }>('/api/auth/session-status', {
      method: 'POST',
      body: { userActive: true },
    })

    expect(res.active).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://52.65.104.110/api/auth/session-status')
    const hdrs = init?.headers as Record<string, string>
    expect(hdrs['X-LifeFlow-Client']).toBe('mobile')
    expect(hdrs.Authorization).toBe('Bearer initial-sealed-token')
    expect(await secureStorage.getSessionToken()).toBe('rotated-sealed-token')
  })

  it('triggers logout callback on 401 ONLY when session-status confirms inactive', async () => {
    await secureStorage.setSessionToken('stale-token')
    const expiredListener = vi.fn()
    setOnSessionExpiredListener(expiredListener)

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ active: false, reason: 'idle_expired' }), { status: 200 }),
      )

    await expect(apiRequest('/api/expenses')).rejects.toBeInstanceOf(ApiAuthError)
    expect(expiredListener).toHaveBeenCalledWith('idle_expired')
    expect(await secureStorage.getSessionToken()).toBeNull()
  })

  it('never logs user out when 403 Forbidden or offline NetworkError occurs', async () => {
    await secureStorage.setSessionToken('valid-token')
    const expiredListener = vi.fn()
    setOnSessionExpiredListener(expiredListener)

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
    )
    await expect(apiRequest('/api/admin')).rejects.toBeInstanceOf(ApiForbiddenError)
    expect(expiredListener).not.toHaveBeenCalled()
    expect(await secureStorage.getSessionToken()).toBe('valid-token')

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network down'))
    await expect(apiRequest('/api/expenses', { retries: 0 })).rejects.toBeInstanceOf(ApiNetworkError)
    expect(expiredListener).not.toHaveBeenCalled()
    expect(await secureStorage.getSessionToken()).toBe('valid-token')
  })
})

describe('MobileOfflineDatabase (SQLite Offline Store & Account Isolation)', () => {
  let db: MobileOfflineDatabase

  beforeEach(() => {
    db = new MobileOfflineDatabase(createNodeSqliteAdapter())
  })

  it('stores offline income/expense transactions, coalesces local edits, and queues sync mutations', () => {
    const created = db.createTransactionOffline('user-a', {
      amount: 420,
      entryType: 'expense',
      category: 'food',
      description: 'Coffee & Lunch',
      date: '2026-12-03',
      paymentMethod: 'upi',
    })
    expect(created._id.startsWith('local_')).toBe(true)
    expect(db.countPendingMutations('user-a')).toBe(1)

    // Updating a local-only record coalesces into the single pending create mutation
    const updated = db.updateTransactionOffline('user-a', created._id, {
      amount: 550,
      description: 'Coffee, Lunch & Dessert',
    })
    expect(updated?.amount).toBe(550)
    expect(db.countPendingMutations('user-a')).toBe(1)

    // Income entry works cleanly
    db.createTransactionOffline('user-a', {
      amount: 25000,
      entryType: 'income',
      category: 'salary',
      description: 'December Salary',
      date: '2026-12-03',
    })
    expect(db.listTransactions('user-a', { entryType: 'income' })).toHaveLength(1)
    expect(db.listTransactions('user-a', { entryType: 'expense' })).toHaveLength(1)

    // Deleting a never-synced local record cleans up the pending create cleanly
    db.deleteTransactionOffline('user-a', created._id)
    expect(db.countPendingMutations('user-a')).toBe(1) // only salary create remains
  })

  it('isolates offline notes, budgets, and tombstones per user account', () => {
    const n1 = db.createNoteOffline('user-a', {
      title: 'Private Note A',
      content: 'Secret',
      tags: ['work'],
      pinned: true,
    })
    db.createNoteOffline('user-b', {
      title: 'User B Note',
      content: 'Other user',
    })

    expect(db.listNotes('user-a')).toHaveLength(1)
    expect(db.listNotes('user-b')).toHaveLength(1)
    expect(db.listNotes('user-a')[0].title).toBe('Private Note A')

    db.updateNoteOffline('user-a', n1._id, { archived: true })
    expect(db.listNotes('user-a', { archived: false })).toHaveLength(0)
    expect(db.listNotes('user-a', { archived: true })).toHaveLength(1)

    db.clearUserData('user-a')
    expect(db.listNotes('user-a', { archived: true })).toHaveLength(0)
    expect(db.listNotes('user-b')).toHaveLength(1)
  })
})

describe('MobileSyncEngine (Push, Local ID Promotion, Conflict & Pull)', () => {
  it('pushes pending mutations, promotes local IDs to Mongo server IDs, and pulls remote updates', async () => {
    const db = new MobileOfflineDatabase(createNodeSqliteAdapter())
    const tx = db.createTransactionOffline('user-1', {
      amount: 199,
      entryType: 'expense',
      category: 'transport',
      description: 'Metro card',
      date: '2026-12-03',
    })

    const mockReq = vi.fn(async (path: string, opts?: { body?: unknown }) => {
      if (path === '/api/sync') {
        const muts = (opts?.body as { mutations: Array<{ mutationId: string; entityId: string }> }).mutations
        expect(muts).toHaveLength(1)
        return {
          results: [
            {
              mutationId: muts[0].mutationId,
              entityId: muts[0].entityId,
              serverId: '675000000000000000000001',
              status: 'accepted',
              newRevision: 1,
              serverUpdatedAt: '2026-12-03T10:00:00.000Z',
            },
          ],
        }
      }
      if (path.startsWith('/api/sync/pull?entityType=expense')) {
        return {
          entityType: 'expense',
          records: [
            {
              _id: '675000000000000000000099',
              userId: 'user-1',
              amount: 1200,
              entryType: 'expense',
              category: 'bills',
              description: 'Internet Fiber',
              date: '2026-12-02',
              serverRevision: 2,
              createdAt: '2026-12-02T10:00:00.000Z',
              updatedAt: '2026-12-02T10:00:00.000Z',
            },
          ],
          cursor: '2026-12-03T10:00:00.000Z',
          hasMore: false,
        }
      }
      return {
        entityType: 'note',
        records: [],
        cursor: '2026-12-03T10:00:00.000Z',
        hasMore: false,
      }
    })

    const engine = new MobileSyncEngine({
      db,
      requestFn: mockReq as unknown as typeof apiRequest,
    })

    const state = await engine.syncNow('user-1')
    expect(state.phase).toBe('idle')
    expect(state.pendingCount).toBe(0)
    expect(state.isOnline).toBe(true)

    const txs = db.listTransactions('user-1')
    expect(txs.some((t) => t._id === tx._id)).toBe(false)
    expect(txs.some((t) => t._id === '675000000000000000000001')).toBe(true)
    expect(txs.some((t) => t._id === '675000000000000000000099')).toBe(true)
  })

  it('transitions cleanly to offline without failing when network drops mid-sync', async () => {
    const db = new MobileOfflineDatabase(createNodeSqliteAdapter())
    db.createNoteOffline('user-1', { title: 'Offline draft', content: 'Queued locally' })

    const engine = new MobileSyncEngine({
      db,
      requestFn: vi.fn(async () => {
        throw new ApiNetworkError('No route to host')
      }) as unknown as typeof apiRequest,
    })

    const state = await engine.syncNow('user-1')
    expect(state.isOnline).toBe(false)
    expect(state.phase).toBe('idle')
    expect(state.pendingCount).toBe(1)
  })
})

describe('Theme & Money Formatting Helpers', () => {
  it('formats currencies and separates income vs expense categories cleanly', () => {
    expect(formatMoney(1500, 'INR')).toContain('1,500')
    expect(formatMoney(49.5, 'USD')).toBe('$49.50')
    expect(EXPENSE_CATEGORY_META.some((c) => c.value === 'salary' && c.forType === 'income')).toBe(
      true,
    )
    expect(EXPENSE_CATEGORY_META.some((c) => c.value === 'food' && c.forType === 'expense')).toBe(
      true,
    )
  })
})
