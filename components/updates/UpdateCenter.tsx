'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Smartphone,
  WifiOff,
} from 'lucide-react'
import {
  fetchDesktopUpdateState,
  getElectronDesktopBridge,
  isElectronRenderer,
  runDesktopUpdateAction,
  type DesktopUpdateBridgeState,
} from '@/lib/desktop/clientBridge'

interface CentralizedRelease {
  version: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  releaseDate: string
  downloadUrl: string
  minimumSupportedVersion: string
  mandatory: boolean
}

interface UpdateCheckResponse {
  platform: 'windows' | 'android'
  deviceId: string
  installedVersion: string
  buildNumber: number
  lastCheckedAt: string
  updateAvailable: boolean
  shouldShowPopup: boolean
  mandatory: boolean
  mandatoryReason: string | null
  latestRelease: CentralizedRelease | null
}

const DESKTOP_DEVICE_ID_KEY = 'lifeflow:desktop:deviceId'

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'web-update-center'
  try {
    const existing = window.localStorage.getItem(DESKTOP_DEVICE_ID_KEY)
    if (existing) return existing
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `win-${crypto.randomUUID()}`
        : `win-${Date.now()}`
    window.localStorage.setItem(DESKTOP_DEVICE_ID_KEY, next)
    return next
  } catch {
    return 'win-update-center'
  }
}

function deriveBuildNumber(version: string): number {
  const parts = version.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  return (parts[0] ?? 0) * 10000 + (parts[1] ?? 0) * 100 + (parts[2] ?? 0)
}

export function UpdateCenter() {
  const searchParams = useSearchParams()
  const queryPlatform = searchParams.get('platform')
  const isElectron = isElectronRenderer()

  const [selectedPlatform, setSelectedPlatform] = useState<'windows' | 'android'>(() =>
    queryPlatform === 'android' ? 'android' : 'windows',
  )
  const [desktopState, setDesktopState] = useState<DesktopUpdateBridgeState | null>(null)
  const [centralCheck, setCentralCheck] = useState<UpdateCheckResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [busyAction, setBusyAction] = useState<'download' | 'install' | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)

  const refreshAll = useCallback(
    async (manual = false) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setErrorMsg('You are offline. Connect to the internet to check for updates.')
        setLoading(false)
        setChecking(false)
        return
      }
      if (manual) setChecking(true)
      setErrorMsg(null)
      try {
        let installedVer: string | null = null
        if (selectedPlatform === 'windows' && isElectron) {
          const ds = await fetchDesktopUpdateState().catch((err) => {
            setErrorMsg(err instanceof Error ? err.message : 'Unable to read desktop app version.')
            return null
          })
          if (ds) {
            setDesktopState(ds)
            installedVer = ds.currentVersion
          }
        }

        if (selectedPlatform === 'windows' && installedVer) {
          const res = await fetch('/api/app-updates/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              platform: 'windows',
              installedVersion: installedVer,
              buildNumber: deriveBuildNumber(installedVer),
              deviceId: getOrCreateDeviceId(),
              manual,
            }),
            signal: AbortSignal.timeout(10_000),
          })
          if (!res.ok) {
            const err = (await res.json().catch(() => ({}))) as { error?: string }
            throw new Error(err.error || `Update check failed (${res.status})`)
          }
          setCentralCheck((await res.json()) as UpdateCheckResponse)
        } else if (selectedPlatform === 'android' || !isElectron) {
          // Query latest published release record via check with baseline 0.0.0 when viewing from Web
          const res = await fetch('/api/app-updates/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              platform: selectedPlatform,
              installedVersion: '0.0.0',
              buildNumber: 1,
              deviceId: `web-viewer-${selectedPlatform}`,
              manual,
            }),
            signal: AbortSignal.timeout(10_000),
          })
          if (res.ok) {
            setCentralCheck((await res.json()) as UpdateCheckResponse)
          }
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to check for updates.')
      } finally {
        setLoading(false)
        setChecking(false)
      }
    },
    [isElectron, selectedPlatform],
  )

  useEffect(() => {
    void refreshAll(false)
  }, [refreshAll])

  useEffect(() => {
    const bridge = getElectronDesktopBridge()
    if (!bridge?.updates?.onStateChange) return
    return bridge.updates.onStateChange((next) => {
      setDesktopState(next)
    })
  }, [])

  useEffect(() => {
    if (desktopState?.status !== 'downloading') return
    const timer = setInterval(() => {
      void fetchDesktopUpdateState()
        .then((next) => setDesktopState(next))
        .catch(() => undefined)
    }, 1_000)
    return () => clearInterval(timer)
  }, [desktopState?.status])

  const handleDesktopCheck = async () => {
    setChecking(true)
    setErrorMsg(null)
    setStatusBanner(null)
    try {
      if (isElectron) {
        const next = (await runDesktopUpdateAction('check')) as DesktopUpdateBridgeState
        setDesktopState(next)
      }
      await refreshAll(true)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to check for updates.')
    } finally {
      setChecking(false)
    }
  }

  const handleDownload = async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setErrorMsg('You are offline. Reconnect before downloading updates.')
      return
    }
    const targetVer = desktopState?.availableVersion || centralCheck?.latestRelease?.version
    setBusyAction('download')
    setErrorMsg(null)
    setStatusBanner(null)
    try {
      if (targetVer && selectedPlatform === 'windows') {
        void fetch('/api/app-updates/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'windows',
            deviceId: getOrCreateDeviceId(),
            action: 'download_started',
            version: targetVer,
          }),
        }).catch(() => undefined)
      }

      if (selectedPlatform === 'windows' && isElectron && desktopState?.isPackaged) {
        const res = (await runDesktopUpdateAction('download')) as DesktopUpdateBridgeState
        setDesktopState(res)
        if (res.status === 'error' || res.error) {
          throw new Error(res.error || 'Download failed.')
        }
        setStatusBanner('Downloading update package...')
        return
      }

      if (centralCheck?.latestRelease?.downloadUrl) {
        window.open(centralCheck.latestRelease.downloadUrl, '_blank', 'noopener,noreferrer')
        setStatusBanner(
          selectedPlatform === 'android'
            ? 'Opened Android APK download. Install the APK on your Android device.'
            : 'Opened installer download in browser.',
        )
      } else {
        throw new Error('No published download URL is available.')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to download update.'
      setErrorMsg(msg)
      if (targetVer && selectedPlatform === 'windows') {
        void fetch('/api/app-updates/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'windows',
            deviceId: getOrCreateDeviceId(),
            action: 'download_failed',
            version: targetVer,
            error: msg,
          }),
        }).catch(() => undefined)
      }
    } finally {
      setBusyAction(null)
    }
  }

  const handleInstallAndRestart = async () => {
    setBusyAction('install')
    setErrorMsg(null)
    try {
      const targetVer = desktopState?.availableVersion || centralCheck?.latestRelease?.version
      if (targetVer) {
        void fetch('/api/app-updates/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'windows',
            deviceId: getOrCreateDeviceId(),
            action: 'install_started',
            version: targetVer,
          }),
        }).catch(() => undefined)
      }
      const res = (await runDesktopUpdateAction('install')) as { ok?: boolean; error?: string }
      if (res && res.ok === false) {
        throw new Error(res.error || 'Unable to launch installer.')
      }
      setStatusBanner('Restarting LifeFlow Desktop to apply update...')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Installation failed.')
    } finally {
      setBusyAction(null)
    }
  }

  const rel = centralCheck?.latestRelease
  const installedVersionDisplay =
    selectedPlatform === 'windows'
      ? isElectron
        ? desktopState?.currentVersion
          ? `v${desktopState.currentVersion}`
          : loading
            ? 'Checking…'
            : 'Unavailable'
        : 'Web session (Desktop not attached)'
      : 'Managed in LifeFlow Android app'

  const latestVersionDisplay =
    desktopState?.availableVersion
      ? `v${desktopState.availableVersion}`
      : rel?.version
        ? `v${rel.version}`
        : 'None published'

  const updateAvailable =
    selectedPlatform === 'windows' && isElectron
      ? Boolean(centralCheck?.updateAvailable || desktopState?.status === 'available' || desktopState?.status === 'downloading' || desktopState?.status === 'downloaded')
      : Boolean(rel)

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            LifeFlow Update Center
          </h1>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Check installed versions, inspect release notes, download verified updates, and install safely.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleDesktopCheck()}
          disabled={checking}
          className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
          {checking ? 'Checking…' : 'Check for Updates'}
        </button>
      </div>

      {/* Platform Selector */}
      <div className="inline-flex p-1 rounded-xl glass border" style={{ borderColor: 'var(--border)' }}>
        <button
          type="button"
          onClick={() => setSelectedPlatform('windows')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
            selectedPlatform === 'windows' ? 'bg-blue-600 text-white' : ''
          }`}
        >
          <Monitor size={14} /> Windows Desktop
        </button>
        <button
          type="button"
          onClick={() => setSelectedPlatform('android')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
            selectedPlatform === 'android' ? 'bg-emerald-600 text-white' : ''
          }`}
        >
          <Smartphone size={14} /> Android APK
        </button>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-2xl p-4 border border-rose-500/30 bg-rose-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
            {typeof navigator !== 'undefined' && navigator.onLine === false ? (
              <WifiOff size={16} className="shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            )}
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleDesktopCheck()}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {statusBanner && (
        <div className="rounded-2xl p-3.5 border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{statusBanner}</span>
        </div>
      )}

      {/* Version Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl p-4 border glass" style={{ borderColor: 'var(--border)' }}>
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Installed Version</p>
          <p className="text-base font-bold font-mono mt-1" style={{ color: 'var(--text-primary)' }}>
            {installedVersionDisplay}
          </p>
        </div>
        <div className="rounded-2xl p-4 border glass" style={{ borderColor: 'var(--border)' }}>
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Latest Available</p>
          <p className="text-base font-bold font-mono mt-1 text-blue-600">
            {latestVersionDisplay}
          </p>
        </div>
        <div className="rounded-2xl p-4 border glass" style={{ borderColor: 'var(--border)' }}>
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Minimum Supported</p>
          <p className="text-base font-bold font-mono mt-1" style={{ color: 'var(--text-primary)' }}>
            {rel?.minimumSupportedVersion ? `v${rel.minimumSupportedVersion}` : '—'}
          </p>
        </div>
        <div className="rounded-2xl p-4 border glass" style={{ borderColor: 'var(--border)' }}>
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Update Status</p>
          <p className="text-sm font-semibold mt-1 capitalize" style={{ color: 'var(--text-primary)' }}>
            {desktopState?.status === 'downloaded'
              ? 'Ready to install'
              : desktopState?.status === 'downloading'
                ? `Downloading (${Math.round(desktopState.downloadPercent)}%)`
                : updateAvailable
                  ? 'Update available'
                  : 'Up to date'}
          </p>
        </div>
      </div>

      {/* Release Notes & Actions Card */}
      <div className="rounded-2xl p-5 border glass-elevated space-y-4" style={{ borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              {rel?.title || `LifeFlow ${selectedPlatform === 'windows' ? 'Windows Desktop' : 'Android'}`}
            </h2>
            {rel?.releaseDate && (
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Published {new Date(rel.releaseDate).toLocaleDateString()} · Build {rel.buildNumber}
              </p>
            )}
          </div>
          {centralCheck?.mandatory && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <ShieldCheck size={13} /> Mandatory Update
            </span>
          )}
        </div>

        {centralCheck?.mandatoryReason && (
          <p className="text-xs rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-amber-700 dark:text-amber-300">
            {centralCheck.mandatoryReason}
          </p>
        )}

        {rel?.releaseNotes && rel.releaseNotes.length > 0 ? (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--text-muted)' }}>
              Release Notes
            </p>
            <ul className="space-y-1.5 text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
              {rel.releaseNotes.map((note, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {loading ? 'Loading release information…' : 'No newer release notes available.'}
          </p>
        )}

        {desktopState?.status === 'downloading' && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
              <span>Downloading update…</span>
              <span>{Math.round(desktopState.downloadPercent)}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(4, desktopState.downloadPercent))}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {desktopState?.status === 'downloaded' && selectedPlatform === 'windows' ? (
            <button
              type="button"
              disabled={busyAction === 'install'}
              onClick={() => void handleInstallAndRestart()}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {busyAction === 'install' ? <Loader2 size={14} className="animate-spin" /> : <RotateCw size={14} />}
              Install and Restart
            </button>
          ) : (
            updateAvailable && (
              <button
                type="button"
                disabled={busyAction === 'download' || desktopState?.status === 'downloading'}
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {busyAction === 'download' || desktopState?.status === 'downloading' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Download size={14} />
                )}
                {desktopState?.status === 'error'
                  ? 'Retry Download'
                  : selectedPlatform === 'android'
                    ? 'Download Android APK'
                    : 'Download Update'}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  )
}
