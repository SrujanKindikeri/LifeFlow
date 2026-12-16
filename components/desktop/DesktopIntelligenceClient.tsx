'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Laptop,
  Wifi,
  WifiOff,
  RefreshCw,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  RotateCcw,
  Play,
  Pause,
  Square,
  Mail,
  Cpu,
  ShieldOff,
  CheckCircle2,
  AlertCircle,
  Clock,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface DeviceInfo {
  deviceId: string
  deviceName: string
  platform: string
  agentVersion: string
  revoked: boolean
  connected: boolean
  lastHeartbeatAt: string | null
  lastSyncAt: string | null
  islandState: {
    enabled: boolean
    visible: boolean
    expanded: boolean
    defaultPosition: 'top-center' | 'top-left' | 'top-right' | 'bottom-right'
    launchAtStartup: boolean
    shortcut: string
    themeMode: 'follow' | 'light' | 'dark'
    density: 'compact' | 'comfortable'
    visibleSections: string[]
  }
  monitoringState: {
    desktopFocusEnabled: boolean
    websiteTrackingEnabled: boolean
    trackingPaused: boolean
    systemHealthEnabled: boolean
    currentApp: string | null
    currentCategory: string | null
    isIdle: boolean
    timerStatus: 'idle' | 'running' | 'paused'
    timerSubject: string | null
    timerElapsedSeconds: number
  }
  systemHealth: {
    cpuPercent: number
    ramUsedMb: number
    ramTotalMb: number
    ramPercent: number
    diskFreeGb: number | null
    diskTotalGb: number | null
    batteryPercent: number | null
    batteryCharging: boolean | null
    sampledAt: string
  } | null
}

interface RemoteCommandRow {
  commandId: string
  deviceId: string
  commandType: string
  status: 'pending' | 'acknowledged' | 'executing' | 'completed' | 'failed' | 'expired'
  error: string | null
  createdAt: string
}

interface ReportConfig {
  enabled: boolean
  deliveryEmail: string
  deliveryTime: string
  timezone: string
  sections: {
    desktopUsage: boolean
    studyAnalytics: boolean
    tasksAndHabits: boolean
    academicPerformance: boolean
    aiRecommendations: boolean
    systemHealthWarnings: boolean
  }
}

interface ReportLogRow {
  reportDate: string
  deliveryEmail: string
  status: string
  smtpAcceptedAt: string | null
  smtpMessageId: string | null
  lastError: string | null
}

const ALL_SECTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'focus', label: 'Focus' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'habits', label: 'Habits' },
  { id: 'notes', label: 'Notes' },
  { id: 'study', label: 'Study' },
  { id: 'ai', label: 'AI' },
]

export function DesktopIntelligenceClient() {
  const { success, error: toastError } = useToast()
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('')
  const [commands, setCommands] = useState<RemoteCommandRow[]>([])
  const [reportConfig, setReportConfig] = useState<ReportConfig | null>(null)
  const [reportLogs, setReportLogs] = useState<ReportLogRow[]>([])
  const [globalEnabled, setGlobalEnabled] = useState(true)
  const [loading, setLoading] = useState(true)
  const [sendingCmd, setSendingCmd] = useState<string | null>(null)
  const [sendingReport, setSendingReport] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/desktop/intelligence', { cache: 'no-store' })
      if (!res.ok) return
      const json = await res.json()
      setGlobalEnabled(
        typeof json.desktopIntelligenceEnabled === 'boolean'
          ? json.desktopIntelligenceEnabled
          : json.globalEnabled !== false,
      )
      const devs: DeviceInfo[] = json.devices ?? []
      setDevices(devs)
      setSelectedDeviceId((prev) =>
        prev && devs.some((d) => d.deviceId === prev) ? prev : devs[0]?.deviceId || '',
      )
      setCommands(json.recentCommands ?? [])
      setReportConfig(json.reportConfig ?? null)
      setReportLogs(json.reportLogs ?? [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 5000)
    return () => clearInterval(timer)
  }, [load])

  const activeDevice = devices.find((d) => d.deviceId === selectedDeviceId) || devices[0] || null
  const isOnline = Boolean(activeDevice?.connected && !activeDevice?.revoked)

  const MONITORING_ONLY_COMMANDS = new Set(['pause_monitoring', 'resume_monitoring', 'refresh_analytics'])

  async function sendCommand(commandType: string, params: Record<string, unknown> = {}) {
    if (!activeDevice) return
    if (!globalEnabled && MONITORING_ONLY_COMMANDS.has(commandType)) {
      toastError('Desktop Intelligence has been disabled by your administrator.')
      return
    }
    if (!isOnline) {
      toastError('Desktop PC is offline. Commands cannot be executed until it reconnects.')
      return
    }
    setSendingCmd(commandType)
    try {
      const res = await fetch('/api/desktop/intelligence/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: activeDevice.deviceId, commandType, params }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Command failed')
      success(`Command queued (${json.command.status}) — waiting for desktop acknowledgment`)
      await load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to queue command')
    } finally {
      setSendingCmd(null)
    }
  }

  async function revokeDevice(deviceId: string) {
    try {
      const res = await fetch(`/api/desktop/intelligence/devices/${encodeURIComponent(deviceId)}/revoke`, {
        method: 'POST',
      })
      if (!res.ok) throw new Error('Failed to revoke device')
      success('Device revoked. It can no longer reconnect.')
      await load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to revoke device')
    }
  }

  async function saveReportConfig(patch: Partial<ReportConfig>) {
    if (!reportConfig) return
    if (!globalEnabled) {
      toastError('Desktop Intelligence has been disabled by your administrator.')
      return
    }
    const next = { ...reportConfig, ...patch }
    setReportConfig(next)
    try {
      const res = await fetch('/api/desktop/intelligence/report-config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save report settings')
      setReportConfig(json.reportConfig)
      success('Daily email report settings saved')
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to save report settings')
    }
  }

  async function sendReportNow() {
    if (!globalEnabled) {
      toastError('Desktop Intelligence has been disabled by your administrator.')
      return
    }
    setSendingReport(true)
    try {
      const res = await fetch('/api/desktop/intelligence/report-config', { method: 'POST' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to send report')
      success(`Report accepted by SMTP (${json.reportDate})`)
      await load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to send report')
    } finally {
      setSendingReport(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Desktop Intelligence
            </h1>
            {!loading && (
              <span
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                style={{
                  background: globalEnabled ? 'var(--success-dim, rgba(16,185,129,0.14))' : 'var(--danger-dim, rgba(239,68,68,0.14))',
                  color: globalEnabled ? 'var(--success-text, #047857)' : 'var(--danger-text, #b91c1c)',
                }}
              >
                {globalEnabled ? 'Enabled' : 'Disabled by Administrator'}
              </span>
            )}
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Control your Windows Dynamic Island, live desktop monitoring, system health, and scheduled daily AI reports.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/app/settings/desktop"
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08]"
          >
            Desktop &amp; LAN Settings
          </Link>
          <GlassButton size="sm" variant="secondary" onClick={() => void load()}>
            <RefreshCw size={13} /> Refresh
          </GlassButton>
        </div>
      </div>

      {!loading && !globalEnabled && (
        <div
          className="glass rounded-2xl p-4 border flex items-start gap-3"
          style={{
            borderColor: 'rgba(239,68,68,0.3)',
            background: 'rgba(239,68,68,0.08)',
          }}
        >
          <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
          <div className="text-xs leading-relaxed">
            <p className="font-semibold text-rose-700 dark:text-rose-300">
              Desktop Intelligence has been disabled by your administrator.
            </p>
            <p className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Desktop activity monitoring, application usage tracking, active/idle time collection, and desktop analytics ingestion are currently disabled. Dynamic Island, Notes, Tasks, Habits, Expenses, Focus timer, and historical records continue working normally.
            </p>
          </div>
        </div>
      )}

      {/* A. Device Connection */}
      <div className="glass rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Laptop size={16} className="text-blue-600" /> Windows Device Connection
          </h2>
          {activeDevice && (
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  isOnline
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                }`}
              >
                {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
                {activeDevice.revoked ? 'Revoked' : isOnline ? 'Connected' : 'Disconnected'}
              </span>
              {!activeDevice.revoked && (
                <GlassButton size="sm" variant="danger" onClick={() => void revokeDevice(activeDevice.deviceId)}>
                  <ShieldOff size={12} /> Revoke
                </GlassButton>
              )}
            </div>
          )}
        </div>

        {loading ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Checking connected Windows devices...</p>
        ) : !activeDevice ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No Windows LifeFlow Desktop agent registered yet. Sign in on the LifeFlow Windows app to connect automatically.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3">
              <p style={{ color: 'var(--text-muted)' }}>Device Name</p>
              <p className="font-semibold mt-0.5 truncate">{activeDevice.deviceName}</p>
            </div>
            <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3">
              <p style={{ color: 'var(--text-muted)' }}>Last Heartbeat</p>
              <p className="font-semibold mt-0.5">
                {activeDevice.lastHeartbeatAt ? new Date(activeDevice.lastHeartbeatAt).toLocaleTimeString() : 'Never'}
              </p>
            </div>
            <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3">
              <p style={{ color: 'var(--text-muted)' }}>Agent Version</p>
              <p className="font-semibold mt-0.5">v{activeDevice.agentVersion}</p>
            </div>
            <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3">
              <p style={{ color: 'var(--text-muted)' }}>Live Activity</p>
              <p className="font-semibold mt-0.5 truncate">
                {!globalEnabled
                  ? 'Disabled by Administrator'
                  : activeDevice.monitoringState.isIdle
                    ? 'Idle'
                    : activeDevice.monitoringState.currentApp
                      ? `${activeDevice.monitoringState.currentApp} (${activeDevice.monitoringState.currentCategory || 'neutral'})`
                      : activeDevice.monitoringState.trackingPaused
                        ? 'Paused'
                        : 'Monitoring off'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* B & C. Remote Dynamic Island Controls & Appearance */}
      {activeDevice && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="glass rounded-2xl p-5 flex flex-col gap-3">
            <h2 className="text-sm font-bold">Dynamic Island Remote Controls</h2>
            {!isOnline && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                Desktop is offline. Remote controls require an active connection.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <GlassButton size="sm" variant="secondary" disabled={!isOnline || Boolean(sendingCmd)} onClick={() => void sendCommand('show_island')}>
                <Eye size={13} /> Show
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline || Boolean(sendingCmd)} onClick={() => void sendCommand('hide_island')}>
                <EyeOff size={13} /> Hide
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline || Boolean(sendingCmd)} onClick={() => void sendCommand('expand_island')}>
                <Maximize2 size={13} /> Expand
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline || Boolean(sendingCmd)} onClick={() => void sendCommand('collapse_island')}>
                <Minimize2 size={13} /> Collapse
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline || Boolean(sendingCmd)} onClick={() => void sendCommand('reset_island_position')}>
                <RotateCcw size={13} /> Reset Position
              </GlassButton>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
              <div className="flex flex-col gap-1">
                <span style={{ color: 'var(--text-muted)' }}>Position Preset</span>
                <select
                  disabled={!isOnline}
                  value={activeDevice.islandState.defaultPosition}
                  onChange={(e) => void sendCommand('move_island', { preset: e.target.value })}
                  className="rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-2.5 py-1.5 text-xs"
                >
                  <option value="top-center">Top Center</option>
                  <option value="top-left">Top Left</option>
                  <option value="top-right">Top Right</option>
                  <option value="bottom-right">Bottom Right</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <span style={{ color: 'var(--text-muted)' }}>Island Theme</span>
                <select
                  disabled={!isOnline}
                  value={activeDevice.islandState.themeMode}
                  onChange={(e) => void sendCommand('change_appearance', { themeMode: e.target.value })}
                  className="rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-2.5 py-1.5 text-xs"
                >
                  <option value="follow">Follow LifeFlow Theme</option>
                  <option value="light">Light (Liquid Glass)</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
            </div>

            <div className="text-xs pt-1">
              <span style={{ color: 'var(--text-muted)' }}>Visible Island Sections</span>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {ALL_SECTIONS.map((sec) => {
                  const active = activeDevice.islandState.visibleSections?.includes(sec.id)
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      disabled={!isOnline}
                      onClick={() => {
                        const cur = activeDevice.islandState.visibleSections ?? ['today', 'focus', 'study', 'tasks', 'ai']
                        const next = active ? cur.filter((x) => x !== sec.id) : [...cur, sec.id]
                        if (next.length === 0) return
                        void sendCommand('change_sections', { visibleSections: next })
                      }}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium transition ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-black/[0.05] dark:bg-white/[0.08] text-[var(--text-secondary)]'
                      }`}
                    >
                      {sec.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* D. Remote Focus & System Health */}
          <div className="glass rounded-2xl p-5 flex flex-col gap-3">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Cpu size={16} className="text-blue-600" /> Focus &amp; System Health
            </h2>
            <div className="flex flex-wrap gap-2">
              <GlassButton size="sm" variant="primary" disabled={!isOnline} onClick={() => void sendCommand('start_focus', { plannedMinutes: 25 })}>
                <Play size={13} /> Start 25m Focus
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline} onClick={() => void sendCommand('pause_focus')}>
                <Pause size={13} /> Pause
              </GlassButton>
              <GlassButton size="sm" variant="secondary" disabled={!isOnline} onClick={() => void sendCommand('stop_focus')}>
                <Square size={13} /> Stop &amp; Save
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                disabled={!isOnline}
                onClick={() =>
                  void sendCommand(activeDevice.monitoringState.trackingPaused ? 'resume_monitoring' : 'pause_monitoring')
                }
              >
                {activeDevice.monitoringState.trackingPaused ? 'Resume Monitoring' : 'Pause Monitoring'}
              </GlassButton>
            </div>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-xs cursor-pointer">
              <span>Enable Optional System Health Sampling (CPU, RAM, Disk, Battery)</span>
              <input
                type="checkbox"
                disabled={!isOnline}
                checked={activeDevice.monitoringState.systemHealthEnabled}
                onChange={(e) =>
                  void sendCommand('update_preferences', { island: { systemHealthEnabled: e.target.checked } })
                }
              />
            </label>

            {activeDevice.systemHealth ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-2.5">
                  <p style={{ color: 'var(--text-muted)' }}>CPU</p>
                  <p className="font-bold">{activeDevice.systemHealth.cpuPercent}%</p>
                </div>
                <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-2.5">
                  <p style={{ color: 'var(--text-muted)' }}>RAM</p>
                  <p className="font-bold">{activeDevice.systemHealth.ramPercent}%</p>
                </div>
                <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-2.5">
                  <p style={{ color: 'var(--text-muted)' }}>Disk Free</p>
                  <p className="font-bold">
                    {activeDevice.systemHealth.diskFreeGb !== null ? `${activeDevice.systemHealth.diskFreeGb} GB` : 'N/A'}
                  </p>
                </div>
                <div className="rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-2.5">
                  <p style={{ color: 'var(--text-muted)' }}>Battery</p>
                  <p className="font-bold">
                    {activeDevice.systemHealth.batteryPercent !== null
                      ? `${activeDevice.systemHealth.batteryPercent}%${activeDevice.systemHealth.batteryCharging ? ' ⚡' : ''}`
                      : 'AC'}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                System health metrics are disabled or awaiting first sample.
              </p>
            )}
          </div>
        </div>
      )}

      {/* E. Recent Remote Commands */}
      {commands.length > 0 && (
        <div className="glass rounded-2xl p-5 flex flex-col gap-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Clock size={15} className="text-blue-600" /> Recent Remote Commands
          </h2>
          <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto text-xs">
            {commands.slice(0, 8).map((c) => (
              <div
                key={c.commandId}
                className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04]"
              >
                <span className="font-medium">{c.commandType}</span>
                <span className="flex items-center gap-1.5 capitalize">
                  {c.status === 'completed' ? (
                    <CheckCircle2 size={12} className="text-emerald-600" />
                  ) : c.status === 'failed' || c.status === 'expired' ? (
                    <AlertCircle size={12} className="text-rose-500" />
                  ) : null}
                  {c.status}
                  {c.error ? ` — ${c.error}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* F. Daily AI Email Report */}
      {reportConfig && (
        <div className="glass rounded-2xl p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Mail size={16} className="text-blue-600" /> Scheduled Daily AI Email Report
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Summarizes the completed day&apos;s study, desktop activity, tasks, habits, and AI insights via LifeFlow SMTP.
              </p>
            </div>
            <GlassButton
              size="sm"
              variant="primary"
              loading={sendingReport}
              disabled={!globalEnabled}
              onClick={() => void sendReportNow()}
            >
              Send Report Now
            </GlassButton>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="flex items-center justify-between p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] cursor-pointer">
              <span className="font-semibold">Enable Daily Report</span>
              <input
                type="checkbox"
                checked={reportConfig.enabled}
                disabled={!globalEnabled}
                onChange={(e) => void saveReportConfig({ enabled: e.target.checked })}
              />
            </label>
            <input
              type="email"
              value={reportConfig.deliveryEmail}
              onChange={(e) => setReportConfig({ ...reportConfig, deliveryEmail: e.target.value })}
              onBlur={(e) => void saveReportConfig({ deliveryEmail: e.target.value })}
              placeholder="Delivery email..."
              className="rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-3 py-2 text-xs"
            />
            <input
              type="time"
              value={reportConfig.deliveryTime}
              onChange={(e) => void saveReportConfig({ deliveryTime: e.target.value })}
              className="rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-3 py-2 text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                ['studyAnalytics', 'Study Summary'],
                ['desktopUsage', 'Desktop Activity'],
                ['tasksAndHabits', 'Tasks & Habits'],
                ['academicPerformance', 'Academic Hub'],
                ['aiRecommendations', 'AI Recommendations'],
                ['systemHealthWarnings', 'System Health Warnings'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] cursor-pointer">
                <input
                  type="checkbox"
                  checked={reportConfig.sections[key]}
                  onChange={(e) =>
                    void saveReportConfig({
                      sections: { ...reportConfig.sections, [key]: e.target.checked },
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>

          {reportLogs.length > 0 && (
            <div className="text-xs pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
              <p className="font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Recent Delivery Status</p>
              <div className="flex flex-col gap-1">
                {reportLogs.slice(0, 5).map((l) => (
                  <div key={l.reportDate} className="flex justify-between">
                    <span>{l.reportDate} → {l.deliveryEmail}</span>
                    <span className="font-medium">
                      {l.status === 'smtp_accepted' ? 'SMTP Accepted' : l.status}
                      {l.lastError ? ` (${l.lastError})` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
