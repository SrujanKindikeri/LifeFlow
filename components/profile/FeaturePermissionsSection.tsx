'use client'

import { useCallback, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  SlidersHorizontal, Sparkles, RotateCcw, ShieldOff, CheckCircle2,
  EyeOff, ShieldCheck, Activity,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { LifeFlowFeatureCategory, LifeFlowFeatureKey } from '@/lib/features/catalog'

export interface FeatureStatusItem {
  key: LifeFlowFeatureKey
  label: string
  description: string
  category: LifeFlowFeatureCategory
  href: string
  aiDataDescription: string
  enabled: boolean
  aiAccessGranted: boolean
  aiPermission: {
    id: string
    scope: string
    purpose: string
    expiresAt: string | null
  } | null
}

export interface FeatureAuditLogItem {
  id: string
  featureKey: string
  action: string
  outcome: 'success' | 'denied'
  platform: string
  reason?: string | null
  createdAt: string
}

const CATEGORIES: LifeFlowFeatureCategory[] = ['Personal', 'Money', 'Academic', 'System']

export function useFeaturePermissionsState(shouldLoad = true) {
  const { success, error: toastError } = useToast()
  const [features, setFeatures] = useState<FeatureStatusItem[]>([])
  const [auditLogs, setAuditLogs] = useState<FeatureAuditLogItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/profile/features', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as {
        features: FeatureStatusItem[]
        auditLogs?: FeatureAuditLogItem[]
      }
      setFeatures(data.features ?? [])
      setAuditLogs(data.auditLogs ?? [])
      setLoadedOnce(true)
    } catch {
      // Non-fatal
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (shouldLoad && !loadedOnce) {
      void loadData()
    }
  }, [shouldLoad, loadedOnce, loadData])

  const broadcastFeatures = (nextEnabled: LifeFlowFeatureKey[]) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('lifeflow:features-updated', { detail: { enabledFeatures: nextEnabled } }))
    }
  }

  const toggleFeature = async (item: FeatureStatusItem) => {
    if (busyKey) return
    const nextEnabled = !item.enabled
    setBusyKey(`feat:${item.key}`)
    try {
      const res = await fetch('/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureKey: item.key, enabled: nextEnabled }),
      })
      const data = (await res.json().catch(() => ({}))) as { enabledFeatures?: LifeFlowFeatureKey[]; error?: string }
      if (!res.ok || !data.enabledFeatures) {
        toastError(data.error || 'Failed to update feature.')
        return
      }
      broadcastFeatures(data.enabledFeatures)
      success(nextEnabled ? `${item.label} enabled.` : `${item.label} hidden (data preserved).`)
      await loadData()
    } catch {
      toastError('Network error while updating feature.')
    } finally {
      setBusyKey(null)
    }
  }

  const restoreAllFeatures = async () => {
    if (busyKey) return
    setBusyKey('restore-all')
    try {
      const res = await fetch('/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreAll: true }),
      })
      const data = (await res.json().catch(() => ({}))) as { enabledFeatures?: LifeFlowFeatureKey[]; error?: string }
      if (!res.ok || !data.enabledFeatures) {
        toastError(data.error || 'Failed to restore features.')
        return
      }
      broadcastFeatures(data.enabledFeatures)
      success('All LifeFlow features restored.')
      await loadData()
    } catch {
      toastError('Network error while restoring features.')
    } finally {
      setBusyKey(null)
    }
  }

  const toggleAiPermission = async (item: FeatureStatusItem) => {
    if (busyKey) return
    setBusyKey(`ai:${item.key}`)
    try {
      const action = item.aiAccessGranted ? 'revoke' : 'grant'
      const res = await fetch('/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          featureKey: item.key,
          scope: 'persistent',
          purpose: `User ${action === 'grant' ? 'granted' : 'revoked'} AI access in Profile`,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Failed to update AI permission.')
        return
      }
      success(
        action === 'grant'
          ? `LifeFlow AI granted access to ${item.label}.`
          : `LifeFlow AI access to ${item.label} revoked immediately.`,
      )
      await loadData()
    } catch {
      toastError('Network error while updating AI permission.')
    } finally {
      setBusyKey(null)
    }
  }

  const revokeAllAi = async () => {
    if (busyKey) return
    setBusyKey('revoke-all-ai')
    try {
      const res = await fetch('/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', featureKey: 'all' }),
      })
      if (!res.ok) {
        toastError('Failed to revoke AI permissions.')
        return
      }
      success('All LifeFlow AI feature permissions revoked immediately.')
      await loadData()
    } catch {
      toastError('Network error while revoking AI permissions.')
    } finally {
      setBusyKey(null)
    }
  }

  return {
    features,
    auditLogs,
    loading,
    busyKey,
    toggleFeature,
    restoreAllFeatures,
    toggleAiPermission,
    revokeAllAi,
  }
}

export function MyFeaturesSection({
  features,
  loading,
  busyKey,
  onToggleFeature,
  onRestoreAll,
  variants,
}: {
  features: FeatureStatusItem[]
  loading: boolean
  busyKey: string | null
  onToggleFeature: (item: FeatureStatusItem) => Promise<void>
  onRestoreAll: () => Promise<void>
  variants?: import('framer-motion').Variants
}) {
  const enabledCount = features.filter((f) => f.enabled).length
  const hiddenCount = Math.max(0, features.length - enabledCount)

  return (
    <motion.section variants={variants} className="glass-elevated rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-2.5">
          <SlidersHorizontal size={15} className="text-[#007AFF]" />
          <div>
            <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              My Features
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {enabledCount} enabled · {hiddenCount} hidden · Hidden features keep all your data safely stored.
            </p>
          </div>
        </div>
        <GlassButton
          variant="secondary"
          size="sm"
          loading={busyKey === 'restore-all'}
          disabled={busyKey !== null || hiddenCount === 0}
          onClick={() => void onRestoreAll()}
        >
          <RotateCcw size={12} />
          Restore All Features
        </GlassButton>
      </div>

      <div className="p-5 space-y-5">
        {loading ? (
          <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
            Loading feature preferences...
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {CATEGORIES.map((cat) => {
              const group = features.filter((f) => f.category === cat)
              if (group.length === 0) return null
              return (
                <div key={cat} className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: 'var(--text-muted)' }}>
                  {cat}
                </p>
                <div className="rounded-xl border divide-y overflow-hidden" style={{ borderColor: 'var(--border)' }}>
                  {group.map((item) => (
                    <div
                      key={item.key}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white/40 dark:bg-zinc-900/35"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium" style={{ color: 'var(--text-primary)' }}>
                            {item.label}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                              item.enabled
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                : 'bg-black/[0.06] dark:bg-white/[0.1] opacity-75'
                            }`}
                          >
                            {item.enabled ? 'Enabled' : 'Hidden'}
                          </span>
                        </div>
                        <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                          {item.description}
                        </p>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.enabled}
                        aria-label={`Toggle ${item.label}`}
                        disabled={busyKey !== null}
                        onClick={() => void onToggleFeature(item)}
                        className={`relative w-10 h-6 rounded-full transition-colors shrink-0 ${
                          item.enabled ? 'bg-[#007AFF]' : 'bg-black/20 dark:bg-white/20'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                            item.enabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
          </div>
        )}
      </div>
    </motion.section>
  )
}

export function AiPermissionsSection({
  features,
  auditLogs,
  busyKey,
  onToggleAiPermission,
  onRevokeAllAi,
  variants,
}: {
  features: FeatureStatusItem[]
  auditLogs: FeatureAuditLogItem[]
  busyKey: string | null
  onToggleAiPermission: (item: FeatureStatusItem) => Promise<void>
  onRevokeAllAi: () => Promise<void>
  variants?: import('framer-motion').Variants
}) {
  const [showAudit, setShowAudit] = useState(false)

  const grantedList = features.filter((f) => f.aiAccessGranted)
  const deniedList = features.filter((f) => !f.aiAccessGranted)

  const renderPermissionRow = (item: FeatureStatusItem) => (
    <div
      key={item.key}
      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white/40 dark:bg-zinc-900/35"
      style={{ borderColor: 'var(--border)' }}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-medium" style={{ color: 'var(--text-primary)' }}>
            {item.label}
          </span>
          {!item.enabled ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] opacity-75">
              <EyeOff size={10} />
              Feature Hidden · AI Blocked
            </span>
          ) : item.aiAccessGranted ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 size={10} />
              AI Access Granted
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300">
              <ShieldCheck size={10} />
              AI Access Denied
            </span>
          )}
        </div>
        <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
          Data scope: {item.aiDataDescription}
        </p>
      </div>

      <GlassButton
        variant={item.aiAccessGranted ? 'danger' : 'secondary'}
        size="sm"
        disabled={!item.enabled || busyKey !== null}
        loading={busyKey === `ai:${item.key}`}
        onClick={() => void onToggleAiPermission(item)}
      >
        {item.aiAccessGranted ? 'Revoke' : 'Grant'}
      </GlassButton>
    </div>
  )

  return (
    <motion.section variants={variants} className="glass-elevated rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
        <div className="flex items-center gap-2.5">
          <Sparkles size={15} className="text-indigo-500" />
          <div>
            <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              LifeFlow AI Permissions
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {grantedList.length} granted · {deniedList.length} denied · Enabling a feature never grants automatic AI access.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton variant="ghost" size="sm" onClick={() => setShowAudit((v) => !v)}>
            <Activity size={12} />
            {showAudit ? 'Hide Audit' : 'Audit Log'}
          </GlassButton>
          {grantedList.length > 0 && (
            <GlassButton
              variant="danger"
              size="sm"
              loading={busyKey === 'revoke-all-ai'}
              disabled={busyKey !== null}
              onClick={() => void onRevokeAllAi()}
            >
              <ShieldOff size={12} />
              Revoke All
            </GlassButton>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {grantedList.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider px-1 text-emerald-600 dark:text-emerald-400">
              Granted Permissions ({grantedList.length})
            </p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {grantedList.map((item) => (
                <div key={item.key} className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border)' }}>
                  {renderPermissionRow(item)}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: 'var(--text-muted)' }}>
            Denied &amp; Blocked Permissions ({deniedList.length})
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {deniedList.map((item) => (
              <div key={item.key} className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--border)' }}>
                {renderPermissionRow(item)}
              </div>
            ))}
          </div>
        </div>

        {showAudit && (
          <div className="pt-2 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Recent Feature &amp; AI Permission Activity
            </p>
            {auditLogs.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>
                No permission changes recorded yet.
              </p>
            ) : (
              <div className="rounded-xl border divide-y max-h-56 overflow-y-auto text-[11px]" style={{ borderColor: 'var(--border)' }}>
                {auditLogs.map((l) => (
                  <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="truncate">
                      <strong className="capitalize">{l.action.replace(/_/g, ' ')}</strong> · {l.featureKey}
                      {l.reason ? ` (${l.reason})` : ''}
                    </span>
                    <span className={l.outcome === 'success' ? 'text-emerald-600 shrink-0' : 'text-rose-500 shrink-0'}>
                      {l.outcome} · {new Date(l.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </motion.section>
  )
}

export function FeaturePermissionsSection({ variants }: { variants?: import('framer-motion').Variants }) {
  const state = useFeaturePermissionsState()
  return (
    <div className="space-y-4">
      <MyFeaturesSection
        features={state.features}
        loading={state.loading}
        busyKey={state.busyKey}
        onToggleFeature={state.toggleFeature}
        onRestoreAll={state.restoreAllFeatures}
        variants={variants}
      />
      <AiPermissionsSection
        features={state.features}
        auditLogs={state.auditLogs}
        busyKey={state.busyKey}
        onToggleAiPermission={state.toggleAiPermission}
        onRevokeAllAi={state.revokeAllAi}
        variants={variants}
      />
    </div>
  )
}
