'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import {
  Server, Database, Mail, Sparkles, Wifi, Cpu, ShieldCheck,
  RefreshCw, AlertCircle, CheckCircle2, GlobeLock, Smartphone, Download, RotateCw,
} from 'lucide-react'
import { DesktopExperiencePanel } from './DesktopExperiencePanel'
import {
  fetchDesktopUpdateState,
  getElectronDesktopBridge,
  runDesktopUpdateAction,
  type DesktopLanTestResult,
} from '@/lib/desktop/clientBridge'

interface DesktopUpdatePayload {
  desktopManaged: boolean
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  isPackaged: boolean
  currentVersion: string | null
  availableVersion: string | null
  downloadPercent: number
  error: string | null
  lastCheckedAt?: string | null
}

interface CentralizedDesktopCheck {
  updateAvailable: boolean
  mandatory: boolean
  latestRelease: {
    version: string
    title: string
    releaseNotes: string[]
    downloadUrl: string
  } | null
}

interface ServiceStatusPayload {
  desktopShellManaged: boolean
  isLoopbackClient: boolean
  services: {
    localBackend: { status: 'running' | 'stopped'; port: number; uptimeSeconds: number; mode: string }
    mongoAtlas: { status: 'connected' | 'disconnected'; error: string | null }
    gmailSmtp: { status: 'configured' | 'connection_error'; error: string | null }
    lifeflowAi: { status: 'available' | 'unavailable'; error: string | null }
    lanMode: {
      status: 'enabled' | 'disabled'
      lanConnection: 'available' | 'unavailable'
      primaryLanIp: string | null
      lanUrl: string | null
      allLanUrls: string[]
      lanQrSvg: string | null
      firewallConfigured: boolean
      connectedDevices: Array<{ ip: string; userAgent: string; lastSeenAt: string }>
    }
    backgroundWorkers: {
      status: 'running' | 'stopped' | 'error'
      startedAt: string | null
      lastNotificationTickAt: string | null
      lastSubscriptionTickAt: string | null
      error: string | null
    }
    remoteAccess: { status: string; note: string }
  }
  logsDir: string | null
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
        ok
          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
          : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
      }`}
    >
      {ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
      {label}
    </span>
  )
}

export function DesktopServiceStatusClient() {
  const [data, setData] = useState<ServiceStatusPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [togglingLan, setTogglingLan] = useState(false)
  const [configuringFw, setConfiguringFw] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdatePayload | null>(null)
  const [centralUpdate, setCentralUpdate] = useState<CentralizedDesktopCheck | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [testingLan, setTestingLan] = useState(false)
  const [lanTestResult, setLanTestResult] = useState<DesktopLanTestResult | null>(null)
  const [desktopIntelligenceEnabled, setDesktopIntelligenceEnabled] = useState(false)

  useEffect(() => {
    fetchAuthMeOnce()
      .then((res) => {
        const d = res.data as { desktopIntelligenceEnabled?: boolean } | null
        if (d) setDesktopIntelligenceEnabled(d.desktopIntelligenceEnabled === true)
      })
      .catch(() => {})
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const bridge = getElectronDesktopBridge()
      const [res, upd, lanIpc] = await Promise.all([
        fetch('/api/desktop/service-status', { cache: 'no-store' }),
        fetchDesktopUpdateState().catch(() => null),
        bridge?.lan?.getStatus ? bridge.lan.getStatus().catch(() => null) : Promise.resolve(null),
      ])
      const json = (await res.json()) as ServiceStatusPayload & { error?: string }
      if (!res.ok) throw new Error(json.error || 'Failed to load service status')
      if (lanIpc && lanIpc.desktopManaged) {
        json.desktopShellManaged = true
        json.services.lanMode = {
          ...json.services.lanMode,
          status: lanIpc.lanModeEnabled ? 'enabled' : 'disabled',
          lanConnection: lanIpc.lanModeEnabled && lanIpc.lanUrl ? 'available' : 'unavailable',
          primaryLanIp: lanIpc.primaryLanIp,
          lanUrl: lanIpc.lanUrl,
          allLanUrls: lanIpc.allLanUrls,
          firewallConfigured: lanIpc.firewallConfigured,
        }
      }
      setData(json)
      if (upd) {
        setUpdateInfo(upd)
        if (upd.desktopManaged && upd.currentVersion && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          const parts = upd.currentVersion.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
          const buildNumber = (parts[0] ?? 0) * 10000 + (parts[1] ?? 0) * 100 + (parts[2] ?? 0)
          const devId = typeof window !== 'undefined'
            ? (window.localStorage.getItem('lifeflow:desktop:deviceId') || 'win-service-status')
            : 'win-service-status'
          fetch('/api/app-updates/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              platform: 'windows',
              installedVersion: upd.currentVersion,
              buildNumber,
              deviceId: devId,
              manual: false,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((c) => { if (c) setCentralUpdate(c) })
            .catch(() => {})
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load service status')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (updateInfo?.status !== 'downloading') return
    const timer = setInterval(() => {
      void fetch('/api/desktop/updates', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((u) => {
          if (u) setUpdateInfo(u)
        })
        .catch(() => {})
    }, 1000)
    return () => clearInterval(timer)
  }, [updateInfo?.status])

  const triggerUpdateAction = async (action: 'check' | 'download' | 'install') => {
    if (action !== 'install' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      setBanner('You are offline. Connect to the internet to check for or download updates.')
      return
    }
    setCheckingUpdate(true)
    setBanner(null)
    try {
      const json = (await runDesktopUpdateAction(action)) as DesktopUpdatePayload
      if (action === 'install') {
        setBanner('Restarting LifeFlow Desktop to install update…')
      } else {
        setUpdateInfo(json)
        if (action === 'check' && json.currentVersion) {
          const parts = String(json.currentVersion).replace(/^v/i, '').split('.').map((n: string) => Number.parseInt(n, 10) || 0)
          const buildNumber = (parts[0] ?? 0) * 10000 + (parts[1] ?? 0) * 100 + (parts[2] ?? 0)
          const devId = typeof window !== 'undefined'
            ? (window.localStorage.getItem('lifeflow:desktop:deviceId') || 'win-service-status')
            : 'win-service-status'
          const cRes = await fetch('/api/app-updates/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              platform: 'windows',
              installedVersion: json.currentVersion,
              buildNumber,
              deviceId: devId,
              manual: true,
            }),
          }).catch(() => null)
          if (cRes?.ok) {
            setCentralUpdate(await cRes.json())
          }
        }
      }
    } catch (e) {
      setBanner(e instanceof Error ? e.message : 'Update action failed')
    } finally {
      setCheckingUpdate(false)
    }
  }

  const toggleLanMode = async (enabled: boolean) => {
    setTogglingLan(true)
    setBanner(null)
    try {
      const bridge = getElectronDesktopBridge()
      if (bridge?.lan?.toggle) {
        await bridge.lan.toggle(enabled)
        setBanner(
          enabled
            ? 'Same-Wi-Fi LAN mode enabled. Other devices on your Wi-Fi can now connect.'
            : 'Same-Wi-Fi LAN mode disabled. Backend is bound to localhost only.',
        )
        await load()
        return
      }
      const res = await fetch('/api/desktop/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_lan', enabled }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to toggle LAN mode')
      setBanner(
        enabled
          ? 'Same-Wi-Fi LAN mode enabled. Other devices on your Wi-Fi can now connect.'
          : 'Same-Wi-Fi LAN mode disabled. Backend is bound to localhost only.'
      )
      await load()
    } catch (e) {
      setBanner(e instanceof Error ? e.message : 'Failed to toggle LAN mode')
    } finally {
      setTogglingLan(false)
    }
  }

  const testLanConnection = async () => {
    setTestingLan(true)
    setBanner(null)
    try {
      const bridge = getElectronDesktopBridge()
      if (bridge?.lan?.testConnection) {
        const res = await bridge.lan.testConnection()
        setLanTestResult(res)
        setBanner(
          res.ok
            ? `LAN connection test passed (${res.reachableUrl} · ${res.latencyMs ?? 0}ms)`
            : res.error || 'LAN connection test failed.',
        )
        return
      }
      const t0 = Date.now()
      const res = await fetch('/api/health', { cache: 'no-store' })
      setLanTestResult({
        desktopManaged: Boolean(data?.desktopShellManaged),
        lanModeEnabled: data?.services.lanMode.status === 'enabled',
        port: data?.services.localBackend.port ?? 3000,
        primaryLanIp: data?.services.lanMode.primaryLanIp ?? null,
        lanUrl: data?.services.lanMode.lanUrl ?? null,
        allLanUrls: data?.services.lanMode.allLanUrls ?? [],
        firewallConfigured: data?.services.lanMode.firewallConfigured ?? false,
        backendRunning: data?.services.localBackend.status === 'running',
        ok: res.ok,
        latencyMs: Date.now() - t0,
        error: res.ok ? null : `HTTP ${res.status}`,
      })
    } finally {
      setTestingLan(false)
    }
  }

  const configureFirewall = async () => {
    setConfiguringFw(true)
    setBanner(null)
    try {
      const res = await fetch('/api/desktop/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'configure_firewall' }),
      })
      const json = await res.json()
      setBanner(json.message || json.error || 'Firewall check complete')
      await load()
    } catch (e) {
      setBanner(e instanceof Error ? e.message : 'Failed to configure Windows Firewall')
    } finally {
      setConfiguringFw(false)
    }
  }

  if (loading && !data) {
    return (
      <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
        Loading Desktop Service Status…
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl p-6 border text-sm text-rose-600" style={{ borderColor: 'var(--border)' }}>
        {error || 'Unable to load Desktop Service Status.'}
      </div>
    )
  }

  const { services } = data

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Desktop Service Status &amp; Wi-Fi Access
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Local-first backend diagnostics, cloud service connectivity, and same-Wi-Fi LAN sharing
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          {desktopIntelligenceEnabled && (
            <Link
              href="/app/settings/desktop-intelligence"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700"
            >
              <Sparkles size={13} /> Desktop Intelligence
            </Link>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            Refresh Status
          </button>
        </div>
      </div>

      {banner && (
        <div className="rounded-xl px-4 py-2.5 text-xs font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
          {banner}
        </div>
      )}

      {/* Software Updates Card */}
      <div className="rounded-2xl p-4 border space-y-3" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Download size={15} /> Desktop Software Updates
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Installed version:{' '}
              <strong>
                {updateInfo?.currentVersion
                  ? `v${updateInfo.currentVersion}`
                  : updateInfo?.desktopManaged === false
                    ? 'Web session (Desktop app not attached)'
                    : 'Detecting…'}
              </strong>
              {(updateInfo?.availableVersion || centralUpdate?.latestRelease?.version)
                ? ` · Latest available: v${updateInfo?.availableVersion || centralUpdate?.latestRelease?.version}`
                : updateInfo?.status === 'not-available'
                  ? ' · Up to date'
                  : ''}
              {updateInfo?.lastCheckedAt ? ` · Last checked: ${new Date(updateInfo.lastCheckedAt).toLocaleTimeString()}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/app/updates"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border hover:bg-black/5"
              style={{ borderColor: 'var(--border)' }}
            >
              Update Center →
            </Link>
            <button
              type="button"
              disabled={checkingUpdate || !updateInfo?.desktopManaged}
              onClick={() => void triggerUpdateAction('check')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border disabled:opacity-50"
              style={{ borderColor: 'var(--border)' }}
            >
              <RefreshCw size={12} className={checkingUpdate || updateInfo?.status === 'checking' ? 'animate-spin' : ''} />
              Check for Updates
            </button>
            {updateInfo?.status === 'available' && (
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => void triggerUpdateAction('download')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-sky-600 text-white disabled:opacity-50"
              >
                <Download size={12} /> Download v{updateInfo.availableVersion}
              </button>
            )}
            {updateInfo?.status === 'downloaded' && (
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => void triggerUpdateAction('install')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
              >
                <RotateCw size={12} /> Restart &amp; Install Now
              </button>
            )}
          </div>
        </div>

        {updateInfo?.status === 'downloading' && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span>Downloading update v{updateInfo.availableVersion}…</span>
              <span>{updateInfo.downloadPercent}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div className="h-full bg-sky-600 transition-all" style={{ width: `${Math.min(100, updateInfo.downloadPercent)}%` }} />
            </div>
          </div>
        )}

        {updateInfo?.error && (
          <p className="text-xs text-rose-600">
            Update error: {updateInfo.error}
          </p>
        )}
      </div>

      {/* Service Diagnostics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Server size={15} /> Local Backend
            </div>
            <StatusPill ok={services.localBackend.status === 'running'} label={services.localBackend.status === 'running' ? 'Running' : 'Stopped'} />
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Port {services.localBackend.port} · Uptime {services.localBackend.uptimeSeconds}s · {services.localBackend.mode}
          </p>
        </div>

        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Database size={15} /> MongoDB Atlas
            </div>
            <StatusPill ok={services.mongoAtlas.status === 'connected'} label={services.mongoAtlas.status === 'connected' ? 'Connected' : 'Disconnected'} />
          </div>
          {services.mongoAtlas.error ? (
            <p className="text-xs text-rose-600">{services.mongoAtlas.error}</p>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Primary cloud database connected via local backend</p>
          )}
        </div>

        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Mail size={15} /> Gmail SMTP
            </div>
            <StatusPill ok={services.gmailSmtp.status === 'configured'} label={services.gmailSmtp.status === 'configured' ? 'Configured' : 'Connection Error'} />
          </div>
          {services.gmailSmtp.error ? (
            <p className="text-xs text-rose-600">{services.gmailSmtp.error}</p>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>OTP and notification email delivery ready</p>
          )}
        </div>

        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Sparkles size={15} /> LifeFlow AI
            </div>
            <StatusPill ok={services.lifeflowAi.status === 'available'} label={services.lifeflowAi.status === 'available' ? 'Available' : 'Unavailable'} />
          </div>
          {services.lifeflowAi.error ? (
            <p className="text-xs text-amber-600">{services.lifeflowAi.error}</p>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Routed securely through local backend</p>
          )}
        </div>

        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cpu size={15} /> Background Workers
            </div>
            <StatusPill
              ok={services.backgroundWorkers.status === 'running'}
              label={services.backgroundWorkers.status === 'running' ? 'Running' : services.backgroundWorkers.status === 'error' ? 'Error' : 'Stopped'}
            />
          </div>
          {services.backgroundWorkers.error ? (
            <p className="text-xs text-rose-600">{services.backgroundWorkers.error}</p>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Single-instance scheduler for reminders, recurring tasks, subscriptions &amp; briefings
            </p>
          )}
        </div>

        <div className="rounded-2xl p-4 border space-y-2" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <GlobeLock size={15} /> Remote Access
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-zinc-500/15 text-zinc-600 dark:text-zinc-300">
              Future-Ready (Disabled)
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {services.remoteAccess.note}
          </p>
        </div>
      </div>

      {/* Same-Wi-Fi LAN Mode Panel */}
      <div className="rounded-2xl p-5 border space-y-4" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Wifi size={16} />
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Allow other devices on my Wi-Fi to connect to LifeFlow
              </h2>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              LAN Mode: <strong>{services.lanMode.status === 'enabled' ? 'Enabled' : 'Disabled'}</strong> · LAN Connection:{' '}
              <strong>{services.lanMode.lanConnection === 'available' ? 'Available' : 'Unavailable'}</strong>
            </p>
          </div>

          {data.desktopShellManaged ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingLan}
                onClick={() => void testLanConnection()}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border disabled:opacity-50"
                style={{ borderColor: 'var(--border)' }}
              >
                {testingLan ? 'Testing…' : 'Test Connection'}
              </button>
              <button
                type="button"
                disabled={togglingLan}
                onClick={() => void toggleLanMode(services.lanMode.status !== 'enabled')}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50"
                style={{ background: services.lanMode.status === 'enabled' ? '#dc2626' : 'var(--accent)' }}
              >
                {togglingLan
                  ? 'Applying…'
                  : services.lanMode.status === 'enabled'
                    ? 'Disable Wi-Fi LAN Mode'
                    : 'Enable Wi-Fi LAN Mode'}
              </button>
            </div>
          ) : (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Manage from LifeFlow Desktop on localhost
            </span>
          )}
        </div>
        {lanTestResult && (
          <p className={`text-xs ${lanTestResult.ok ? 'text-emerald-600' : 'text-rose-600'}`}>
            {lanTestResult.ok
              ? `Connection test passed (${lanTestResult.reachableUrl} · ${lanTestResult.latencyMs ?? 0}ms)`
              : lanTestResult.error || 'LAN connection unavailable.'}
          </p>
        )}

        {services.lanMode.status === 'enabled' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
            <div className="space-y-3 text-xs">
              <div>
                <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Current Local IP &amp; Address</p>
                <p className="font-mono mt-1 text-sm font-bold" style={{ color: 'var(--accent)' }}>
                  {services.lanMode.lanUrl || 'Detecting Wi-Fi IPv4 address…'}
                </p>
                {services.lanMode.primaryLanIp && (
                  <p className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Wi-Fi IPv4: {services.lanMode.primaryLanIp} · Port: {services.localBackend.port}
                  </p>
                )}
              </div>

              {data.desktopShellManaged && data.isLoopbackClient && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={configuringFw}
                    onClick={() => void configureFirewall()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border disabled:opacity-50"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <ShieldCheck size={14} />
                    {configuringFw
                      ? 'Configuring…'
                      : services.lanMode.firewallConfigured
                        ? 'Re-verify Windows Firewall Rule'
                        : 'Configure Windows Firewall'}
                  </button>
                </div>
              )}

              <div>
                <p className="font-semibold mb-1.5 flex items-center gap-1.5">
                  <Smartphone size={13} /> Connected LAN Devices ({services.lanMode.connectedDevices.length})
                </p>
                {services.lanMode.connectedDevices.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)' }}>No external Wi-Fi devices connected in the last 15 minutes.</p>
                ) : (
                  <div className="space-y-1">
                    {services.lanMode.connectedDevices.map((d) => (
                      <div key={d.ip} className="rounded-lg px-2.5 py-1.5 border flex justify-between" style={{ borderColor: 'var(--border)' }}>
                        <span className="font-mono font-semibold">{d.ip}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{new Date(d.lastSeenAt).toLocaleTimeString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {services.lanMode.lanQrSvg && (
              <div className="flex flex-col items-center justify-center rounded-xl p-4 border bg-white text-black" style={{ borderColor: 'var(--border)' }}>
                <div
                  className="w-40 h-40"
                  dangerouslySetInnerHTML={{ __html: services.lanMode.lanQrSvg }}
                />
                <p className="text-[11px] font-medium mt-2 text-center text-zinc-600">
                  Scan on Android or browser on the same Wi-Fi
                </p>
              </div>
            )}
          </div>
        )}

        {data.logsDir && (
          <p className="text-[11px] pt-2 border-t font-mono" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
            Desktop logs: {data.logsDir}
          </p>
        )}
      </div>

      {desktopIntelligenceEnabled && <DesktopExperiencePanel />}
    </div>
  )
}
