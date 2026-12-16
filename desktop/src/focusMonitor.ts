import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { formatYmdInTz } from './calendarEngine'
import type { DesktopSqliteStore } from './sqliteStore'

export type FocusCategory = 'study' | 'productive' | 'distracted' | 'neutral'

export interface FocusMonitorSettings {
  desktopFocusEnabled: boolean
  websiteTrackingEnabled: boolean
  trackingPaused: boolean
  excludedApps: string[]
  idleThresholdSeconds: number
  appCategories: Record<string, FocusCategory>
}

export interface DailyFocusState {
  date: string
  totalActiveSeconds: number
  productiveSeconds: number
  studySeconds: number
  websiteStudySeconds: number
  distractedSeconds: number
  idleSeconds: number
  completedFocusSessions: number
  totalInterruptions: number
  appBreakdown: Record<string, { category: FocusCategory; seconds: number }>
  lastSampleApp: string | null
  lastSampleCategory: FocusCategory | null
  isIdle: boolean
}

const STUDY_APPS = new Set([
  'code',
  'devenv',
  'pycharm64',
  'idea64',
  'clion64',
  'webstorm64',
  'obsidian',
  'onenote',
  'anki',
  'acrord32',
  'acrobat',
  'winword',
  'powerpnt',
  'excel',
  'notion',
  'zotero',
  'mendeley',
])

const PRODUCTIVE_APPS = new Set([
  'windowsterminal',
  'wt',
  'powershell',
  'pwsh',
  'cmd',
  'figma',
  'postman',
  'docker desktop',
  'sublime_text',
  'notepad++',
])

const DISTRACTED_APPS = new Set([
  'steam',
  'steamwebhelper',
  'epicgameslauncher',
  'discord',
  'spotify',
  'vlc',
  'netflix',
  'twitch',
])

export function classifyProcessName(
  rawName: string,
  excludedApps: string[],
  customCategories: Record<string, FocusCategory> = {},
): { appName: string; category: FocusCategory; excluded: boolean } {
  const clean = rawName.trim().replace(/\.exe$/i, '')
  const lower = clean.toLowerCase()
  if (!clean) return { appName: 'Unknown', category: 'neutral', excluded: false }

  const excludedSet = new Set(excludedApps.map((a) => a.trim().toLowerCase().replace(/\.exe$/i, '')))
  if (excludedSet.has(lower)) {
    return { appName: clean, category: 'neutral', excluded: true }
  }

  const custom = customCategories[lower] ?? customCategories[clean]
  if (custom === 'study' || custom === 'productive' || custom === 'distracted' || custom === 'neutral') {
    return { appName: clean, category: custom, excluded: false }
  }

  if (STUDY_APPS.has(lower)) return { appName: clean, category: 'study', excluded: false }
  if (PRODUCTIVE_APPS.has(lower)) return { appName: clean, category: 'productive', excluded: false }
  if (DISTRACTED_APPS.has(lower)) return { appName: clean, category: 'distracted', excluded: false }
  return { appName: clean, category: 'neutral', excluded: false }
}

const PS_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class LfWinFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  public static uint GetIdleMs() {
    LASTINPUTINFO lii = new LASTINPUTINFO();
    lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref lii)) return 0;
    return (uint)Environment.TickCount - lii.dwTime;
  }
}
"@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq "QUIT") { break }
  try {
    $hwnd = [LfWinFocus]::GetForegroundWindow()
    $pidOut = 0
    [void][LfWinFocus]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
    $pname = ""
    if ($pidOut -gt 0) {
      $p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
      if ($p) { $pname = $p.ProcessName }
    }
    $idle = [LfWinFocus]::GetIdleMs()
    [Console]::Out.WriteLine("$pname|$idle")
  } catch {
    [Console]::Out.WriteLine("|0")
  }
}
`.trim()

export class DesktopFocusMonitor {
  private readonly userDataDir: string
  private readonly store: DesktopSqliteStore
  private readonly getRemoteOrigin: () => string
  private readonly isMainWindowActive: () => boolean
  private readonly onStateChange?: () => void

  private settings: FocusMonitorSettings
  private daily: DailyFocusState
  private sampleTimer: ReturnType<typeof setInterval> | null = null
  private syncTimer: ReturnType<typeof setInterval> | null = null
  private psProc: ChildProcess | null = null
  private pendingResolve: ((res: { appName: string; idleMs: number } | null) => void) | null = null
  private stopped = false
  private screenLockedOrSuspended = false
  private adminDisabled = false
  private lastTickAtMs = Date.now()

  constructor(params: {
    userDataDir: string
    store: DesktopSqliteStore
    getRemoteOrigin: () => string
    isMainWindowActive: () => boolean
    onStateChange?: () => void
  }) {
    this.userDataDir = params.userDataDir
    this.store = params.store
    this.getRemoteOrigin = params.getRemoteOrigin
    this.isMainWindowActive = params.isMainWindowActive
    this.onStateChange = params.onStateChange
    this.settings = this.loadSettings()
    this.daily = this.loadOrInitDaily()
  }

  private getSettingsPath(): string {
    return path.join(this.userDataDir, 'desktop-focus-settings.json')
  }

  private loadSettings(): FocusMonitorSettings {
    try {
      const p = this.getSettingsPath()
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<FocusMonitorSettings>
        return {
          desktopFocusEnabled: Boolean(parsed.desktopFocusEnabled),
          websiteTrackingEnabled: Boolean(parsed.websiteTrackingEnabled),
          trackingPaused: Boolean(parsed.trackingPaused),
          excludedApps: Array.isArray(parsed.excludedApps)
            ? parsed.excludedApps.map((s) => String(s).trim()).filter(Boolean)
            : [],
          idleThresholdSeconds: Math.max(30, Math.min(1800, Number(parsed.idleThresholdSeconds) || 120)),
          appCategories:
            parsed.appCategories && typeof parsed.appCategories === 'object'
              ? (parsed.appCategories as Record<string, FocusCategory>)
              : {},
        }
      }
    } catch {
      // ignore
    }
    return {
      desktopFocusEnabled: false,
      websiteTrackingEnabled: false,
      trackingPaused: false,
      excludedApps: [],
      idleThresholdSeconds: 120,
      appCategories: {},
    }
  }

  saveSettings(patch: Partial<FocusMonitorSettings>): FocusMonitorSettings {
    this.settings = {
      desktopFocusEnabled:
        patch.desktopFocusEnabled !== undefined
          ? Boolean(patch.desktopFocusEnabled)
          : this.settings.desktopFocusEnabled,
      websiteTrackingEnabled:
        patch.websiteTrackingEnabled !== undefined
          ? Boolean(patch.websiteTrackingEnabled)
          : this.settings.websiteTrackingEnabled,
      trackingPaused:
        patch.trackingPaused !== undefined
          ? Boolean(patch.trackingPaused)
          : this.settings.trackingPaused,
      excludedApps:
        patch.excludedApps !== undefined
          ? patch.excludedApps.map((s) => String(s).trim()).filter(Boolean)
          : this.settings.excludedApps,
      idleThresholdSeconds:
        patch.idleThresholdSeconds !== undefined
          ? Math.max(30, Math.min(1800, Number(patch.idleThresholdSeconds) || 120))
          : this.settings.idleThresholdSeconds,
      appCategories:
        patch.appCategories !== undefined && patch.appCategories && typeof patch.appCategories === 'object'
          ? { ...patch.appCategories }
          : this.settings.appCategories,
    }
    fs.mkdirSync(this.userDataDir, { recursive: true })
    fs.writeFileSync(this.getSettingsPath(), JSON.stringify(this.settings, null, 2), 'utf8')
    this.onStateChange?.()
    return this.settings
  }

  getSettings(): FocusMonitorSettings {
    return {
      ...this.settings,
      excludedApps: [...this.settings.excludedApps],
      appCategories: { ...this.settings.appCategories },
    }
  }

  setScreenLockedOrSuspended(locked: boolean): void {
    this.screenLockedOrSuspended = Boolean(locked)
    if (!locked) {
      // Reset tick clock on unlock/resume so sleep duration is never counted
      this.lastTickAtMs = Date.now()
    } else {
      this.daily.lastSampleApp = null
      this.daily.lastSampleCategory = null
      this.persistDailyLocally()
    }
  }

  setAdminDisabled(disabled: boolean): void {
    const next = Boolean(disabled)
    if (this.adminDisabled === next) return
    this.adminDisabled = next
    if (next) {
      this.daily.lastSampleApp = null
      this.daily.lastSampleCategory = null
      this.daily.isIdle = false
      if (this.psProc) {
        try {
          this.psProc.stdin?.write('QUIT\n')
          this.psProc.kill()
        } catch {
          // ignore
        }
        this.psProc = null
      }
      this.persistDailyLocally()
    } else {
      this.lastTickAtMs = Date.now()
    }
    this.onStateChange?.()
  }

  isAdminDisabled(): boolean {
    return this.adminDisabled
  }

  private getTodayYmd(): string {
    const active = !this.store.isClosed() ? this.store.getActiveSession() : null
    const tz = active?.user.timezone || 'Asia/Kolkata'
    return formatYmdInTz(new Date(), tz)
  }

  private loadOrInitDaily(): DailyFocusState {
    const today = this.getTodayYmd()
    const active = !this.store.isClosed() ? this.store.getActiveSession() : null
    if (active) {
      const cached = this.store.getCache(active.userId, `desktop_focus:${today}`) as Partial<DailyFocusState> | null
      if (cached && cached.date === today) {
        return {
          date: today,
          totalActiveSeconds: Number(cached.totalActiveSeconds ?? 0),
          productiveSeconds: Number(cached.productiveSeconds ?? 0),
          studySeconds: Number(cached.studySeconds ?? 0),
          websiteStudySeconds: Number(cached.websiteStudySeconds ?? 0),
          distractedSeconds: Number(cached.distractedSeconds ?? 0),
          idleSeconds: Number(cached.idleSeconds ?? 0),
          completedFocusSessions: Number(cached.completedFocusSessions ?? 0),
          totalInterruptions: Number(cached.totalInterruptions ?? 0),
          appBreakdown: cached.appBreakdown ?? {},
          lastSampleApp: null,
          lastSampleCategory: null,
          isIdle: false,
        }
      }
    }
    return {
      date: today,
      totalActiveSeconds: 0,
      productiveSeconds: 0,
      studySeconds: 0,
      websiteStudySeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      completedFocusSessions: 0,
      totalInterruptions: 0,
      appBreakdown: {},
      lastSampleApp: null,
      lastSampleCategory: null,
      isIdle: false,
    }
  }

  private persistDailyLocally(): void {
    if (this.store.isClosed()) return
    const active = this.store.getActiveSession()
    if (!active) return
    this.store.setCache(active.userId, `desktop_focus:${this.daily.date}`, this.daily)
  }

  getDailyState(): DailyFocusState {
    const today = this.getTodayYmd()
    if (this.daily.date !== today) {
      this.daily = this.loadOrInitDaily()
    }
    return { ...this.daily }
  }

  recordCompletedSession(): void {
    const today = this.getTodayYmd()
    if (this.daily.date !== today) this.daily = this.loadOrInitDaily()
    this.daily.completedFocusSessions += 1
    this.persistDailyLocally()
    void this.syncToServer()
  }

  clearHistoryLocally(): void {
    const today = this.getTodayYmd()
    this.daily = {
      date: today,
      totalActiveSeconds: 0,
      productiveSeconds: 0,
      studySeconds: 0,
      websiteStudySeconds: 0,
      distractedSeconds: 0,
      idleSeconds: 0,
      completedFocusSessions: 0,
      totalInterruptions: 0,
      appBreakdown: {},
      lastSampleApp: null,
      lastSampleCategory: null,
      isIdle: false,
    }
    this.persistDailyLocally()
    this.onStateChange?.()
  }

  start(): void {
    if (this.sampleTimer) return
    this.sampleTimer = setInterval(() => {
      void this.tickSample(10)
    }, 10_000)
    if (typeof this.sampleTimer.unref === 'function') this.sampleTimer.unref()

    this.syncTimer = setInterval(() => {
      void this.syncToServer()
    }, 60_000)
    if (typeof this.syncTimer.unref === 'function') this.syncTimer.unref()
  }

  stop(): void {
    this.stopped = true
    if (this.sampleTimer) {
      clearInterval(this.sampleTimer)
      this.sampleTimer = null
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer)
      this.syncTimer = null
    }
    if (this.psProc) {
      try {
        this.psProc.stdin?.write('QUIT\n')
        this.psProc.kill()
      } catch {
        // ignore
      }
      this.psProc = null
    }
    this.persistDailyLocally()
  }

  private ensurePsHelper(): ChildProcess | null {
    if (this.stopped || process.platform !== 'win32') return null
    if (this.psProc && !this.psProc.killed) return this.psProc

    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true },
    )
    let buf = ''
    proc.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8')
      const idx = buf.indexOf('\n')
      if (idx !== -1) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        const [appName, idleStr] = line.split('|')
        const resolve = this.pendingResolve
        this.pendingResolve = null
        if (resolve) {
          resolve({ appName: appName || '', idleMs: Number(idleStr) || 0 })
        }
      }
    })
    proc.on('exit', () => {
      if (this.psProc === proc) this.psProc = null
      if (this.pendingResolve) {
        const r = this.pendingResolve
        this.pendingResolve = null
        r(null)
      }
    })
    this.psProc = proc
    return proc
  }

  private async sampleForegroundWindows(): Promise<{ appName: string; idleMs: number } | null> {
    const proc = this.ensurePsHelper()
    if (!proc) return null
    return await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        if (this.pendingResolve === resolve) this.pendingResolve = null
        resolve(null)
      }, 2500)
      this.pendingResolve = (res) => {
        clearTimeout(timeout)
        resolve(res)
      }
      try {
        proc.stdin?.write('SAMPLE\n')
      } catch {
        clearTimeout(timeout)
        this.pendingResolve = null
        resolve(null)
      }
    })
  }

  async tickSample(overrideElapsedSec?: number): Promise<void> {
    const nowMs = Date.now()
    const rawDeltaSec = Math.round((nowMs - this.lastTickAtMs) / 1000)
    this.lastTickAtMs = nowMs
    // Cap elapsed delta at 30s so sleep/hibernate jumps are never counted as active or idle
    const intervalSec =
      overrideElapsedSec !== undefined
        ? Math.max(1, Math.min(30, overrideElapsedSec))
        : Math.max(1, Math.min(30, rawDeltaSec || 10))

    if (this.stopped || this.adminDisabled || this.screenLockedOrSuspended) return
    if (this.settings.trackingPaused) return
    if (!this.settings.desktopFocusEnabled && !this.settings.websiteTrackingEnabled) return

    const today = this.getTodayYmd()
    if (this.daily.date !== today) {
      await this.syncToServer()
      this.daily = this.loadOrInitDaily()
    }

    // Track LifeFlow website study time independently when enabled
    if (this.settings.websiteTrackingEnabled && this.isMainWindowActive()) {
      this.daily.websiteStudySeconds += intervalSec
    }

    if (!this.settings.desktopFocusEnabled) {
      this.persistDailyLocally()
      return
    }

    const sample = await this.sampleForegroundWindows()
    if (!sample) return

    const isIdle = sample.idleMs >= this.settings.idleThresholdSeconds * 1000
    this.daily.isIdle = isIdle

    if (isIdle) {
      this.daily.idleSeconds += intervalSec
      this.daily.lastSampleApp = null
      this.daily.lastSampleCategory = null
      this.persistDailyLocally()
      return
    }

    const classified = classifyProcessName(
      sample.appName,
      this.settings.excludedApps,
      this.settings.appCategories,
    )
    if (classified.excluded) {
      this.daily.lastSampleApp = null
      this.daily.lastSampleCategory = null
      return
    }

    this.daily.totalActiveSeconds += intervalSec
    this.daily.lastSampleApp = classified.appName
    this.daily.lastSampleCategory = classified.category

    if (classified.category === 'study') this.daily.studySeconds += intervalSec
    else if (classified.category === 'productive') this.daily.productiveSeconds += intervalSec
    else if (classified.category === 'distracted') this.daily.distractedSeconds += intervalSec

    const prev = this.daily.appBreakdown[classified.appName] ?? {
      category: classified.category,
      seconds: 0,
    }
    prev.seconds += intervalSec
    this.daily.appBreakdown[classified.appName] = prev

    this.persistDailyLocally()
  }

  async syncToServer(): Promise<void> {
    if (this.store.isClosed() || this.adminDisabled) return
    const active = this.store.getActiveSession()
    if (!active?.remoteCookieHeader) return
    if (!this.settings.desktopFocusEnabled && !this.settings.websiteTrackingEnabled) return

    const origin = this.getRemoteOrigin()
    if (!origin) return

    const breakdown = Object.entries(this.daily.appBreakdown)
      .map(([appName, info]) => ({
        appName,
        category: info.category,
        seconds: info.seconds,
      }))
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 40)

    try {
      await fetch(`${origin}/api/focus/desktop`, {
        method: 'POST',
        headers: {
          Cookie: active.remoteCookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          date: this.daily.date,
          totalActiveSeconds: this.daily.totalActiveSeconds,
          productiveSeconds: this.daily.productiveSeconds,
          studySeconds: this.daily.studySeconds,
          websiteStudySeconds: this.daily.websiteStudySeconds,
          distractedSeconds: this.daily.distractedSeconds,
          idleSeconds: this.daily.idleSeconds,
          completedFocusSessions: this.daily.completedFocusSessions,
          totalInterruptions: this.daily.totalInterruptions,
          websiteTrackingEnabled: this.settings.websiteTrackingEnabled,
          appBreakdown: breakdown,
        }),
      })
    } catch {
      // Offline — cached locally in SQLite and retried on next sync
    }
  }
}
