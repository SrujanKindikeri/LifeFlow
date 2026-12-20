'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react'

interface DesktopUpdateBannerState {
  desktopManaged?: boolean
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  isPackaged: boolean
  currentVersion: string
  availableVersion: string | null
  releaseNotes?: string | null
  downloadPercent: number
  error: string | null
}

interface CentralizedReleaseInfo {
  version: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  releaseDate: string
  downloadUrl: string
  minimumSupportedVersion: string
  mandatory: boolean
}

interface CentralizedUpdateCheckResponse {
  platform: 'windows' | 'android'
  deviceId: string
  installedVersion: string
  updateAvailable: boolean
  shouldShowPopup: boolean
  mandatory: boolean
  mandatoryReason: string | null
  latestRelease: CentralizedReleaseInfo | null
}

function deriveBuildNumber(version: string): number {
  const parts = version.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  return (parts[0] ?? 0) * 10000 + (parts[1] ?? 0) * 100 + (parts[2] ?? 0)
}

const DESKTOP_DEVICE_ID_KEY = 'lifeflow:desktop:deviceId'

function getOrCreateDesktopDeviceId(): string {
  if (typeof window === 'undefined') return 'desktop-ssr'
  try {
    const existing = window.localStorage.getItem(DESKTOP_DEVICE_ID_KEY)
    if (existing) return existing
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `win-${crypto.randomUUID()}`
        : `win-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(DESKTOP_DEVICE_ID_KEY, generated)
    return generated
  } catch {
    return 'win-default-device'
  }
}

export function DesktopUpdateBanner() {
  const [state, setState] = useState<DesktopUpdateBannerState | null>(null)
  const [centralUpdate, setCentralUpdate] = useState<CentralizedUpdateCheckResponse | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [sawActiveCheck, setSawActiveCheck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reportedStatusKey, setReportedStatusKey] = useState<string | null>(null)

  const checkCentralizedUpdate = useCallback(
    async (installedVersion: string, manual = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (manual) {
          setSawActiveCheck(true)
          setState((prev) =>
            prev
              ? { ...prev, status: 'error', error: 'You are offline. Connect to the internet to check for updates.' }
              : prev,
          )
        }
        return
      }
      try {
        const deviceId = getOrCreateDesktopDeviceId()
        const res = await fetch('/api/app-updates/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'windows',
            installedVersion,
            buildNumber: deriveBuildNumber(installedVersion),
            deviceId,
            manual,
          }),
        })
        if (!res.ok) return
        const data = (await res.json()) as CentralizedUpdateCheckResponse
        setCentralUpdate(data)
      } catch {
        // ignore transient network failures
      }
    },
    [],
  )

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.userAgent.includes('Electron')) {
      return
    }

    let cancelled = false
    let checkedOnce = false

    async function poll() {
      try {
        const res = await fetch('/api/desktop/updates', { cache: 'no-store' })
        if (!res.ok || cancelled) return
        const json = (await res.json()) as DesktopUpdateBannerState
        if (!cancelled && json.desktopManaged) {
          if (json.status === 'checking') setSawActiveCheck(true)
          setState(json)
          if (!checkedOnce && json.currentVersion) {
            checkedOnce = true
            void checkCentralizedUpdate(json.currentVersion, false)
          }
        }
      } catch {
        // ignore transient errors
      }
    }

    void poll()
    const pollTimer = setInterval(() => void poll(), 10_000)
    const centralTimer = setInterval(() => {
      if (state?.currentVersion) {
        void checkCentralizedUpdate(state.currentVersion, false)
      }
    }, 30 * 60 * 1000)

    const onManualCheck = () => {
      setDismissedKey(null)
      setSawActiveCheck(true)
      setCentralUpdate((prev) =>
        prev?.updateAvailable ? { ...prev, shouldShowPopup: true } : prev,
      )
      if (state?.currentVersion) {
        void checkCentralizedUpdate(state.currentVersion, true)
      }
      void fetch('/api/desktop/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check' }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((next: DesktopUpdateBannerState | null) => {
          if (next?.desktopManaged) {
            setState(next)
            if (next.currentVersion && !state?.currentVersion) {
              void checkCentralizedUpdate(next.currentVersion, true)
            }
          }
        })
        .catch(() => undefined)
    }
    window.addEventListener('lifeflow:check-app-updates', onManualCheck)
    window.addEventListener('lifeflow:open-app-update', onManualCheck)

    return () => {
      cancelled = true
      clearInterval(pollTimer)
      clearInterval(centralTimer)
      window.removeEventListener('lifeflow:check-app-updates', onManualCheck)
      window.removeEventListener('lifeflow:open-app-update', onManualCheck)
    }
  }, [checkCentralizedUpdate, state?.currentVersion])

  useEffect(() => {
    const targetVer = state?.availableVersion || centralUpdate?.latestRelease?.version
    if (!targetVer || !state) return
    if (state.status !== 'downloaded' && state.status !== 'error') return
    const key = `${state.status}:${targetVer}`
    if (reportedStatusKey === key) return
    setReportedStatusKey(key)
    void fetch('/api/app-updates/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: 'windows',
        deviceId: getOrCreateDesktopDeviceId(),
        action: state.status === 'downloaded' ? 'download_succeeded' : 'download_failed',
        version: targetVer,
        error: state.status === 'error' ? state.error ?? 'Desktop download failed.' : undefined,
      }),
    }).catch(() => undefined)
  }, [state, centralUpdate?.latestRelease?.version, reportedStatusKey])

  if (typeof navigator === 'undefined' || !navigator.userAgent.includes('Electron')) {
    return null
  }

  const showCentralModal =
    Boolean(centralUpdate?.updateAvailable && centralUpdate?.shouldShowPopup && centralUpdate?.latestRelease) &&
    state?.status !== 'downloading' &&
    state?.status !== 'downloaded'

  async function handleRemindLater() {
    if (!centralUpdate?.latestRelease || centralUpdate.mandatory) return
    const ver = centralUpdate.latestRelease.version
    setCentralUpdate((prev) => (prev ? { ...prev, shouldShowPopup: false } : prev))
    try {
      await fetch('/api/app-updates/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'windows',
          deviceId: getOrCreateDesktopDeviceId(),
          action: 'dismiss',
          version: ver,
        }),
      })
    } catch {
      // ignore
    }
  }

  async function handleCentralUpdateNow() {
    if (!centralUpdate?.latestRelease) return
    setBusy(true)
    try {
      await fetch('/api/app-updates/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'windows',
          deviceId: getOrCreateDesktopDeviceId(),
          action: 'download_started',
          version: centralUpdate.latestRelease.version,
        }),
      }).catch(() => undefined)

      if (state?.desktopManaged && state?.isPackaged) {
        const res = await fetch('/api/desktop/updates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'download' }),
        })
        if (res.ok) {
          const next = (await res.json()) as DesktopUpdateBannerState
          setState(next)
          setCentralUpdate((prev) => (prev ? { ...prev, shouldShowPopup: false } : prev))
          return
        }
      }
      window.open(centralUpdate.latestRelease.downloadUrl, '_blank', 'noopener,noreferrer')
    } finally {
      setBusy(false)
    }
  }

  async function triggerDesktopAction(action: 'check' | 'download' | 'install') {
    setBusy(true)
    try {
      const res = await fetch('/api/desktop/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (res.ok && (action === 'download' || action === 'check')) {
        const next = (await res.json()) as DesktopUpdateBannerState
        setState(next)
      }
    } finally {
      setBusy(false)
    }
  }

  if (showCentralModal && centralUpdate?.latestRelease) {
    const rel = centralUpdate.latestRelease
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="LifeFlow update available"
        className="fixed bottom-4 right-4 z-50 w-[380px] max-w-[calc(100vw-2rem)] rounded-2xl p-5 shadow-2xl border"
        style={{
          background: 'var(--glass-floating-bg, #ffffff)',
          borderColor: 'rgba(52, 120, 246, 0.28)',
          backdropFilter: 'blur(24px)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div>
              <p className="text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>
                A new LifeFlow update is available!
              </p>
              <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                LifeFlow v{rel.version} · Installed v{centralUpdate.installedVersion}
              </p>
            </div>
          </div>
          {!centralUpdate.mandatory && (
            <button
              type="button"
              onClick={() => void handleRemindLater()}
              className="p-1 rounded-lg hover:bg-black/5"
              aria-label="Remind me later"
            >
              <X size={15} style={{ color: 'var(--text-muted)' }} />
            </button>
          )}
        </div>

        {centralUpdate.mandatory && centralUpdate.mandatoryReason && (
          <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-start gap-2">
            <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
            <p className="text-[11.5px] text-amber-800">{centralUpdate.mandatoryReason}</p>
          </div>
        )}

        {rel.releaseNotes.length > 0 && (
          <div className="mt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
              What&apos;s new
            </p>
            <ul className="space-y-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
              {rel.releaseNotes.slice(0, 6).map((note, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCentralUpdateNow()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-2.5 px-3 disabled:opacity-60"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            Download Update
          </button>
          {!centralUpdate.mandatory && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRemindLater()}
              className="rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium py-2.5 px-3"
              style={{ color: 'var(--text-secondary)' }}
            >
              Later
            </button>
          )}
        </div>
      </div>
    )
  }

  if (!state || !state.desktopManaged) return null

  const showUpToDate = state.status === 'not-available' && sawActiveCheck
  const showError = state.status === 'error' && (sawActiveCheck || Boolean(state.error))
  if (
    state.status !== 'checking' &&
    state.status !== 'available' &&
    state.status !== 'downloading' &&
    state.status !== 'downloaded' &&
    !showUpToDate &&
    !showError
  ) {
    return null
  }

  const key = `${state.status}-${state.availableVersion ?? state.currentVersion}`
  if (dismissedKey === key) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 w-[350px] max-w-[calc(100vw-2rem)] rounded-2xl p-4 shadow-xl border"
      style={{
        background: 'var(--glass-floating-bg, #ffffff)',
        borderColor: 'rgba(37, 99, 235, 0.25)',
        backdropFilter: 'blur(24px)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-blue-600/10 text-blue-600 flex items-center justify-center flex-shrink-0">
            {state.status === 'checking' ? (
              <Loader2 size={16} className="animate-spin" />
            ) : state.status === 'downloaded' ? (
              <RotateCw size={16} />
            ) : state.status === 'not-available' ? (
              <CheckCircle2 size={16} className="text-emerald-600" />
            ) : state.status === 'error' ? (
              <AlertTriangle size={16} className="text-rose-500" />
            ) : (
              <Download size={16} />
            )}
          </div>
          <div>
            <p className="text-[13px] font-bold" style={{ color: 'var(--text-primary)' }}>
              {state.status === 'checking'
                ? 'Checking for Updates'
                : state.status === 'downloaded'
                  ? 'Ready to Install'
                  : state.status === 'downloading'
                    ? 'Downloading Update'
                    : state.status === 'not-available'
                      ? 'LifeFlow is Up to Date'
                      : state.status === 'error'
                        ? 'Update Check Failed'
                        : 'Update Available'}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {state.status === 'not-available' || state.status === 'checking' || state.status === 'error'
                ? `Installed version v${state.currentVersion}`
                : `v${state.currentVersion} → v${state.availableVersion ?? 'latest'}`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissedKey(key)}
          className="p-1 rounded-lg hover:bg-black/5"
          aria-label="Dismiss"
        >
          <X size={14} style={{ color: 'var(--text-muted)' }} />
        </button>
      </div>

      {state.status === 'available' ? (
        <div className="mt-2.5">
          {state.releaseNotes ? (
            <p className="text-[11.5px] line-clamp-2 mb-2.5" style={{ color: 'var(--text-secondary)' }}>
              {state.releaseNotes}
            </p>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerDesktopAction('download')}
            className="w-full py-1.5 px-3 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? 'Starting download...' : `Download Update (v${state.availableVersion ?? ''})`}
          </button>
        </div>
      ) : null}

      {state.status === 'downloading' ? (
        <div className="mt-2.5">
          <div className="h-1.5 rounded-full overflow-hidden bg-slate-200">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${Math.min(100, Math.max(4, state.downloadPercent))}%` }}
            />
          </div>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Downloading update... {Math.round(state.downloadPercent)}%
          </p>
        </div>
      ) : null}

      {state.status === 'error' ? (
        <div className="mt-2.5 space-y-2">
          <p className="text-[11.5px] text-rose-500">
            {state.error || 'Could not reach the update server.'}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerDesktopAction('check')}
            className="w-full py-1.5 px-3 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? 'Retrying...' : 'Retry Update Check'}
          </button>
        </div>
      ) : null}

      {state.status === 'downloaded' ? (
        <div className="mt-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerDesktopAction('install')}
            className="w-full py-1.5 px-3 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 flex items-center justify-center gap-1.5"
          >
            <Sparkles size={13} />
            Restart & Install
          </button>
        </div>
      ) : null}
    </div>
  )
}
