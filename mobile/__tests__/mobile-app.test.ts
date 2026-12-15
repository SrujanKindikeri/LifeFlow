import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// @ts-expect-error -- node:sqlite is built-in in Node 22+ even when @types/node is v20
import { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_DEV_ANDROID_API_URL,
  DEFAULT_DEV_TUNNEL_URL,
  DEFAULT_PRODUCTION_API_URL,
  extractLanApiUrlFromHostUri,
  isHttpsUrl,
  isLoopbackOrPrivateDevUrl,
  resolveApiBaseUrl,
  validateApiUrl,
} from '../src/config/env'
import {
  buildMobileBackendCandidates,
  MobileConnectionManager,
  mobileConnectionManager,
} from '../src/config/connectionManager'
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
    expect(() => validateApiUrl('ftp://172.198.128.166')).toThrow()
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
    expect(url).toBe('http://172.198.128.166/api/auth/session-status')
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

describe('Android Automatic Backend Connection Selection', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    mobileConnectionManager.resetForTests()
  })

  it('extracts LAN API URL from Expo hostUri while excluding loopback and tunnel hosts', () => {
    expect(extractLanApiUrlFromHostUri('172.21.163.101:8081')).toBe('http://172.21.163.101:3000')
    expect(extractLanApiUrlFromHostUri('localhost:8081')).toBeNull()
    expect(extractLanApiUrlFromHostUri('127.0.0.1:8081')).toBeNull()
    expect(extractLanApiUrlFromHostUri('u1-abc.exp.direct:80')).toBeNull()
  })

  it('uses 10.0.2.2:3000 on Android emulator and excludes localhost/10.0.2.2 on physical devices', () => {
    const emulatorCandidates = buildMobileBackendCandidates({
      platformOs: 'android',
      deviceKind: 'android-emulator',
      isDev: true,
      hostUri: null,
      extraLanApiUrl: null,
      extraDevTunnelUrl: DEFAULT_DEV_TUNNEL_URL,
      extraApiUrl: DEFAULT_PRODUCTION_API_URL,
    })
    expect(emulatorCandidates[0]?.origin).toBe('http://10.0.2.2:3000')
    expect(emulatorCandidates.some((c) => c.origin.includes('localhost'))).toBe(false)

    const physicalCandidates = buildMobileBackendCandidates({
      platformOs: 'android',
      deviceKind: 'android-physical',
      isDev: true,
      hostUri: '172.21.163.101:8081',
      extraLanApiUrl: 'http://172.21.163.101:3000',
      extraDevTunnelUrl: DEFAULT_DEV_TUNNEL_URL,
      extraApiUrl: 'http://localhost:3000',
    })
    expect(physicalCandidates.map((c) => c.origin)).toEqual([
      'http://172.21.163.101:3000',
      DEFAULT_DEV_TUNNEL_URL,
      DEFAULT_PRODUCTION_API_URL,
    ])
  })

  it('selects LAN -> Dev Tunnel -> AWS cleanly and rejects private 302 Dev Tunnel redirects', async () => {
    const physicalEnv = async () => ({
      platformOs: 'android',
      deviceKind: 'android-physical' as const,
      isDev: true,
      hostUri: '172.21.163.101:8081',
      extraLanApiUrl: 'http://172.21.163.101:3000',
      extraDevTunnelUrl: DEFAULT_DEV_TUNNEL_URL,
      extraApiUrl: DEFAULT_PRODUCTION_API_URL,
    })

    // Physical device with LAN healthy -> selects LAN
    const mgrLan = new MobileConnectionManager({
      runtimeDetector: physicalEnv,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    })
    const diagLan = await mgrLan.selectBestBackend({ force: true })
    expect(diagLan.activeOrigin).toBe('http://172.21.163.101:3000')
    expect(diagLan.activeLabel).toBe('lan')

    // LAN unreachable, Dev Tunnel healthy -> selects Dev Tunnel
    const mgrTunnel = new MobileConnectionManager({
      runtimeDetector: physicalEnv,
      fetchImpl: (async (url) => {
        if (String(url).includes('172.21.163.101')) throw new Error('ECONNREFUSED')
        return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const diagTunnel = await mgrTunnel.selectBestBackend({ force: true })
    expect(diagTunnel.activeOrigin).toBe(DEFAULT_DEV_TUNNEL_URL)
    expect(diagTunnel.activeLabel).toBe('dev-tunnel')

    // LAN unreachable, Dev Tunnel 302 auth redirect -> selects AWS
    const mgrAws = new MobileConnectionManager({
      runtimeDetector: physicalEnv,
      fetchImpl: (async (url) => {
        if (String(url).includes('172.21.163.101')) throw new Error('ECONNREFUSED')
        if (String(url).startsWith(DEFAULT_DEV_TUNNEL_URL)) {
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://global.rel.tunnels.api.visualstudio.com/auth/github' },
          })
        }
        return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const diagAws = await mgrAws.selectBestBackend({ force: true })
    expect(diagAws.activeOrigin).toBe(DEFAULT_PRODUCTION_API_URL)
    expect(diagAws.activeLabel).toBe('aws')
  })

  it('fails over on transport errors during apiRequest without switching on 500 responses', async () => {
    await secureStorage.clearAuthCredentials()
    mobileConnectionManager.resetForTests()

    // Stub initial selection -> Dev Tunnel healthy, AWS healthy
    let tunnelAlive = true
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const u = String(input)
      if (u.startsWith(DEFAULT_DEV_TUNNEL_URL) && u.endsWith('/api/health')) {
        if (!tunnelAlive) throw new Error('Connection reset')
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (u.startsWith(DEFAULT_PRODUCTION_API_URL) && u.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (u.startsWith(DEFAULT_DEV_TUNNEL_URL) && u.endsWith('/api/tasks')) {
        if (!tunnelAlive) throw new Error('Network connection lost')
        return new Response(JSON.stringify({ error: 'Server bug' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (u.startsWith(DEFAULT_PRODUCTION_API_URL) && u.endsWith('/api/tasks')) {
        return new Response(JSON.stringify({ ok: true, tasks: ['aws-task'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      throw new Error('ECONNREFUSED')
    })

    // Clearing manual override triggers automatic selection -> picks healthy Dev Tunnel
    const resolved = await setConfiguredApiOverrideUrl(null)
    expect(resolved).toBe(DEFAULT_DEV_TUNNEL_URL)
    expect(mobileConnectionManager.getActiveOriginSync()).toBe(DEFAULT_DEV_TUNNEL_URL)

    // HTTP 500 must NOT switch backends
    await expect(apiRequest('/api/tasks', { retries: 0 })).rejects.toThrow('Server bug')
    expect(mobileConnectionManager.getActiveOriginSync()).toBe(DEFAULT_DEV_TUNNEL_URL)

    // Now Dev Tunnel drops at transport layer -> automatically fails over to AWS and succeeds
    tunnelAlive = false
    const res = await apiRequest<{ ok: boolean; tasks: string[] }>('/api/tasks', { retries: 0 })
    expect(res).toEqual({ ok: true, tasks: ['aws-task'] })
    expect(mobileConnectionManager.getActiveOriginSync()).toBe(DEFAULT_PRODUCTION_API_URL)
  })
})

describe('Bare React Native Route Mapping', () => {
  it('maps auth, tab, and notification routes accurately for React Navigation', async () => {
    const { parseAppRouteTarget } = await import('../src/navigation/routeMapper')

    expect(parseAppRouteTarget('/(auth)/login')).toEqual({
      rootScreen: 'Auth',
      nestedScreen: 'Login',
    })
    expect(
      parseAppRouteTarget({
        pathname: '/(auth)/2fa',
        params: { method: 'email_otp', maskedEmail: 'a***@b.com' },
      }),
    ).toEqual({
      rootScreen: 'Auth',
      nestedScreen: 'TwoFactor',
      params: { method: 'email_otp', maskedEmail: 'a***@b.com' },
    })
    expect(parseAppRouteTarget('/(tabs)')).toEqual({
      rootScreen: 'MainTabs',
      nestedScreen: 'Home',
    })
    expect(parseAppRouteTarget('/(tabs)/money')).toEqual({
      rootScreen: 'MainTabs',
      nestedScreen: 'Money',
    })
    expect(parseAppRouteTarget('/(tabs)/profile')).toEqual({
      rootScreen: 'Profile',
    })
    expect(parseAppRouteTarget('/app/tasks')).toEqual({
      rootScreen: 'MainTabs',
      nestedScreen: 'Tasks',
    })
    expect(parseAppRouteTarget('/app/settings/security')).toEqual({
      rootScreen: 'Security',
    })
    expect(parseAppRouteTarget('/app/academic/jobs')).toEqual({
      rootScreen: 'Academic',
      params: { initialTab: 'jobs' },
    })
    expect(parseAppRouteTarget('/notifications')).toEqual({
      rootScreen: 'Notifications',
    })
    expect(parseAppRouteTarget('/vault')).toEqual({
      rootScreen: 'Vault',
    })
    expect(parseAppRouteTarget('/assistant')).toEqual({
      rootScreen: 'Assistant',
    })
    expect(parseAppRouteTarget('/command-center')).toEqual({
      rootScreen: 'CommandCenter',
    })
    expect(parseAppRouteTarget('/calendar')).toEqual({
      rootScreen: 'Calendar',
    })
  })

  it('resolves structured notification payloads and blocks unsafe external URLs on Android', async () => {
    const { resolveAndroidNotificationRoute } = await import('../src/notifications/deepLink')
    expect(resolveAndroidNotificationRoute({ target: { module: 'tasks', entityId: 't1' } })).toBe('/app/tasks')
    expect(resolveAndroidNotificationRoute({ target: { module: 'projects', entityId: 'p9' } })).toBe('/app/projects/p9')
    expect(resolveAndroidNotificationRoute({ target: { module: 'jobs' } })).toBe('/app/academic/jobs')
    expect(resolveAndroidNotificationRoute({ target: { module: 'security' } })).toBe('/app/settings/security')
    expect(resolveAndroidNotificationRoute({ url: 'javascript:alert(1)' })).toBe('/notifications')
    expect(resolveAndroidNotificationRoute({ deepLink: 'lifeflow://app/vault' })).toBe('/app/vault')
  })

  it('supports offline Calendar CRUD, recurring expansion, task integration, and deleted tombstones in SQLite', async () => {
    const { buildMobileOfflineCalendar } = await import('../src/calendar/engine')
    const db = new MobileOfflineDatabase(createNodeSqliteAdapter())

    const created = db.createCalendarEventOffline('user-cal', {
      title: 'Mobile Biology Class',
      category: 'class',
      location: 'Lab A',
      startAt: '2026-12-07T09:00:00.000Z',
      endAt: '2026-12-07T10:00:00.000Z',
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      startTime: '09:00',
      endTime: '10:00',
      allDay: false,
      timezone: 'Asia/Kolkata',
      recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1, 3], endDate: '2026-12-16', count: null },
      excludedDates: [],
      reminderMinutesBefore: [15],
    })
    expect(created.syncStatus).toBe('pending_sync')

    const timeline = buildMobileOfflineCalendar(db, 'user-cal', '2026-12-01', '2026-12-31', '2026-12-05')
    expect(Object.keys(timeline.byDate).sort()).toEqual(['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16'])

    // Verify pull tombstone handling when server returns { deleted: true } inside records
    const mockReq = vi.fn(async (url: string, opts?: { method?: string }) => {
      if (url === '/api/sync' && opts?.method === 'POST') {
        return {
          results: db.getDueMutations('user-cal').map((m) => ({
            mutationId: m.mutationId,
            entityId: m.entityId,
            serverId: '675111111111111111111111',
            status: 'accepted',
            newRevision: 1,
          })),
        }
      }
      if (url.includes('entityType=calendarEvent')) {
        return {
          entityType: 'calendarEvent',
          records: [
            { _id: '675111111111111111111111', deleted: true, updatedAt: '2026-12-08T00:00:00.000Z' },
          ],
          cursor: '2026-12-08T00:00:00.000Z',
          hasMore: false,
        }
      }
      return { entityType: 'expense', records: [], cursor: '2026-12-08T00:00:00.000Z', hasMore: false }
    })

    const engine = new MobileSyncEngine({
      db,
      requestFn: mockReq as unknown as typeof apiRequest,
    })
    await engine.syncNow('user-cal')
    expect(db.listCalendarEvents('user-cal')).toHaveLength(0)
  })

  it('stores and clears admin credentials cleanly alongside user credentials', async () => {
    await secureStorage.setAdminSessionToken('admin-tok-123')
    await secureStorage.setAdminUser({
      adminId: 'adm-1',
      name: 'Ops Admin',
      email: 'ops@lifeflow.app',
      role: 'super_admin',
    })

    expect(await secureStorage.getAdminSessionToken()).toBe('admin-tok-123')
    expect((await secureStorage.getAdminUser())?.role).toBe('super_admin')

    await secureStorage.clearAuthCredentials()
    expect(await secureStorage.getAdminSessionToken()).toBeNull()
    expect(await secureStorage.getAdminUser()).toBeNull()
  })
})
