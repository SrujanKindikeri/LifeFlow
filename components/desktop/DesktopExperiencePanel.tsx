'use client'

import { useCallback, useEffect, useState } from 'react'
import { Monitor, Shield, Trash2, Plus, X, Sparkles } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

type FocusCat = 'study' | 'productive' | 'neutral' | 'distracted'

interface FocusPreferences {
  desktopFocusEnabled: boolean
  websiteTrackingEnabled: boolean
  studyTrackingPaused: boolean
  excludedApps: string[]
  dailyStudyGoalMinutes: number
  weeklyStudyGoalMinutes: number
  focusRetentionDays: number
  idleThresholdSeconds: number
  appCategories: Record<string, FocusCat>
}

interface AppUsageRow {
  appName: string
  category: FocusCat
  minutes: number
}

export function DesktopExperiencePanel() {
  const { success, error: toastError } = useToast()
  const [prefs, setPrefs] = useState<FocusPreferences | null>(null)
  const [globalEnabled, setGlobalEnabled] = useState(true)
  const [apps, setApps] = useState<AppUsageRow[]>([])
  const [newExcl, setNewExcl] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/focus/desktop?days=30', { cache: 'no-store' })
      if (!res.ok) return
      const json = await res.json()
      setGlobalEnabled(json.globalEnabled !== false)
      setPrefs(json.preferences)
      const map = new Map<string, AppUsageRow>()
      for (const s of json.summaries ?? []) {
        for (const item of s.appBreakdown ?? []) {
          const prev = map.get(item.appName) ?? {
            appName: item.appName,
            category: item.category,
            minutes: 0,
          }
          prev.minutes += Math.round((item.seconds || 0) / 60)
          prev.category = (json.preferences?.appCategories?.[item.appName.toLowerCase()] ??
            json.preferences?.appCategories?.[item.appName] ??
            item.category) as FocusCat
          map.set(item.appName, prev)
        }
      }
      setApps(Array.from(map.values()).sort((a, b) => b.minutes - a.minutes))
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function patchPrefs(patch: Partial<FocusPreferences>, msg?: string) {
    if (!globalEnabled) {
      toastError('Desktop Intelligence has been disabled by your administrator.')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/focus/desktop', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save preferences')
      setPrefs(json.preferences)
      if (msg) success(msg)
      await load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to save preferences')
    } finally {
      setSaving(false)
    }
  }

  async function clearHistory() {
    setSaving(true)
    try {
      const res = await fetch('/api/focus/desktop', { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to clear usage history')
      success('Desktop usage history cleared')
      await load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to clear usage history')
    } finally {
      setSaving(false)
    }
  }

  if (!prefs || !globalEnabled) return null

  return (
    <div className="glass rounded-2xl p-5 flex flex-col gap-4 mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Monitor size={16} className="text-blue-600" /> Desktop Experience &amp; Screen Usage
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Opt-in Windows foreground app duration &amp; idle tracking. Never captures screenshots, keystrokes, clipboard, or browser tabs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!globalEnabled && (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300">
              Disabled by Administrator
            </span>
          )}
          <GlassButton size="sm" variant="danger" loading={saving} onClick={() => void clearHistory()}>
            <Trash2 size={13} /> Clear Usage History
          </GlassButton>
        </div>
      </div>

      {!globalEnabled && (
        <div
          className="rounded-xl p-3 border text-xs"
          style={{ borderColor: 'rgba(239,68,68,0.28)', background: 'rgba(239,68,68,0.07)' }}
        >
          <p className="font-semibold text-rose-700 dark:text-rose-300">
            Desktop Intelligence has been disabled by your administrator.
          </p>
          <p className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Desktop monitoring and preference changes are locked while disabled. Your historical usage data and saved preferences are preserved.
          </p>
        </div>
      )}

      {/* Core Toggles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <label className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] cursor-pointer">
          <div>
            <p className="font-semibold">Screen Usage Monitoring</p>
            <p style={{ color: 'var(--text-muted)' }}>Track active vs idle time</p>
          </div>
          <input
            type="checkbox"
            checked={prefs.desktopFocusEnabled}
            onChange={(e) =>
              void patchPrefs(
                { desktopFocusEnabled: e.target.checked },
                e.target.checked ? 'Screen usage monitoring enabled' : 'Screen usage monitoring disabled',
              )
            }
          />
        </label>

        <label className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] cursor-pointer">
          <div>
            <p className="font-semibold">LifeFlow Website Tracking</p>
            <p style={{ color: 'var(--text-muted)' }}>Separate from desktop apps</p>
          </div>
          <input
            type="checkbox"
            checked={prefs.websiteTrackingEnabled}
            onChange={(e) =>
              void patchPrefs(
                { websiteTrackingEnabled: e.target.checked },
                e.target.checked ? 'Website tracking enabled' : 'Website tracking disabled',
              )
            }
          />
        </label>

        <label className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] cursor-pointer">
          <div>
            <p className="font-semibold">Pause Monitoring</p>
            <p style={{ color: 'var(--text-muted)' }}>Temporarily suspend collection</p>
          </div>
          <input
            type="checkbox"
            checked={prefs.studyTrackingPaused}
            onChange={(e) =>
              void patchPrefs(
                { studyTrackingPaused: e.target.checked },
                e.target.checked ? 'Monitoring paused' : 'Monitoring resumed',
              )
            }
          />
        </label>
      </div>

      {/* Idle Threshold & Retention */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="flex items-center justify-between p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08]">
          <span className="font-medium">Idle Detection Threshold</span>
          <select
            aria-label="Idle detection threshold"
            value={prefs.idleThresholdSeconds}
            onChange={(e) => void patchPrefs({ idleThresholdSeconds: Number(e.target.value) }, 'Idle threshold updated')}
            className="rounded-lg border border-black/10 dark:border-white/10 bg-transparent px-2 py-1 text-xs"
          >
            <option value={60}>1 minute</option>
            <option value={120}>2 minutes</option>
            <option value={180}>3 minutes</option>
            <option value={300}>5 minutes</option>
          </select>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08]">
          <span className="font-medium">Data Retention</span>
          <select
            aria-label="Focus data retention"
            value={prefs.focusRetentionDays}
            onChange={(e) => void patchPrefs({ focusRetentionDays: Number(e.target.value) }, 'Data retention updated')}
            className="rounded-lg border border-black/10 dark:border-white/10 bg-transparent px-2 py-1 text-xs"
          >
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
            <option value={180}>180 days</option>
            <option value={365}>365 days</option>
          </select>
        </div>
      </div>

      {/* Excluded Applications */}
      <div className="flex flex-col gap-2 text-xs">
        <p className="font-semibold flex items-center gap-1.5">
          <Shield size={13} /> Excluded Applications
        </p>
        <div className="flex gap-2">
          <input
            value={newExcl}
            onChange={(e) => setNewExcl(e.target.value)}
            placeholder="Process name (e.g. 1password, keepassxc)..."
            className="flex-1 rounded-xl border border-black/10 dark:border-white/10 bg-transparent px-3 py-1.5 text-xs outline-none"
          />
          <GlassButton
            size="sm"
            variant="secondary"
            onClick={() => {
              const clean = newExcl.trim()
              if (!clean) return
              const next = Array.from(new Set([...prefs.excludedApps, clean]))
              setNewExcl('')
              void patchPrefs({ excludedApps: next }, `Excluded ${clean}`)
            }}
          >
            <Plus size={13} /> Exclude
          </GlassButton>
        </div>
        {prefs.excludedApps.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {prefs.excludedApps.map((app) => (
              <span
                key={app}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08]"
              >
                {app}
                <button
                  type="button"
                  onClick={() =>
                    void patchPrefs({ excludedApps: prefs.excludedApps.filter((a) => a !== app) })
                  }
                  className="hover:text-red-500"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Application Category Management */}
      <div className="flex flex-col gap-2 text-xs">
        <p className="font-semibold flex items-center gap-1.5">
          <Sparkles size={13} /> Application Classifications (Recalculates History)
        </p>
        {apps.length === 0 ? (
          <p style={{ color: 'var(--text-muted)' }}>
            No desktop applications recorded yet. Enable Screen Usage Monitoring in the Windows app to classify observed apps.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
            {apps.map((a) => (
              <div
                key={a.appName}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08]"
              >
                <div className="min-w-0">
                  <p className="font-medium truncate">{a.appName}</p>
                  <p style={{ color: 'var(--text-muted)' }}>{a.minutes}m (30d)</p>
                </div>
                <select
                  aria-label={`Category for ${a.appName}`}
                  value={a.category}
                  onChange={(e) => {
                    const nextCats = {
                      ...prefs.appCategories,
                      [a.appName.toLowerCase()]: e.target.value as FocusCat,
                    }
                    void patchPrefs({ appCategories: nextCats }, `Classified ${a.appName} as ${e.target.value}`)
                  }}
                  className="rounded-lg border border-black/10 dark:border-white/10 bg-transparent px-2 py-1 text-xs"
                >
                  <option value="study">Study</option>
                  <option value="productive">Productive</option>
                  <option value="neutral">Neutral</option>
                  <option value="distracted">Distracting</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
