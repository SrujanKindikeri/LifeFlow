import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { extractSetCookieList, mergeCookieStrings, parseCookies } from './cookieUtils'
import { randomTokenHex, timingSafeEqualStr } from './crypto'
import {
  calcMoneyBalance,
  calculateDesktopGroupBill,
  deriveMoneyStatus,
  fromMinorUnits,
  toMinorUnits,
  type DesktopBillCharges,
  type DesktopBillItem,
  type DesktopBillPerson,
} from './financeMath'
import {
  DesktopSqliteStore,
  type DesktopSessionRecord,
  type DesktopSessionUser,
} from './sqliteStore'
import { DesktopSyncWorker } from './syncWorker'
import type { DesktopConnectionManager } from './connectionManager'
import {
  addDaysYmd,
  DESKTOP_CATEGORY_COLORS,
  expandDesktopEventOccurrences,
  formatYmdInTz,
  isValidHm,
  isValidIanaTz,
  isValidYmd,
  localDateTimeToUtc,
  type DesktopCalendarCategory,
} from './calendarEngine'

export const DESKTOP_SID_COOKIE = 'lifeflow_desktop_sid'
export const DESKTOP_PENDING_AUTH_COOKIE = 'lifeflow_desktop_pending'

function newLocalId(): string {
  return `local_${crypto.randomUUID()}`
}

interface PendingAuthEntry {
  cookieHeader: string
  expiresAt: number
}

async function readBodyBuffer(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string | string[]>,
): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(payload)
}

export interface DesktopUpdateHandlers {
  getState: () => Record<string, unknown>
  check: () => Promise<Record<string, unknown>>
  download: () => Promise<Record<string, unknown>>
  install: () => Promise<Record<string, unknown>>
}

export interface DesktopNotificationHandlers {
  getStatus: () => {
    supported: boolean
    osStatus: 'granted' | 'unsupported'
    deviceRegistered: boolean
    deviceId: string | null
  }
  optIn: () => Promise<{
    ok: boolean
    supported: boolean
    osStatus: 'granted' | 'unsupported'
    deviceRegistered: boolean
    deviceId: string | null
  }>
  syncNow?: () => Promise<void>
}

export class DesktopLocalBridge {
  private readonly store: DesktopSqliteStore
  private readonly syncWorker: DesktopSyncWorker
  private readonly connectionManager?: DesktopConnectionManager
  private readonly updateHandlers?: DesktopUpdateHandlers
  private readonly notificationHandlers?: DesktopNotificationHandlers
  private remoteOrigin: string
  private readonly bridgeToken: string
  private readonly fetchImpl: typeof fetch
  private readonly pendingAuthCookies = new Map<string, PendingAuthEntry>()
  private server: http.Server | null = null
  private port = 0

  constructor(params: {
    store: DesktopSqliteStore
    syncWorker: DesktopSyncWorker
    remoteOrigin: string
    connectionManager?: DesktopConnectionManager
    updateHandlers?: DesktopUpdateHandlers
    notificationHandlers?: DesktopNotificationHandlers
    bridgeToken?: string
    fetchImpl?: typeof fetch
  }) {
    this.store = params.store
    this.syncWorker = params.syncWorker
    this.connectionManager = params.connectionManager
    this.updateHandlers = params.updateHandlers
    this.notificationHandlers = params.notificationHandlers
    this.remoteOrigin = params.remoteOrigin.replace(/\/$/, '')
    this.bridgeToken = params.bridgeToken ?? randomTokenHex(32)
    this.fetchImpl = params.fetchImpl ?? fetch
  }

  private async fetchRemoteWithFailover(
    pathWithQuery: string,
    init: RequestInit,
  ): Promise<Response> {
    const attemptOrigin = this.remoteOrigin
    try {
      return await this.fetchImpl(`${attemptOrigin}${pathWithQuery}`, init)
    } catch (err) {
      if (!this.connectionManager) throw err
      const nextOrigin = await this.connectionManager
        .handleNetworkFailure(attemptOrigin)
        .catch(() => null)
      if (!nextOrigin || nextOrigin === attemptOrigin) {
        throw err
      }
      this.setRemoteOrigin(nextOrigin)
      return await this.fetchImpl(`${nextOrigin}${pathWithQuery}`, init)
    }
  }

  getToken(): string {
    return this.bridgeToken
  }

  getBaseUrl(): string {
    if (!this.port) throw new Error('DesktopLocalBridge has not started yet.')
    return `http://127.0.0.1:${this.port}`
  }

  setRemoteOrigin(origin: string): void {
    this.remoteOrigin = origin.replace(/\/$/, '')
    this.syncWorker.setRemoteOrigin(this.remoteOrigin)
  }

  async start(preferredPort = 0): Promise<{ port: number; baseUrl: string; token: string }> {
    if (this.server) {
      return { port: this.port, baseUrl: this.getBaseUrl(), token: this.bridgeToken }
    }

    this.server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(preferredPort, '127.0.0.1', () => resolve())
    })

    const addr = this.server.address() as AddressInfo
    this.port = addr.port
    return { port: this.port, baseUrl: this.getBaseUrl(), token: this.bridgeToken }
  }

  async stop(): Promise<void> {
    if (!this.server) return
    const srv = this.server
    this.server = null
    this.port = 0
    await new Promise<void>((resolve) => {
      srv.close(() => resolve())
    })
  }

  private getSessionFromHeaders(req: http.IncomingMessage): {
    sid: string | null
    session: DesktopSessionRecord | null
  } {
    const cookieHeader =
      (req.headers['x-desktop-cookie'] as string | undefined) ?? req.headers.cookie
    const cookies = parseCookies(cookieHeader)
    const sid = cookies[DESKTOP_SID_COOKIE] ?? null
    if (!sid) return { sid: null, session: null }
    const session = this.store.getSessionBySid(sid)
    if (!session) return { sid, session: null }
    if (Date.now() > Date.parse(session.offlineExpiresAt)) {
      return { sid, session: null }
    }
    return { sid, session }
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    try {
      // Authenticate caller via per-launch Bridge Bearer token
      const authHeader = req.headers.authorization ?? ''
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      if (!token || !timingSafeEqualStr(token, this.bridgeToken)) {
        sendJson(res, 401, { error: 'Invalid desktop bridge credentials' })
        return
      }

      const rawUrl = req.url ?? '/'
      const url = new URL(rawUrl, 'http://127.0.0.1')
      const pathname = url.pathname
      const method = (req.method ?? 'GET').toUpperCase()
      const bodyBuf = ['GET', 'HEAD'].includes(method) ? Buffer.alloc(0) : await readBodyBuffer(req)
      const jsonBody = (() => {
        if (bodyBuf.length === 0) return null
        try {
          return JSON.parse(bodyBuf.toString('utf8')) as Record<string, unknown>
        } catch {
          return null
        }
      })()

      // ── 1. Internal bridge session & dashboard routes ───────────────────────
      if (pathname === '/api/desktop/bridge/session' && method === 'GET') {
        const { session } = this.getSessionFromHeaders(req)
        if (!session) {
          sendJson(res, 401, { authenticated: false })
          return
        }
        const mergedUser = this.getMergedUserProfile(session)
        sendJson(res, 200, { authenticated: true, user: mergedUser })
        return
      }

      if (pathname === '/api/desktop/bridge/dashboard' && method === 'GET') {
        const { session } = this.getSessionFromHeaders(req)
        if (!session) {
          sendJson(res, 401, { error: 'Unauthorized' })
          return
        }
        sendJson(res, 200, this.buildDashboardData(session))
        return
      }

      if (pathname === '/api/health') {
        sendJson(res, 200, {
          status: 'ok',
          runtime: 'lifeflow-desktop-sqlite',
          remoteOrigin: this.remoteOrigin,
          connection: this.connectionManager?.getDiagnostics() ?? null,
        })
        return
      }

      if (pathname === '/api/desktop/bridge/notifications' && this.notificationHandlers) {
        if (method === 'GET') {
          sendJson(res, 200, { desktopManaged: true, ...this.notificationHandlers.getStatus() })
          return
        }
        if (method === 'POST') {
          const action = String(jsonBody?.action ?? 'opt-in')
          if (action === 'opt-in') {
            sendJson(res, 200, { desktopManaged: true, ...(await this.notificationHandlers.optIn()) })
            return
          }
          if (action === 'sync-now') {
            if (this.notificationHandlers.syncNow) {
              await this.notificationHandlers.syncNow()
            }
            sendJson(res, 200, { ok: true })
            return
          }
          sendJson(res, 400, { error: 'Invalid notification action' })
          return
        }
      }

      if (pathname === '/api/desktop/updates' && this.updateHandlers) {
        if (method === 'GET') {
          sendJson(res, 200, { desktopManaged: true, ...this.updateHandlers.getState() })
          return
        }
        if (method === 'POST') {
          const action = String(jsonBody?.action ?? '')
          if (action === 'check') {
            sendJson(res, 200, { desktopManaged: true, ...(await this.updateHandlers.check()) })
            return
          }
          if (action === 'download') {
            sendJson(res, 200, { desktopManaged: true, ...(await this.updateHandlers.download()) })
            return
          }
          if (action === 'install') {
            sendJson(res, 200, await this.updateHandlers.install())
            return
          }
          sendJson(res, 400, { error: 'Invalid update action' })
          return
        }
      }

      if (pathname === '/api/desktop/bridge/connection') {
        if (method === 'POST' && this.connectionManager) {
          const diag = await this.connectionManager.selectBestBackend({ force: true })
          this.setRemoteOrigin(diag.activeOrigin)
          sendJson(res, 200, diag)
          return
        }
        sendJson(
          res,
          200,
          this.connectionManager?.getDiagnostics() ?? {
            activeOrigin: this.remoteOrigin,
            activeLabel: 'static',
            reachable: true,
            lastCheckedAt: null,
            switchesCount: 0,
            candidates: [],
          },
        )
        return
      }

      if (pathname === '/api/module-heartbeat' && method === 'POST') {
        const { session } = this.getSessionFromHeaders(req)
        if (!session) {
          sendJson(res, 401, { error: 'Unauthorized' })
          return
        }
        try {
          const remoteRes = await this.fetchRemoteWithFailover('/api/module-heartbeat', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: session.remoteCookieHeader,
              'User-Agent': 'LifeFlowDesktop',
            },
            body: bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : '{}',
            signal: AbortSignal.timeout(5_000),
          })
          this.persistRefreshedRemoteCookies(session, remoteRes)
          const text = await remoteRes.text()
          if (remoteRes.status === 410 || remoteRes.status === 401) {
            this.store.revokeSessionBySid(session.sid)
          }
          res.writeHead(remoteRes.status, {
            'Content-Type': remoteRes.headers.get('content-type') ?? 'application/json',
            'Cache-Control': 'no-store',
          })
          res.end(text)
          return
        } catch {
          sendJson(res, 200, { ok: true, offline: true })
          return
        }
      }

      // ── 1b. Admin Command Center & Auth endpoints (online-only) ──────────────
      if (pathname.startsWith('/api/admin/')) {
        await this.proxyAdminOnlineRequest(req, res, pathname + url.search, method, bodyBuf)
        return
      }

      // ── 2. Remote authentication endpoints (must proxy online) ──────────────
      if (
        pathname === '/api/auth/login' ||
        pathname === '/api/auth/refresh' ||
        pathname === '/api/auth/signup' ||
        pathname === '/api/auth/verify-email' ||
        pathname === '/api/auth/resend-verification' ||
        pathname === '/api/auth/forgot-password' ||
        pathname === '/api/auth/reset-password' ||
        pathname === '/api/auth/verify-2fa' ||
        pathname.startsWith('/api/auth/2fa/') ||
        pathname.startsWith('/api/auth/restore-account') ||
        pathname === '/api/auth/validate-restore-token'
      ) {
        await this.proxyAuthRequest(req, res, pathname + url.search, method, bodyBuf)
        return
      }

      if (pathname === '/api/auth/logout' || pathname === '/api/auth/clear-session') {
        await this.handleLogout(req, res, jsonBody)
        return
      }

      if (pathname === '/api/auth/session-status' && (method === 'GET' || method === 'POST')) {
        await this.handleSessionStatus(res, req, method, bodyBuf)
        return
      }

      // ── 3. Authenticated routes below require a valid desktop session ───────
      const { session } = this.getSessionFromHeaders(req)
      if (!session) {
        sendJson(res, 401, { error: 'Unauthorized' })
        return
      }
      const userId = session.userId

      // ── 4. Auth Profile (/api/auth/me) ──────────────────────────────────────
      if (pathname === '/api/auth/me') {
        await this.handleProfileMe(req, res, session, method, jsonBody, bodyBuf)
        return
      }

      // ── 5. Sync Control & Conflict Resolution ───────────────────────────────
      if (pathname === '/api/sync/desktop-state' && method === 'GET') {
        sendJson(res, 200, this.syncWorker.getState(userId))
        return
      }

      if (pathname === '/api/sync/trigger' && method === 'POST') {
        const nextState = await this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, nextState)
        return
      }

      if (pathname === '/api/sync/conflicts' && method === 'GET') {
        const conflicts = this.store.listConflicts(userId, true).map((c) => ({
          id: c.id,
          clientUserId: c.userId,
          entityType: c.entityType,
          entityId: c.entityId,
          localData: c.localData,
          serverData: c.serverData,
          detectedAt: c.detectedAt,
          resolution: c.resolution,
        }))
        sendJson(res, 200, { conflicts })
        return
      }

      if (pathname === '/api/sync/conflicts' && method === 'POST') {
        const conflictId = String(jsonBody?.conflictId ?? '')
        const resolution = String(jsonBody?.resolution ?? '')
        if (!conflictId || !['keep_local', 'keep_server'].includes(resolution)) {
          sendJson(res, 400, { error: 'Invalid conflict resolution payload' })
          return
        }
        const resolved = this.store.resolveConflict(
          userId,
          conflictId,
          resolution as 'keep_local' | 'keep_server',
        )
        if (!resolved) {
          sendJson(res, 404, { error: 'Conflict not found' })
          return
        }
        if (resolution === 'keep_local') {
          void this.syncWorker.syncNow(session.sid)
        }
        sendJson(res, 200, { resolved: true, conflict: resolved })
        return
      }

      // ── 6. Notes ────────────────────────────────────────────────────────────
      if (pathname === '/api/notes') {
        this.handleNotesCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/notes/')) {
        const rest = pathname.slice('/api/notes/'.length)
        if (rest.endsWith('/restore') && method === 'POST') {
          const id = decodeURIComponent(rest.slice(0, -'/restore'.length))
          this.handleNoteRestore(res, session, id)
          return
        }
        const id = decodeURIComponent(rest)
        this.handleNoteItem(res, session, method, url, id, jsonBody)
        return
      }

      // ── 7. Tasks ────────────────────────────────────────────────────────────
      if (pathname === '/api/tasks') {
        this.handleTasksCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/tasks/')) {
        const id = decodeURIComponent(pathname.slice('/api/tasks/'.length))
        this.handleTaskItem(res, session, method, id, jsonBody)
        return
      }

      // ── 8. Habits, Habit Logs & Routines ───────────────────────────────────
      if (pathname === '/api/habits') {
        this.handleHabitsCollection(res, session, method, jsonBody)
        return
      }
      if (pathname === '/api/habits/log') {
        this.handleHabitLogs(res, session, method, url, jsonBody)
        return
      }
      if (pathname === '/api/habits/stats' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => ({
          timezone: session.user.timezone || 'Asia/Kolkata',
          today: formatYmdInTz(new Date(), session.user.timezone || 'Asia/Kolkata'),
          habitStats: [],
          weeklyReport: {
            weekStart: '',
            weekEnd: '',
            totalScheduledOccurrences: 0,
            completedOccurrences: 0,
            skippedOccurrences: 0,
            missedOccurrences: 0,
            completionPercentage: 0,
            dailyBreakdown: [],
            bestPerformingHabits: [],
            habitsNeedingAttention: [],
          },
          routineProgress: [],
        }))
        return
      }
      if (pathname.startsWith('/api/habits/')) {
        const id = decodeURIComponent(pathname.slice('/api/habits/'.length))
        this.handleHabitItem(res, session, method, id, jsonBody)
        return
      }
      if (pathname === '/api/routines') {
        this.handleRoutinesCollection(res, session, method, jsonBody)
        return
      }
      if (pathname === '/api/routines/log') {
        this.handleRoutineLogs(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/routines/')) {
        const id = decodeURIComponent(pathname.slice('/api/routines/'.length))
        this.handleRoutineItem(res, session, method, id, jsonBody)
        return
      }

      // ── 8b. Academic Hub ──────────────────────────────────────────────────
      if (pathname === '/api/academic/overview' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => ({
          today: formatYmdInTz(new Date(), session.user.timezone || 'Asia/Kolkata'),
          institutions: [],
          currentInstitution: null,
          semesters: [],
          activeSemester: null,
          subjects: [],
          attendanceSummaries: [],
          overallAttendancePct: 100,
          lowAttendanceAlerts: [],
          upcomingAssignments: this.store.listEntities(session.userId, 'academicAssignment'),
          upcomingExams: [],
          semesterGpa: { gpa: 0, totalCredits: 0, totalQualityPoints: 0, subjectCount: 0, officialGpa: null, officialCredits: 0, estimatedIncluded: false, items: [] },
          overallCgpa: { gpa: 0, totalCredits: 0, totalQualityPoints: 0, subjectCount: 0, officialGpa: null, officialCredits: 0, estimatedIncluded: false, items: [] },
          studyAnalytics: { totalMinutes: 0, todayMinutes: 0, weekMinutes: 0, totalBreakMinutes: 0, sessionCount: 0, subjectDistribution: [], lowAttentionSubjects: [], dailyTotals: [] },
          avgSubjectProgress: 0,
          dueFlashcardsCount: 0,
        }))
        return
      }
      if (pathname === '/api/academic/attendance' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => {
          const records = this.store.listEntities(session.userId, 'attendanceRecord') as Array<Record<string, unknown>>
          const bySubject = new Map<string, { present: number; dlApproved: number; dlPending: number; dlRejected: number; absent: number; excused: number; cancelled: number; holiday: number }>()
          for (const rec of records) {
            const sid = String(rec.subjectId ?? '')
            if (!sid) continue
            const cur = bySubject.get(sid) ?? { present: 0, dlApproved: 0, dlPending: 0, dlRejected: 0, absent: 0, excused: 0, cancelled: 0, holiday: 0 }
            const st = String(rec.status ?? '')
            if (st === 'present') cur.present += 1
            else if (st === 'absent') cur.absent += 1
            else if (st === 'excused') cur.excused += 1
            else if (st === 'cancelled') cur.cancelled += 1
            else if (st === 'holiday') cur.holiday += 1
            else if (st === 'duty_leave') {
              if (rec.dutyLeaveStatus === 'approved') cur.dlApproved += 1
              else if (rec.dutyLeaveStatus === 'rejected') cur.dlRejected += 1
              else cur.dlPending += 1
            }
            bySubject.set(sid, cur)
          }
          const summaries = Array.from(bySubject.entries()).map(([subjectId, c]) => {
            const dlTotal = c.dlApproved + c.dlPending + c.dlRejected
            const credited = c.present + c.dlApproved
            const totalCountedClasses = c.present + dlTotal + c.absent
            const percentage = totalCountedClasses > 0 ? Math.min(100, Math.round((credited / totalCountedClasses) * 10000) / 100) : 100
            return {
              subjectId,
              attendedCount: c.present,
              physicallyAttendedCount: c.present,
              creditedCount: credited,
              dutyLeaveCount: dlTotal,
              dutyLeaveApprovedCount: c.dlApproved,
              dutyLeavePendingCount: c.dlPending,
              dutyLeaveRejectedCount: c.dlRejected,
              absentCount: c.absent,
              excusedCount: c.excused,
              cancelledCount: c.cancelled,
              holidayCount: c.holiday,
              totalCountedClasses,
              percentage,
              targetPercentage: 75,
              belowTarget: totalCountedClasses > 0 && percentage < 75,
            }
          })
          return {
            records,
            summaries,
            policy: { targetPercentage: 75, countExcusedAsPresent: false },
          }
        })
        return
      }
      if (pathname === '/api/academic/study' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => ({
          sessions: this.store.listEntities(session.userId, 'studySession'),
          analytics: { totalMinutes: 0, todayMinutes: 0, weekMinutes: 0, totalBreakMinutes: 0, sessionCount: 0, subjectDistribution: [], lowAttentionSubjects: [], dailyTotals: [] },
        }))
        return
      }
      if (pathname === '/api/academic/flashcards' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => ({
          today: formatYmdInTz(new Date(), session.user.timezone || 'Asia/Kolkata'),
          decks: this.store.listEntities(session.userId, 'flashcardDeck'),
          analytics: { totalCards: 0, dueCards: 0, reviewedCards: 0, accuracy: 0 },
        }))
        return
      }

      // ── 9. Expenses ─────────────────────────────────────────────────────────
      if (pathname === '/api/expenses/calendar' && method === 'GET') {
        this.handleExpensesCalendar(res, session, url)
        return
      }
      if (pathname === '/api/expenses') {
        this.handleExpensesCollection(res, session, method, url, jsonBody)
        return
      }
      if (
        pathname.startsWith('/api/expenses/') &&
        !pathname.includes('/scan-') &&
        !pathname.includes('/proof/') &&
        !pathname.includes('/duplicate-check')
      ) {
        const id = decodeURIComponent(pathname.slice('/api/expenses/'.length))
        this.handleExpenseItem(res, session, method, id, jsonBody)
        return
      }

      // ── 10. People ──────────────────────────────────────────────────────────
      if (pathname === '/api/people/lookup' && method === 'GET') {
        await this.handlePeopleLookup(res, session, url)
        return
      }
      if (pathname === '/api/people') {
        await this.handlePeopleCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/people/')) {
        const id = decodeURIComponent(pathname.slice('/api/people/'.length))
        this.handlePersonItem(res, session, method, id, jsonBody)
        return
      }

      // ── 11. Money Records & Payments ────────────────────────────────────────
      if (pathname === '/api/money-records/summary' && method === 'GET') {
        this.handleMoneySummary(res, session)
        return
      }
      if (pathname === '/api/money-records') {
        this.handleMoneyRecordsCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/money-records/')) {
        this.handleMoneyRecordSubroute(res, session, method, pathname, jsonBody)
        return
      }

      // ── 12. Group Bills ─────────────────────────────────────────────────────
      if (pathname === '/api/group-bills/people-summary' && method === 'GET') {
        this.handleGroupBillsPeopleSummary(res, session)
        return
      }
      if (pathname === '/api/group-bills/calendar' && method === 'GET') {
        this.handleGroupBillsCalendar(res, session, url)
        return
      }
      if (pathname === '/api/group-bills') {
        this.handleGroupBillsCollection(res, session, method, url, jsonBody)
        return
      }
      if (
        pathname.startsWith('/api/group-bills/') &&
        !pathname.startsWith('/api/group-bills/scan') &&
        !pathname.startsWith('/api/group-bills/send-reminder')
      ) {
        this.handleGroupBillItemSubroute(res, session, method, pathname, jsonBody)
        return
      }

      // ── 13. Projects & Project Chat ─────────────────────────────────────────
      if (pathname === '/api/projects') {
        this.handleProjectsCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/projects/')) {
        await this.handleProjectSubroute(req, res, session, method, pathname, url, jsonBody, bodyBuf)
        return
      }

      // ── 14. Subscriptions ───────────────────────────────────────────────────
      if (pathname === '/api/subscriptions') {
        this.handleSubscriptionsCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/subscriptions/') && !pathname.endsWith('/process')) {
        const id = decodeURIComponent(pathname.slice('/api/subscriptions/'.length))
        this.handleSubscriptionItem(res, session, method, id, jsonBody)
        return
      }

      // ── 15. Search & Calendar local fallback if offline ─────────────────────
      if (pathname === '/api/search' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () =>
          this.buildOfflineSearch(session, url.searchParams.get('q') ?? ''),
        )
        return
      }

      if (pathname === '/api/calendar' && method === 'GET') {
        await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () =>
          this.buildOfflineCalendar(session, url.searchParams),
        )
        return
      }
      if (pathname === '/api/calendar/events') {
        await this.handleCalendarEventsCollection(res, session, method, url, jsonBody)
        return
      }
      if (pathname.startsWith('/api/calendar/events/')) {
        const id = decodeURIComponent(pathname.slice('/api/calendar/events/'.length))
        await this.handleCalendarEventItem(res, session, method, url, id, jsonBody)
        return
      }

      // ── 15b. Document Vault & AI Assistant (strict online-only, zero cache) ─
      if (pathname.startsWith('/api/vault/') || pathname.startsWith('/api/ai-assistant')) {
        await this.proxyOnlineStrict(req, res, session, pathname + url.search, method, bodyBuf)
        return
      }

      // ── 16. Generic proxy with SQLite KV cache fallback for remaining GETs ──
      await this.proxyGenericWithCache(req, res, session, pathname + url.search, method, bodyBuf)
    } catch (err) {
      console.error('[DesktopLocalBridge] Unhandled error:', err)
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Desktop local bridge error' })
      }
    }
  }

  // ── Auth Proxy & Profile Helpers ────────────────────────────────────────────

  private persistRefreshedRemoteCookies(
    session: DesktopSessionRecord,
    remoteRes: Response,
  ): void {
    const setCookies = extractSetCookieList(remoteRes.headers)
    if (setCookies.length === 0) return
    const merged = mergeCookieStrings(session.remoteCookieHeader, setCookies)
    if (merged && merged !== session.remoteCookieHeader) {
      session.remoteCookieHeader = merged
      this.store.updateSessionCookie(session.sid, merged)
    }
  }

  private getPendingCookieEntry(req: http.IncomingMessage): {
    token: string | null
    cookieHeader: string
  } {
    const now = Date.now()
    for (const [k, entry] of this.pendingAuthCookies.entries()) {
      if (entry.expiresAt <= now) {
        this.pendingAuthCookies.delete(k)
      }
    }
    const rawCookieHeader =
      (req.headers['x-desktop-cookie'] as string | undefined) ?? req.headers.cookie
    const cookies = parseCookies(rawCookieHeader)
    const token = cookies[DESKTOP_PENDING_AUTH_COOKIE] ?? null
    if (!token) return { token: null, cookieHeader: '' }
    const entry = this.pendingAuthCookies.get(token)
    if (!entry || entry.expiresAt <= now) {
      this.pendingAuthCookies.delete(token)
      return { token: null, cookieHeader: '' }
    }
    return { token, cookieHeader: entry.cookieHeader }
  }

  private async verifyRemoteSessionStatus(session: DesktopSessionRecord): Promise<{
    reachable: boolean
    active: boolean
    reason?: string
    payload?: Record<string, unknown>
  }> {
    try {
      const remoteRes = await this.fetchRemoteWithFailover('/api/auth/session-status', {
        method: 'GET',
        headers: {
          Cookie: session.remoteCookieHeader,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5_000),
      })
      this.persistRefreshedRemoteCookies(session, remoteRes)

      if (remoteRes.status === 401) {
        return { reachable: true, active: false, reason: 'unauthenticated' }
      }
      if (!remoteRes.ok) {
        return { reachable: false, active: true }
      }
      const parsed = (await remoteRes.json()) as Record<string, unknown>
      const isInactive = parsed.active === false || parsed.valid === false
      if (isInactive) {
        return {
          reachable: true,
          active: false,
          reason: typeof parsed.reason === 'string' ? parsed.reason : 'session_expired',
          payload: parsed,
        }
      }
      return { reachable: true, active: true, payload: parsed }
    } catch {
      return { reachable: false, active: true }
    }
  }

  private async handleSessionStatus(
    res: http.ServerResponse,
    req: http.IncomingMessage,
    method: string,
    bodyBuf: Buffer,
  ): Promise<void> {
    const { session } = this.getSessionFromHeaders(req)
    if (!session) {
      sendJson(res, 200, {
        active: false,
        valid: false,
        reason: 'unauthenticated',
      })
      return
    }

    try {
      const remoteRes = await this.fetchRemoteWithFailover('/api/auth/session-status', {
        method,
        headers: {
          Cookie: session.remoteCookieHeader,
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' ? (bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : '{}') : undefined,
        signal: AbortSignal.timeout(5_000),
      })

      this.persistRefreshedRemoteCookies(session, remoteRes)

      if (remoteRes.status === 401) {
        this.store.revokeSessionBySid(session.sid)
        sendJson(res, 200, { active: false, valid: false, reason: 'unauthenticated' })
        return
      }

      if (remoteRes.ok) {
        const parsed = (await remoteRes.json()) as Record<string, unknown>
        const isInactive = parsed.active === false || parsed.valid === false
        if (isInactive) {
          this.store.revokeSessionBySid(session.sid)
          sendJson(res, 200, {
            ...parsed,
            active: false,
            valid: false,
            reason: typeof parsed.reason === 'string' ? parsed.reason : 'idle_expired',
          })
          return
        }
        sendJson(res, 200, {
          ...parsed,
          active: true,
          valid: true,
          userId: session.userId,
        })
        return
      }
    } catch {
      // Network unreachable — fall through to offline grace window below
    }

    // Offline or transient remote 5xx: preserve the offline-grace desktop session cleanly
    sendJson(res, 200, {
      active: true,
      valid: true,
      offline: true,
      userId: session.userId,
      idleTimeoutMs: 0,
      msUntilIdleExpiry: null,
      msUntilAbsoluteExpiry: null,
      msUntilExpiry: null,
    })
  }

  private async proxyAuthRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathWithQuery: string,
    method: string,
    bodyBuf: Buffer,
  ): Promise<void> {
    const existing = this.getSessionFromHeaders(req)
    const pending = this.getPendingCookieEntry(req)
    const initialCookieHeader = mergeCookieStrings(
      existing.session?.remoteCookieHeader ?? '',
      pending.cookieHeader ? [pending.cookieHeader] : [],
    )
    const forwardHeaders: Record<string, string> = {
      'Content-Type': String(req.headers['content-type'] ?? 'application/json'),
      Accept: 'application/json',
      'X-LifeFlow-Client': 'desktop',
    }
    if (initialCookieHeader) {
      forwardHeaders.Cookie = initialCookieHeader
    }

    let remoteRes: Response
    try {
      remoteRes = await this.fetchRemoteWithFailover(pathWithQuery, {
        method,
        headers: forwardHeaders,
        body: ['GET', 'HEAD'].includes(method) ? undefined : new Uint8Array(bodyBuf),
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      sendJson(res, 503, {
        error: `Unable to reach the LifeFlow server (${this.remoteOrigin}). Please check your internet connection and try again.`,
      })
      return
    }

    const setCookies = extractSetCookieList(remoteRes.headers)
    const mergedRemoteCookie = mergeCookieStrings(initialCookieHeader, setCookies)

    const rawText = await remoteRes.text()
    let parsedJson: Record<string, unknown> | null = null
    try {
      parsedJson = JSON.parse(rawText) as Record<string, unknown>
    } catch {
      parsedJson = null
    }

    const responseHeaders: Record<string, string | string[]> = {
      'Content-Type': remoteRes.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }
    const outSetCookies: string[] = []

    // If login started a 2FA challenge, preserve the remote pending lifeflow_session
    // cookie via a temporary HttpOnly cookie so verify-2fa / email OTP verify works.
    if (remoteRes.ok && parsedJson?.twoFactorRequired && mergedRemoteCookie.includes('lifeflow_session=')) {
      const pendingTok = pending.token ?? randomTokenHex(24)
      this.pendingAuthCookies.set(pendingTok, {
        cookieHeader: mergedRemoteCookie,
        expiresAt: Date.now() + 10 * 60 * 1000,
      })
      outSetCookies.push(
        `${DESKTOP_PENDING_AUTH_COOKIE}=${pendingTok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600`,
      )
    }

    // If login / 2FA / signup / restore established a full session, bind the SQLite desktop session
    if (remoteRes.ok && !parsedJson?.twoFactorRequired && mergedRemoteCookie.includes('lifeflow_session=')) {
      let profileUser = (parsedJson?.user as Record<string, unknown> | undefined) ?? null
      if (!profileUser || !profileUser._id) {
        try {
          const meRes = await this.fetchImpl(`${this.remoteOrigin}/api/auth/me`, {
            method: 'GET',
            headers: { Cookie: mergedRemoteCookie, Accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
          })
          if (meRes.ok) {
            const meData = (await meRes.json()) as { user?: Record<string, unknown> }
            profileUser = meData.user ?? null
          }
        } catch {
          // Use login response payload fallback below
        }
      }

      const userId = String(profileUser?._id ?? profileUser?.id ?? '')
      if (userId) {
        if (pending.token) {
          this.pendingAuthCookies.delete(pending.token)
          outSetCookies.push(
            `${DESKTOP_PENDING_AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
          )
        }
        const sid = existing.sid && existing.session?.userId === userId
          ? existing.sid
          : randomTokenHex(32)
        const sessionUser: DesktopSessionUser = {
          userId,
          lifeFlowId: String(profileUser?.publicId ?? ''),
          name: String(profileUser?.name ?? 'LifeFlow User'),
          email: String(profileUser?.email ?? ''),
          role: typeof profileUser?.role === 'string' ? profileUser.role : 'user',
          avatar: typeof profileUser?.avatar === 'string' ? profileUser.avatar : undefined,
          currency: typeof profileUser?.currency === 'string' ? profileUser.currency : 'INR',
          timezone: typeof profileUser?.timezone === 'string' ? profileUser.timezone : 'Asia/Kolkata',
          upiId: (profileUser?.upiId as string | null | undefined) ?? null,
          appearancePreferences: profileUser?.appearancePreferences as Record<string, unknown> | undefined,
          notificationPreferences: profileUser?.notificationPreferences as Record<string, unknown> | undefined,
          emailNotifications: profileUser?.emailNotifications as Record<string, unknown> | undefined,
          dailyIntelligence: profileUser?.dailyIntelligence as Record<string, unknown> | undefined,
        }
        this.store.createOrUpdateSession({
          sid,
          user: sessionUser,
          remoteCookieHeader: mergedRemoteCookie,
        })
        const isPersistent = parsedJson?.persistent !== false
        outSetCookies.push(
          isPersistent
            ? `${DESKTOP_SID_COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`
            : `${DESKTOP_SID_COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Lax`,
        )
        void this.syncWorker.syncNow(sid)
      }
    }

    // Forward admin cookie if admin logged in via shared /api/auth/login
    for (const sc of setCookies) {
      if (sc.startsWith('lifeflow_admin_session=')) {
        outSetCookies.push(sc.replace(/;\s*Secure\b/gi, ''))
      }
    }

    if (outSetCookies.length > 0) {
      responseHeaders['Set-Cookie'] = outSetCookies
    }

    res.writeHead(remoteRes.status, responseHeaders)
    res.end(rawText)
  }

  private async handleLogout(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    jsonBody: Record<string, unknown> | null,
  ): Promise<void> {
    const { sid, session } = this.getSessionFromHeaders(req)
    const pendingCount = session ? this.store.countPendingOutbox(session.userId) : 0

    if (session?.remoteCookieHeader) {
      try {
        await this.fetchImpl(`${this.remoteOrigin}/api/auth/logout`, {
          method: 'POST',
          headers: { Cookie: session.remoteCookieHeader },
          signal: AbortSignal.timeout(5_000),
        })
      } catch {
        // Offline logout proceeds cleanly without discarding unsynced SQLite mutations
      }
    }

    if (sid) {
      this.store.revokeSessionBySid(sid)
    }
    if (session && jsonBody?.clearOfflineData === true) {
      this.store.clearAllUserOfflineData(session.userId)
    }

    sendJson(
      res,
      200,
      {
        message: 'Logged out successfully',
        pendingPreserved: pendingCount > 0 && jsonBody?.clearOfflineData !== true ? pendingCount : 0,
      },
      {
        'Set-Cookie': [`${DESKTOP_SID_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`],
      },
    )
  }

  private getMergedUserProfile(session: DesktopSessionRecord): Record<string, unknown> {
    const settings = this.store.getEntity(session.userId, 'profileSettings', 'self')
    const base = session.user
    return {
      _id: session.userId,
      publicId: base.lifeFlowId,
      name: (settings?.name as string | undefined) ?? base.name,
      email: base.email,
      avatar: (settings?.avatar as string | undefined) ?? base.avatar ?? '',
      currency: (settings?.currency as string | undefined) ?? base.currency ?? 'INR',
      timezone: (settings?.timezone as string | undefined) ?? base.timezone ?? 'Asia/Kolkata',
      upiId: settings?.upiId !== undefined ? settings.upiId : (base.upiId ?? null),
      appearancePreferences:
        settings?.appearancePreferences ?? base.appearancePreferences ?? {
          theme: 'light',
          nightShiftEnabled: false,
          nightShiftStart: '22:00',
          nightShiftEnd: '07:00',
          turnToneEnabled: true,
          turnToneVolume: 0.5,
        },
      notificationPreferences:
        settings?.notificationPreferences ?? base.notificationPreferences ?? {},
      emailNotifications:
        settings?.emailNotifications ?? base.emailNotifications ?? {},
      dailyIntelligence:
        settings?.dailyIntelligence ?? base.dailyIntelligence ?? {},
      notificationsTested: false,
      notificationsTestedAt: null,
      accountStatus: 'active',
      deletedAt: null,
      scheduledPermanentDeletionAt: null,
      emailOtpEnabled: false,
      twoFactorEnabledAt: null,
      createdAt: base.createdAt ?? session.createdAt,
      updatedAt: (settings?.updatedAt as string | undefined) ?? session.updatedAt,
    }
  }

  private async handleProfileMe(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    jsonBody: Record<string, unknown> | null,
    bodyBuf: Buffer,
  ): Promise<void> {
    if (method === 'GET') {
      // Return merged SQLite profile fast; optionally refresh online without blocking
      sendJson(res, 200, { user: this.getMergedUserProfile(session) })
      return
    }

    if (method === 'PATCH') {
      // Sensitive security mutations (password changes) must go directly online
      if (jsonBody?.action === 'changePassword' || jsonBody?.newPassword) {
        await this.proxyGenericWithCache(req, res, session, '/api/auth/me', method, bodyBuf)
        return
      }

      const current = this.getMergedUserProfile(session)
      const nowIso = new Date().toISOString()
      const updatedSettings = {
        _id: 'self',
        userId: session.userId,
        ...(jsonBody ?? {}),
        name: typeof jsonBody?.name === 'string' ? jsonBody.name.trim() : current.name,
        currency: typeof jsonBody?.currency === 'string' ? jsonBody.currency : current.currency,
        timezone: typeof jsonBody?.timezone === 'string' ? jsonBody.timezone : current.timezone,
        upiId: jsonBody?.upiId !== undefined ? jsonBody.upiId : current.upiId,
        appearancePreferences: jsonBody?.appearancePreferences
          ? {
              ...(current.appearancePreferences as Record<string, unknown>),
              ...(jsonBody.appearancePreferences as Record<string, unknown>),
            }
          : current.appearancePreferences,
        notificationPreferences: jsonBody?.notificationPreferences
          ? {
              ...(current.notificationPreferences as Record<string, unknown>),
              ...(jsonBody.notificationPreferences as Record<string, unknown>),
            }
          : current.notificationPreferences,
        emailNotifications: jsonBody?.emailNotifications
          ? {
              ...(current.emailNotifications as Record<string, unknown>),
              ...(jsonBody.emailNotifications as Record<string, unknown>),
            }
          : current.emailNotifications,
        dailyIntelligence: jsonBody?.dailyIntelligence
          ? {
              ...(current.dailyIntelligence as Record<string, unknown>),
              ...(jsonBody.dailyIntelligence as Record<string, unknown>),
            }
          : current.dailyIntelligence,
        updatedAt: nowIso,
      }

      this.store.queueLocalMutation({
        userId: session.userId,
        entityType: 'profileSettings',
        entityId: 'self',
        operation: 'update',
        recordData: updatedSettings,
        outboxPayload: {
          ...(jsonBody ?? {}),
          name: updatedSettings.name,
          currency: updatedSettings.currency,
          timezone: updatedSettings.timezone,
          upiId: updatedSettings.upiId,
          appearancePreferences: updatedSettings.appearancePreferences,
          notificationPreferences: updatedSettings.notificationPreferences,
          emailNotifications: updatedSettings.emailNotifications,
          dailyIntelligence: updatedSettings.dailyIntelligence,
        },
      })

      this.store.updateSessionUser(session.sid, {
        ...session.user,
        name: String(updatedSettings.name),
        currency: String(updatedSettings.currency),
        timezone: String(updatedSettings.timezone),
        upiId: (updatedSettings.upiId as string | null) ?? null,
        appearancePreferences: updatedSettings.appearancePreferences as Record<string, unknown>,
        notificationPreferences: updatedSettings.notificationPreferences as Record<string, unknown>,
        emailNotifications: updatedSettings.emailNotifications as Record<string, unknown>,
        dailyIntelligence: updatedSettings.dailyIntelligence as Record<string, unknown>,
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { user: this.getMergedUserProfile(session) })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Notes ───────────────────────────────────────────────────────────────────

  private handleNotesCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const allParam = url.searchParams.get('all') === 'true'
      const archivedParam = url.searchParams.get('archived')
      const deletedParam = url.searchParams.get('deleted') === 'true'
      const includeDeleted = url.searchParams.get('includeDeleted') === 'true'
      const pinnedParam = url.searchParams.get('pinned')
      const projectId = url.searchParams.get('projectId')
      const search = url.searchParams.get('search')?.toLowerCase().trim()

      let notes = this.store.listEntities(userId, 'note')
      if (deletedParam) {
        notes = notes.filter((n) => Boolean(n.deleted))
      } else if (!includeDeleted) {
        notes = notes.filter((n) => !n.deleted)
        if (archivedParam !== null) {
          const wantArchived = archivedParam === 'true'
          notes = notes.filter((n) => Boolean(n.archived) === wantArchived)
        } else if (!allParam) {
          notes = notes.filter((n) => !n.archived)
        }
      }
      if (pinnedParam === 'true') {
        notes = notes.filter((n) => Boolean(n.pinned))
      }
      if (projectId) {
        notes = notes.filter((n) => n.projectId === projectId)
      }
      if (search) {
        notes = notes.filter(
          (n) =>
            String(n.title ?? '').toLowerCase().includes(search) ||
            String(n.content ?? '').toLowerCase().includes(search),
        )
      }
      notes.sort((a, b) => {
        if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1
        return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
      })
      sendJson(res, 200, { notes })
      return
    }

    if (method === 'POST') {
      const rawTitle = String(jsonBody?.title ?? '').trim()
      const rawContent = String(jsonBody?.content ?? '')
      const rawChecklist = Array.isArray(jsonBody?.checklist)
        ? (jsonBody.checklist as Array<{ id?: unknown; text?: unknown; checked?: unknown }>)
            .map((c) => ({
              id: String(c.id ?? '').trim().slice(0, 60),
              text: String(c.text ?? '').trim().slice(0, 300),
              checked: Boolean(c.checked),
            }))
            .filter((c) => c.id.length > 0 && c.text.length > 0)
        : []
      if (!rawTitle && !rawContent.trim() && rawChecklist.length === 0) {
        sendJson(res, 400, { error: 'Add note content, a title, or a checklist item.' })
        return
      }
      const title =
        rawTitle.slice(0, 100) ||
        rawContent.trim().split(/\r?\n/)[0]?.trim().slice(0, 80) ||
        rawChecklist[0]?.text?.trim().slice(0, 80) ||
        'Untitled Note'
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const note = {
        _id: id,
        userId,
        title,
        content: rawContent,
        color: String(jsonBody?.color ?? 'default'),
        folder: String(jsonBody?.folder ?? '').trim().slice(0, 60),
        noteType: String(jsonBody?.noteType ?? 'plain'),
        checklist: rawChecklist,
        boardOrder: typeof jsonBody?.boardOrder === 'number' ? jsonBody.boardOrder : 0,
        pinned: Boolean(jsonBody?.pinned),
        archived: Boolean(jsonBody?.archived),
        deleted: false,
        deletedAt: null,
        tags: Array.isArray(jsonBody?.tags)
          ? jsonBody.tags.map((t) => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 20)
          : [],
        ...(jsonBody?.projectId ? { projectId: String(jsonBody.projectId) } : { projectId: null }),
        reminderAt: jsonBody?.reminderAt ? String(jsonBody.reminderAt) : null,
        reminderSent: false,
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'note',
        entityId: id,
        operation: 'create',
        recordData: note,
        outboxPayload: note,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { note })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleNoteRestore(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    id: string,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'note', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Deleted note not found' })
      return
    }
    const resolvedId = existing._id
    const updated = {
      ...existing,
      deleted: false,
      deletedAt: null,
      updatedAt: new Date().toISOString(),
    }
    this.store.queueLocalMutation({
      userId,
      entityType: 'note',
      entityId: resolvedId,
      operation: 'update',
      recordData: updated,
      outboxPayload: { deleted: false, deletedAt: null },
      baseRevision: existing.serverRevision,
    })
    void this.syncWorker.syncNow(session.sid)
    sendJson(res, 200, { note: updated })
  }

  private handleNoteItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'note', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Note not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'GET') {
      sendJson(res, 200, { note: existing })
      return
    }
    if (method === 'PATCH') {
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'note',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { note: updated })
      return
    }
    if (method === 'DELETE') {
      const permanent = url.searchParams.get('permanent') === 'true'
      if (permanent) {
        this.store.queueLocalMutation({
          userId,
          entityType: 'note',
          entityId: resolvedId,
          operation: 'delete',
          recordData: existing,
          outboxPayload: {},
          baseRevision: existing.serverRevision,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { message: 'Note permanently deleted' })
        return
      }
      const trashed = {
        ...existing,
        deleted: true,
        deletedAt: new Date().toISOString(),
        pinned: false,
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'note',
        entityId: resolvedId,
        operation: 'update',
        recordData: trashed,
        outboxPayload: { deleted: true, deletedAt: trashed.deletedAt, pinned: false },
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Note moved to Recently Deleted', note: trashed })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Tasks ───────────────────────────────────────────────────────────────────

  private handleTasksCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const status = url.searchParams.get('status')
      const priority = url.searchParams.get('priority')
      const projectId = url.searchParams.get('projectId')
      const search = url.searchParams.get('search')?.toLowerCase().trim()

      let tasks = this.store.listEntities(userId, 'task')
      const completedParam = url.searchParams.get('completed')
      if (completedParam === 'true') tasks = tasks.filter((t) => Boolean(t.completed))
      else if (completedParam === 'false') tasks = tasks.filter((t) => !t.completed)
      else if (status && status !== 'all') {
        tasks = tasks.filter((t) =>
          status === 'completed' ? Boolean(t.completed) : !t.completed,
        )
      }
      if (priority && priority !== 'all') tasks = tasks.filter((t) => t.priority === priority)
      if (projectId) tasks = tasks.filter((t) => t.projectId === projectId)
      if (search) {
        tasks = tasks.filter(
          (t) =>
            String(t.title ?? '').toLowerCase().includes(search) ||
            String(t.description ?? '').toLowerCase().includes(search),
        )
      }
      tasks.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      sendJson(res, 200, { tasks })
      return
    }

    if (method === 'POST') {
      const title = String(jsonBody?.title ?? '').trim()
      if (!title) {
        sendJson(res, 400, { error: 'Title is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const completed =
        typeof jsonBody?.completed === 'boolean'
          ? jsonBody.completed
          : jsonBody?.status === 'completed'
      const task = {
        _id: id,
        userId,
        title,
        description: String(jsonBody?.description ?? ''),
        priority: String(jsonBody?.priority ?? 'medium'),
        completed,
        recurring: String(jsonBody?.recurring ?? 'none'),
        ...(jsonBody?.dueDate ? { dueDate: String(jsonBody.dueDate) } : {}),
        ...(jsonBody?.dueTime ? { dueTime: String(jsonBody.dueTime) } : {}),
        ...(jsonBody?.projectId ? { projectId: String(jsonBody.projectId) } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'task',
        entityId: id,
        operation: 'create',
        recordData: task,
        outboxPayload: task,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { task })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleTaskItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'task', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Task not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'GET') {
      sendJson(res, 200, { task: existing })
      return
    }
    if (method === 'PATCH') {
      const nowIso = new Date().toISOString()
      const nextCompleted =
        typeof jsonBody?.completed === 'boolean'
          ? jsonBody.completed
          : jsonBody?.status !== undefined
            ? jsonBody.status === 'completed'
            : Boolean(existing.completed)
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        completed: nextCompleted,
        updatedAt: nowIso,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'task',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { task: updated })
      return
    }
    if (method === 'DELETE') {
      this.store.queueLocalMutation({
        userId,
        entityType: 'task',
        entityId: resolvedId,
        operation: 'delete',
        recordData: existing,
        outboxPayload: {},
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Task deleted' })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Habits & Logs ───────────────────────────────────────────────────────────

  private handleHabitsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const habits = this.store.listEntities(userId, 'habit')
      habits.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
      sendJson(res, 200, { habits })
      return
    }
    if (method === 'POST') {
      const name = String(jsonBody?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { error: 'Habit name is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const habit = {
        _id: id,
        userId,
        name,
        icon: String(jsonBody?.icon ?? '⭐'),
        description: typeof jsonBody?.description === 'string' ? jsonBody.description : '',
        frequency: String(jsonBody?.frequency ?? 'daily'),
        target: Number(jsonBody?.target ?? 1),
        category: String(jsonBody?.category ?? 'other'),
        scheduleType: String(jsonBody?.scheduleType ?? (jsonBody?.frequency === 'weekly' ? 'custom' : 'daily')),
        scheduledDays: Array.isArray(jsonBody?.scheduledDays) ? jsonBody.scheduledDays : [],
        ...(typeof jsonBody?.intervalDays === 'number' ? { intervalDays: jsonBody.intervalDays } : {}),
        startDate: typeof jsonBody?.startDate === 'string' && isValidYmd(jsonBody.startDate)
          ? jsonBody.startDate
          : formatYmdInTz(new Date(), session.user.timezone || 'Asia/Kolkata'),
        paused: Boolean(jsonBody?.paused),
        preferredTime: typeof jsonBody?.preferredTime === 'string' ? jsonBody.preferredTime : '',
        reminderEnabled: Boolean(jsonBody?.reminderEnabled),
        reminderTime: typeof jsonBody?.reminderTime === 'string' ? jsonBody.reminderTime : '',
        routineId: typeof jsonBody?.routineId === 'string' ? jsonBody.routineId : null,
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'habit',
        entityId: id,
        operation: 'create',
        recordData: habit,
        outboxPayload: habit,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { habit })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleHabitItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'habit', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Habit not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'PATCH') {
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'habit',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { habit: updated })
      return
    }
    if (method === 'DELETE') {
      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'habit',
          entityId: resolvedId,
          operation: 'delete',
          recordData: existing,
          outboxPayload: {},
          baseRevision: existing.serverRevision,
        })
        const logs = this.store
          .listEntities(userId, 'habitLog')
          .filter((l) => l.habitId === resolvedId)
        for (const l of logs) {
          this.store.queueLocalMutation({
            userId,
            entityType: 'habitLog',
            entityId: l._id,
            operation: 'delete',
            recordData: l,
            outboxPayload: {},
            baseRevision: l.serverRevision,
          })
        }
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Habit deleted' })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleHabitLogs(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const habitId = url.searchParams.get('habitId')
      const date = url.searchParams.get('date')
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      const tz = url.searchParams.get('tz') || session.user.timezone || 'Asia/Kolkata'
      const todayYmd = formatYmdInTz(new Date(), tz)
      let logs = this.store.listEntities(userId, 'habitLog')
      if (habitId) logs = logs.filter((l) => l.habitId === habitId)
      if (date) logs = logs.filter((l) => l.date === date)
      if (from) logs = logs.filter((l) => String(l.date) >= from)
      if (to) logs = logs.filter((l) => String(l.date) <= to)
      sendJson(res, 200, { logs, today: todayYmd })
      return
    }
    if (method === 'POST') {
      const habitId = String(jsonBody?.habitId ?? '')
      const tz = String(jsonBody?.timezone || session.user.timezone || 'Asia/Kolkata')
      const todayYmd = formatYmdInTz(new Date(), tz)
      const date = String(jsonBody?.date ?? todayYmd)
      const statusRaw = jsonBody?.status === 'skipped' ? 'skipped' : 'completed'
      const completed = Boolean(jsonBody?.completed ?? true)
      if (!habitId) {
        sendJson(res, 400, { error: 'habitId is required' })
        return
      }
      if (date > todayYmd) {
        sendJson(res, 400, { error: 'Future dates cannot be marked completed or skipped' })
        return
      }
      const existing = this.store
        .listEntities(userId, 'habitLog')
        .find((l) => l.habitId === habitId && l.date === date)
      if (!completed && statusRaw !== 'skipped') {
        if (existing) {
          this.store.queueLocalMutation({
            userId,
            entityType: 'habitLog',
            entityId: existing._id,
            operation: 'delete',
            recordData: existing,
            outboxPayload: { habitId, date, completed: false },
            baseRevision: existing.serverRevision,
          })
          void this.syncWorker.syncNow(session.sid)
        }
        sendJson(res, 200, { message: 'Habit log removed' })
        return
      }
      const nowIso = new Date().toISOString()
      const logId = existing?._id ?? `${habitId}:${date}`
      const effectiveStatus = statusRaw === 'skipped' ? 'skipped' : 'completed'
      const log = {
        _id: logId,
        userId,
        habitId,
        date,
        completed: effectiveStatus === 'completed',
        status: effectiveStatus,
        value: typeof jsonBody?.value === 'number' ? jsonBody.value : effectiveStatus === 'completed' ? 1 : 0,
        ...(typeof jsonBody?.note === 'string' ? { note: jsonBody.note } : {}),
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        serverRevision: existing?.serverRevision ?? 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'habitLog',
        entityId: logId,
        operation: existing ? 'update' : 'create',
        recordData: log,
        outboxPayload: {
          habitId,
          date,
          completed: log.completed,
          status: log.status,
          value: log.value,
          ...(typeof jsonBody?.note === 'string' ? { note: jsonBody.note } : {}),
          timezone: tz,
        },
        baseRevision: existing?.serverRevision ?? 0,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, existing ? 200 : 201, { log })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Routines & Routine Logs ──────────────────────────────────────────────

  private handleRoutinesCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const routines = this.store.listEntities(userId, 'routine')
      routines.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
      sendJson(res, 200, { routines })
      return
    }
    if (method === 'POST') {
      const name = String(jsonBody?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { error: 'Routine name is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const type = String(jsonBody?.type ?? 'morning')
      const routine = {
        _id: id,
        userId,
        name,
        type,
        description: typeof jsonBody?.description === 'string' ? jsonBody.description : '',
        icon: String(jsonBody?.icon ?? (type === 'evening' ? '🌙' : type === 'morning' ? '🌅' : '✨')),
        preferredTime: typeof jsonBody?.preferredTime === 'string' ? jsonBody.preferredTime : '',
        reminderEnabled: Boolean(jsonBody?.reminderEnabled),
        reminderTime: typeof jsonBody?.reminderTime === 'string' ? jsonBody.reminderTime : '',
        scheduledDays: Array.isArray(jsonBody?.scheduledDays) ? jsonBody.scheduledDays : [],
        paused: Boolean(jsonBody?.paused),
        activities: Array.isArray(jsonBody?.activities) ? jsonBody.activities : [],
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'routine',
        entityId: id,
        operation: 'create',
        recordData: routine,
        outboxPayload: routine,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { routine })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleRoutineItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'routine', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Routine not found' })
      return
    }
    const resolvedId = existing._id
    if (method === 'PATCH') {
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'routine',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { routine: updated })
      return
    }
    if (method === 'DELETE') {
      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'routine',
          entityId: resolvedId,
          operation: 'delete',
          recordData: existing,
          outboxPayload: {},
          baseRevision: existing.serverRevision,
        })
        const logs = this.store
          .listEntities(userId, 'routineLog')
          .filter((l) => l.routineId === resolvedId)
        for (const l of logs) {
          this.store.queueLocalMutation({
            userId,
            entityType: 'routineLog',
            entityId: l._id,
            operation: 'delete',
            recordData: l,
            outboxPayload: {},
            baseRevision: l.serverRevision,
          })
        }
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Routine deleted' })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleRoutineLogs(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const tz = url.searchParams.get('tz') || String(jsonBody?.timezone || session.user.timezone || 'Asia/Kolkata')
    const todayYmd = formatYmdInTz(new Date(), tz)
    if (method === 'GET') {
      const routineId = url.searchParams.get('routineId')
      let logs = this.store.listEntities(userId, 'routineLog')
      if (routineId) logs = logs.filter((l) => l.routineId === routineId)
      sendJson(res, 200, { logs, today: todayYmd })
      return
    }
    if (method === 'POST') {
      const routineId = String(jsonBody?.routineId ?? '')
      const date = String(jsonBody?.date ?? todayYmd)
      if (!routineId) {
        sendJson(res, 400, { error: 'routineId is required' })
        return
      }
      if (date > todayYmd) {
        sendJson(res, 400, { error: 'Future routine dates cannot be logged' })
        return
      }
      const existing = this.store
        .listEntities(userId, 'routineLog')
        .find((l) => l.routineId === routineId && l.date === date)
      const nowIso = new Date().toISOString()
      let nextEntries = Array.isArray(existing?.entries) ? [...existing.entries] : []
      if (Array.isArray(jsonBody?.entries)) {
        nextEntries = jsonBody.entries
      } else if (typeof jsonBody?.activityId === 'string') {
        const actId = jsonBody.activityId
        const status = String(jsonBody.status ?? 'completed')
        nextEntries = nextEntries.filter((e: { activityId?: string }) => e.activityId !== actId)
        if (status !== 'pending') {
          nextEntries.push({
            activityId: actId,
            status,
            ...(status === 'completed' ? { completedAt: nowIso } : {}),
            ...(typeof jsonBody.note === 'string' ? { note: jsonBody.note } : {}),
          })
        }
      }
      const logId = existing?._id ?? `${routineId}:${date}`
      const log = {
        _id: logId,
        userId,
        routineId,
        date,
        entries: nextEntries,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        serverRevision: existing?.serverRevision ?? 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'routineLog',
        entityId: logId,
        operation: existing ? 'update' : 'create',
        recordData: log,
        outboxPayload: { routineId, date, entries: nextEntries, timezone: tz },
        baseRevision: existing?.serverRevision ?? 0,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, existing ? 200 : 201, { log })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Expenses ────────────────────────────────────────────────────────────────

  private handleExpensesCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const category = url.searchParams.get('category')
      const search = url.searchParams.get('search')?.toLowerCase().trim()
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')

      let expenses = this.store.listEntities(userId, 'expense')
      if (category && category !== 'all') expenses = expenses.filter((e) => e.category === category)
      if (from) expenses = expenses.filter((e) => String(e.date ?? '') >= from)
      if (to) expenses = expenses.filter((e) => String(e.date ?? '') <= to)
      if (search) {
        expenses = expenses.filter(
          (e) =>
            String(e.title ?? '').toLowerCase().includes(search) ||
            String(e.merchant ?? '').toLowerCase().includes(search) ||
            String(e.notes ?? '').toLowerCase().includes(search),
        )
      }
      expenses.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
      const totalAmount = expenses.reduce((s, e) => s + Number(e.amount ?? 0), 0)
      sendJson(res, 200, {
        expenses,
        totalAmount: Math.round(totalAmount * 100) / 100,
        count: expenses.length,
      })
      return
    }
    if (method === 'POST') {
      const title = String(jsonBody?.title ?? jsonBody?.merchant ?? 'Expense').trim()
      const amount = Number(jsonBody?.amount ?? 0)
      if (!Number.isFinite(amount) || amount <= 0) {
        sendJson(res, 400, { error: 'Valid positive amount is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const expense = {
        _id: id,
        userId,
        title,
        amount,
        category: String(jsonBody?.category ?? 'other'),
        paymentMethod: String(jsonBody?.paymentMethod ?? 'upi'),
        date: String(jsonBody?.date ?? nowIso.slice(0, 10)),
        notes: typeof jsonBody?.notes === 'string' ? jsonBody.notes : '',
        merchant: typeof jsonBody?.merchant === 'string' ? jsonBody.merchant : '',
        isRecurring: Boolean(jsonBody?.isRecurring),
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'expense',
        entityId: id,
        operation: 'create',
        recordData: expense,
        outboxPayload: expense,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { expense })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleExpenseItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'expense', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Expense not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'GET') {
      sendJson(res, 200, { expense: existing })
      return
    }
    if (method === 'PATCH') {
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'expense',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { expense: updated })
      return
    }
    if (method === 'DELETE') {
      this.store.queueLocalMutation({
        userId,
        entityType: 'expense',
        entityId: resolvedId,
        operation: 'delete',
        recordData: existing,
        outboxPayload: {},
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Expense deleted' })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleExpensesCalendar(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    url: URL,
  ): void {
    const prefix = `${url.searchParams.get('year') ?? ''}-${String(url.searchParams.get('month') ?? '').padStart(2, '0')}`
    const expenses = this.store.listEntities(session.userId, 'expense')
    const days: Record<string, { total: number; count: number }> = {}
    for (const e of expenses) {
      const d = String(e.date ?? '').slice(0, 10)
      if (!d || (prefix.length === 7 && !d.startsWith(prefix))) continue
      if (!days[d]) days[d] = { total: 0, count: 0 }
      days[d].total += Number(e.amount ?? 0)
      days[d].count += 1
    }
    sendJson(res, 200, { days })
  }

  // ── People ──────────────────────────────────────────────────────────────────

  private async handlePeopleLookup(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    url: URL,
  ): Promise<void> {
    const q = (url.searchParams.get('lifeFlowId') ?? '').trim().toUpperCase()
    const localMatch = this.store
      .listEntities(session.userId, 'person')
      .find((p) => String(p.linkedLifeFlowId ?? '').toUpperCase() === q)

    try {
      const remoteRes = await this.fetchRemoteWithFailover(
        `/api/people/lookup${url.search}`,
        {
          headers: { Cookie: session.remoteCookieHeader, Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        },
      )
      const txt = await remoteRes.text()
      res.writeHead(remoteRes.status, {
        'Content-Type': remoteRes.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      })
      res.end(txt)
      return
    } catch {
      if (localMatch) {
        sendJson(res, 200, {
          user: {
            publicId: localMatch.linkedLifeFlowId,
            name: localMatch.name,
          },
        })
        return
      }
      sendJson(res, 503, { error: 'Internet connection is required to look up a new LifeFlow ID.' })
    }
  }

  private async handlePeopleCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    _url: URL,
    jsonBody: Record<string, unknown> | null,
  ): Promise<void> {
    const userId = session.userId
    if (method === 'GET') {
      const people = this.store.listEntities(userId, 'person')
      const records = this.store.listEntities(userId, 'moneyRecord')
      const payments = this.store.listEntities(userId, 'moneyPayment')
      const bills = this.store.listEntities(userId, 'groupBill')

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const enriched: Array<Record<string, any>> = people.map((p) => {
        let moneyGivenMinor = 0
        let moneyGivenPaidMinor = 0
        let moneyBorrowedMinor = 0
        let moneyBorrowedPaidMinor = 0
        const matchingRecords = records.filter(
          (r) =>
            r.personId === p._id ||
            (!r.personId &&
              String(r.person?.name ?? '').toLowerCase() === String(p.name ?? '').toLowerCase()),
        )
        for (const rec of matchingRecords) {
          const recPayments = payments.filter((pm) => pm.moneyRecordId === rec._id)
          const bal = calcMoneyBalance(
            Number(rec.originalAmountMinor ?? 0),
            Array.isArray(rec.additionalAmounts) ? rec.additionalAmounts : [],
            recPayments.map((pm) => Number(pm.amountMinor ?? 0)),
          )
          if (rec.direction === 'given') {
            moneyGivenMinor += bal.totalMinor
            moneyGivenPaidMinor += bal.paidMinor
          } else {
            moneyBorrowedMinor += bal.totalMinor
            moneyBorrowedPaidMinor += bal.paidMinor
          }
        }

        let groupBillShareMinor = 0
        for (const bill of bills) {
          const participant = Array.isArray(bill.people)
            ? bill.people.find(
                (bp: Record<string, unknown>) =>
                  bp.personId === p._id ||
                  (!bp.personId &&
                    String(bp.name ?? '').toLowerCase() === String(p.name ?? '').toLowerCase()),
              )
            : null
          if (!participant) continue
          const pname = String(participant.name ?? '').toLowerCase()
          for (const s of Array.isArray(bill.settlements) ? bill.settlements : []) {
            if (s.settled) continue
            if (String(s.fromPerson ?? '').toLowerCase() === pname) {
              groupBillShareMinor += toMinorUnits(Number(s.amount ?? 0))
            } else if (String(s.toPerson ?? '').toLowerCase() === pname) {
              groupBillShareMinor -= toMinorUnits(Number(s.amount ?? 0))
            }
          }
        }

        return {
          ...p,
          moneyGivenMinor,
          moneyGivenPaidMinor,
          moneyBorrowedMinor,
          moneyBorrowedPaidMinor,
          groupBillShareMinor,
          netMoneyMinor:
            moneyGivenMinor -
            moneyGivenPaidMinor -
            (moneyBorrowedMinor - moneyBorrowedPaidMinor),
        }
      })

      enriched.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')))
      sendJson(res, 200, { people: enriched })
      return
    }

    if (method === 'POST') {
      const source = String(jsonBody?.source ?? 'manual')
      if (source === 'lifeflow') {
        try {
          const remoteRes = await this.fetchRemoteWithFailover('/api/people', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: session.remoteCookieHeader,
              'User-Agent': 'LifeFlowDesktop',
            },
            body: JSON.stringify(jsonBody),
            signal: AbortSignal.timeout(10_000),
          })
          const text = await remoteRes.text()
          if (remoteRes.ok) {
            try {
              const parsed = JSON.parse(text) as { person?: Record<string, unknown> }
              if (parsed.person) {
                this.store.upsertSyncedEntities(userId, 'person', [parsed.person])
              }
            } catch {
              // Ignore JSON parse fallback
            }
          }
          res.writeHead(remoteRes.status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(text)
          return
        } catch {
          sendJson(res, 503, {
            error: 'Internet connection is required to add a verified LifeFlow contact.',
          })
          return
        }
      }

      const name = String(jsonBody?.name ?? '').trim()
      if (!name) {
        sendJson(res, 400, { error: 'Name is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const person = {
        _id: id,
        userId,
        source: 'manual' as const,
        name,
        phone: typeof jsonBody?.phone === 'string' ? jsonBody.phone.trim() : '',
        email: typeof jsonBody?.email === 'string' ? jsonBody.email.trim() : '',
        notes: typeof jsonBody?.notes === 'string' ? jsonBody.notes.trim() : '',
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'person',
        entityId: id,
        operation: 'create',
        recordData: person,
        outboxPayload: person,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { person })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handlePersonItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'person', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Person not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'PATCH') {
      const nextName =
        typeof jsonBody?.name === 'string' && jsonBody.name.trim()
          ? jsonBody.name.trim()
          : String(existing.name ?? '')
      const nextPhone =
        jsonBody?.phone !== undefined ? String(jsonBody.phone ?? '') : existing.phone
      const nextEmail =
        existing.source === 'lifeflow'
          ? existing.email
          : jsonBody?.email !== undefined
            ? String(jsonBody.email ?? '')
            : existing.email
      const nextNotes =
        jsonBody?.notes !== undefined ? String(jsonBody.notes ?? '') : existing.notes

      const nowIso = new Date().toISOString()
      const updated = {
        ...existing,
        name: nextName,
        phone: nextPhone,
        email: nextEmail,
        notes: nextNotes,
        updatedAt: nowIso,
      }

      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'person',
          entityId: resolvedId,
          operation: 'update',
          recordData: updated,
          outboxPayload: updated,
          baseRevision: existing.serverRevision,
        })

        // Live-propagate person details to linked local MoneyRecords & GroupBills without altering personId
        for (const rec of this.store.listEntities(userId, 'moneyRecord')) {
          if (rec.personId === resolvedId) {
            this.store.upsertSyncedEntities(userId, 'moneyRecord', [
              {
                ...rec,
                person: {
                  ...(rec.person ?? {}),
                  name: nextName,
                  phone: nextPhone,
                  linkedLifeFlowId: existing.linkedLifeFlowId,
                },
                serverRevision: rec.serverRevision,
              },
            ])
          }
        }
        for (const bill of this.store.listEntities(userId, 'groupBill')) {
          if (Array.isArray(bill.people) && bill.people.some((bp: Record<string, unknown>) => bp.personId === resolvedId)) {
            const nextPeople = bill.people.map((bp: Record<string, unknown>) =>
              bp.personId === resolvedId ? { ...bp, name: nextName } : bp,
            )
            this.store.upsertSyncedEntities(userId, 'groupBill', [
              { ...bill, people: nextPeople, serverRevision: bill.serverRevision },
            ])
          }
        }
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { person: updated })
      return
    }

    if (method === 'DELETE') {
      this.store.queueLocalMutation({
        userId,
        entityType: 'person',
        entityId: resolvedId,
        operation: 'delete',
        recordData: existing,
        outboxPayload: {},
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Person deleted' })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Money Records & Payments ────────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private buildSerializedMoneyRecord(userId: string, rec: Record<string, any>) {
    const peopleMap = new Map(this.store.listEntities(userId, 'person').map((p) => [p._id, p]))
    const payments = this.store
      .listEntities(userId, 'moneyPayment')
      .filter((pm) => pm.moneyRecordId === rec._id)
      .sort((a, b) => String(a.paymentDate ?? '').localeCompare(String(b.paymentDate ?? '')))
    const notifMap = this.store.getLatestNotificationStatusMap(userId)

    const livePerson = rec.personId ? peopleMap.get(String(rec.personId)) : undefined
    const balance = calcMoneyBalance(
      Number(rec.originalAmountMinor ?? 0),
      Array.isArray(rec.additionalAmounts) ? rec.additionalAmounts : [],
      payments.map((pm) => Number(pm.amountMinor ?? 0)),
    )
    const status = deriveMoneyStatus(balance.totalMinor, balance.paidMinor, rec.dueDate)

    return {
      _id: rec._id,
      userId,
      personId: rec.personId ?? undefined,
      person: {
        name: livePerson?.name ?? rec.person?.name ?? 'Contact',
        phone: livePerson?.phone ?? rec.person?.phone ?? '',
        linkedLifeFlowId:
          livePerson?.linkedLifeFlowId ?? rec.person?.linkedLifeFlowId ?? undefined,
      },
      direction: rec.direction ?? 'given',
      originalAmountMinor: Number(rec.originalAmountMinor ?? 0),
      totalAmountMinor: balance.totalMinor,
      additionalAmounts: Array.isArray(rec.additionalAmounts) ? rec.additionalAmounts : [],
      currency: rec.currency ?? 'INR',
      reason: rec.reason ?? '',
      category: rec.category ?? 'other',
      givenDate: rec.givenDate,
      dueDate: rec.dueDate,
      note: rec.note ?? '',
      status,
      paidMinor: balance.paidMinor,
      remainingMinor: balance.remainingMinor,
      notificationStatus: notifMap.get(rec._id),
      payments,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      serverRevision: rec.serverRevision ?? 0,
    }
  }

  private handleMoneySummary(res: http.ServerResponse, session: DesktopSessionRecord): void {
    const userId = session.userId
    const rawRecords = this.store.listEntities(userId, 'moneyRecord')
    const serialized = rawRecords.map((r) => this.buildSerializedMoneyRecord(userId, r))

    let toCollectMinor = 0
    let toPayMinor = 0
    let givenTotalMinor = 0
    let givenReceivedMinor = 0
    let borrowedTotalMinor = 0
    let borrowedRepaidMinor = 0
    const personMap = new Map<
      string,
      { personId?: string; name: string; owesYouMinor: number; youOweMinor: number }
    >()

    for (const rec of serialized) {
      const key = rec.personId
        ? `id:${rec.personId}`
        : `name:${String(rec.person?.name ?? '').toLowerCase().trim()}`
      if (!personMap.has(key)) {
        personMap.set(key, {
          ...(rec.personId ? { personId: String(rec.personId) } : {}),
          name: String(rec.person?.name ?? 'Contact'),
          owesYouMinor: 0,
          youOweMinor: 0,
        })
      }
      if (rec.direction === 'given') {
        givenTotalMinor += rec.totalAmountMinor
        givenReceivedMinor += rec.paidMinor
        toCollectMinor += rec.remainingMinor
        personMap.get(key)!.owesYouMinor += rec.remainingMinor
      } else {
        borrowedTotalMinor += rec.totalAmountMinor
        borrowedRepaidMinor += rec.paidMinor
        toPayMinor += rec.remainingMinor
        personMap.get(key)!.youOweMinor += rec.remainingMinor
      }
    }

    sendJson(res, 200, {
      toCollectMinor,
      toPayMinor,
      netMinor: toCollectMinor - toPayMinor,
      given: {
        totalMinor: givenTotalMinor,
        receivedMinor: givenReceivedMinor,
        outstandingMinor: toCollectMinor,
      },
      borrowed: {
        totalMinor: borrowedTotalMinor,
        repaidMinor: borrowedRepaidMinor,
        outstandingMinor: toPayMinor,
      },
      perPerson: Array.from(personMap.values()),
    })
  }

  private handleMoneyRecordsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const direction = url.searchParams.get('direction')
      const status = url.searchParams.get('status')
      const personId = url.searchParams.get('personId')
      const search = url.searchParams.get('search')?.toLowerCase().trim()

      let records = this.store
        .listEntities(userId, 'moneyRecord')
        .map((r) => this.buildSerializedMoneyRecord(userId, r))

      if (direction && ['given', 'borrowed'].includes(direction)) {
        records = records.filter((r) => r.direction === direction)
      }
      if (status && status !== 'all') {
        records = records.filter((r) => r.status === status)
      }
      if (personId) {
        records = records.filter((r) => r.personId === personId)
      }
      if (search) {
        records = records.filter(
          (r) =>
            String(r.person?.name ?? '').toLowerCase().includes(search) ||
            String(r.reason ?? '').toLowerCase().includes(search),
        )
      }
      records.sort((a, b) => String(b.givenDate ?? '').localeCompare(String(a.givenDate ?? '')))
      sendJson(res, 200, { records })
      return
    }

    if (method === 'POST') {
      const amount = Number(jsonBody?.amount ?? 0)
      const originalAmountMinor =
        typeof jsonBody?.originalAmountMinor === 'number'
          ? Math.round(jsonBody.originalAmountMinor)
          : toMinorUnits(amount)
      if (!Number.isFinite(originalAmountMinor) || originalAmountMinor <= 0) {
        sendJson(res, 400, { error: 'Valid positive amount is required' })
        return
      }

      const personId =
        typeof jsonBody?.personId === 'string' && jsonBody.personId
          ? jsonBody.personId
          : undefined
      const ownedPerson = personId
        ? this.store.getEntity(userId, 'person', personId)
        : null
      const embeddedPerson =
        (jsonBody?.person as Record<string, unknown> | undefined) ?? {}
      const personName = String(
        ownedPerson?.name ?? embeddedPerson.name ?? jsonBody?.personName ?? '',
      ).trim()
      if (!personName) {
        sendJson(res, 400, { error: 'Person name is required' })
        return
      }

      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const givenDate = String(jsonBody?.givenDate ?? nowIso.slice(0, 10))
      const dueDate =
        typeof jsonBody?.dueDate === 'string' && jsonBody.dueDate ? jsonBody.dueDate : undefined
      const status = deriveMoneyStatus(originalAmountMinor, 0, dueDate)
      const direction = String(jsonBody?.direction ?? 'given') as 'given' | 'borrowed'

      const rec = {
        _id: id,
        userId,
        personId: ownedPerson?._id ?? personId,
        person: {
          name: personName,
          phone: String(ownedPerson?.phone ?? embeddedPerson.phone ?? ''),
          linkedLifeFlowId:
            ownedPerson?.linkedLifeFlowId ?? embeddedPerson.linkedLifeFlowId,
        },
        direction,
        originalAmountMinor,
        totalAmountMinor: originalAmountMinor,
        additionalAmounts: [],
        currency: String(jsonBody?.currency ?? 'INR'),
        reason: String(jsonBody?.reason ?? 'Money record'),
        category: String(jsonBody?.category ?? 'other'),
        givenDate,
        dueDate,
        note: typeof jsonBody?.note === 'string' ? jsonBody.note : '',
        status,
        serverRevision: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      }

      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'moneyRecord',
          entityId: id,
          operation: 'create',
          recordData: rec,
          outboxPayload: {
            personId: rec.personId,
            person: rec.person,
            direction: rec.direction,
            originalAmountMinor: rec.originalAmountMinor,
            currency: rec.currency,
            reason: rec.reason,
            category: rec.category,
            givenDate: rec.givenDate,
            dueDate: rec.dueDate,
            note: rec.note,
          },
        })

        if (rec.personId) {
          this.store.enqueueNotification({
            userId,
            entityType: 'moneyRecord',
            entityId: id,
            event: 'person_added_record',
            metadata: {
              amountFormatted: `₹${fromMinorUnits(originalAmountMinor).toFixed(2)}`,
              reason: rec.reason,
              direction: rec.direction,
              dueDate: rec.dueDate,
            },
          })
        }
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { record: this.buildSerializedMoneyRecord(userId, rec) })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleMoneyRecordSubroute(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    pathname: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const rest = pathname.slice('/api/money-records/'.length).split('/')
    const recordId = decodeURIComponent(rest[0] ?? '')
    const existing = this.store.getEntity(userId, 'moneyRecord', recordId)
    if (!existing) {
      sendJson(res, 404, { error: 'Money record not found' })
      return
    }
    const resolvedId = existing._id

    // /api/money-records/[id]/add-amount
    if (rest.length === 2 && rest[1] === 'add-amount' && method === 'POST') {
      const amount = Number(jsonBody?.amount ?? 0)
      const amountMinor =
        typeof jsonBody?.amountMinor === 'number'
          ? Math.round(jsonBody.amountMinor)
          : toMinorUnits(amount)
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        sendJson(res, 400, { error: 'Valid positive amount is required' })
        return
      }
      const nextAddition = {
        _id: newLocalId(),
        amountMinor,
        reason: String(jsonBody?.reason ?? 'Additional amount'),
        date: String(jsonBody?.date ?? new Date().toISOString().slice(0, 10)),
        note: typeof jsonBody?.note === 'string' ? jsonBody.note : '',
        createdAt: new Date().toISOString(),
      }
      const nextAdditions = [...(existing.additionalAmounts ?? []), nextAddition]
      const payments = this.store
        .listEntities(userId, 'moneyPayment')
        .filter((pm) => pm.moneyRecordId === resolvedId)
      const bal = calcMoneyBalance(
        Number(existing.originalAmountMinor ?? 0),
        nextAdditions,
        payments.map((pm) => Number(pm.amountMinor ?? 0)),
      )
      const nextStatus = deriveMoneyStatus(bal.totalMinor, bal.paidMinor, existing.dueDate)
      const updated = {
        ...existing,
        additionalAmounts: nextAdditions,
        totalAmountMinor: bal.totalMinor,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      }

      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'moneyRecord',
          entityId: resolvedId,
          operation: 'update',
          recordData: updated,
          outboxPayload: updated,
          baseRevision: existing.serverRevision,
        })
        if (existing.personId) {
          this.store.enqueueNotification({
            userId,
            entityType: 'moneyRecord',
            entityId: resolvedId,
            event: 'record_updated',
            metadata: {
              amountFormatted: `₹${fromMinorUnits(amountMinor).toFixed(2)}`,
              reason: nextAddition.reason,
              direction: existing.direction,
            },
          })
        }
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { record: this.buildSerializedMoneyRecord(userId, updated) })
      return
    }

    // /api/money-records/[id]/payments
    if (rest.length === 2 && rest[1] === 'payments' && method === 'POST') {
      const amount = Number(jsonBody?.amount ?? 0)
      const amountMinor =
        typeof jsonBody?.amountMinor === 'number'
          ? Math.round(jsonBody.amountMinor)
          : toMinorUnits(amount)
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
        sendJson(res, 400, { error: 'Valid positive payment amount is required' })
        return
      }
      const existingPayments = this.store
        .listEntities(userId, 'moneyPayment')
        .filter((pm) => pm.moneyRecordId === resolvedId)
      const currentBal = calcMoneyBalance(
        Number(existing.originalAmountMinor ?? 0),
        existing.additionalAmounts ?? [],
        existingPayments.map((pm) => Number(pm.amountMinor ?? 0)),
      )
      if (amountMinor > currentBal.remainingMinor) {
        sendJson(res, 400, { error: 'Payment exceeds remaining balance' })
        return
      }

      const paymentId = newLocalId()
      const nowIso = new Date().toISOString()
      const payment = {
        _id: paymentId,
        userId,
        moneyRecordId: resolvedId,
        amountMinor,
        paymentDate: String(jsonBody?.paymentDate ?? nowIso.slice(0, 10)),
        note: typeof jsonBody?.note === 'string' ? jsonBody.note : '',
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }

      const nextBal = calcMoneyBalance(
        Number(existing.originalAmountMinor ?? 0),
        existing.additionalAmounts ?? [],
        [...existingPayments.map((pm) => Number(pm.amountMinor ?? 0)), amountMinor],
      )
      const nextStatus = deriveMoneyStatus(nextBal.totalMinor, nextBal.paidMinor, existing.dueDate)
      const updatedRecord = {
        ...existing,
        status: nextStatus,
        updatedAt: nowIso,
      }

      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'moneyPayment',
          entityId: paymentId,
          operation: 'create',
          recordData: payment,
          outboxPayload: {
            moneyRecordId: resolvedId,
            amountMinor,
            paymentDate: payment.paymentDate,
            note: payment.note,
          },
        })
        this.store.upsertSyncedEntities(userId, 'moneyRecord', [updatedRecord])

        if (existing.personId) {
          this.store.enqueueNotification({
            userId,
            entityType: 'moneyRecord',
            entityId: resolvedId,
            event: 'payment_marked_paid',
            metadata: {
              amountFormatted: `₹${fromMinorUnits(amountMinor).toFixed(2)}`,
              reason: existing.reason,
              direction: existing.direction,
            },
          })
        }
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, {
        payment,
        record: this.buildSerializedMoneyRecord(userId, updatedRecord),
      })
      return
    }

    // /api/money-records/[id]/payments/[paymentId]
    if (rest.length === 3 && rest[1] === 'payments' && method === 'DELETE') {
      const paymentId = decodeURIComponent(rest[2] ?? '')
      const payment = this.store.getEntity(userId, 'moneyPayment', paymentId)
      if (!payment || payment.moneyRecordId !== resolvedId) {
        sendJson(res, 404, { error: 'Payment not found' })
        return
      }
      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'moneyPayment',
          entityId: payment._id,
          operation: 'delete',
          recordData: payment,
          outboxPayload: {},
          baseRevision: payment.serverRevision,
        })
        if (existing.personId) {
          this.store.enqueueNotification({
            userId,
            entityType: 'moneyRecord',
            entityId: resolvedId,
            event: 'payment_reverted',
            metadata: {
              amountFormatted: `₹${fromMinorUnits(Number(payment.amountMinor ?? 0)).toFixed(2)}`,
              reason: existing.reason,
              direction: existing.direction,
            },
          })
        }
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, {
        message: 'Payment deleted',
        record: this.buildSerializedMoneyRecord(userId, existing),
      })
      return
    }

    // /api/money-records/[id]
    if (rest.length === 1) {
      if (method === 'GET') {
        sendJson(res, 200, { record: this.buildSerializedMoneyRecord(userId, existing) })
        return
      }
      if (method === 'PATCH') {
        const payments = this.store
          .listEntities(userId, 'moneyPayment')
          .filter((pm) => pm.moneyRecordId === resolvedId)
        const nextOriginal =
          typeof jsonBody?.amount === 'number'
            ? toMinorUnits(jsonBody.amount)
            : typeof jsonBody?.originalAmountMinor === 'number'
              ? Math.round(jsonBody.originalAmountMinor)
              : Number(existing.originalAmountMinor ?? 0)
        const nextDueDate =
          jsonBody?.dueDate !== undefined ? (jsonBody.dueDate as string | undefined) : existing.dueDate
        const bal = calcMoneyBalance(
          nextOriginal,
          existing.additionalAmounts ?? [],
          payments.map((pm) => Number(pm.amountMinor ?? 0)),
        )
        const nextStatus =
          (jsonBody?.status as string | undefined) ??
          deriveMoneyStatus(bal.totalMinor, bal.paidMinor, nextDueDate)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updated: Record<string, any> = {
          ...existing,
          ...(jsonBody ?? {}),
          originalAmountMinor: nextOriginal,
          totalAmountMinor: bal.totalMinor,
          dueDate: nextDueDate,
          status: nextStatus,
          updatedAt: new Date().toISOString(),
        }

        this.store.withTransaction(() => {
          this.store.queueLocalMutation({
            userId,
            entityType: 'moneyRecord',
            entityId: resolvedId,
            operation: 'update',
            recordData: updated,
            outboxPayload: updated,
            baseRevision: existing.serverRevision,
          })
          if (existing.personId) {
            const evt =
              nextStatus === 'overdue' && existing.status !== 'overdue'
                ? 'status_overdue'
                : nextStatus === 'pending' && existing.status === 'paid'
                  ? 'status_pending'
                  : 'record_updated'
            this.store.enqueueNotification({
              userId,
              entityType: 'moneyRecord',
              entityId: resolvedId,
              event: evt,
              metadata: {
                amountFormatted: `₹${fromMinorUnits(bal.totalMinor).toFixed(2)}`,
                reason: String(updated.reason ?? ''),
                direction: String(updated.direction ?? 'given'),
                dueDate: nextDueDate,
              },
            })
          }
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { record: this.buildSerializedMoneyRecord(userId, updated) })
        return
      }
      if (method === 'DELETE') {
        this.store.withTransaction(() => {
          this.store.queueLocalMutation({
            userId,
            entityType: 'moneyRecord',
            entityId: resolvedId,
            operation: 'delete',
            recordData: existing,
            outboxPayload: {},
            baseRevision: existing.serverRevision,
          })
          const payments = this.store
            .listEntities(userId, 'moneyPayment')
            .filter((pm) => pm.moneyRecordId === resolvedId)
          for (const pm of payments) {
            this.store.queueLocalMutation({
              userId,
              entityType: 'moneyPayment',
              entityId: pm._id,
              operation: 'delete',
              recordData: pm,
              outboxPayload: {},
              baseRevision: pm.serverRevision,
            })
          }
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { message: 'Money record deleted' })
        return
      }
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Group Bills ─────────────────────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private buildSerializedGroupBill(userId: string, bill: Record<string, any>): Record<string, any> {
    const peopleMap = new Map(this.store.listEntities(userId, 'person').map((p) => [p._id, p]))
    const notifMap = this.store.getLatestNotificationStatusMap(userId)
    return {
      ...bill,
      people: (Array.isArray(bill.people) ? bill.people : []).map(
        (p: Record<string, unknown>) => {
          const live = p.personId ? peopleMap.get(String(p.personId)) : undefined
          return {
            ...p,
            name: live?.name ?? p.name,
            ...(live?.linkedLifeFlowId ? { linkedLifeFlowId: live.linkedLifeFlowId } : {}),
          }
        },
      ),
      notificationStatus: notifMap.get(String(bill._id)),
    }
  }

  private handleGroupBillsPeopleSummary(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
  ): void {
    const userId = session.userId
    const bills = this.store
      .listEntities(userId, 'groupBill')
      .map((b) => this.buildSerializedGroupBill(userId, b))
    const people = this.store.listEntities(userId, 'person')
    const summaryMap = new Map<
      string,
      {
        name: string
        personId?: string
        linkedLifeFlowId?: string
        isLinkedToPeople: boolean
        totalOwesYou: number
        totalYouOwe: number
        netBalance: number
        direction: 'owes_you' | 'you_owe' | 'settled'
        bills: Array<Record<string, unknown>>
      }
    >()

    for (const bill of bills) {
      const participants = Array.isArray(bill.people) ? bill.people : []
      for (const bp of participants as Array<Record<string, unknown>>) {
        const pname = String(bp.name ?? '')
        const key = bp.personId ? `id:${bp.personId}` : `name:${pname.toLowerCase()}`
        const linked = bp.personId
          ? people.find((p) => p._id === bp.personId)
          : people.find((p) => p.name.toLowerCase() === pname.toLowerCase())

        if (!summaryMap.has(key)) {
          summaryMap.set(key, {
            name: linked?.name ?? pname,
            personId: linked?._id ?? (bp.personId as string | undefined),
            linkedLifeFlowId: linked?.linkedLifeFlowId,
            isLinkedToPeople: Boolean(linked),
            totalOwesYou: 0,
            totalYouOwe: 0,
            netBalance: 0,
            direction: 'settled',
            bills: [],
          })
        }
        const entry = summaryMap.get(key)!
        for (const s of Array.isArray(bill.settlements) ? bill.settlements : []) {
          if (s.settled) continue
          if (String(s.fromPerson ?? '').toLowerCase() === pname.toLowerCase()) {
            entry.totalOwesYou += Number(s.amount ?? 0)
          } else if (String(s.toPerson ?? '').toLowerCase() === pname.toLowerCase()) {
            entry.totalYouOwe += Number(s.amount ?? 0)
          }
        }
      }
    }

    let totalOutstandingOwedToYou = 0
    let totalOutstandingYouOwe = 0
    let totalPeopleWithBalance = 0
    const summaries = Array.from(summaryMap.values()).map((entry) => {
      entry.netBalance = Math.round((entry.totalOwesYou - entry.totalYouOwe) * 100) / 100
      entry.direction =
        entry.netBalance > 0.01 ? 'owes_you' : entry.netBalance < -0.01 ? 'you_owe' : 'settled'
      if (entry.direction === 'owes_you') {
        totalOutstandingOwedToYou += entry.netBalance
        totalPeopleWithBalance++
      } else if (entry.direction === 'you_owe') {
        totalOutstandingYouOwe += Math.abs(entry.netBalance)
        totalPeopleWithBalance++
      }
      return entry
    })

    sendJson(res, 200, {
      people: summaries,
      overview: {
        totalPeopleWithBalance,
        totalOutstandingOwedToYou: Math.round(totalOutstandingOwedToYou * 100) / 100,
        totalOutstandingYouOwe: Math.round(totalOutstandingYouOwe * 100) / 100,
      },
    })
  }

  private handleGroupBillsCalendar(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    url: URL,
  ): void {
    const prefix = `${url.searchParams.get('year') ?? ''}-${String(url.searchParams.get('month') ?? '').padStart(2, '0')}`
    const bills = this.store.listEntities(session.userId, 'groupBill')
    const days: Record<string, { total: number; count: number }> = {}
    for (const b of bills) {
      const d = String(b.date ?? '').slice(0, 10)
      if (!d || (prefix.length === 7 && !d.startsWith(prefix))) continue
      if (!days[d]) days[d] = { total: 0, count: 0 }
      days[d].total += Number(b.total ?? 0)
      days[d].count += 1
    }
    sendJson(res, 200, { days })
  }

  private handleGroupBillsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    _url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const bills = this.store
        .listEntities(userId, 'groupBill')
        .map((b) => this.buildSerializedGroupBill(userId, b))
      bills.sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
      sendJson(res, 200, { bills })
      return
    }

    if (method === 'POST') {
      const name = String(jsonBody?.name ?? 'Group Bill').trim()
      const peopleInput = Array.isArray(jsonBody?.people)
        ? (jsonBody.people as Array<Record<string, unknown>>)
        : []
      const itemsInput = Array.isArray(jsonBody?.items)
        ? (jsonBody.items as DesktopBillItem[])
        : []
      if (peopleInput.length === 0) {
        sendJson(res, 400, { error: 'At least one participant is required' })
        return
      }

      const charges: DesktopBillCharges = {
        discountType: (jsonBody?.discountType as 'amount' | 'percent') ?? 'amount',
        discountValue: Number(jsonBody?.discountValue ?? 0),
        taxType: (jsonBody?.taxType as 'amount' | 'percent') ?? 'percent',
        taxValue: Number(jsonBody?.taxValue ?? 0),
        serviceChargeType: (jsonBody?.serviceChargeType as 'amount' | 'percent') ?? 'percent',
        serviceChargeValue: Number(jsonBody?.serviceChargeValue ?? 0),
        tipType: (jsonBody?.tipType as 'amount' | 'percent') ?? 'amount',
        tipValue: Number(jsonBody?.tipValue ?? 0),
      }
      const splitMode = (jsonBody?.splitMode as 'item' | 'equal' | 'custom') ?? 'equal'
      const customSplits = Array.isArray(jsonBody?.customSplits) ? jsonBody.customSplits : []

      const calc = calculateDesktopGroupBill(
        peopleInput.map((p) => ({
          id: String(p.id ?? p.personId ?? newLocalId()),
          name: String(p.name ?? 'Person'),
          paidAmount: Number(p.paidAmount ?? 0),
        })) as DesktopBillPerson[],
        itemsInput,
        charges,
        splitMode,
        customSplits,
      )

      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const bill = {
        _id: id,
        userId,
        name,
        date: String(jsonBody?.date ?? nowIso.slice(0, 10)),
        currency: String(jsonBody?.currency ?? 'INR'),
        people: peopleInput,
        items: itemsInput,
        splitMode,
        customSplits,
        ...charges,
        subtotal: calc.subtotal,
        discountAmount: calc.discountAmount,
        taxAmount: calc.taxAmount,
        serviceChargeAmount: calc.serviceChargeAmount,
        tipAmount: calc.tipAmount,
        total: calc.total,
        settlements: calc.settlements,
        savedAsExpense: Boolean(jsonBody?.savedAsExpense),
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }

      this.store.withTransaction(() => {
        this.store.queueLocalMutation({
          userId,
          entityType: 'groupBill',
          entityId: id,
          operation: 'create',
          recordData: bill,
          outboxPayload: bill,
        })
        if (peopleInput.some((p) => p.personId)) {
          this.store.enqueueNotification({
            userId,
            entityType: 'groupBill',
            entityId: id,
            event: 'added_to_shared_expense',
            metadata: {
              billName: name,
              amountFormatted: `₹${calc.total.toFixed(2)}`,
            },
          })
        }
      })

      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { bill: this.buildSerializedGroupBill(userId, bill) })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleGroupBillItemSubroute(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    pathname: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const rest = pathname.slice('/api/group-bills/'.length).split('/')
    const id = decodeURIComponent(rest[0] ?? '')
    const existing = this.store.getEntity(userId, 'groupBill', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Group bill not found' })
      return
    }
    const resolvedId = existing._id

    if (rest.length === 2 && rest[1] === 'optimize' && method === 'POST') {
      const updated = { ...existing, settlements: existing.settlements ?? [] }
      sendJson(res, 200, {
        settlements: updated.settlements,
        bill: this.buildSerializedGroupBill(userId, updated),
      })
      return
    }

    if (rest.length === 1) {
      if (method === 'GET') {
        sendJson(res, 200, { bill: this.buildSerializedGroupBill(userId, existing) })
        return
      }
      if (method === 'PATCH') {
        const peopleInput = Array.isArray(jsonBody?.people) ? jsonBody.people : existing.people
        const itemsInput = Array.isArray(jsonBody?.items) ? jsonBody.items : existing.items
        const charges: DesktopBillCharges = {
          discountType: (jsonBody?.discountType as 'amount' | 'percent') ?? existing.discountType ?? 'amount',
          discountValue: Number(jsonBody?.discountValue ?? existing.discountValue ?? 0),
          taxType: (jsonBody?.taxType as 'amount' | 'percent') ?? existing.taxType ?? 'percent',
          taxValue: Number(jsonBody?.taxValue ?? existing.taxValue ?? 0),
          serviceChargeType:
            (jsonBody?.serviceChargeType as 'amount' | 'percent') ??
            existing.serviceChargeType ??
            'percent',
          serviceChargeValue: Number(
            jsonBody?.serviceChargeValue ?? existing.serviceChargeValue ?? 0,
          ),
          tipType: (jsonBody?.tipType as 'amount' | 'percent') ?? existing.tipType ?? 'amount',
          tipValue: Number(jsonBody?.tipValue ?? existing.tipValue ?? 0),
        }
        const splitMode =
          (jsonBody?.splitMode as 'item' | 'equal' | 'custom') ?? existing.splitMode ?? 'equal'
        const customSplits = Array.isArray(jsonBody?.customSplits)
          ? jsonBody.customSplits
          : existing.customSplits ?? []

        const calc = calculateDesktopGroupBill(
          (Array.isArray(peopleInput) ? peopleInput : []).map((p: Record<string, unknown>) => ({
            id: String(p.id ?? p.personId ?? newLocalId()),
            name: String(p.name ?? 'Person'),
            paidAmount: Number(p.paidAmount ?? 0),
          })) as DesktopBillPerson[],
          itemsInput,
          charges,
          splitMode,
          customSplits,
        )
        const settledLookup = new Map<string, boolean>(
          (
            (Array.isArray(jsonBody?.settlements) ? jsonBody.settlements : existing.settlements) ??
            []
          ).map((s: Record<string, unknown>) => [
            `${s.fromPerson}->${s.toPerson}`,
            Boolean(s.settled),
          ]),
        )
        const nextSettlements = calc.settlements.map((s) => ({
          ...s,
          settled: settledLookup.get(`${s.fromPerson}->${s.toPerson}`) ?? s.settled,
        }))

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updated: Record<string, any> = {
          ...existing,
          ...(jsonBody ?? {}),
          people: peopleInput,
          items: itemsInput,
          splitMode,
          customSplits,
          ...charges,
          subtotal: calc.subtotal,
          discountAmount: calc.discountAmount,
          taxAmount: calc.taxAmount,
          serviceChargeAmount: calc.serviceChargeAmount,
          tipAmount: calc.tipAmount,
          total: calc.total,
          settlements: nextSettlements,
          updatedAt: new Date().toISOString(),
        }

        this.store.withTransaction(() => {
          this.store.queueLocalMutation({
            userId,
            entityType: 'groupBill',
            entityId: resolvedId,
            operation: 'update',
            recordData: updated,
            outboxPayload: updated,
            baseRevision: existing.serverRevision,
          })
          if (peopleInput.some((p: Record<string, unknown>) => p.personId)) {
            this.store.enqueueNotification({
              userId,
              entityType: 'groupBill',
              entityId: resolvedId,
              event: 'shared_expense_updated',
              metadata: {
                billName: String(updated.name ?? ''),
                amountFormatted: `₹${calc.total.toFixed(2)}`,
              },
            })
          }
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { bill: this.buildSerializedGroupBill(userId, updated) })
        return
      }
      if (method === 'DELETE') {
        this.store.queueLocalMutation({
          userId,
          entityType: 'groupBill',
          entityId: resolvedId,
          operation: 'delete',
          recordData: existing,
          outboxPayload: {},
          baseRevision: existing.serverRevision,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { message: 'Group bill deleted' })
        return
      }
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Projects & Project Chat ─────────────────────────────────────────────────

  private handleProjectsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const status = url.searchParams.get('status')
      let projects = this.store.listEntities(userId, 'project')
      if (status && status !== 'all') projects = projects.filter((p) => p.status === status)
      projects.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
      sendJson(res, 200, { projects })
      return
    }
    if (method === 'POST') {
      const title = String(jsonBody?.title ?? '').trim()
      if (!title) {
        sendJson(res, 400, { error: 'Project title is required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const project = {
        _id: id,
        userId,
        title,
        description: String(jsonBody?.description ?? ''),
        status: String(jsonBody?.status ?? 'active'),
        color: String(jsonBody?.color ?? '#22C55E'),
        ...(jsonBody?.deadline ? { deadline: String(jsonBody.deadline) } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'project',
        entityId: id,
        operation: 'create',
        recordData: project,
        outboxPayload: project,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { project })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private async handleProjectSubroute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    pathname: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
    bodyBuf: Buffer,
  ): Promise<void> {
    const userId = session.userId
    const rest = pathname.slice('/api/projects/'.length).split('/')
    const id = decodeURIComponent(rest[0] ?? '')
    const project = this.store.getEntity(userId, 'project', id)

    // /api/projects/[id]/messages
    if (rest.length === 2 && rest[1] === 'messages') {
      if (!project) {
        sendJson(res, 404, { error: 'Project not found' })
        return
      }
      const projectId = project._id
      if (method === 'GET') {
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 30), 50)
        const messages = this.store
          .listEntities(userId, 'projectMessage')
          .filter((m) => m.projectId === projectId)
          .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
        const sliced = messages.slice(-limit)
        sendJson(res, 200, {
          messages: sliced,
          hasMore: messages.length > limit,
        })
        return
      }
      if (method === 'POST') {
        const text = String(jsonBody?.text ?? '').trim()
        if (!text) {
          sendJson(res, 400, { error: 'Message text is required' })
          return
        }
        const msgId = newLocalId()
        const nowIso = new Date().toISOString()
        const message = {
          _id: msgId,
          projectId,
          senderId: userId,
          senderName: session.user.name,
          senderLifeFlowId: session.user.lifeFlowId,
          text,
          deleted: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          serverRevision: 0,
        }
        this.store.queueLocalMutation({
          userId,
          entityType: 'projectMessage',
          entityId: msgId,
          operation: 'create',
          recordData: message,
          outboxPayload: { projectId, text },
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 201, { message })
        return
      }
    }

    // /api/projects/[id]/collaboration
    if (rest.length === 2 && rest[1] === 'collaboration' && method === 'GET') {
      await this.proxyWithOfflineFallback(req, res, session, pathname + url.search, () => ({
        role: 'owner',
        members: [
          {
            userId,
            name: session.user.name,
            lifeFlowId: session.user.lifeFlowId,
            role: 'owner',
            status: 'accepted',
          },
        ],
        invitations: [],
      }))
      return
    }

    // /api/projects/[id]
    if (rest.length === 1) {
      if (!project) {
        sendJson(res, 404, { error: 'Project not found' })
        return
      }
      const resolvedId = project._id
      if (method === 'GET') {
        const tasks = this.store.listEntities(userId, 'task').filter((t) => t.projectId === resolvedId)
        const notes = this.store.listEntities(userId, 'note').filter((n) => n.projectId === resolvedId)
        sendJson(res, 200, { project, tasks, notes })
        return
      }
      if (method === 'PATCH') {
        const updated = {
          ...project,
          ...(jsonBody ?? {}),
          _id: resolvedId,
          userId,
          updatedAt: new Date().toISOString(),
        }
        this.store.queueLocalMutation({
          userId,
          entityType: 'project',
          entityId: resolvedId,
          operation: 'update',
          recordData: updated,
          outboxPayload: updated,
          baseRevision: project.serverRevision,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { project: updated })
        return
      }
      if (method === 'DELETE') {
        this.store.queueLocalMutation({
          userId,
          entityType: 'project',
          entityId: resolvedId,
          operation: 'delete',
          recordData: project,
          outboxPayload: {},
          baseRevision: project.serverRevision,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { message: 'Project deleted' })
        return
      }
    }

    // Collaborators / invitations management require online access
    await this.proxyGenericWithCache(req, res, session, pathname + url.search, method, bodyBuf)
  }

  // ── Subscriptions ───────────────────────────────────────────────────────────

  private handleSubscriptionsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    if (method === 'GET') {
      const status = url.searchParams.get('status')
      let subs = this.store.listEntities(userId, 'subscription')
      if (status && ['active', 'paused', 'cancelled'].includes(status)) {
        subs = subs.filter((s) => s.status === status)
      }
      subs.sort((a, b) =>
        String(a.nextBillingDate ?? '').localeCompare(String(b.nextBillingDate ?? '')),
      )

      const active = subs.filter((s) => s.status === 'active')
      let monthlyTotalMinor = 0
      for (const s of active) {
        const amt = Number(s.amountMinor ?? toMinorUnits(Number(s.amount ?? 0)))
        switch (s.billingCycle) {
          case 'weekly':
            monthlyTotalMinor += Math.round(amt * 4.33)
            break
          case 'quarterly':
            monthlyTotalMinor += Math.round(amt / 3)
            break
          case 'yearly':
            monthlyTotalMinor += Math.round(amt / 12)
            break
          case 'custom':
            if (s.customIntervalDays) {
              monthlyTotalMinor += Math.round((amt / Number(s.customIntervalDays)) * 30)
            }
            break
          default:
            monthlyTotalMinor += amt
        }
      }

      const normalized = subs.map((s) => ({
        ...s,
        amount:
          typeof s.amount === 'number'
            ? s.amount
            : fromMinorUnits(Number(s.amountMinor ?? 0)),
      }))

      sendJson(res, 200, {
        subscriptions: normalized,
        summary: {
          monthlyTotalMinor,
          yearlyTotalMinor: monthlyTotalMinor * 12,
          activeCount: active.length,
        },
      })
      return
    }

    if (method === 'POST') {
      const serviceName = String(jsonBody?.serviceName ?? '').trim()
      const amount = Number(jsonBody?.amount ?? 0)
      if (!serviceName || !Number.isFinite(amount) || amount <= 0) {
        sendJson(res, 400, { error: 'Valid serviceName and amount are required' })
        return
      }
      const id = newLocalId()
      const nowIso = new Date().toISOString()
      const amountMinor = toMinorUnits(amount)
      const sub = {
        _id: id,
        userId,
        serviceName,
        amount,
        amountMinor,
        currency: String(jsonBody?.currency ?? 'INR'),
        billingCycle: String(jsonBody?.billingCycle ?? 'monthly'),
        customIntervalDays: jsonBody?.customIntervalDays,
        nextBillingDate: String(jsonBody?.nextBillingDate ?? nowIso.slice(0, 10)),
        category: String(jsonBody?.category ?? 'other'),
        paymentMethod: typeof jsonBody?.paymentMethod === 'string' ? jsonBody.paymentMethod : '',
        status: String(jsonBody?.status ?? 'active'),
        autoCreateExpense: jsonBody?.autoCreateExpense !== false,
        notes: typeof jsonBody?.notes === 'string' ? jsonBody.notes : '',
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'subscription',
        entityId: id,
        operation: 'create',
        recordData: sub,
        outboxPayload: sub,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { subscription: sub })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private handleSubscriptionItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): void {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'subscription', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Subscription not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'PATCH') {
      const nextAmount =
        typeof jsonBody?.amount === 'number'
          ? jsonBody.amount
          : fromMinorUnits(Number(existing.amountMinor ?? 0))
      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        amount: nextAmount,
        amountMinor: toMinorUnits(nextAmount),
        updatedAt: new Date().toISOString(),
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'subscription',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { subscription: updated })
      return
    }
    if (method === 'DELETE') {
      this.store.queueLocalMutation({
        userId,
        entityType: 'subscription',
        entityId: resolvedId,
        operation: 'delete',
        recordData: existing,
        outboxPayload: {},
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Subscription deleted' })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  // ── Dashboard & Offline Fallbacks ───────────────────────────────────────────

  private buildDashboardData(session: DesktopSessionRecord) {
    const userId = session.userId
    const tasks = this.store.listEntities(userId, 'task')
    const habits = this.store.listEntities(userId, 'habit')
    const habitLogs = this.store.listEntities(userId, 'habitLog')
    const notes = this.store.listEntities(userId, 'note').filter((n) => !n.archived)
    const expenses = this.store.listEntities(userId, 'expense')
    const groupBills = this.store
      .listEntities(userId, 'groupBill')
      .map((b) => this.buildSerializedGroupBill(userId, b))
    const moneyRecords = this.store
      .listEntities(userId, 'moneyRecord')
      .map((r) => this.buildSerializedMoneyRecord(userId, r))

    const now = new Date()
    const todayStr = now.toISOString().slice(0, 10)
    const monthPrefix = todayStr.slice(0, 7)

    // Compute Mon-Sun weekly spend chart
    const dayOfWeek = (now.getDay() + 6) % 7 // 0=Mon..6=Sun
    const weekDates: string[] = []
    for (let i = 0; i < 7; i++) {
      const d = new Date(now)
      d.setDate(now.getDate() - dayOfWeek + i)
      weekDates.push(d.toISOString().slice(0, 10))
    }
    const weeklyChart = weekDates.map((dateStr) =>
      Math.round(
        expenses
          .filter((e) => String(e.date ?? '').slice(0, 10) === dateStr)
          .reduce((s, e) => s + Number(e.amount ?? 0), 0) * 100,
      ) / 100,
    )

    const todaySpend =
      Math.round(
        expenses
          .filter((e) => String(e.date ?? '').slice(0, 10) === todayStr)
          .reduce((s, e) => s + Number(e.amount ?? 0), 0) * 100,
      ) / 100
    const weekSpend = Math.round(weeklyChart.reduce((a, b) => a + b, 0) * 100) / 100
    const monthExpenses = expenses.filter((e) => String(e.date ?? '').startsWith(monthPrefix))
    const monthSpend =
      Math.round(monthExpenses.reduce((s, e) => s + Number(e.amount ?? 0), 0) * 100) / 100

    const catMap = new Map<string, number>()
    for (const e of monthExpenses) {
      const cat = String(e.category ?? 'other')
      catMap.set(cat, (catMap.get(cat) ?? 0) + Number(e.amount ?? 0))
    }
    let topCategory: { name: string; emoji: string; amount: number } | null = null
    for (const [name, amount] of catMap.entries()) {
      if (!topCategory || amount > topCategory.amount) {
        topCategory = { name, emoji: '💸', amount: Math.round(amount * 100) / 100 }
      }
    }

    const todayTasks = tasks
      .filter((t) => !t.dueDate || String(t.dueDate).slice(0, 10) <= todayStr)
      .slice(0, 12)
      .map((t) => ({
        _id: t._id,
        title: String(t.title ?? ''),
        completed: Boolean(t.completed),
        priority: (['low', 'medium', 'high'].includes(String(t.priority))
          ? String(t.priority)
          : 'medium') as 'low' | 'medium' | 'high',
        dueDate: t.dueDate ? String(t.dueDate).slice(0, 10) : undefined,
        dueTime: t.dueTime ? String(t.dueTime) : undefined,
      }))

    const completedTasksCount = todayTasks.filter((t) => t.completed).length
    const todayHabitCompletedIds = new Set(
      habitLogs.filter((l) => l.date === todayStr && l.completed).map((l) => l.habitId),
    )

    const calcHabitStreak = (habitId: string): number => {
      const dates = new Set(
        habitLogs.filter((l) => l.habitId === habitId && l.completed).map((l) => String(l.date)),
      )
      let streak = 0
      const d = new Date(todayStr)
      while (dates.has(d.toISOString().slice(0, 10))) {
        streak++
        d.setDate(d.getDate() - 1)
      }
      return streak
    }

    const mappedHabits = habits.map((h) => ({
      _id: h._id,
      name: String(h.name ?? ''),
      icon: String(h.icon ?? '✨'),
      completedToday: todayHabitCompletedIds.has(h._id),
      streak: calcHabitStreak(h._id),
    }))
    const completedHabitsCount = mappedHabits.filter((h) => h.completedToday).length
    const denom = todayTasks.length + mappedHabits.length
    const progress = denom > 0 ? Math.round(((completedTasksCount + completedHabitsCount) / denom) * 100) : 0
    const bestStreak = mappedHabits.reduce((m, h) => Math.max(m, h.streak), 0)

    const toCollectMinor = moneyRecords
      .filter((r) => r.direction === 'given')
      .reduce((s, r) => s + r.remainingMinor, 0)
    const toPayMinor = moneyRecords
      .filter((r) => r.direction === 'borrowed')
      .reduce((s, r) => s + r.remainingMinor, 0)

    const debtorTotals = new Map<string, number>()
    const creditorTotals = new Map<string, number>()
    for (const r of moneyRecords) {
      const pname = String(r.person?.name ?? 'Contact')
      if (r.direction === 'given' && r.remainingMinor > 0) {
        debtorTotals.set(pname, (debtorTotals.get(pname) ?? 0) + r.remainingMinor)
      } else if (r.direction === 'borrowed' && r.remainingMinor > 0) {
        creditorTotals.set(pname, (creditorTotals.get(pname) ?? 0) + r.remainingMinor)
      }
    }

    const mergedUser = this.getMergedUserProfile(session)

    return {
      user: {
        name: String(mergedUser.name ?? 'User'),
        email: String(mergedUser.email ?? ''),
      },
      today: {
        tasks: todayTasks,
        completedCount: completedTasksCount,
        habits: mappedHabits,
        completedHabits: completedHabitsCount,
        progress,
        streak: bestStreak,
      },
      spending: {
        today: todaySpend,
        week: weekSpend,
        month: monthSpend,
        topCategory,
        weeklyChart,
      },
      recentNotes: notes
        .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
        .slice(0, 6)
        .map((n) => ({
          _id: n._id,
          title: String(n.title ?? ''),
          content: String(n.content ?? ''),
          updatedAt: String(n.updatedAt ?? ''),
        })),
      upcomingTasks: tasks
        .filter((t) => !t.completed && t.dueDate && String(t.dueDate).slice(0, 10) >= todayStr)
        .sort((a, b) => String(a.dueDate ?? '').localeCompare(String(b.dueDate ?? '')))
        .slice(0, 6)
        .map((t) => ({
          _id: t._id,
          title: String(t.title ?? ''),
          priority: (['low', 'medium', 'high'].includes(String(t.priority))
            ? String(t.priority)
            : 'medium') as 'low' | 'medium' | 'high',
          dueDate: String(t.dueDate).slice(0, 10),
          dueTime: t.dueTime ? String(t.dueTime) : undefined,
        })),
      recentGroupBills: groupBills
        .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
        .slice(0, 5)
        .map((b) => ({
          _id: b._id,
          name: String(b.name ?? ''),
          date: String(b.date ?? ''),
          total: Number(b.total ?? 0),
          peopleCount: Array.isArray(b.people) ? b.people.length : 0,
          myShare: 0,
          currency: String(b.currency ?? 'INR'),
        })),
      unreadNotifications: (() => {
        const cached = this.store.getCache(userId, 'get:/api/notifications?unread=true&limit=1') as { unreadCount?: number } | null
        return typeof cached?.unreadCount === 'number' ? cached.unreadCount : 0
      })(),
      insights: [],
      focus: todayTasks
        .filter((t) => !t.completed)
        .slice(0, 4)
        .map((t) => ({
          _id: t._id,
          type: 'task' as const,
          title: t.title,
          completed: t.completed,
          priority: t.priority,
          reason: 'due_today' as const,
        })),
      streakRisks: mappedHabits.filter((h) => !h.completedToday && h.streak > 0),
      spendingWarnings: [],
      timeline: todayTasks
        .filter((t) => Boolean(t.dueTime))
        .map((t) => ({
          _id: t._id,
          title: t.title,
          dueTime: String(t.dueTime),
          completed: t.completed,
          status: t.completed ? ('completed' as const) : ('upcoming' as const),
        })),
      weeklyReview: {
        weekLabel: `${weekDates[0]} – ${weekDates[6]}`,
        tasks: { completed: completedTasksCount, total: tasks.length },
        habits: {
          consistency: mappedHabits.length > 0 ? Math.round((completedHabitsCount / mappedHabits.length) * 100) : 0,
          total: mappedHabits.length,
        },
        spending: weekSpend,
        notesCreated: notes.length,
        groupBillsCount: groupBills.length,
        bestStreak,
        highlights: [],
      },
      groupBillReminders: [],
      continueItems: notes.slice(0, 3).map((n) => ({
        _id: n._id,
        type: 'note' as const,
        title: String(n.title ?? ''),
        action: 'Edit note',
        timestamp: String(n.updatedAt ?? ''),
        href: '/app/notes',
      })),
      sectionPrefs: [
        { id: 'focus', visible: true, order: 0 },
        { id: 'dailyIntelligence', visible: true, order: 1 },
        { id: 'timeline', visible: true, order: 2 },
        { id: 'tasks', visible: true, order: 3 },
        { id: 'habits', visible: true, order: 4 },
        { id: 'streakProtection', visible: true, order: 5 },
        { id: 'spending', visible: true, order: 6 },
        { id: 'spendingWarning', visible: true, order: 7 },
        { id: 'groupBills', visible: true, order: 8 },
        { id: 'notes', visible: true, order: 9 },
        { id: 'continue', visible: true, order: 10 },
        { id: 'weeklyReview', visible: true, order: 11 },
      ],
      moneySummary: {
        toCollectMinor,
        toPayMinor,
        netMinor: toCollectMinor - toPayMinor,
        topDebtors: Array.from(debtorTotals.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([name, owesYouMinor]) => ({ name, owesYouMinor })),
        topCreditors: Array.from(creditorTotals.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([name, youOweMinor]) => ({ name, youOweMinor })),
      },
    }
  }

  private buildOfflineSearch(session: DesktopSessionRecord, rawQuery: string) {
    const q = rawQuery.toLowerCase().trim()
    if (!q) return { results: [] }
    const userId = session.userId
    const matches: Array<Record<string, unknown>> = []

    for (const n of this.store.listEntities(userId, 'note')) {
      if (String(n.title ?? '').toLowerCase().includes(q) || String(n.content ?? '').toLowerCase().includes(q)) {
        matches.push({ type: 'note', _id: n._id, title: n.title, href: '/app/notes' })
      }
    }
    for (const t of this.store.listEntities(userId, 'task')) {
      if (String(t.title ?? '').toLowerCase().includes(q)) {
        matches.push({ type: 'task', _id: t._id, title: t.title, href: '/app/tasks' })
      }
    }
    for (const p of this.store.listEntities(userId, 'project')) {
      if (String(p.title ?? '').toLowerCase().includes(q)) {
        matches.push({ type: 'project', _id: p._id, title: p.title, href: `/app/projects/${p._id}` })
      }
    }
    for (const p of this.store.listEntities(userId, 'person')) {
      if (String(p.name ?? '').toLowerCase().includes(q)) {
        matches.push({ type: 'person', _id: p._id, title: p.name, href: '/app/people' })
      }
    }
    return { results: matches.slice(0, 25) }
  }

  private async handleCalendarEventsCollection(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    jsonBody: Record<string, unknown> | null,
  ): Promise<void> {
    const userId = session.userId
    if (method === 'GET') {
      const cat = (url.searchParams.get('category') ?? 'all').trim().toLowerCase()
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      let events = this.store.listEntities(userId, 'calendarEvent')
      if (cat && cat !== 'all') {
        events = events.filter((e) => String(e.category ?? '').toLowerCase() === cat)
      }
      if (q) {
        events = events.filter((e) =>
          `${e.title ?? ''} ${e.description ?? ''} ${e.location ?? ''}`.toLowerCase().includes(q),
        )
      }
      events.sort((a, b) => String(a.startDate ?? '').localeCompare(String(b.startDate ?? '')))
      sendJson(res, 200, { events })
      return
    }

    if (method === 'POST') {
      const title = String(jsonBody?.title ?? '').trim()
      const startDate = String(jsonBody?.startDate ?? '')
      const endDate = String(jsonBody?.endDate ?? startDate)
      if (!title || !isValidYmd(startDate) || !isValidYmd(endDate) || endDate < startDate) {
        sendJson(res, 400, { error: 'Valid title, startDate, and endDate are required' })
        return
      }
      const allDay = Boolean(jsonBody?.allDay)
      const tzRaw = String(jsonBody?.timezone ?? session.user.timezone ?? 'Asia/Kolkata')
      const timezone = isValidIanaTz(tzRaw) ? tzRaw : 'Asia/Kolkata'
      const startTime = allDay ? undefined : String(jsonBody?.startTime || '09:00')
      const endTime = allDay ? undefined : String(jsonBody?.endTime || startTime || '10:00')
      if (!allDay && (!isValidHm(startTime ?? '') || !isValidHm(endTime ?? ''))) {
        sendJson(res, 400, { error: 'Invalid time format (expected HH:MM)' })
        return
      }
      const startAt = localDateTimeToUtc(startDate, allDay ? '00:00' : startTime!, timezone)
      const endAt = localDateTimeToUtc(endDate, allDay ? '23:59' : endTime!, timezone)
      if (endAt.getTime() < startAt.getTime()) {
        sendJson(res, 400, { error: 'End time cannot be earlier than start time' })
        return
      }

      const category = String(jsonBody?.category ?? 'personal') as DesktopCalendarCategory
      const color =
        typeof jsonBody?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(jsonBody.color)
          ? jsonBody.color
          : DESKTOP_CATEGORY_COLORS[category] ?? '#2563eb'
      const nowIso = new Date().toISOString()
      const id = newLocalId()
      const eventRecord = {
        _id: id,
        userId,
        title,
        description: String(jsonBody?.description ?? ''),
        category,
        color,
        location: String(jsonBody?.location ?? ''),
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        startDate,
        endDate,
        ...(startTime ? { startTime } : {}),
        ...(endTime ? { endTime } : {}),
        allDay,
        timezone,
        attendees: Array.isArray(jsonBody?.attendees) ? jsonBody.attendees : [],
        recurrence:
          jsonBody?.recurrence && typeof jsonBody.recurrence === 'object'
            ? jsonBody.recurrence
            : { frequency: 'none', interval: 1, daysOfWeek: [], endDate: null, count: null },
        excludedDates: [],
        reminderMinutesBefore: Array.isArray(jsonBody?.reminderMinutesBefore)
          ? jsonBody.reminderMinutesBefore
          : [15],
        remindersSent: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        serverRevision: 0,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'calendarEvent',
        entityId: id,
        operation: 'create',
        recordData: eventRecord,
        outboxPayload: eventRecord,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 201, { event: eventRecord })
      return
    }
    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private async handleCalendarEventItem(
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    method: string,
    url: URL,
    id: string,
    jsonBody: Record<string, unknown> | null,
  ): Promise<void> {
    const userId = session.userId
    const existing = this.store.getEntity(userId, 'calendarEvent', id)
    if (!existing) {
      sendJson(res, 404, { error: 'Event not found' })
      return
    }
    const resolvedId = existing._id

    if (method === 'GET') {
      sendJson(res, 200, { event: existing })
      return
    }

    if (method === 'PATCH') {
      const scope = jsonBody?.scope === 'occurrence' ? 'occurrence' : 'series'
      const occDate = typeof jsonBody?.occurrenceDate === 'string' ? jsonBody.occurrenceDate : ''
      const nowIso = new Date().toISOString()

      if (scope === 'occurrence' && existing.recurrence?.frequency && existing.recurrence.frequency !== 'none') {
        if (!isValidYmd(occDate)) {
          sendJson(res, 400, { error: 'Valid occurrenceDate is required' })
          return
        }
        const nextExcluded = Array.from(
          new Set([...(Array.isArray(existing.excludedDates) ? existing.excludedDates : []), occDate]),
        )
        const updatedMaster = {
          ...existing,
          excludedDates: nextExcluded,
          updatedAt: nowIso,
        }
        this.store.queueLocalMutation({
          userId,
          entityType: 'calendarEvent',
          entityId: resolvedId,
          operation: 'update',
          recordData: updatedMaster,
          outboxPayload: updatedMaster,
          baseRevision: existing.serverRevision,
        })

        const overrideId = newLocalId()
        const allDay = typeof jsonBody?.allDay === 'boolean' ? jsonBody.allDay : Boolean(existing.allDay)
        const startDate = String(jsonBody?.startDate ?? occDate)
        const endDate = String(jsonBody?.endDate ?? startDate)
        const timezone = String(jsonBody?.timezone ?? existing.timezone ?? 'Asia/Kolkata')
        const startTime = allDay ? undefined : String(jsonBody?.startTime ?? existing.startTime ?? '09:00')
        const endTime = allDay ? undefined : String(jsonBody?.endTime ?? existing.endTime ?? startTime ?? '10:00')
        const overrideRecord = {
          ...existing,
          ...(jsonBody ?? {}),
          _id: overrideId,
          userId,
          startDate,
          endDate,
          startAt: localDateTimeToUtc(startDate, allDay ? '00:00' : startTime!, timezone).toISOString(),
          endAt: localDateTimeToUtc(endDate, allDay ? '23:59' : endTime!, timezone).toISOString(),
          ...(startTime ? { startTime } : {}),
          ...(endTime ? { endTime } : {}),
          allDay,
          timezone,
          recurrence: { frequency: 'none', interval: 1, daysOfWeek: [], endDate: null, count: null },
          excludedDates: [],
          createdAt: nowIso,
          updatedAt: nowIso,
          serverRevision: 0,
        }
        this.store.queueLocalMutation({
          userId,
          entityType: 'calendarEvent',
          entityId: overrideId,
          operation: 'create',
          recordData: overrideRecord,
          outboxPayload: overrideRecord,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { event: overrideRecord, overrideCreated: true })
        return
      }

      const nextAllDay = typeof jsonBody?.allDay === 'boolean' ? jsonBody.allDay : Boolean(existing.allDay)
      const nextStartDate = String(jsonBody?.startDate ?? existing.startDate)
      const nextEndDate = String(jsonBody?.endDate ?? existing.endDate ?? nextStartDate)
      const nextTz = String(jsonBody?.timezone ?? existing.timezone ?? 'Asia/Kolkata')
      const nextStartTime = nextAllDay ? undefined : String(jsonBody?.startTime ?? existing.startTime ?? '09:00')
      const nextEndTime = nextAllDay ? undefined : String(jsonBody?.endTime ?? existing.endTime ?? nextStartTime ?? '10:00')
      if (!isValidYmd(nextStartDate) || !isValidYmd(nextEndDate) || nextEndDate < nextStartDate) {
        sendJson(res, 400, { error: 'Invalid date range' })
        return
      }
      const nextStartAt = localDateTimeToUtc(nextStartDate, nextAllDay ? '00:00' : nextStartTime!, nextTz)
      const nextEndAt = localDateTimeToUtc(nextEndDate, nextAllDay ? '23:59' : nextEndTime!, nextTz)
      if (nextEndAt.getTime() < nextStartAt.getTime()) {
        sendJson(res, 400, { error: 'End time cannot precede start time' })
        return
      }

      const updated = {
        ...existing,
        ...(jsonBody ?? {}),
        _id: resolvedId,
        userId,
        startDate: nextStartDate,
        endDate: nextEndDate,
        startAt: nextStartAt.toISOString(),
        endAt: nextEndAt.toISOString(),
        ...(nextStartTime ? { startTime: nextStartTime } : { startTime: undefined }),
        ...(nextEndTime ? { endTime: nextEndTime } : { endTime: undefined }),
        allDay: nextAllDay,
        timezone: nextTz,
        updatedAt: nowIso,
      }
      this.store.queueLocalMutation({
        userId,
        entityType: 'calendarEvent',
        entityId: resolvedId,
        operation: 'update',
        recordData: updated,
        outboxPayload: updated,
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { event: updated })
      return
    }

    if (method === 'DELETE') {
      const scope = url.searchParams.get('scope') === 'occurrence' ? 'occurrence' : 'series'
      const occDate = url.searchParams.get('occurrenceDate') ?? ''
      if (scope === 'occurrence' && existing.recurrence?.frequency && existing.recurrence.frequency !== 'none') {
        if (!isValidYmd(occDate)) {
          sendJson(res, 400, { error: 'Valid occurrenceDate is required' })
          return
        }
        const nextExcluded = Array.from(
          new Set([...(Array.isArray(existing.excludedDates) ? existing.excludedDates : []), occDate]),
        )
        const updatedMaster = {
          ...existing,
          excludedDates: nextExcluded,
          updatedAt: new Date().toISOString(),
        }
        this.store.queueLocalMutation({
          userId,
          entityType: 'calendarEvent',
          entityId: resolvedId,
          operation: 'update',
          recordData: updatedMaster,
          outboxPayload: updatedMaster,
          baseRevision: existing.serverRevision,
        })
        void this.syncWorker.syncNow(session.sid)
        sendJson(res, 200, { message: 'Occurrence deleted', deletedMode: 'occurrence' })
        return
      }

      this.store.queueLocalMutation({
        userId,
        entityType: 'calendarEvent',
        entityId: resolvedId,
        operation: 'delete',
        recordData: existing,
        outboxPayload: {},
        baseRevision: existing.serverRevision,
      })
      void this.syncWorker.syncNow(session.sid)
      sendJson(res, 200, { message: 'Event deleted', deletedMode: 'series' })
      return
    }

    sendJson(res, 405, { error: 'Method not allowed' })
  }

  private buildOfflineCalendar(session: DesktopSessionRecord, searchParams?: URLSearchParams) {
    const userId = session.userId
    const tz = session.user.timezone || 'Asia/Kolkata'
    const todayStr = formatYmdInTz(new Date(), tz)
    const defaultFrom = `${todayStr.slice(0, 7)}-01`
    const rawFrom = searchParams?.get('from') ?? defaultFrom
    const from = isValidYmd(rawFrom) ? rawFrom : defaultFrom
    const rawTo = searchParams?.get('to')
    const to =
      rawTo && isValidYmd(rawTo) && rawTo >= from
        ? rawTo
        : (() => {
            const [y, m] = from.split('-').map(Number)
            const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
            return `${from.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`
          })()
    const q = (searchParams?.get('q') ?? '').trim().toLowerCase()
    const categoryFilter = (searchParams?.get('category') ?? 'all').trim().toLowerCase()

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const events: Array<Record<string, any>> = []
    const seen = new Set<string>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pushItem = (item: Record<string, any>) => {
      if (seen.has(item.occurrenceId)) return
      seen.add(item.occurrenceId)
      events.push(item)
    }

    for (const ev of this.store.listEntities(userId, 'calendarEvent')) {
      for (const occ of expandDesktopEventOccurrences(ev, from, to)) {
        pushItem(occ)
      }
    }

    const allTasks = this.store.listEntities(userId, 'task')
    for (const t of allTasks) {
      if (!t.dueDate || typeof t.dueDate !== 'string') continue
      const occs =
        t.recurring && t.recurring !== 'none' && !t.completed
          ? expandDesktopEventOccurrences(
              {
                _id: t._id,
                title: t.title,
                category: 'personal',
                startDate: t.dueDate,
                endDate: t.dueDate,
                allDay: true,
                recurrence: {
                  frequency: t.recurring,
                  interval: 1,
                  daysOfWeek: [],
                  count: 60,
                },
              },
              from,
              to,
            ).map((o) => String(o.date))
          : t.dueDate >= from && t.dueDate <= to
            ? [t.dueDate]
            : []

      for (const d of occs) {
        const isOverdue = !t.completed && d < todayStr
        pushItem({
          occurrenceId: `task::${t._id}::${d}`,
          date: d,
          endDate: d,
          type: 'task',
          category: 'task',
          id: t._id,
          title: t.title,
          description: t.description,
          startTime: t.dueTime || undefined,
          allDay: !t.dueTime,
          timezone: tz,
          color: isOverdue ? '#dc2626' : '#3b82f6',
          status: t.completed ? 'completed' : isOverdue ? 'overdue' : 'pending',
          overdue: isOverdue,
          isRecurring: Boolean(t.recurring && t.recurring !== 'none'),
          metadata: { priority: t.priority, dueTime: t.dueTime ?? null },
        })
      }
    }

    const habitMap = new Map(this.store.listEntities(userId, 'habit').map((h) => [h._id, h]))
    for (const l of this.store.listEntities(userId, 'habitLog')) {
      if (!l.completed || !l.date || l.date < from || l.date > to) continue
      const habit = habitMap.get(String(l.habitId))
      if (habit) {
        pushItem({
          occurrenceId: `habit::${habit._id}::${l.date}`,
          date: l.date,
          type: 'habit',
          category: 'habit',
          id: habit._id,
          title: `${habit.icon ?? ''} ${habit.name}`.trim(),
          allDay: true,
          color: '#f97316',
          status: 'completed',
        })
      }
    }

    for (const r of this.store.listEntities(userId, 'moneyRecord')) {
      if (r.dueDate && r.dueDate >= from && r.dueDate <= to) {
        const isOverdue = r.status !== 'paid' && r.dueDate < todayStr
        pushItem({
          occurrenceId: `money::${r._id}::${r.dueDate}`,
          date: r.dueDate,
          type: 'money',
          category: 'money',
          id: r._id,
          title: r.direction === 'given' ? `${r.person?.name} owes you` : `You owe ${r.person?.name}`,
          allDay: true,
          color: isOverdue ? '#dc2626' : '#10b981',
          status: r.status,
          overdue: isOverdue,
        })
      }
    }

    for (const b of this.store.listEntities(userId, 'groupBill')) {
      if (b.date && b.date >= from && b.date <= to) {
        pushItem({
          occurrenceId: `group_bill::${b._id}::${b.date}`,
          date: b.date,
          type: 'group_bill',
          category: 'group_bill',
          id: b._id,
          title: b.name,
          allDay: true,
          color: '#0ea5e9',
          metadata: { total: b.total },
        })
      }
    }

    for (const s of this.store.listEntities(userId, 'subscription')) {
      if (s.status === 'active' && s.nextBillingDate && s.nextBillingDate >= from && s.nextBillingDate <= to) {
        pushItem({
          occurrenceId: `subscription::${s._id}::${s.nextBillingDate}`,
          date: s.nextBillingDate,
          type: 'subscription',
          category: 'subscription',
          id: s._id,
          title: `${s.serviceName} renewal`,
          allDay: true,
          color: '#8b5cf6',
          metadata: { amountMinor: s.amountMinor, billingCycle: s.billingCycle },
        })
      }
    }

    for (const p of this.store.listEntities(userId, 'project')) {
      if (p.dueDate && p.dueDate >= from && p.dueDate <= to) {
        pushItem({
          occurrenceId: `project::${p._id}::${p.dueDate}`,
          date: p.dueDate,
          type: 'project',
          category: 'project',
          id: p._id,
          title: `Project: ${p.title}`,
          allDay: true,
          color: p.color || '#ec4899',
          status: p.status,
        })
      }
    }

    const filtered = events.filter((e) => {
      if (categoryFilter && categoryFilter !== 'all') {
        if (categoryFilter === 'money_all') {
          if (!['money', 'group_bill', 'subscription'].includes(String(e.type))) return false
        } else if (categoryFilter === 'goals_projects') {
          if (!['goal', 'project'].includes(String(e.type))) return false
        } else if (e.type !== categoryFilter && String(e.category ?? '').toLowerCase() !== categoryFilter) {
          return false
        }
      }
      if (q) {
        const hay = `${e.title ?? ''} ${e.description ?? ''} ${e.location ?? ''} ${e.category ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    filtered.sort((a, b) => String(a.date).localeCompare(String(b.date)))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byDate: Record<string, Array<Record<string, any>>> = {}
    for (const e of filtered) {
      if (!byDate[e.date]) byDate[e.date] = []
      byDate[e.date].push(e)
    }

    const horizon = addDaysYmd(todayStr, 14)
    const upcoming = filtered.filter((e) => e.date >= todayStr && e.date <= horizon && e.status !== 'completed').slice(0, 20)
    const overdueTasks = allTasks.filter((t) => !t.completed && t.dueDate && t.dueDate < todayStr)
    const unscheduledTasks = allTasks.filter((t) => !t.completed && !t.dueDate)

    return {
      events: filtered,
      byDate,
      from,
      to,
      today: todayStr,
      timezone: tz,
      upcoming,
      overdueTasks,
      unscheduledTasks,
    }
  }

  private async proxyWithOfflineFallback(
    _req: http.IncomingMessage,
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    pathWithQuery: string,
    fallbackFactory: () => unknown,
  ): Promise<void> {
    try {
      const remoteRes = await this.fetchRemoteWithFailover(pathWithQuery, {
        method: 'GET',
        headers: { Cookie: session.remoteCookieHeader, Accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      })
      this.persistRefreshedRemoteCookies(session, remoteRes)
      if (remoteRes.ok) {
        const data = (await remoteRes.json()) as unknown
        this.store.setCache(session.userId, `get:${pathWithQuery}`, data)
        sendJson(res, 200, data)
        return
      }
    } catch {
      // Fall back to local offline SQLite view
    }
    sendJson(res, 200, fallbackFactory())
  }

  private async proxyGenericWithCache(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    pathWithQuery: string,
    method: string,
    bodyBuf: Buffer,
  ): Promise<void> {
    const cacheKey = `get:${pathWithQuery}`
    const headers: Record<string, string> = {
      Cookie: session.remoteCookieHeader,
      Accept: String(req.headers.accept ?? 'application/json'),
    }
    if (req.headers['content-type']) {
      headers['Content-Type'] = String(req.headers['content-type'])
    }

    try {
      const remoteRes = await this.fetchRemoteWithFailover(pathWithQuery, {
        method,
        headers,
        body: ['GET', 'HEAD'].includes(method) ? undefined : new Uint8Array(bodyBuf),
        signal: AbortSignal.timeout(12_000),
      })

      this.persistRefreshedRemoteCookies(session, remoteRes)

      if (remoteRes.status === 401) {
        // Confirm session state on the backend before wiping the desktop session
        const verified = await this.verifyRemoteSessionStatus(session)
        if (verified.reachable && !verified.active) {
          this.store.revokeSessionBySid(session.sid)
        }
        sendJson(res, 401, { error: 'Unauthorized' })
        return
      }

      const ct = remoteRes.headers.get('content-type') ?? 'application/json'
      const rawBuf = Buffer.from(await remoteRes.arrayBuffer())
      if (method === 'GET' && remoteRes.ok && ct.includes('application/json')) {
        try {
          this.store.setCache(session.userId, cacheKey, JSON.parse(rawBuf.toString('utf8')))
        } catch {
          // Skip invalid JSON
        }
      }

      res.writeHead(remoteRes.status, {
        'Content-Type': ct,
        'Cache-Control': 'no-store',
      })
      res.end(rawBuf)
      return
    } catch {
      if (method === 'GET') {
        const cached = this.store.getCache(session.userId, cacheKey)
        if (cached !== null) {
          sendJson(res, 200, cached)
          return
        }
        if (pathWithQuery.startsWith('/api/notifications')) {
          const fallbackList = this.store.getCache(session.userId, 'get:/api/notifications?limit=100')
          if (fallbackList !== null) {
            sendJson(res, 200, fallbackList)
            return
          }
          sendJson(res, 200, {
            offline:       true,
            cached:        false,
            notifications: [],
            history:       [],
            unreadCount:   0,
            total:         0,
          })
          return
        }
        sendJson(res, 200, { offline: true, cached: false, items: [], data: [] })
        return
      }
      sendJson(res, 503, {
        error: 'This operation requires an internet connection and could not be completed offline.',
      })
    }
  }

  private async proxyOnlineStrict(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    session: DesktopSessionRecord,
    pathWithQuery: string,
    method: string,
    bodyBuf: Buffer,
  ): Promise<void> {
    const headers: Record<string, string> = {
      Cookie: session.remoteCookieHeader,
      Accept: String(req.headers.accept ?? '*/*'),
      'User-Agent': String(req.headers['user-agent'] || 'LifeFlowDesktop'),
    }
    if (req.headers['content-type']) {
      headers['Content-Type'] = String(req.headers['content-type'])
    }
    if (req.headers['x-vault-ticket']) {
      headers['x-vault-ticket'] = String(req.headers['x-vault-ticket'])
    }
    if (req.headers['x-vault-folder-ticket']) {
      headers['x-vault-folder-ticket'] = String(req.headers['x-vault-folder-ticket'])
    }

    try {
      const remoteRes = await this.fetchRemoteWithFailover(pathWithQuery, {
        method,
        headers,
        body: ['GET', 'HEAD'].includes(method) ? undefined : new Uint8Array(bodyBuf),
        signal: AbortSignal.timeout(45_000),
      })

      this.persistRefreshedRemoteCookies(session, remoteRes)

      const outHeaders: Record<string, string> = {
        'Content-Type': remoteRes.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'private, no-store, no-cache',
      }
      const cd = remoteRes.headers.get('content-disposition')
      if (cd) outHeaders['Content-Disposition'] = cd

      const rawBuf = Buffer.from(await remoteRes.arrayBuffer())
      res.writeHead(remoteRes.status, outHeaders)
      res.end(rawBuf)
    } catch {
      sendJson(res, 503, {
        error: 'Online connection required. Private vault and AI services are disabled offline to protect your data.',
      })
    }
  }

  private async proxyAdminOnlineRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathWithQuery: string,
    method: string,
    bodyBuf: Buffer,
  ): Promise<void> {
    const headers: Record<string, string> = {
      Accept: String(req.headers.accept ?? 'application/json'),
      'User-Agent': String(req.headers['user-agent'] || 'LifeFlowDesktop'),
    }
    const desktopCookie = req.headers['x-desktop-cookie']
    if (typeof desktopCookie === 'string' && desktopCookie.trim()) {
      headers.Cookie = desktopCookie
    }
    if (req.headers['content-type']) {
      headers['Content-Type'] = String(req.headers['content-type'])
    }

    try {
      const remoteRes = await this.fetchRemoteWithFailover(pathWithQuery, {
        method,
        headers,
        body: ['GET', 'HEAD'].includes(method) ? undefined : new Uint8Array(bodyBuf),
        signal: AbortSignal.timeout(30_000),
      })

      const outHeaders: Record<string, string | string[]> = {
        'Content-Type': remoteRes.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      }
      const setCookies = extractSetCookieList(remoteRes.headers).map((sc) =>
        sc.replace(/;\s*Secure\b/gi, ''),
      )
      if (setCookies.length > 0) {
        outHeaders['Set-Cookie'] = setCookies
      }

      const rawBuf = Buffer.from(await remoteRes.arrayBuffer())
      res.writeHead(remoteRes.status, outHeaders)
      res.end(rawBuf)
    } catch {
      sendJson(res, 503, {
        error: 'Command Center requires a live connection to the LifeFlow server.',
      })
    }
  }
}
