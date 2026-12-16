import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { getDesktopDeviceId } from './notificationPolicy'
import type { DesktopSqliteStore } from './sqliteStore'

export interface SystemHealthSnapshot {
  cpuPercent: number
  ramUsedMb: number
  ramTotalMb: number
  ramPercent: number
  diskFreeGb: number | null
  diskTotalGb: number | null
  batteryPercent: number | null
  batteryCharging: boolean | null
  networkOnline: boolean
  sampledAt: string
}

export interface AgentRemoteCommand {
  commandId: string
  commandType: string
  params: Record<string, unknown>
  expiresAt: string
}

export interface DesktopAgentCallbacks {
  getOrigin: () => string
  getAgentVersion: () => string
  getIslandState: () => Record<string, unknown>
  getMonitoringState: () => Record<string, unknown>
  getLastSyncAt: () => string | null
  isSystemHealthEnabled: () => boolean
  onGlobalEnabledChange?: (enabled: boolean) => void
  executeCommand: (cmd: AgentRemoteCommand) => Promise<Record<string, unknown> | void>
}

export class DesktopAgentClient {
  private readonly store: DesktopSqliteStore
  private readonly callbacks: DesktopAgentCallbacks
  private timer: ReturnType<typeof setTimeout> | null = null
  private healthTimer: ReturnType<typeof setInterval> | null = null
  private stopped = false
  private revoked = false
  private globalEnabled = true
  private lastCpuTimes = os.cpus().map((c) => ({ ...c.times }))
  private cachedHealth: SystemHealthSnapshot | null = null
  private backoffMs = 5_000

  constructor(params: {
    store: DesktopSqliteStore
    callbacks: DesktopAgentCallbacks
  }) {
    this.store = params.store
    this.callbacks = params.callbacks
  }

  start(): void {
    this.stopped = false
    this.scheduleNextHeartbeat(1_500)
    if (!this.healthTimer) {
      this.healthTimer = setInterval(() => {
        if (this.globalEnabled && this.callbacks.isSystemHealthEnabled()) {
          void this.sampleSystemHealth()
        } else {
          this.cachedHealth = null
        }
      }, 30_000)
      if (typeof this.healthTimer.unref === 'function') this.healthTimer.unref()
    }
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.healthTimer) {
      clearInterval(this.healthTimer)
      this.healthTimer = null
    }
  }

  private scheduleNextHeartbeat(delayMs: number): void {
    if (this.stopped || this.revoked) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      void this.runHeartbeatCycle()
    }, delayMs)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  private sampleCpuPercent(): number {
    const current = os.cpus()
    let idleDelta = 0
    let totalDelta = 0
    for (let i = 0; i < current.length; i++) {
      const prev = this.lastCpuTimes[i] ?? current[i].times
      const cur = current[i].times
      const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq
      const curTotal = cur.user + cur.nice + cur.sys + cur.idle + cur.irq
      idleDelta += Math.max(0, cur.idle - prev.idle)
      totalDelta += Math.max(0, curTotal - prevTotal)
    }
    this.lastCpuTimes = current.map((c) => ({ ...c.times }))
    if (totalDelta <= 0) return 0
    return Math.min(100, Math.max(0, Math.round(((totalDelta - idleDelta) / totalDelta) * 100)))
  }

  private async sampleBattery(): Promise<{ percent: number | null; charging: boolean | null }> {
    if (process.platform !== 'win32') return { percent: null, charging: null }
    return await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus; if ($b) { "$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)" }',
        ],
        { windowsHide: true, timeout: 2500 },
        (err, stdout) => {
          if (err || !stdout?.trim()) return resolve({ percent: null, charging: null })
          const [pctStr, statusStr] = stdout.trim().split('|')
          const pct = Number(pctStr)
          const st = Number(statusStr)
          resolve({
            percent: Number.isFinite(pct) ? pct : null,
            charging: Number.isFinite(st) ? st === 2 || st === 6 || st === 7 || st === 8 : null,
          })
        },
      )
    })
  }

  async sampleSystemHealth(): Promise<SystemHealthSnapshot> {
    const totalMb = Math.round(os.totalmem() / (1024 * 1024))
    const freeMb = Math.round(os.freemem() / (1024 * 1024))
    const usedMb = Math.max(0, totalMb - freeMb)
    const ramPercent = totalMb > 0 ? Math.round((usedMb / totalMb) * 100) : 0

    let diskFreeGb: number | null = null
    let diskTotalGb: number | null = null
    try {
      const stat = fs.statfsSync(process.platform === 'win32' ? 'C:\\' : '/')
      diskFreeGb = Math.round(((stat.bavail * stat.bsize) / (1024 ** 3)) * 10) / 10
      diskTotalGb = Math.round(((stat.blocks * stat.bsize) / (1024 ** 3)) * 10) / 10
    } catch {
      // ignore
    }

    const battery = await this.sampleBattery()
    const snap: SystemHealthSnapshot = {
      cpuPercent: this.sampleCpuPercent(),
      ramUsedMb: usedMb,
      ramTotalMb: totalMb,
      ramPercent,
      diskFreeGb,
      diskTotalGb,
      batteryPercent: battery.percent,
      batteryCharging: battery.charging,
      networkOnline: true,
      sampledAt: new Date().toISOString(),
    }
    this.cachedHealth = snap
    return snap
  }

  private async ensureCredentials(origin: string): Promise<{ deviceId: string; deviceToken: string } | null> {
    if (this.store.isClosed()) return null
    const session = this.store.getActiveSession()
    if (!session?.remoteCookieHeader) return null

    const deviceId = getDesktopDeviceId(session.userId)
    const cached = this.store.getCache(session.userId, 'desktop_agent_cred') as {
      deviceId?: string
      deviceToken?: string
    } | null
    if (cached?.deviceId === deviceId && cached.deviceToken) {
      return { deviceId, deviceToken: cached.deviceToken }
    }

    try {
      const res = await fetch(`${origin}/api/desktop/intelligence/register`, {
        method: 'POST',
        headers: {
          Cookie: session.remoteCookieHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          deviceId,
          deviceName: os.hostname(),
          platform: process.platform,
          agentVersion: this.callbacks.getAgentVersion(),
        }),
      })
      if (res.status === 403) {
        const errJson = (await res.json().catch(() => ({}))) as { code?: string }
        if (errJson.code === 'FEATURE_DISABLED') {
          this.globalEnabled = false
          this.cachedHealth = null
          this.callbacks.onGlobalEnabledChange?.(false)
          return null
        }
        this.revoked = true
        return null
      }
      if (!res.ok) return null
      const json = (await res.json()) as { deviceToken?: string }
      if (!json.deviceToken) return null
      this.store.setCache(session.userId, 'desktop_agent_cred', {
        deviceId,
        deviceToken: json.deviceToken,
      })
      return { deviceId, deviceToken: json.deviceToken }
    } catch {
      return null
    }
  }

  private async sendAck(
    origin: string,
    creds: { deviceId: string; deviceToken: string },
    commandId: string,
    status: 'executing' | 'completed' | 'failed',
    result?: Record<string, unknown>,
    error?: string,
  ): Promise<void> {
    try {
      await fetch(`${origin}/api/desktop/intelligence/agent/command-ack`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LifeFlow-Device-Id': creds.deviceId,
          'X-LifeFlow-Device-Token': creds.deviceToken,
        },
        body: JSON.stringify({ commandId, status, result, error }),
      })
    } catch {
      // ignore
    }
  }

  async runHeartbeatCycle(): Promise<void> {
    if (this.stopped || this.revoked || this.store.isClosed()) return
    const origin = this.callbacks.getOrigin()
    if (!origin) {
      this.scheduleNextHeartbeat(10_000)
      return
    }

    const creds = await this.ensureCredentials(origin)
    if (!creds) {
      this.scheduleNextHeartbeat(15_000)
      return
    }

    if (this.globalEnabled && this.callbacks.isSystemHealthEnabled() && !this.cachedHealth) {
      await this.sampleSystemHealth()
    }

    try {
      const res = await fetch(`${origin}/api/desktop/intelligence/agent/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LifeFlow-Device-Id': creds.deviceId,
          'X-LifeFlow-Device-Token': creds.deviceToken,
        },
        body: JSON.stringify({
          agentVersion: this.callbacks.getAgentVersion(),
          lastSyncAt: this.callbacks.getLastSyncAt(),
          islandState: this.callbacks.getIslandState(),
          monitoringState: this.callbacks.getMonitoringState(),
          systemHealth: this.callbacks.isSystemHealthEnabled() ? this.cachedHealth : null,
        }),
      })

      if (res.status === 401) {
        const session = this.store.getActiveSession()
        if (session) this.store.setCache(session.userId, 'desktop_agent_cred', null)
        const json = (await res.json().catch(() => ({}))) as { error?: string }
        if (json.error?.toLowerCase().includes('revoked')) {
          this.revoked = true
          return
        }
        this.scheduleNextHeartbeat(15_000)
        return
      }

      if (!res.ok) {
        this.backoffMs = Math.min(60_000, this.backoffMs * 2)
        this.scheduleNextHeartbeat(this.backoffMs)
        return
      }

      this.backoffMs = 5_000
      const data = (await res.json()) as {
        globalEnabled?: boolean
        desktopIntelligenceEnabled?: boolean
        disabledByAdmin?: boolean
        commands?: AgentRemoteCommand[]
      }

      const nextMonitoringEnabled =
        typeof data.desktopIntelligenceEnabled === 'boolean'
          ? data.desktopIntelligenceEnabled
          : data.globalEnabled !== false && data.disabledByAdmin !== true

      if (!nextMonitoringEnabled) {
        this.cachedHealth = null
      }
      if (nextMonitoringEnabled !== this.globalEnabled) {
        this.globalEnabled = nextMonitoringEnabled
        this.callbacks.onGlobalEnabledChange?.(nextMonitoringEnabled)
      }

      const commands = Array.isArray(data.commands) ? data.commands : []

      for (const cmd of commands) {
        if (new Date(cmd.expiresAt).getTime() <= Date.now()) continue
        await this.sendAck(origin, creds, cmd.commandId, 'executing')
        try {
          const result = await this.callbacks.executeCommand(cmd)
          await this.sendAck(origin, creds, cmd.commandId, 'completed', result || { ok: true })
        } catch (err) {
          await this.sendAck(
            origin,
            creds,
            cmd.commandId,
            'failed',
            undefined,
            err instanceof Error ? err.message : 'Command execution failed',
          )
        }
      }
    } catch {
      this.backoffMs = Math.min(60_000, this.backoffMs * 2)
    }

    this.scheduleNextHeartbeat(this.backoffMs)
  }
}
