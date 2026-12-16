import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { formatYmdInTz } from './calendarEngine'
import type { DesktopSqliteStore } from './sqliteStore'
import type { DesktopSyncWorker } from './syncWorker'

export interface StudyTimerState {
  status: 'idle' | 'running' | 'paused'
  subjectId: string | null
  subjectName: string
  courseName: string
  topic: string
  plannedMinutes: number
  mode: 'focus' | 'manual' | 'revision'
  startedAtIso: string | null
  accumulatedMs: number
  lastResumedAtMs: number | null
  notes: string
}

export interface StudyTimerPublicView {
  status: 'idle' | 'running' | 'paused'
  subjectId: string | null
  subjectName: string
  courseName: string
  topic: string
  plannedMinutes: number
  mode: 'focus' | 'manual' | 'revision'
  elapsedSeconds: number
  remainingSeconds: number
  progressPercent: number
  notes: string
}

export class StudyTimerManager {
  private readonly filePath: string
  private readonly store: DesktopSqliteStore
  private readonly syncWorker: DesktopSyncWorker
  private readonly getRemoteOrigin: () => string
  private readonly onTickOrChange?: () => void
  private readonly onSessionCompleted?: () => void

  private state: StudyTimerState
  private ticker: ReturnType<typeof setInterval> | null = null

  constructor(params: {
    userDataDir: string
    store: DesktopSqliteStore
    syncWorker: DesktopSyncWorker
    getRemoteOrigin: () => string
    onTickOrChange?: () => void
    onSessionCompleted?: () => void
  }) {
    this.filePath = path.join(params.userDataDir, 'desktop-study-timer.json')
    this.store = params.store
    this.syncWorker = params.syncWorker
    this.getRemoteOrigin = params.getRemoteOrigin
    this.onTickOrChange = params.onTickOrChange
    this.onSessionCompleted = params.onSessionCompleted
    this.state = this.load()
    if (this.state.status === 'running') {
      this.ensureTicker()
    }
  }

  private defaultState(): StudyTimerState {
    return {
      status: 'idle',
      subjectId: null,
      subjectName: 'General Study',
      courseName: '',
      topic: '',
      plannedMinutes: 25,
      mode: 'focus',
      startedAtIso: null,
      accumulatedMs: 0,
      lastResumedAtMs: null,
      notes: '',
    }
  }

  private load(): StudyTimerState {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<StudyTimerState>
        if (parsed && (parsed.status === 'running' || parsed.status === 'paused')) {
          return {
            ...this.defaultState(),
            ...parsed,
            accumulatedMs: Math.max(0, Number(parsed.accumulatedMs) || 0),
            plannedMinutes: Math.max(5, Math.min(480, Number(parsed.plannedMinutes) || 25)),
          }
        }
      }
    } catch {
      // ignore
    }
    return this.defaultState()
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8')
    } catch {
      // ignore
    }
  }

  private ensureTicker(): void {
    if (this.ticker) return
    this.ticker = setInterval(() => {
      this.onTickOrChange?.()
    }, 1000)
    if (typeof this.ticker.unref === 'function') this.ticker.unref()
  }

  private stopTicker(): void {
    if (this.ticker) {
      clearInterval(this.ticker)
      this.ticker = null
    }
  }

  getElapsedMs(nowMs = Date.now()): number {
    if (this.state.status === 'idle') return 0
    if (this.state.status === 'paused' || this.state.lastResumedAtMs === null) {
      return this.state.accumulatedMs
    }
    return this.state.accumulatedMs + Math.max(0, nowMs - this.state.lastResumedAtMs)
  }

  getPublicView(): StudyTimerPublicView {
    const elapsedSeconds = Math.floor(this.getElapsedMs() / 1000)
    const targetSeconds = Math.max(60, this.state.plannedMinutes * 60)
    const remainingSeconds = Math.max(0, targetSeconds - elapsedSeconds)
    const progressPercent = Math.min(100, Math.round((elapsedSeconds / targetSeconds) * 100))

    return {
      status: this.state.status,
      subjectId: this.state.subjectId,
      subjectName: this.state.subjectName,
      courseName: this.state.courseName,
      topic: this.state.topic,
      plannedMinutes: this.state.plannedMinutes,
      mode: this.state.mode,
      elapsedSeconds,
      remainingSeconds,
      progressPercent,
      notes: this.state.notes,
    }
  }

  start(params: {
    subjectId?: string | null
    subjectName?: string
    courseName?: string
    topic?: string
    plannedMinutes?: number
    mode?: 'focus' | 'manual' | 'revision'
  }): StudyTimerPublicView {
    const nowMs = Date.now()
    this.state = {
      status: 'running',
      subjectId: params.subjectId || null,
      subjectName: (params.subjectName || 'General Study').trim(),
      courseName: (params.courseName || '').trim(),
      topic: (params.topic || '').trim(),
      plannedMinutes: Math.max(5, Math.min(480, Number(params.plannedMinutes) || 25)),
      mode: params.mode || 'focus',
      startedAtIso: new Date(nowMs).toISOString(),
      accumulatedMs: 0,
      lastResumedAtMs: nowMs,
      notes: '',
    }
    this.save()
    this.ensureTicker()
    this.onTickOrChange?.()
    return this.getPublicView()
  }

  pause(): StudyTimerPublicView {
    if (this.state.status !== 'running') return this.getPublicView()
    this.state.accumulatedMs = this.getElapsedMs()
    this.state.lastResumedAtMs = null
    this.state.status = 'paused'
    this.stopTicker()
    this.save()
    this.onTickOrChange?.()
    return this.getPublicView()
  }

  resume(): StudyTimerPublicView {
    if (this.state.status !== 'paused') return this.getPublicView()
    this.state.lastResumedAtMs = Date.now()
    this.state.status = 'running'
    this.save()
    this.ensureTicker()
    this.onTickOrChange?.()
    return this.getPublicView()
  }

  updateNotes(notes: string): StudyTimerPublicView {
    this.state.notes = String(notes ?? '').slice(0, 500)
    this.save()
    return this.getPublicView()
  }

  discard(): StudyTimerPublicView {
    this.stopTicker()
    this.state = this.defaultState()
    this.save()
    this.onTickOrChange?.()
    return this.getPublicView()
  }

  async finish(notesOverride?: string): Promise<{ ok: boolean; message: string; durationMinutes?: number }> {
    if (this.state.status === 'idle') {
      return { ok: false, message: 'No active study session.' }
    }

    const elapsedMs = this.getElapsedMs()
    const durationMinutes = Math.max(1, Math.round(elapsedMs / 60_000))
    const finalNotes = (notesOverride !== undefined ? notesOverride : this.state.notes).trim()
    const snapshotState = { ...this.state }

    const session = !this.store.isClosed() ? this.store.getActiveSession() : null
    if (!session) {
      return { ok: false, message: 'Sign in to LifeFlow to save study sessions.' }
    }

    const tz = session.user.timezone || 'Asia/Kolkata'
    const todayYmd = formatYmdInTz(new Date(), tz)
    const startDt = snapshotState.startedAtIso ? new Date(snapshotState.startedAtIso) : new Date()
    const startTime = `${String(startDt.getHours()).padStart(2, '0')}:${String(startDt.getMinutes()).padStart(2, '0')}`

    const payload = {
      subjectId: snapshotState.subjectId || null,
      subjectName: snapshotState.subjectName || 'General Study',
      topic: snapshotState.topic || (snapshotState.courseName ? snapshotState.courseName : undefined),
      date: todayYmd,
      startTime,
      durationMinutes,
      plannedMinutes: snapshotState.plannedMinutes,
      breakMinutes: 0,
      completed: true,
      mode: snapshotState.mode,
      notes: finalNotes || undefined,
    }

    this.stopTicker()
    this.state = this.defaultState()
    this.save()

    try {
      const origin = this.getRemoteOrigin()
      const res = await fetch(`${origin}/api/academic/study`, {
        method: 'POST',
        headers: {
          Cookie: session.remoteCookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        return {
          ok: false,
          message: json.error || `Failed to save study session (${res.status})`,
        }
      }
      this.onSessionCompleted?.()
      void this.syncWorker.syncNow(session.sid)
      this.onTickOrChange?.()
      return {
        ok: true,
        message: `Saved ${durationMinutes}m study session (${payload.subjectName}).`,
        durationMinutes,
      }
    } catch {
      const localId = `local_${crypto.randomUUID()}`
      const nowIso = new Date().toISOString()
      this.store.queueLocalMutation({
        userId: session.userId,
        entityType: 'studySession',
        entityId: localId,
        operation: 'create',
        recordData: { _id: localId, userId: session.userId, ...payload, createdAt: nowIso, updatedAt: nowIso },
        outboxPayload: payload,
      })
      this.onSessionCompleted?.()
      this.onTickOrChange?.()
      return {
        ok: true,
        message: `Saved ${durationMinutes}m study session offline (will sync).`,
        durationMinutes,
      }
    }
  }

  destroy(): void {
    this.stopTicker()
    this.save()
  }
}
