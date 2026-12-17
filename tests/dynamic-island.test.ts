import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadOrCreateDesktopMasterKey } from '../desktop/src/crypto'
import { classifyProcessName, DesktopFocusMonitor } from '../desktop/src/focusMonitor'
import { IslandDataService } from '../desktop/src/islandDataService'
import { StudyTimerManager } from '../desktop/src/studyTimerManager'
import { summarizeStudyAnalytics } from '../lib/academic/engine'
import {
  DEFAULT_ISLAND_SHORTCUTS,
  ISLAND_COMPACT_SIZE,
  clampIslandBoundsToWorkArea,
  loadIslandSettings,
  resolveSafeIslandPosition,
  saveIslandSettings,
  snapIslandPositionToEdge,
  type DisplayLike,
} from '../desktop/src/islandSettings'
import { DesktopSqliteStore } from '../desktop/src/sqliteStore'
import { DesktopSyncWorker } from '../desktop/src/syncWorker'

describe('LifeFlow Dynamic Island — Settings, Multi-Monitor, Security & Data Integration', () => {
  let tmpDir: string
  let store: DesktopSqliteStore

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-island-test-'))
    const key = loadOrCreateDesktopMasterKey(tmpDir)
    store = new DesktopSqliteStore(path.join(tmpDir, 'test.db'), key)
  })

  afterEach(() => {
    store.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('persists island settings, shortcuts, and position across restarts', () => {
    const initial = loadIslandSettings(tmpDir)
    expect(initial.enabled).toBe(true)
    expect(initial.alwaysOnTop).toBe(true)
    expect(initial.launchAtStartup).toBe(false)
    expect(initial.shortcuts).toEqual(DEFAULT_ISLAND_SHORTCUTS)

    saveIslandSettings(tmpDir, {
      launchAtStartup: true,
      alwaysOnTop: false,
      hideSensitivePreviews: true,
      position: { x: 640, y: 18, displayId: 2 },
      shortcuts: { focusAi: 'CommandOrControl+Alt+A' },
    })

    const reloaded = loadIslandSettings(tmpDir)
    expect(reloaded.launchAtStartup).toBe(true)
    expect(reloaded.alwaysOnTop).toBe(false)
    expect(reloaded.hideSensitivePreviews).toBe(true)
    expect(reloaded.position).toEqual({ x: 640, y: 18, displayId: 2 })
    expect(reloaded.shortcuts.focusAi).toBe('CommandOrControl+Alt+A')
    expect(reloaded.shortcuts.toggleExpand).toBe(DEFAULT_ISLAND_SHORTCUTS.toggleExpand)
  })

  it('safely clamps, snaps to edges, and recovers position when monitors change', () => {
    const primary: DisplayLike = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1032 },
      scaleFactor: 1.25,
    }
    const secondary: DisplayLike = {
      id: 2,
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      workArea: { x: 1920, y: 0, width: 2560, height: 1392 },
      scaleFactor: 1.5,
    }

    // Clamps inside workArea (avoids taskbar at y >= 1032)
    const clamped = clampIslandBoundsToWorkArea(
      { x: -100, y: 1020, ...ISLAND_COMPACT_SIZE },
      primary.workArea,
    )
    expect(clamped.x).toBeGreaterThanOrEqual(0)
    expect(clamped.y + ISLAND_COMPACT_SIZE.height).toBeLessThanOrEqual(primary.workArea.height)

    // Snap to edge near left margin
    const snapped = snapIslandPositionToEdge(
      { x: 18, y: 16, ...ISLAND_COMPACT_SIZE },
      primary.workArea,
    )
    expect(snapped.x).toBe(10)
    expect(snapped.y).toBe(10)

    // Multi-monitor: preserves position on secondary display when present
    const onSecondary = resolveSafeIslandPosition(
      { x: 2400, y: 20, displayId: 2 },
      [primary, secondary],
      primary,
      ISLAND_COMPACT_SIZE,
    )
    expect(onSecondary.display.id).toBe(2)
    expect(onSecondary.x).toBe(2400)

    // Disconnected secondary display: safely falls back to primary top-center
    const fallback = resolveSafeIslandPosition(
      { x: 2400, y: 20, displayId: 2 },
      [primary],
      primary,
      ISLAND_COMPACT_SIZE,
    )
    expect(fallback.display.id).toBe(1)
    expect(fallback.x).toBe(Math.round((1920 - ISLAND_COMPACT_SIZE.width) / 2))
  })

  it('aggregates snapshot data and masks sensitive previews when privacy mode is enabled', () => {
    const userId = 'u_island_1'
    store.createOrUpdateSession({
      sid: 'sid_1',
      userId,
      user: {
        userId,
        lifeFlowId: 'LF-1001',
        name: 'Srujan',
        email: 'srujan@example.com',
        timezone: 'Asia/Kolkata',
      },
      remoteCookieHeader: 'lifeflow_session=abc123',
    })

    const today = new Date().toISOString().slice(0, 10)
    store.upsertSyncedEntities(userId, 'task', [
      { _id: 't1', title: 'Submit assignment', completed: false, priority: 'high', dueDate: '2020-01-01', updatedAt: new Date().toISOString() },
      { _id: 't2', title: 'Read chapter 4', completed: true, priority: 'low', dueDate: today, updatedAt: new Date().toISOString() },
    ])
    store.upsertSyncedEntities(userId, 'habit', [
      { _id: 'h1', name: 'Workout', icon: '💪', currentStreak: 5, paused: false, updatedAt: new Date().toISOString() },
    ])
    store.upsertSyncedEntities(userId, 'habitLog', [
      { _id: 'hl1', habitId: 'h1', date: today, completed: true, updatedAt: new Date().toISOString() },
    ])
    store.upsertSyncedEntities(userId, 'note', [
      { _id: 'n1', title: 'Secret Key Note', content: 'Private details', pinned: true, updatedAt: new Date().toISOString() },
    ])
    store.upsertSyncedEntities(userId, 'project', [
      { _id: 'p1', title: 'Portfolio Redesign', status: 'active', dueDate: '2026-12-31', updatedAt: new Date().toISOString() },
    ])

    const syncWorker = new DesktopSyncWorker({ store, remoteOrigin: 'http://127.0.0.1:1' })
    const svc = new IslandDataService({ store, syncWorker, remoteOrigin: 'http://127.0.0.1:1' })

    const normal = svc.getSnapshot(false)
    expect(normal.authenticated).toBe(true)
    expect(normal.overview.tasksRemaining).toBe(1)
    expect(normal.overview.overdueTasks).toBe(1)
    expect(normal.overview.habitsCompleted).toBe(1)
    expect(normal.overview.habitsTotal).toBe(1)
    expect(normal.tasks[0].title).toBe('Submit assignment')
    expect(normal.notes[0].title).toBe('Secret Key Note')
    expect(normal.projects[0].title).toBe('Portfolio Redesign')

    const masked = svc.getSnapshot(true)
    expect(masked.tasks[0].title).toBe('Protected task')
    expect(masked.notes[0].title).toBe('Protected note')
    expect(masked.notes[0].content).toBe('')
    expect(masked.projects[0].title).toBe('Protected project')
  })

  it('executes AI commands and quick actions through authenticated APIs and queues offline mutations', async () => {
    const receivedRequests: Array<{ method: string; url: string; cookie: string; body: unknown }> = []
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(Buffer.from(c))
      const rawBody = Buffer.concat(chunks).toString('utf8')
      receivedRequests.push({
        method: req.method || 'GET',
        url: req.url || '',
        cookie: String(req.headers.cookie || ''),
        body: rawBody ? JSON.parse(rawBody) : null,
      })

      res.writeHead(200, { 'Content-Type': 'application/json' })
      if (req.url === '/api/ai-assistant') {
        res.end(JSON.stringify({ answer: 'Created note Meeting Notes.', mode: 'ai_provider' }))
        return
      }
      res.end(JSON.stringify({ ok: true }))
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    const origin = `http://127.0.0.1:${addr.port}`

    try {
      const userId = 'u_island_2'
      store.createOrUpdateSession({
        sid: 'sid_2',
        userId,
        user: { userId, lifeFlowId: 'LF-1002', name: 'Test', email: 't@example.com' },
        remoteCookieHeader: 'lifeflow_session=secure_tok',
      })

      const syncWorker = new DesktopSyncWorker({ store, remoteOrigin: origin })
      const svc = new IslandDataService({ store, syncWorker, remoteOrigin: origin })

      const aiRes = await svc.sendAiCommand({ question: 'Create a note titled Meeting Notes' })
      expect(aiRes.ok).toBe(true)
      expect(aiRes.answer).toBe('Created note Meeting Notes.')

      const expRes = await svc.executeQuickAction({
        type: 'addExpense',
        amount: 500,
        category: 'Food',
        description: 'Lunch',
      })
      expect(expRes.ok).toBe(true)

      expect(receivedRequests.some((r) => r.url === '/api/ai-assistant' && r.cookie === 'lifeflow_session=secure_tok')).toBe(true)
      expect(receivedRequests.some((r) => r.url === '/api/expenses' && (r.body as { amount: number }).amount === 500)).toBe(true)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('keeps main preload zero-API while isolating island preload channels', () => {
    const mainPreload = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'preload.ts'), 'utf8')
    expect(mainPreload).not.toContain('contextBridge')
    expect(mainPreload).not.toContain('ipcRenderer')

    const islandPreload = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'islandPreload.ts'), 'utf8')
    expect(islandPreload).toContain('contextBridge.exposeInMainWorld')
    expect(islandPreload).toContain('lifeflowIsland')
    expect(islandPreload).toContain('VALID_LISTEN_CHANNELS')

    const mainTs = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'main.ts'), 'utf8')
    expect(mainTs).toContain('DynamicIslandManager')
    expect(mainTs).toContain('--island-background')
    expect(mainTs).toContain('islandManager?.pushNotification')
    expect(mainTs).toContain('hydrateSessionFromMainCookie')

    const islandManagerTs = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'islandManager.ts'), 'utf8')
    expect(islandManagerTs).toContain("win.on('blur'")
    expect(islandManagerTs).toContain('setIgnoreMouseEvents')
    expect(islandManagerTs).toContain('roundedCorners: false')
    expect(islandManagerTs).toContain('thickFrame: false')

    const islandCss = fs.readFileSync(path.join(process.cwd(), 'desktop', 'assets', 'island.css'), 'utf8')
    expect(islandCss).not.toContain('backdrop-filter')
    expect(islandCss).toContain('[data-theme="dark"]')
    expect(ISLAND_COMPACT_SIZE.width).toBeLessThanOrEqual(220)
    expect(ISLAND_COMPACT_SIZE.height).toBeLessThanOrEqual(64)

    const islandHtml = fs.readFileSync(path.join(process.cwd(), 'desktop', 'assets', 'island.html'), 'utf8')
    expect(islandHtml).toContain('data-panel="today"')
    expect(islandHtml).toContain('data-panel="focus"')
    expect(islandHtml).toContain('data-panel="tasks"')
    expect(islandHtml).toContain('data-panel="habits"')
    expect(islandHtml).toContain('data-panel="notes"')
    expect(islandHtml).toContain('data-panel="study"')
    expect(islandHtml).toContain('data-panel="ai"')
  })

  it('classifies desktop apps, respects exclusions/opt-in, and persists study timer across restarts', async () => {
    expect(classifyProcessName('Code.exe', []).category).toBe('study')
    expect(classifyProcessName('Steam.exe', []).category).toBe('distracted')
    expect(classifyProcessName('Code.exe', ['code']).excluded).toBe(true)
    expect(classifyProcessName('chrome.exe', [], { chrome: 'study' }).category).toBe('study')

    const monitor = new DesktopFocusMonitor({
      userDataDir: tmpDir,
      store,
      getRemoteOrigin: () => 'http://127.0.0.1:1',
      isMainWindowActive: () => false,
    })
    expect(monitor.getSettings().desktopFocusEnabled).toBe(false)
    expect(monitor.getSettings().websiteTrackingEnabled).toBe(false)
    expect(monitor.getSettings().idleThresholdSeconds).toBe(120)
    monitor.saveSettings({
      desktopFocusEnabled: true,
      excludedApps: ['Discord'],
      idleThresholdSeconds: 180,
      appCategories: { chrome: 'study' },
    })
    expect(monitor.getSettings().desktopFocusEnabled).toBe(true)
    expect(monitor.getSettings().excludedApps).toEqual(['Discord'])
    expect(monitor.getSettings().idleThresholdSeconds).toBe(180)
    expect(monitor.getSettings().appCategories).toEqual({ chrome: 'study' })

    // Locked screen / suspend prevents recording active or idle time
    monitor.setScreenLockedOrSuspended(true)
    await monitor.tickSample(10)
    expect(monitor.getDailyState().totalActiveSeconds).toBe(0)
    expect(monitor.getDailyState().idleSeconds).toBe(0)
    monitor.setScreenLockedOrSuspended(false)
    monitor.stop()

    const syncWorker = new DesktopSyncWorker({ store, remoteOrigin: 'http://127.0.0.1:1' })
    const timer1 = new StudyTimerManager({
      userDataDir: tmpDir,
      store,
      syncWorker,
      getRemoteOrigin: () => 'http://127.0.0.1:1',
    })
    const started = timer1.start({ subjectName: 'Algorithms', plannedMinutes: 30 })
    expect(started.status).toBe('running')
    timer1.pause()
    timer1.destroy()

    // Simulate desktop restart recovering paused timer
    const timer2 = new StudyTimerManager({
      userDataDir: tmpDir,
      store,
      syncWorker,
      getRemoteOrigin: () => 'http://127.0.0.1:1',
    })
    expect(timer2.getPublicView().status).toBe('paused')
    expect(timer2.getPublicView().subjectName).toBe('Algorithms')
    timer2.discard()
    timer2.destroy()
  })

  it('computes study analytics streaks accurately without fabricating missing metrics', () => {
    const empty = summarizeStudyAnalytics([], [], '2026-12-16')
    expect(empty.averageSessionMinutes).toBeNull()
    expect(empty.weekOverWeekDeltaPercent).toBeNull()
    expect(empty.currentStreakDays).toBe(0)

    const res = summarizeStudyAnalytics(
      [
        { date: '2026-12-16', durationMinutes: 60, subjectId: 's1', subjectName: 'Math' },
        { date: '2026-12-15', durationMinutes: 30, subjectId: 's1', subjectName: 'Math' },
      ],
      [{ _id: 's1', name: 'Math' }],
      '2026-12-16',
      { dailyGoalMinutes: 120 },
    )
    expect(res.todayMinutes).toBe(60)
    expect(res.weekMinutes).toBe(90)
    expect(res.monthMinutes).toBe(90)
    expect(res.currentStreakDays).toBe(2)
    expect(res.averageSessionMinutes).toBe(45)
    expect(res.goalAchievementPercent).toBe(50)
  })

  it('computes Study Analytics from stored sessions, supports AI focus start, habit edit, offline toggle, and strict user isolation', async () => {
    const syncWorker = new DesktopSyncWorker({ store, remoteOrigin: 'http://127.0.0.1:1' })
    const timer = new StudyTimerManager({
      userDataDir: tmpDir,
      store,
      syncWorker,
      getRemoteOrigin: () => 'http://127.0.0.1:1',
    })
    const svc = new IslandDataService({
      store,
      syncWorker,
      studyTimer: timer,
      remoteOrigin: 'http://127.0.0.1:1',
    })

    // User A session & records
    const userA = 'u_iso_a'
    store.createOrUpdateSession({
      sid: 'sid_iso_a',
      userId: userA,
      user: { userId: userA, lifeFlowId: 'LF-A', name: 'Alice', email: 'a@example.com', timezone: 'Asia/Kolkata' },
      remoteCookieHeader: 'lifeflow_session=tok_a',
    })

    const nowYmd = svc.getSnapshot().todayYmd
    store.upsertSyncedEntities(userA, 'task', [
      { _id: 'ta_1', title: 'Alice Pending', completed: false, dueDate: nowYmd, priority: 'high' },
      { _id: 'ta_2', title: 'Alice Done Today', completed: true, dueDate: nowYmd, priority: 'low' },
    ])
    store.upsertSyncedEntities(userA, 'studySession', [
      { _id: 'ss_1', date: nowYmd, durationMinutes: 40, subjectName: 'Algorithms' },
      { _id: 'ss_2', date: nowYmd, durationMinutes: 25, subjectName: 'Databases' },
    ])

    const snapA = svc.getSnapshot()
    expect(snapA.overview.tasksRemaining).toBe(1)
    expect(snapA.tasks).toHaveLength(2) // includes today's completed task so user can uncheck it
    expect(snapA.focus.todayStudyMinutes).toBe(65)
    expect(snapA.focus.weeklyStudyMinutes).toBe(65)
    expect(snapA.focus.subjectBreakdown[0]).toEqual({ subjectName: 'Algorithms', minutes: 40 })

    // Offline task toggle & habit check-in queue cleanly
    const offTask = await svc.executeQuickAction({ type: 'toggleTask', id: 'ta_1', completed: true })
    expect(offTask.ok).toBe(true)
    expect(offTask.offlineQueued).toBe(true)

    const offHabit = await svc.executeQuickAction({ type: 'completeHabit', habitId: 'ha_1' })
    expect(offHabit.ok).toBe(true)
    expect(offHabit.offlineQueued).toBe(true)

    // AI command to start a 45-minute focus session starts StudyTimerManager & prevents duplicate start
    const aiStart = await svc.sendAiCommand({ question: 'Start a 45-minute focus session on SQL' })
    expect(aiStart.ok).toBe(true)
    expect(timer.getPublicView().status).toBe('running')
    expect(timer.getPublicView().plannedMinutes).toBe(45)

    const aiDup = await svc.sendAiCommand({ question: 'Start a 30-minute focus session' })
    expect(aiDup.ok).toBe(true)
    expect(String(aiDup.answer)).toContain('already running')

    // Switching to User B never exposes User A's tasks, notes, or study sessions
    const userB = 'u_iso_b'
    store.createOrUpdateSession({
      sid: 'sid_iso_b',
      userId: userB,
      user: { userId: userB, lifeFlowId: 'LF-B', name: 'Bob', email: 'b@example.com', timezone: 'Asia/Kolkata' },
      remoteCookieHeader: 'lifeflow_session=tok_b',
    })
    const snapB = svc.getSnapshot()
    expect(snapB.user?.name).toBe('Bob')
    expect(snapB.tasks).toHaveLength(0)
    expect(snapB.focus.todayStudyMinutes).toBe(0)
    expect(snapB.focus.subjectBreakdown).toHaveLength(0)

    timer.discard()
    timer.destroy()
  })
})
