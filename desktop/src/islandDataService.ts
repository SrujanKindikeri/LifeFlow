import crypto from 'node:crypto'
import {
  addDaysYmd,
  expandDesktopEventOccurrences,
  formatYmdInTz,
} from './calendarEngine'
import type { DesktopConnectionManager } from './connectionManager'
import { extractSetCookieList, mergeCookieStrings } from './cookieUtils'
import type { DailyFocusState, DesktopFocusMonitor, FocusMonitorSettings } from './focusMonitor'
import type { DesktopSqliteStore, DesktopSessionRecord } from './sqliteStore'
import type { StudyTimerManager, StudyTimerPublicView } from './studyTimerManager'
import type { DesktopSyncState, DesktopSyncWorker } from './syncWorker'

export interface IslandSnapshot {
  authenticated: boolean
  theme: 'light' | 'dark' | 'system'
  user: {
    name: string
    email: string
    lifeFlowId: string
    currency: string
    timezone: string
  } | null
  todayYmd: string
  sync: DesktopSyncState
  overview: {
    tasksRemaining: number
    tasksCompleted: number
    overdueTasks: number
    habitsCompleted: number
    habitsTotal: number
    upcomingEventsCount: number
    unreadNotificationsCount: number
  }
  tasks: Array<{
    _id: string
    title: string
    priority: string
    dueDate: string | null
    dueTime: string | null
    completed: boolean
    overdue: boolean
  }>
  habits: Array<{
    _id: string
    name: string
    icon: string
    frequency: string
    completedToday: boolean
    streak: number
    weeklyCompleted: number
    reminderEnabled: boolean
    preferredTime: string | null
  }>
  events: Array<{
    _id: string
    title: string
    date: string
    startTime: string | null
    endTime: string | null
    location: string | null
    allDay: boolean
    color: string
    category?: string
  }>
  projects: Array<{
    _id: string
    title: string
    status: string
    dueDate: string | null
    color: string
    taskCount: number
    completedTaskCount: number
  }>
  notes: Array<{
    _id: string
    title: string
    content: string
    noteType: 'plain' | 'checklist'
    checklist: Array<{ id: string; text: string; checked: boolean }>
    pinned: boolean
    updatedAt: string
  }>
  notifications: Array<{
    _id: string
    title: string
    message: string
    type: string
    deepLink: string | null
    createdAt: string
  }>
  focus: {
    timer: StudyTimerPublicView | null
    dailyFocus: DailyFocusState | null
    focusSettings: FocusMonitorSettings | null
    todayStudyMinutes: number
    weeklyStudyMinutes: number
    dailyGoalMinutes: number
    subjectBreakdown: Array<{ subjectName: string; minutes: number }>
  }
}

export interface IslandAiRequest {
  question?: string
  period?: 'daily' | 'weekly' | 'monthly'
  summaryOnly?: boolean
  confirmPendingActionId?: string
  decision?: 'confirm' | 'cancel'
  idempotencyKey?: string
  featurePermissionDecision?: Record<string, unknown>
  vaultPermissionDecision?: Record<string, unknown>
}

export interface IslandActionResult {
  ok: boolean
  message: string
  data?: unknown
  offlineQueued?: boolean
}

export type IslandQuickAction =
  | { type: 'createNote'; title: string; content?: string; noteType?: 'plain' | 'checklist'; checklist?: Array<{ id: string; text: string; checked: boolean }> }
  | { type: 'updateNote'; id: string; title?: string; content?: string; pinned?: boolean; noteType?: 'plain' | 'checklist'; checklist?: Array<{ id: string; text: string; checked: boolean }> }
  | { type: 'searchNotes'; query: string }
  | { type: 'createTask'; title: string; dueDate?: string; priority?: 'low' | 'medium' | 'high' }
  | { type: 'toggleTask'; id: string; completed: boolean }
  | { type: 'updateTask'; id: string; title?: string; dueDate?: string; priority?: 'low' | 'medium' | 'high' }
  | { type: 'deleteTask'; id: string }
  | { type: 'createHabit'; name: string; frequency?: 'daily' | 'weekly'; preferredTime?: string }
  | { type: 'updateHabit'; id: string; name?: string; frequency?: 'daily' | 'weekly'; preferredTime?: string | null }
  | { type: 'completeHabit'; habitId: string; date?: string }
  | { type: 'undoHabit'; habitId: string; date?: string }
  | { type: 'addExpense'; amount: number; category: string; description?: string; date?: string }
  | { type: 'createEvent'; title: string; date: string; startTime?: string; endTime?: string }
  | { type: 'createProject'; title: string; description?: string; dueDate?: string }
  | { type: 'markNotificationRead'; id: string }
  | { type: 'markClassPresent'; timetableEntryId: string; date?: string }

export class IslandDataService {
  private readonly store: DesktopSqliteStore
  private readonly syncWorker: DesktopSyncWorker
  private readonly connectionManager?: DesktopConnectionManager
  private readonly focusMonitor?: DesktopFocusMonitor
  private readonly studyTimer?: StudyTimerManager
  private readonly fetchImpl: typeof fetch
  private remoteOrigin: string

  constructor(params: {
    store: DesktopSqliteStore
    syncWorker: DesktopSyncWorker
    remoteOrigin: string
    connectionManager?: DesktopConnectionManager
    focusMonitor?: DesktopFocusMonitor
    studyTimer?: StudyTimerManager
    fetchImpl?: typeof fetch
  }) {
    this.store = params.store
    this.syncWorker = params.syncWorker
    this.remoteOrigin = params.remoteOrigin.replace(/\/$/, '')
    this.connectionManager = params.connectionManager
    this.focusMonitor = params.focusMonitor
    this.studyTimer = params.studyTimer
    this.fetchImpl = params.fetchImpl ?? fetch
  }

  setRemoteOrigin(origin: string): void {
    this.remoteOrigin = origin.replace(/\/$/, '')
  }

  private getSession(): DesktopSessionRecord | null {
    if (this.store.isClosed()) return null
    return this.store.getActiveSession()
  }

  private async authedFetch(
    session: DesktopSessionRecord,
    apiPath: string,
    init: RequestInit = {},
  ): Promise<{ res: Response; json: Record<string, unknown> }> {
    const origin = this.connectionManager?.getActiveOrigin() || this.remoteOrigin
    const headers = new Headers(init.headers)
    headers.set('Cookie', session.remoteCookieHeader)
    headers.set('Accept', 'application/json')
    headers.set('X-LifeFlow-Client', 'windows-desktop-island')
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    let res: Response
    try {
      res = await this.fetchImpl(`${origin}${apiPath}`, { ...init, headers })
    } catch (err) {
      if (this.connectionManager) {
        const nextOrigin = await this.connectionManager.handleNetworkFailure(origin).catch(() => null)
        if (nextOrigin && nextOrigin !== origin) {
          this.setRemoteOrigin(nextOrigin)
          res = await this.fetchImpl(`${nextOrigin}${apiPath}`, { ...init, headers })
        } else {
          throw err
        }
      } else {
        throw err
      }
    }

    const setCookies = extractSetCookieList(res.headers)
    if (setCookies.length > 0 && !this.store.isClosed()) {
      const merged = mergeCookieStrings(session.remoteCookieHeader, setCookies)
      this.store.updateSessionCookie(session.sid, merged)
    }

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { res, json }
  }

  getSnapshot(hideSensitivePreviews = false): IslandSnapshot {
    const session = this.getSession()
    const syncState = this.syncWorker.getState(session?.userId)

    if (!session) {
      return {
        authenticated: false,
        theme: 'light',
        user: null,
        todayYmd: formatYmdInTz(new Date(), 'Asia/Kolkata'),
        sync: syncState,
        overview: {
          tasksRemaining: 0,
          tasksCompleted: 0,
          overdueTasks: 0,
          habitsCompleted: 0,
          habitsTotal: 0,
          upcomingEventsCount: 0,
          unreadNotificationsCount: 0,
        },
        tasks: [],
        habits: [],
        events: [],
        projects: [],
        notes: [],
        notifications: [],
        focus: {
          timer: this.studyTimer ? this.studyTimer.getPublicView() : null,
          dailyFocus: this.focusMonitor ? this.focusMonitor.getDailyState() : null,
          focusSettings: this.focusMonitor ? this.focusMonitor.getSettings() : null,
          todayStudyMinutes: 0,
          weeklyStudyMinutes: 0,
          dailyGoalMinutes: 120,
          subjectBreakdown: [],
        },
      }
    }

    const userId = session.userId
    const tz = session.user.timezone || 'Asia/Kolkata'
    const now = new Date()
    const todayYmd = formatYmdInTz(now, tz)
    const next7Ymd = addDaysYmd(todayYmd, 7)

    // Tasks
    const rawTasks = this.store.listEntities(userId, 'task')
    const activeTasks = rawTasks
      .filter((t) => !t.completed)
      .map((t) => {
        const dueDate = typeof t.dueDate === 'string' && t.dueDate ? t.dueDate : null
        const overdue = Boolean(dueDate && dueDate < todayYmd)
        return {
          _id: String(t._id),
          title: hideSensitivePreviews ? 'Protected task' : String(t.title ?? 'Untitled task'),
          priority: String(t.priority ?? 'medium'),
          dueDate,
          dueTime: typeof t.dueTime === 'string' ? t.dueTime : null,
          completed: Boolean(t.completed),
          overdue,
        }
      })
      .sort((a, b) => {
        if (a.overdue !== b.overdue) return a.overdue ? -1 : 1
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate)
        if (a.dueDate) return -1
        if (b.dueDate) return 1
        return 0
      })

    const overdueTasksCount = activeTasks.filter((t) => t.overdue).length
    const completedTasks = rawTasks
      .filter((t) => Boolean(t.completed))
      .map((t) => ({
        _id: String(t._id),
        title: hideSensitivePreviews ? 'Protected task' : String(t.title ?? 'Untitled task'),
        priority: String(t.priority ?? 'medium'),
        dueDate: typeof t.dueDate === 'string' && t.dueDate ? t.dueDate : null,
        dueTime: typeof t.dueTime === 'string' ? t.dueTime : null,
        completed: true,
        overdue: false,
      }))
    const visibleTasks = [...activeTasks.slice(0, 18), ...completedTasks.slice(0, 18)]

    // Habits
    const weekAgoYmd = addDaysYmd(todayYmd, -6)
    const rawHabits = this.store.listEntities(userId, 'habit').filter((h) => !h.paused)
    const allHabitLogs = this.store.listEntities(userId, 'habitLog')
    const completedHabitIds = new Set(
      allHabitLogs
        .filter((l) => l.date === todayYmd && (l.completed || l.status === 'completed'))
        .map((l) => String(l.habitId)),
    )
    const weeklyLogsByHabit = new Map<string, number>()
    for (const l of allHabitLogs) {
      if (l.date >= weekAgoYmd && l.date <= todayYmd && (l.completed || l.status === 'completed')) {
        const hid = String(l.habitId)
        weeklyLogsByHabit.set(hid, (weeklyLogsByHabit.get(hid) ?? 0) + 1)
      }
    }
    const habits = rawHabits.map((h) => ({
      _id: String(h._id),
      name: hideSensitivePreviews ? 'Protected habit' : String(h.name ?? 'Habit'),
      icon: String(h.icon ?? '⭐'),
      frequency: String(h.frequency ?? 'daily'),
      completedToday: completedHabitIds.has(String(h._id)),
      streak: Number(h.currentStreak ?? h.streak ?? 0),
      weeklyCompleted: weeklyLogsByHabit.get(String(h._id)) ?? 0,
      reminderEnabled: Boolean(h.reminderEnabled),
      preferredTime: typeof h.preferredTime === 'string' ? h.preferredTime : null,
    }))
    const habitsCompleted = habits.filter((h) => h.completedToday).length

    // Calendar Events (today + next 7 days)
    const rawEvents = this.store.listEntities(userId, 'calendarEvent')
    const expandedEvents: IslandSnapshot['events'] = []
    for (const ev of rawEvents) {
      const occs = expandDesktopEventOccurrences(ev, todayYmd, next7Ymd)
      for (const occ of occs) {
        expandedEvents.push({
          _id: String(ev._id),
          title: hideSensitivePreviews ? 'Protected event' : String(ev.title ?? 'Event'),
          date: String(occ.date),
          startTime: typeof ev.startTime === 'string' ? ev.startTime : null,
          endTime: typeof ev.endTime === 'string' ? ev.endTime : null,
          location: hideSensitivePreviews
            ? null
            : typeof ev.location === 'string' && ev.location
              ? ev.location
              : null,
          allDay: Boolean(ev.allDay),
          color: String(ev.color ?? '#3b82f6'),
          category: typeof ev.category === 'string' ? ev.category : undefined,
        })
      }
    }
    expandedEvents.sort((a, b) => {
      const dc = a.date.localeCompare(b.date)
      if (dc !== 0) return dc
      return (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99')
    })

    // Projects
    const rawProjects = this.store
      .listEntities(userId, 'project')
      .filter((p) => p.status === 'active' || p.status === 'on_hold')
    const projects = rawProjects.slice(0, 12).map((p) => {
      const pid = String(p._id)
      const projTasks = rawTasks.filter((t) => String(t.projectId ?? '') === pid)
      return {
        _id: pid,
        title: hideSensitivePreviews ? 'Protected project' : String(p.title ?? 'Project'),
        status: String(p.status ?? 'active'),
        dueDate: typeof p.dueDate === 'string' ? p.dueDate : null,
        color: String(p.color ?? '#3b82f6'),
        taskCount: projTasks.length,
        completedTaskCount: projTasks.filter((t) => Boolean(t.completed)).length,
      }
    })

    // Notes
    const rawNotes = this.store
      .listEntities(userId, 'note')
      .filter((n) => !n.archived && !n.deleted)
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
      })
    const notes = rawNotes.slice(0, 15).map((n) => ({
      _id: String(n._id),
      title: hideSensitivePreviews ? 'Protected note' : String(n.title ?? 'Untitled'),
      content: hideSensitivePreviews ? '' : String(n.content ?? '').slice(0, 400),
      noteType: (n.noteType === 'checklist' ? 'checklist' : 'plain') as 'plain' | 'checklist',
      checklist: hideSensitivePreviews || !Array.isArray(n.checklist)
        ? []
        : n.checklist.map((c: { id?: string; text?: string; checked?: boolean }) => ({
            id: String(c.id ?? ''),
            text: String(c.text ?? ''),
            checked: Boolean(c.checked),
          })),
      pinned: Boolean(n.pinned),
      updatedAt: String(n.updatedAt ?? ''),
    }))

    // Notifications
    const rawNotifs = this.store
      .listEntities(userId, 'notification')
      .filter((n) => !n.read)
      .slice(0, 15)
    const notifications = rawNotifs.map((n) => ({
      _id: String(n._id),
      title: hideSensitivePreviews ? 'LifeFlow Notification' : String(n.title ?? 'LifeFlow'),
      message: hideSensitivePreviews ? 'Preview hidden for privacy' : String(n.message ?? ''),
      type: String(n.type ?? 'general'),
      deepLink: typeof n.deepLink === 'string' ? n.deepLink : null,
      createdAt: String(n.createdAt ?? ''),
    }))

    const profileSettings = this.store.listEntities(userId, 'profileSettings')[0]
    const appPrefs =
      (profileSettings?.appearancePreferences as Record<string, unknown> | undefined) ??
      session.user.appearancePreferences
    const rawTheme = appPrefs?.theme
    const theme: 'light' | 'dark' | 'system' =
      rawTheme === 'dark' || rawTheme === 'system' || rawTheme === 'light' ? rawTheme : 'light'

    const studySessions = this.store.listEntities(userId, 'studySession')
    const todayStudyMinutes = studySessions
      .filter((s) => s.date === todayYmd)
      .reduce((sum, s) => sum + (Number(s.durationMinutes) || 0), 0)
    const weeklySessions = studySessions.filter((s) => String(s.date ?? '') >= weekAgoYmd && String(s.date ?? '') <= todayYmd)
    const weeklyStudyMinutes = weeklySessions.reduce((sum, s) => sum + (Number(s.durationMinutes) || 0), 0)
    const subjectTotals = new Map<string, number>()
    for (const s of weeklySessions) {
      const subName = String(s.subjectName ?? s.subject ?? 'General Study').trim() || 'General Study'
      subjectTotals.set(subName, (subjectTotals.get(subName) ?? 0) + (Number(s.durationMinutes) || 0))
    }
    const subjectBreakdown = Array.from(subjectTotals.entries())
      .map(([subjectName, minutes]) => ({ subjectName, minutes }))
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 4)
    const dailyGoalMinutes = Math.max(15, Number(profileSettings?.dailyStudyGoalMinutes ?? 120) || 120)

    return {
      authenticated: true,
      theme,
      user: {
        name: session.user.name,
        email: session.user.email,
        lifeFlowId: session.user.lifeFlowId,
        currency: session.user.currency || 'INR',
        timezone: tz,
      },
      todayYmd,
      sync: syncState,
      overview: {
        tasksRemaining: activeTasks.length,
        tasksCompleted: completedTasks.length,
        overdueTasks: overdueTasksCount,
        habitsCompleted,
        habitsTotal: habits.length,
        upcomingEventsCount: expandedEvents.filter((e) => e.date === todayYmd).length,
        unreadNotificationsCount: notifications.length,
      },
      tasks: visibleTasks,
      habits,
      events: expandedEvents.slice(0, 15),
      projects,
      notes,
      notifications,
      focus: {
        timer: this.studyTimer ? this.studyTimer.getPublicView() : null,
        dailyFocus: this.focusMonitor ? this.focusMonitor.getDailyState() : null,
        focusSettings: this.focusMonitor ? this.focusMonitor.getSettings() : null,
        todayStudyMinutes,
        weeklyStudyMinutes,
        dailyGoalMinutes,
        subjectBreakdown,
      },
    }
  }

  async getAcademicContext(): Promise<Record<string, unknown>> {
    const session = this.getSession()
    if (!session) return { ok: false, error: 'Sign in required.' }
    try {
      const [foundRes, assignRes, examRes, promptRes] = await Promise.all([
        this.authedFetch(session, '/api/academic/foundation'),
        this.authedFetch(session, '/api/academic/assignments'),
        this.authedFetch(session, '/api/academic/exams'),
        this.authedFetch(session, '/api/academic/attendance/prompts').catch(() => ({ json: {} as Record<string, unknown> })),
      ])
      return {
        ok: true,
        semesters: foundRes.json.semesters ?? [],
        subjects: foundRes.json.subjects ?? [],
        assignments: assignRes.json.items ?? [],
        exams: examRes.json.exams ?? [],
        todaysClasses: (promptRes.json as Record<string, unknown>).todaysClasses ?? [],
      }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to load academic data.',
      }
    }
  }

  async executeAcademicAction(action: Record<string, unknown>): Promise<IslandActionResult> {
    const session = this.getSession()
    if (!session) return { ok: false, message: 'Sign in required.' }

    try {
      const kind = String(action.type || '')
      if (kind === 'addSubject') {
        const { res, json } = await this.authedFetch(session, '/api/academic/foundation', {
          method: 'POST',
          body: JSON.stringify({
            entity: 'subject',
            data: {
              semesterId: action.semesterId,
              name: String(action.name || '').trim(),
              code: String(action.code || '').trim().toUpperCase(),
              credits: Number(action.credits) || 3,
            },
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to add subject.') }
        return { ok: true, message: `Subject "${action.name}" added.`, data: json.subject }
      }

      if (kind === 'addAssignment') {
        const { res, json } = await this.authedFetch(session, '/api/academic/assignments', {
          method: 'POST',
          body: JSON.stringify({
            semesterId: action.semesterId,
            subjectId: action.subjectId || undefined,
            title: String(action.title || '').trim(),
            dueDate: action.dueDate || undefined,
            kind: action.kind === 'project' ? 'project' : 'assignment',
            priority: action.priority || 'medium',
            syncToTasks: true,
            syncToCalendar: Boolean(action.dueDate),
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to add assignment.') }
        void this.syncWorker.syncNow(session.sid)
        return { ok: true, message: `Assignment "${action.title}" added.`, data: json.item }
      }

      if (kind === 'completeAssignment') {
        const { res, json } = await this.authedFetch(session, '/api/academic/assignments', {
          method: 'PATCH',
          body: JSON.stringify({
            id: action.id,
            data: { status: 'submitted', progressPercent: 100 },
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to update assignment.') }
        return { ok: true, message: 'Assignment marked submitted.' }
      }

      if (kind === 'addExam') {
        const { res, json } = await this.authedFetch(session, '/api/academic/exams', {
          method: 'POST',
          body: JSON.stringify({
            semesterId: action.semesterId,
            subjectId: action.subjectId || undefined,
            examName: String(action.examName || '').trim(),
            examType: action.examType || 'midterm',
            date: String(action.date || ''),
            maxMarks: Number(action.maxMarks) || 100,
            syncToCalendar: true,
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to add exam.') }
        void this.syncWorker.syncNow(session.sid)
        return { ok: true, message: `Exam "${action.examName}" scheduled.`, data: json.exam }
      }

      if (kind === 'updateExamMarks') {
        const { res, json } = await this.authedFetch(session, '/api/academic/exams', {
          method: 'PATCH',
          body: JSON.stringify({
            id: action.id,
            data: {
              marksObtained: Number(action.marksObtained),
              ...(action.maxMarks ? { maxMarks: Number(action.maxMarks) } : {}),
            },
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to update marks.') }
        return { ok: true, message: 'Exam marks updated.' }
      }

      if (kind === 'updateStudyGoal') {
        const { res, json } = await this.authedFetch(session, '/api/focus/desktop', {
          method: 'PATCH',
          body: JSON.stringify({
            dailyStudyGoalMinutes: Number(action.dailyStudyGoalMinutes),
          }),
        })
        if (!res.ok) return { ok: false, message: String(json.error ?? 'Failed to update study goal.') }
        return { ok: true, message: `Daily study goal set to ${action.dailyStudyGoalMinutes}m.` }
      }

      return { ok: false, message: 'Unsupported academic action.' }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Academic action failed.' }
    }
  }

  async runStudyAnalyst(payload: {
    question?: string
    period?: 'daily' | 'weekly' | 'monthly'
  }): Promise<Record<string, unknown>> {
    const session = this.getSession()
    if (!session) return { ok: false, error: 'Sign in required.' }
    try {
      const { res, json } = await this.authedFetch(session, '/api/academic/study/analyst', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        return { ok: false, error: String(json.error ?? `Study Analyst failed (${res.status})`) }
      }
      return { ok: true, ...json }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unable to reach Study Analyst.' }
    }
  }

  async updateFocusSettings(patch: Partial<FocusMonitorSettings>): Promise<FocusMonitorSettings | null> {
    if (!this.focusMonitor) return null
    const updated = this.focusMonitor.saveSettings(patch)
    const session = this.getSession()
    if (session) {
      void this.authedFetch(session, '/api/focus/desktop', {
        method: 'PATCH',
        body: JSON.stringify({
          desktopFocusEnabled: updated.desktopFocusEnabled,
          websiteTrackingEnabled: updated.websiteTrackingEnabled,
          studyTrackingPaused: updated.trackingPaused,
          excludedApps: updated.excludedApps,
        }),
      }).catch(() => {})
    }
    return updated
  }

  async clearFocusHistory(): Promise<{ ok: boolean; message: string }> {
    this.focusMonitor?.clearHistoryLocally()
    const session = this.getSession()
    if (session) {
      try {
        const { res } = await this.authedFetch(session, '/api/focus/desktop', { method: 'DELETE' })
        if (!res.ok) return { ok: false, message: 'Cleared locally, but server clear failed.' }
      } catch {
        return { ok: false, message: 'Cleared locally (offline).' }
      }
    }
    return { ok: true, message: 'Focus tracking history cleared.' }
  }

  async sendAiCommand(payload: IslandAiRequest): Promise<Record<string, unknown>> {
    const session = this.getSession()
    if (!session) {
      return {
        ok: false,
        error: 'Please sign in to LifeFlow first to use LifeFlow AI.',
      }
    }

    const q = (payload.question ?? '').trim()
    const focusMatch = q.match(
      /^start\s+(?:a\s+)?(\d{1,3})\s*(?:-|\s)?(?:min(?:ute)?s?|m)\s+focus(?:\s+session)?(?:\s+(?:on|for)\s+(.+))?$/i,
    )
    if (focusMatch && this.studyTimer) {
      const existing = this.studyTimer.getPublicView()
      if (existing && existing.status !== 'idle') {
        return {
          ok: true,
          mode: 'local_timer',
          answer: `A focus session for "${existing.subjectName}" is already ${existing.status}. Pause or finish it before starting another.`,
        }
      }
      const mins = Math.max(5, Math.min(240, parseInt(focusMatch[1], 10) || 25))
      const subjectName = focusMatch[2]?.trim() || 'Focus Session'
      const started = this.studyTimer.start({ subjectName, plannedMinutes: mins })
      return {
        ok: true,
        mode: 'local_timer',
        answer: `Started a ${mins}-minute focus session (${started.subjectName}).`,
        timer: started,
      }
    }

    try {
      const { res, json } = await this.authedFetch(session, '/api/ai-assistant', {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          period: payload.period ?? 'daily',
        }),
      })

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: typeof json.error === 'string' ? json.error : `AI request failed (${res.status})`,
        }
      }

      // Sync changes back into SQLite & notify listeners so main app & island stay fresh
      void this.syncWorker.syncNow(session.sid)

      return {
        ok: true,
        ...json,
      }
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Unable to reach LifeFlow AI (${err.message}).`
            : 'Unable to reach LifeFlow AI.',
      }
    }
  }

  async executeQuickAction(action: IslandQuickAction): Promise<IslandActionResult> {
    const session = this.getSession()
    if (!session) {
      return { ok: false, message: 'Please sign in to LifeFlow first.' }
    }

    const userId = session.userId
    const tz = session.user.timezone || 'Asia/Kolkata'
    const todayYmd = formatYmdInTz(new Date(), tz)

    try {
      switch (action.type) {
        case 'searchNotes': {
          const q = action.query.trim().toLowerCase()
          const matches = this.store
            .listEntities(userId, 'note')
            .filter(
              (n) =>
                !n.deleted &&
                (!q ||
                  String(n.title ?? '').toLowerCase().includes(q) ||
                  String(n.content ?? '').toLowerCase().includes(q)),
            )
            .slice(0, 20)
            .map((n) => ({
              _id: String(n._id),
              title: String(n.title ?? 'Untitled'),
              content: String(n.content ?? '').slice(0, 180),
              pinned: Boolean(n.pinned),
              updatedAt: String(n.updatedAt ?? ''),
            }))
          return { ok: true, message: `Found ${matches.length} notes.`, data: matches }
        }

        case 'markClassPresent': {
          const { res, json } = await this.authedFetch(session, '/api/academic/attendance/quick-mark', {
            method: 'POST',
            body: JSON.stringify({
              timetableEntryId: action.timetableEntryId,
              date: action.date || todayYmd,
              status: 'present',
            }),
          })
          if (!res.ok) {
            return {
              ok: false,
              message: typeof json.error === 'string' ? json.error : 'Unable to mark attendance.',
            }
          }
          return {
            ok: true,
            message: json.alreadyMarked ? 'Already marked Present.' : 'Marked Present (Student confirmed).',
            data: json.record,
          }
        }

        case 'createNote': {
          const title = action.title.trim()
          if (!title) return { ok: false, message: 'Note title is required.' }
          const body = {
            title,
            content: (action.content ?? '').trim() || ' ',
            ...(action.noteType ? { noteType: action.noteType } : {}),
            ...(action.checklist ? { checklist: action.checklist } : {}),
          }
          try {
            const { res, json } = await this.authedFetch(session, '/api/notes', {
              method: 'POST',
              body: JSON.stringify(body),
            })
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: `Note "${title}" created.`, data: json.note ?? json }
            }
            return { ok: false, message: String(json.error ?? 'Failed to create note.') }
          } catch {
            const localId = `local_${crypto.randomUUID()}`
            const nowIso = new Date().toISOString()
            const record = { _id: localId, userId, ...body, tags: [], pinned: false, archived: false, createdAt: nowIso, updatedAt: nowIso }
            this.store.queueLocalMutation({
              userId,
              entityType: 'note',
              entityId: localId,
              operation: 'create',
              recordData: record,
              outboxPayload: body,
            })
            return { ok: true, message: `Note "${title}" saved offline (will sync).`, data: record, offlineQueued: true }
          }
        }

        case 'updateNote': {
          const body: Record<string, unknown> = {}
          if (action.title !== undefined) body.title = action.title.trim()
          if (action.content !== undefined) body.content = action.content
          if (action.pinned !== undefined) body.pinned = action.pinned
          if (action.noteType !== undefined) body.noteType = action.noteType
          if (action.checklist !== undefined) body.checklist = action.checklist
          const { res, json } = await this.authedFetch(
            session,
            `/api/notes/${encodeURIComponent(action.id)}`,
            { method: 'PATCH', body: JSON.stringify(body) },
          )
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: 'Note saved.', data: json.note ?? json }
          }
          return { ok: false, message: String(json.error ?? 'Failed to save note.') }
        }

        case 'createTask': {
          const title = action.title.trim()
          if (!title) return { ok: false, message: 'Task title is required.' }
          const body = {
            title,
            dueDate: action.dueDate || todayYmd,
            priority: action.priority || 'medium',
          }
          try {
            const { res, json } = await this.authedFetch(session, '/api/tasks', {
              method: 'POST',
              body: JSON.stringify(body),
            })
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: `Task "${title}" created.`, data: json.task ?? json }
            }
            return { ok: false, message: String(json.error ?? 'Failed to create task.') }
          } catch {
            const localId = `local_${crypto.randomUUID()}`
            const nowIso = new Date().toISOString()
            const record = { _id: localId, userId, ...body, completed: false, createdAt: nowIso, updatedAt: nowIso }
            this.store.queueLocalMutation({
              userId,
              entityType: 'task',
              entityId: localId,
              operation: 'create',
              recordData: record,
              outboxPayload: body,
            })
            return { ok: true, message: `Task "${title}" saved offline (will sync).`, data: record, offlineQueued: true }
          }
        }

        case 'toggleTask': {
          try {
            const { res, json } = await this.authedFetch(
              session,
              `/api/tasks/${encodeURIComponent(action.id)}`,
              {
                method: 'PATCH',
                body: JSON.stringify({ completed: action.completed }),
              },
            )
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: action.completed ? 'Task completed!' : 'Task reopened.' }
            }
            return { ok: false, message: String(json.error ?? 'Failed to update task.') }
          } catch {
            this.store.queueLocalMutation({
              userId,
              entityType: 'task',
              entityId: action.id,
              operation: 'update',
              recordData: { _id: action.id, userId, completed: action.completed, completedAt: action.completed ? new Date().toISOString() : null },
              outboxPayload: { completed: action.completed },
            })
            return { ok: true, message: action.completed ? 'Task completed offline (will sync).' : 'Task reopened offline (will sync).', offlineQueued: true }
          }
        }

        case 'updateTask': {
          const body: Record<string, unknown> = {}
          if (action.title !== undefined) body.title = action.title.trim()
          if (action.dueDate !== undefined) body.dueDate = action.dueDate || null
          if (action.priority !== undefined) body.priority = action.priority
          const { res, json } = await this.authedFetch(
            session,
            `/api/tasks/${encodeURIComponent(action.id)}`,
            { method: 'PATCH', body: JSON.stringify(body) },
          )
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: 'Task updated.' }
          }
          return { ok: false, message: String(json.error ?? 'Failed to update task.') }
        }

        case 'deleteTask': {
          const { res, json } = await this.authedFetch(
            session,
            `/api/tasks/${encodeURIComponent(action.id)}`,
            { method: 'DELETE' },
          )
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: 'Task deleted.' }
          }
          return { ok: false, message: String(json.error ?? 'Failed to delete task.') }
        }

        case 'createHabit': {
          const name = action.name.trim()
          if (!name) return { ok: false, message: 'Habit name is required.' }
          const body = {
            name,
            frequency: action.frequency || 'daily',
            ...(action.preferredTime ? { preferredTime: action.preferredTime } : {}),
          }
          const { res, json } = await this.authedFetch(session, '/api/habits', {
            method: 'POST',
            body: JSON.stringify(body),
          })
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: `Habit "${name}" created.`, data: json.habit ?? json }
          }
          return { ok: false, message: String(json.error ?? 'Failed to create habit.') }
        }

        case 'updateHabit': {
          const body: Record<string, unknown> = {}
          if (action.name !== undefined) body.name = action.name.trim()
          if (action.frequency !== undefined) body.frequency = action.frequency
          if (action.preferredTime !== undefined) body.preferredTime = action.preferredTime || null
          const { res, json } = await this.authedFetch(
            session,
            `/api/habits/${encodeURIComponent(action.id)}`,
            { method: 'PATCH', body: JSON.stringify(body) },
          )
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: 'Habit updated.' }
          }
          return { ok: false, message: String(json.error ?? 'Failed to update habit.') }
        }

        case 'completeHabit': {
          const payload = {
            habitId: action.habitId,
            completed: true,
            status: 'completed',
            date: action.date || todayYmd,
            timezone: tz,
          }
          try {
            const { res, json } = await this.authedFetch(session, '/api/habits/log', {
              method: 'POST',
              body: JSON.stringify(payload),
            })
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: 'Habit marked complete!' }
            }
            return { ok: false, message: String(json.error ?? 'Failed to log habit.') }
          } catch {
            const logId = `local_hlog_${action.habitId}_${payload.date}`
            this.store.queueLocalMutation({
              userId,
              entityType: 'habitLog',
              entityId: logId,
              operation: 'create',
              recordData: { _id: logId, userId, ...payload },
              outboxPayload: payload,
            })
            return { ok: true, message: 'Habit logged offline (will sync).', offlineQueued: true }
          }
        }

        case 'undoHabit': {
          const payload = {
            habitId: action.habitId,
            completed: false,
            date: action.date || todayYmd,
            timezone: tz,
          }
          try {
            const { res, json } = await this.authedFetch(session, '/api/habits/log', {
              method: 'POST',
              body: JSON.stringify(payload),
            })
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: 'Habit completion undone.' }
            }
            return { ok: false, message: String(json.error ?? 'Failed to undo habit.') }
          } catch {
            const logId = `local_hlog_${action.habitId}_${payload.date}`
            this.store.queueLocalMutation({
              userId,
              entityType: 'habitLog',
              entityId: logId,
              operation: 'update',
              recordData: { _id: logId, userId, ...payload },
              outboxPayload: payload,
            })
            return { ok: true, message: 'Habit undo saved offline (will sync).', offlineQueued: true }
          }
        }

        case 'addExpense': {
          if (!Number.isFinite(action.amount) || action.amount <= 0) {
            return { ok: false, message: 'Enter a valid positive amount.' }
          }
          const body = {
            amount: action.amount,
            entryType: 'expense',
            category: action.category.trim() || 'Other',
            description: action.description?.trim() || undefined,
            date: action.date || todayYmd,
          }
          try {
            const { res, json } = await this.authedFetch(session, '/api/expenses', {
              method: 'POST',
              body: JSON.stringify(body),
            })
            if (res.ok) {
              void this.syncWorker.syncNow(session.sid)
              return { ok: true, message: `Expense of ₹${body.amount} (${body.category}) saved.`, data: json.expense ?? json }
            }
            return { ok: false, message: String(json.error ?? 'Failed to save expense.') }
          } catch {
            const localId = `local_${crypto.randomUUID()}`
            const nowIso = new Date().toISOString()
            const record = { _id: localId, userId, ...body, createdAt: nowIso, updatedAt: nowIso }
            this.store.queueLocalMutation({
              userId,
              entityType: 'expense',
              entityId: localId,
              operation: 'create',
              recordData: record,
              outboxPayload: body,
            })
            return { ok: true, message: `Expense saved offline (will sync).`, data: record, offlineQueued: true }
          }
        }

        case 'createEvent': {
          const title = action.title.trim()
          if (!title) return { ok: false, message: 'Event title is required.' }
          const body = {
            title,
            date: action.date || todayYmd,
            startTime: action.startTime || undefined,
            endTime: action.endTime || undefined,
            allDay: !action.startTime,
            timezone: tz,
          }
          const { res, json } = await this.authedFetch(session, '/api/calendar/events', {
            method: 'POST',
            body: JSON.stringify(body),
          })
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: `Event "${title}" scheduled.`, data: json.event ?? json }
          }
          return { ok: false, message: String(json.error ?? 'Failed to schedule event.') }
        }

        case 'createProject': {
          const title = action.title.trim()
          if (!title) return { ok: false, message: 'Project title is required.' }
          const body = {
            title,
            description: action.description?.trim() || undefined,
            dueDate: action.dueDate || undefined,
            status: 'active',
          }
          const { res, json } = await this.authedFetch(session, '/api/projects', {
            method: 'POST',
            body: JSON.stringify(body),
          })
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: `Project "${title}" created.`, data: json.project ?? json }
          }
          return { ok: false, message: String(json.error ?? 'Failed to create project.') }
        }

        case 'markNotificationRead': {
          const { res, json } = await this.authedFetch(session, '/api/notifications', {
            method: 'PATCH',
            body: JSON.stringify({ notificationId: action.id, read: true }),
          })
          if (res.ok) {
            void this.syncWorker.syncNow(session.sid)
            return { ok: true, message: 'Notification marked read.' }
          }
          return { ok: false, message: String(json.error ?? 'Failed to update notification.') }
        }
      }
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Action failed.',
      }
    }
  }
}
