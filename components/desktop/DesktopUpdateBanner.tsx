'use client'

import { useEffect, useState } from 'react'
import { CheckCircle2, Download, Loader2, RotateCw, Sparkles, X } from 'lucide-react'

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

export function DesktopUpdateBanner() {
  const [state, setState] = useState<DesktopUpdateBannerState | null>(null)
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const [sawActiveCheck, setSawActiveCheck] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.userAgent.includes('Electron')) {
      return
    }

    let cancelled = false
    async function poll() {
      try {
        const res = await fetch('/api/desktop/updates', { cache: 'no-store' })
        if (!res.ok || cancelled) return
        const json = (await res.json()) as DesktopUpdateBannerState
        if (!cancelled && json.desktopManaged) {
          if (json.status === 'checking') setSawActiveCheck(true)
          setState(json)
        }
      } catch {
        // ignore transient errors
      }
    }

    void poll()
    const timer = setInterval(() => void poll(), 10_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  if (!state || !state.desktopManaged) return null

  const showUpToDate = state.status === 'not-available' && sawActiveCheck
  if (
    state.status !== 'checking' &&
    state.status !== 'available' &&
    state.status !== 'downloading' &&
    state.status !== 'downloaded' &&
    !showUpToDate
  ) {
    return null
  }

  const key = `${state.status}-${state.availableVersion ?? state.currentVersion}`
  if (dismissedKey === key) return null

  async function triggerAction(action: 'download' | 'install') {
    setBusy(true)
    try {
      const res = await fetch('/api/desktop/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (res.ok && action === 'download') {
        const next = (await res.json()) as DesktopUpdateBannerState
        setState(next)
      }
    } finally {
      setBusy(false)
    }
  }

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
                      : 'Update Available'}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {state.status === 'not-available' || state.status === 'checking'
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void triggerAction('download')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white text-[12px] font-semibold hover:bg-blue-700 disabled:opacity-60"
            >
              <Download size={13} />
              Update Now
            </button>
            <button
              type="button"
              onClick={() => setDismissedKey(key)}
              className="px-3 py-2 rounded-xl text-[12px] font-medium border border-slate-200 dark:border-slate-700"
              style={{ color: 'var(--text-secondary)' }}
            >
              Remind Me Later
            </button>
          </div>
        </div>
      ) : null}

      {state.status === 'downloading' ? (
        <div className="mt-3">
          <div className="flex justify-between text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
            <span>Downloading update package...</span>
            <span className="font-semibold text-blue-600">{Math.round(state.downloadPercent)}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, state.downloadPercent))}%` }}
            />
          </div>
        </div>
      ) : null}

      {state.status === 'downloaded' ? (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void triggerAction('install')}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white text-[12px] font-semibold hover:bg-blue-700 disabled:opacity-60"
          >
            <Sparkles size={13} />
            {busy ? 'Restarting...' : 'Restart and Update'}
          </button>
          <button
            type="button"
            onClick={() => setDismissedKey(key)}
            className="px-3 py-2 rounded-xl text-[12px] font-medium border border-slate-200 dark:border-slate-700"
            style={{ color: 'var(--text-secondary)' }}
          >
            Later
          </button>
        </div>
      ) : null}
    </div>
  )
}
