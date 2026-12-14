'use client'

/**
 * UserProfileClient.tsx — Detailed per-user intelligence view.
 * Shows account info, sessions, login history, module usage, reliability, timeline.
 * Administrators see activity METADATA only — never private note/task content.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Monitor, Smartphone, Tablet, Globe, CheckCircle, XCircle,
  RefreshCw, Layers, Shield, Bell, ShieldAlert,
  HelpCircle, Wifi, WifiOff, Pause, Play, LogOut, Activity, Server,
} from 'lucide-react'
import {
  AdminCard, SectionHeader, StatCard, ErrorState, LoadingSpinner,
  EmptyState, StatusBadge,
} from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProfileData {
  generatedAt: string
  thresholds: { activeMinutes: number; recentMinutes: number }
  account: {
    name: string
    email: string
    publicId: string
    accountStatus: string
    emailVerified?: boolean
    timezone?: string
    lastLoginAt?: string | null
    lastActiveAt?: string | null
    createdAt: string
  }
  sessions: SessionItem[]
  activeSessionCount: number
  loginHistory: LoginItem[]
  usage: {
    mostUsedModule: string | null; mostUsedModuleLabel: string | null
    moduleVisits: ModuleVisit[]; lastSeenModule: string | null
    sectionViews: SectionView[]; dailyActivity: DailyActivity[]
  }
  reliability: {
    totalFailures: number; repeatedErrors: RepeatedError[]
    lastError: { module: string; errorCategory: string; errorMessage: string; timestamp: string } | null
  }
  timeline: TimelineEvent[]
  featureUsage?: {
    totalInteractions: number
    mostUsedFeature: { category: string; featureKey: string; label: string; interactions: number; lastUsedAt: string | null } | null
    leastUsedFeature: { category: string; featureKey: string; label: string; interactions: number; lastUsedAt: string | null } | null
    byCategory: {
      personal: Array<{ category: string; featureKey: string; label: string; interactions: number; lastUsedAt: string | null }>
      expenses: Array<{ category: string; featureKey: string; label: string; interactions: number; lastUsedAt: string | null }>
      academic: Array<{ category: string; featureKey: string; label: string; interactions: number; lastUsedAt: string | null }>
    }
  }
  platformUsage?: Record<string, number>
  notifications?: {
    total: number
    delivered: number
    failed: number
    pending: number
    deadLetter: number
    skipped?: number
    lastSuccessfulEmailAt?: string | null
    lastSuccessfulPushAt?: string | null
    preferences?: {
      pushAndInAppEnabled: boolean
      emailEnabled: boolean
      notificationsTested: boolean
      summaryDeliveryTime: string
      endOfDayTaskReminderEnabled: boolean
      endOfDayTaskReminderTime: string
    }
    registeredPushDevices?: Array<{
      id: string
      providerHost: string
      createdAt: string | null
    }>
    items: Array<{
      notificationId: string
      type: string
      channel: string
      status: string
      failureReason: string | null
      attempts: number
      lastAttemptAt: string | null
      sentAt: string | null
    }>
  }
  synchronization?: {
    lastSyncAt: string | null
    pendingCount: number
    failedCount: number
    lastError: string | null
  }
  systemHealth?: {
    schedulerLastRunAt: string | null
    authErrorsCount: number
  }
  systemIssues?: {
    total: number
    syncFailuresCount: number
    items: Array<{
      issueId: string
      scope: string
      category: string | null
      featureKey: string | null
      issueType: string
      failureReason: string | null
      status: 'open' | 'reviewed' | 'resolved'
      resolutionNote: string | null
      timestamp: string | null
    }>
  }
}

interface SessionItem {
  sessionId: string; status: string; estimated: boolean
  sessionStartedAt: string | null; lastSeenAt: string | null; lastModule: string | null
  platform?: string; appVersion?: string | null; currentRoute?: string | null
  syncStatus?: { lastSyncAt: string | null; pendingCount: number; failedCount: number; lastError: string | null } | null
  browser: string; browserVersion: string; os: string; osVersion: string
  deviceCategory: string; ip: string | null; ipSource: string
  approximateLocation: string | null; revokedAt: string | null; loggedOutAt: string | null
}

interface LoginItem {
  eventType: string; outcome: string; ip: string | null; deviceCategory: string; browser: string
  metadata: Record<string, unknown>; timestamp: string
}

interface ModuleVisit {
  module: string; moduleLabel: string; totalOps: number; successes: number; failures: number; lastActivity: string
}

interface SectionView { section: string; views: number; lastView: string }

interface DailyActivity { date: string; ops: number; failures: number }

interface RepeatedError { errorCategory: string; count: number; lastOccurrence: string }

interface TimelineEvent {
  module: string; operation: string; outcome: string; httpStatus: number | null
  errorCategory: string | null; errorMessage: string | null; source: string
  durationMs: number | null; correlationId: string | null; timestamp: string
}

// ── Small helpers ─────────────────────────────────────────────────────────────

function DeviceIcon({ cat }: { cat: string }) {
  const s = { color: 'var(--text-muted)', flexShrink: 0 } as const
  if (cat === 'mobile')  return <Smartphone size={12} style={s} />
  if (cat === 'tablet')  return <Tablet size={12} style={s} />
  if (cat === 'desktop') return <Monitor size={12} style={s} />
  return <HelpCircle size={12} style={s} />
}

function PresenceDot({ status }: { status: string }) {
  const c: Record<string, string> = { active: '#22c55e', idle: '#f59e0b', expired: '#9ca3af', revoked: '#ef4444', logged_out: '#6b7280' }
  return <span className="w-2 h-2 rounded-full inline-block" style={{ background: c[status] ?? '#9ca3af' }} />
}

const EVENT_LABELS: Record<string, string> = {
  login_success: 'Login', login_failure: 'Login Failed', logout: 'Logout',
  session_expired: 'Session Expired', session_revoked: 'Session Revoked',
  two_factor_enabled: '2FA Enabled', two_factor_disabled: '2FA Disabled',
  two_factor_challenge_failed: '2FA Failed', password_changed: 'Password Changed',
  permission_denied: 'Permission Denied',
}

// ── Main component ────────────────────────────────────────────────────────────

export function UserProfileClient({ publicId }: { publicId: string }) {
  const [data, setData]       = useState<ProfileData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [tab, setTab]         = useState<'usage' | 'notifications' | 'issues' | 'sessions' | 'security' | 'timeline'>('usage')
  const [retryingNotifId, setRetryingNotifId] = useState<string | null>(null)
  const [diagBanner, setDiagBanner] = useState<string | null>(null)
  const [tlModuleFilter, setTlModuleFilter] = useState('all')
  const [tlOutcomeFilter, setTlOutcomeFilter] = useState('all')
  const [tlDateFilter, setTlDateFilter] = useState('')
  const [livePaused, setLivePaused] = useState(false)
  const [connState, setConnState] = useState<'live' | 'reconnecting' | 'offline' | 'paused'>('live')
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [diagCheckResult, setDiagCheckResult] = useState<{
    checkedAt: string
    checks: Record<string, boolean | number>
  } | null>(null)
  const inFlightRef = useRef(false)

  const load = useCallback(async (mode: 'initial' | 'manual' | 'poll' = 'initial') => {
    if (inFlightRef.current && mode === 'poll') return
    inFlightRef.current = true
    if (mode === 'initial') setLoading(true)
    if (mode === 'manual') setRefreshing(true)
    try {
      const qs = mode === 'poll' ? '?silent=1' : ''
      const res  = await fetch(`/api/admin/user-profile/${encodeURIComponent(publicId)}${qs}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load profile')
      setData(json as ProfileData)
      setError(null)
      setConnState(livePaused ? 'paused' : 'live')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed'
      if (mode === 'initial') setError(msg)
      setConnState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting')
    } finally {
      inFlightRef.current = false
      setLoading(false)
      setRefreshing(false)
    }
  }, [publicId, livePaused])

  useEffect(() => { void load('initial') }, [load])

  useEffect(() => {
    if (livePaused) {
      setConnState('paused')
      return
    }
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void load('poll')
    }, 8000)
    return () => clearInterval(timer)
  }, [livePaused, load])

  const runAdminAction = async (payload: {
    action: 'revoke_session' | 'force_logout' | 'run_diagnostic_check'
    sessionId?: string
    reason?: string
  }) => {
    setActionBusy(payload.sessionId ? `revoke:${payload.sessionId}` : payload.action)
    setDiagBanner(null)
    try {
      const res = await fetch(`/api/admin/user-profile/${encodeURIComponent(publicId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Action failed')
      setDiagBanner(json.message ?? 'Action completed.')
      if (payload.action === 'run_diagnostic_check' && json.checks) {
        setDiagCheckResult({ checkedAt: json.checkedAt, checks: json.checks })
      }
      await load('manual')
    } catch (e) {
      setDiagBanner(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setActionBusy(null)
    }
  }

  const retryNotification = async (notificationId: string) => {
    setRetryingNotifId(notificationId)
    setDiagBanner(null)
    try {
      const res = await fetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', logId: notificationId, note: `Retried from user diagnostic profile (${publicId})` }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Retry failed')
      setDiagBanner(json.message ?? 'Notification queued for retry.')
      await load('manual')
    } catch (e) {
      setDiagBanner(e instanceof Error ? e.message : 'Retry failed')
    } finally {
      setRetryingNotifId(null)
    }
  }

  const updateIssueStatus = async (issueId: string, status: 'reviewed' | 'resolved') => {
    setDiagBanner(null)
    try {
      const res = await fetch('/api/admin/system-health/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issueId, status, resolutionNote: `Marked ${status} from user diagnostic profile (${publicId})` }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Update failed')
      setDiagBanner(`Issue marked as ${status}.`)
      await load('manual')
    } catch (e) {
      setDiagBanner(e instanceof Error ? e.message : 'Failed to update issue')
    }
  }

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
  if (error)   return <ErrorState message={error} />
  if (!data)   return null

  const { account, sessions, loginHistory, usage, reliability, timeline } = data

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-bold"
            style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}>
            {account.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h2 className="text-[17px] font-bold" style={{ color: 'var(--text-primary)' }}>{account.name}</h2>
            <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {account.email} · {account.publicId} · {account.emailVerified ? 'Email verified' : 'Email unverified'} · {account.timezone || 'UTC'}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
              Last login: {account.lastLoginAt ? formatRelativeTime(account.lastLoginAt) : 'No recorded login'} · Last active: {account.lastActiveAt ? formatRelativeTime(account.lastActiveAt) : 'No heartbeat'}
            </p>
          </div>
          <StatusBadge status={account.accountStatus} />
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <span
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] font-semibold"
            style={{
              background: connState === 'live' ? 'var(--success-dim)' : connState === 'reconnecting' ? 'var(--warning-dim)' : 'rgba(148,163,184,0.16)',
              color: connState === 'live' ? 'var(--success-text)' : connState === 'reconnecting' ? 'var(--warning-text)' : 'var(--text-muted)',
            }}
          >
            {connState === 'offline' ? <WifiOff size={11} /> : <Wifi size={11} />}
            {connState === 'live' ? 'Live (8s)' : connState === 'reconnecting' ? 'Reconnecting' : connState === 'paused' ? 'Paused' : 'Offline'}
          </span>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Updated {formatRelativeTime(data.generatedAt)}
          </span>
          <button
            type="button"
            onClick={() => setLivePaused((p) => !p)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
          >
            {livePaused ? <Play size={11} /> : <Pause size={11} />}
            {livePaused ? 'Resume' : 'Pause'}
          </button>
          <button onClick={() => void load('manual')} disabled={refreshing}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
            <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />Refresh
          </button>
          <button
            type="button"
            disabled={actionBusy !== null}
            onClick={() => void runAdminAction({ action: 'run_diagnostic_check' })}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium text-white disabled:opacity-50"
            style={{ background: 'var(--accent)' }}
          >
            <Activity size={12} />
            {actionBusy === 'run_diagnostic_check' ? 'Checking…' : 'Run Check'}
          </button>
          <button
            type="button"
            disabled={actionBusy !== null}
            onClick={() => {
              if (typeof window !== 'undefined' && window.confirm(`Force logout all sessions for ${account.name}?`)) {
                void runAdminAction({ action: 'force_logout', reason: 'Admin forced logout from User Diagnostics' })
              }
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium disabled:opacity-50"
            style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)', border: '1px solid var(--border)' }}
          >
            <LogOut size={12} />
            {actionBusy === 'force_logout' ? 'Logging out…' : 'Force Logout'}
          </button>
        </div>
      </div>

      {/* Note: activity metadata only */}
      <div className="flex items-start gap-2 text-[11px] px-1" style={{ color: 'var(--text-muted)' }}>
        <Shield size={12} className="shrink-0 mt-0.5" />
        Administrators see activity metadata only. Private note, task, and expense content is never included.
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <StatCard label="Active Sessions" value={data.activeSessionCount} icon={<Monitor size={16} />} color="success" />
        <StatCard label="Total Failures" value={reliability.totalFailures} icon={<XCircle size={16} />} color={reliability.totalFailures > 0 ? 'danger' : 'default'} />
        <StatCard label="Notif Failed" value={(data.notifications?.failed ?? 0) + (data.notifications?.deadLetter ?? 0)} icon={<Bell size={16} />} color={((data.notifications?.failed ?? 0) + (data.notifications?.deadLetter ?? 0)) > 0 ? 'warning' : 'default'} />
        <StatCard label="User Issues" value={data.systemIssues?.total ?? 0} icon={<ShieldAlert size={16} />} />
        <StatCard label="Top Feature" value={data.featureUsage?.mostUsedFeature?.label ?? usage.mostUsedModuleLabel ?? '—'} icon={<Layers size={16} />} color="info" />
      </div>

      {diagBanner && (
        <div className="px-3 py-2 rounded-xl text-xs font-medium bg-sky-500/10 text-sky-600 dark:text-sky-400">
          {diagBanner}
        </div>
      )}

      {/* Sync & System Health Live Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <AdminCard padding="sm">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <RefreshCw size={13} style={{ color: 'var(--accent)' }} /> Synchronization Status
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              Last sync: {data.synchronization?.lastSyncAt ? formatRelativeTime(data.synchronization.lastSyncAt) : 'No sync recorded'}
            </span>
          </div>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
            Pending: <strong>{data.synchronization?.pendingCount ?? 0}</strong> · Failed: <strong>{data.synchronization?.failedCount ?? 0}</strong>
            {data.synchronization?.lastError ? ` · Last error: ${data.synchronization.lastError}` : ''}
          </p>
        </AdminCard>
        <AdminCard padding="sm">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <Server size={13} style={{ color: 'var(--accent)' }} /> System &amp; Scheduler Health
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              Scheduler: {data.systemHealth?.schedulerLastRunAt ? formatRelativeTime(data.systemHealth.schedulerLastRunAt) : 'No runs'}
            </span>
          </div>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
            Auth errors (30d): <strong>{data.systemHealth?.authErrorsCount ?? 0}</strong> · Push devices: <strong>{data.notifications?.registeredPushDevices?.length ?? 0}</strong>
            {diagCheckResult ? ` · Check @ ${formatRelativeTime(diagCheckResult.checkedAt)}: OK` : ''}
          </p>
        </AdminCard>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 flex-wrap">
        {(['usage', 'notifications', 'issues', 'sessions', 'security', 'timeline'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className="px-3 py-1.5 rounded-lg text-[12px] font-medium capitalize transition-colors"
            style={{
              background: tab === t ? 'var(--accent)' : 'var(--glass-subtle-bg)',
              border: `1px solid ${tab === t ? 'var(--accent)' : 'var(--border)'}`,
              color: tab === t ? '#fff' : 'var(--text-secondary)',
            }}>{t}</button>
        ))}
      </div>

      {/* Tab: Usage */}
      {tab === 'usage' && (
        <div className="space-y-4">
          {data.featureUsage && (
            <AdminCard>
              <SectionHeader
                title="Feature Usage Breakdown"
                subtitle={`Total Interactions: ${data.featureUsage.totalInteractions} · Most Used: ${data.featureUsage.mostUsedFeature?.label ?? '—'} · Least Used: ${data.featureUsage.leastUsedFeature?.label ?? '—'}`}
              />
              {data.platformUsage && (
                <div className="flex flex-wrap gap-2 mb-4 text-xs">
                  {Object.entries(data.platformUsage).map(([plat, cnt]) => (
                    <span key={plat} className="px-2.5 py-1 rounded-lg border capitalize" style={{ borderColor: 'var(--border)' }}>
                      {plat}: <strong>{cnt}</strong>
                    </span>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(['personal', 'expenses', 'academic'] as const).map((cat) => (
                  <div key={cat} className="rounded-xl p-3 border" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-xs font-bold capitalize mb-2">{cat}</p>
                    {(data.featureUsage?.byCategory[cat]?.length ?? 0) === 0 ? (
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>No interactions yet</p>
                    ) : (
                      <div className="space-y-1">
                        {data.featureUsage!.byCategory[cat].map((f) => (
                          <div key={f.featureKey} className="flex justify-between text-xs">
                            <span>{f.label}</span>
                            <span className="font-semibold tabular-nums">{f.interactions}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </AdminCard>
          )}
          <AdminCard>
            <SectionHeader title="Module Usage (last 30 days)" subtitle="Operations recorded by server-side instrumentation" />
            {usage.moduleVisits.length === 0
              ? <EmptyState message="No module operations recorded yet." />
              : (
                <div className="space-y-2">
                  {usage.moduleVisits.map(m => (
                    <div key={m.module} className="flex items-center justify-between gap-3 py-2 border-b"
                      style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{m.moduleLabel}</span>
                        <span className="text-[11px] ml-2" style={{ color: 'var(--text-muted)' }}>
                          Last: {formatRelativeTime(m.lastActivity)}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span style={{ color: 'var(--text-secondary)' }}>{m.totalOps} ops</span>
                        <span style={{ color: 'var(--success-text)' }}>✓ {m.successes}</span>
                        {m.failures > 0 && <span style={{ color: 'var(--danger-text)' }}>✗ {m.failures}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )
            }
          </AdminCard>

          {reliability.totalFailures > 0 && (
            <AdminCard>
              <SectionHeader title="Reliability Issues" subtitle="Repeated errors in the last 30 days" />
              {reliability.repeatedErrors.length === 0
                ? <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>No repeated error patterns.</p>
                : (
                  <div className="space-y-2">
                    {reliability.repeatedErrors.map(e => (
                      <div key={e.errorCategory} className="flex items-center justify-between text-[12px] py-1.5 border-b"
                        style={{ borderColor: 'var(--border)' }}>
                        <span className="capitalize font-medium" style={{ color: 'var(--text-primary)' }}>
                          {e.errorCategory.replace(/_/g, ' ')}
                        </span>
                        <span className="flex items-center gap-2">
                          <span style={{ color: 'var(--danger-text)' }}>{e.count}×</span>
                          <span style={{ color: 'var(--text-muted)' }}>last {formatRelativeTime(e.lastOccurrence)}</span>
                        </span>
                      </div>
                    ))}
                    {reliability.lastError && (
                      <p className="text-[11px] mt-2" style={{ color: 'var(--text-muted)' }}>
                        Last error: [{reliability.lastError.module}] {reliability.lastError.errorMessage}
                      </p>
                    )}
                  </div>
                )
              }
            </AdminCard>
          )}
        </div>
      )}

      {/* Tab: Sessions */}
      {tab === 'sessions' && (
        <AdminCard padding="sm">
          <SectionHeader title="Recent Sessions (24h)" subtitle="One row per browser tab. * = estimated status" />
          {sessions.length === 0
            ? <EmptyState message="No active sessions in the last 24 hours." />
            : (
              <div className="space-y-2">
                {sessions.map((s, i) => (
                  <div key={i} className="flex flex-col gap-1.5 px-3 py-2.5 rounded-xl"
                    style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <span className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        <PresenceDot status={s.status} />
                        {s.status}{s.estimated ? '*' : ''}
                        {s.platform ? ` · ${s.platform === 'desktop' ? 'Windows' : s.platform}` : ''}
                        {s.appVersion ? ` v${s.appVersion}` : ''}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {s.lastSeenAt ? formatRelativeTime(s.lastSeenAt) : '—'}
                        </span>
                        {s.status !== 'revoked' && s.status !== 'logged_out' && (
                          <button
                            type="button"
                            disabled={actionBusy !== null}
                            onClick={() => {
                              if (typeof window !== 'undefined' && window.confirm('Revoke this session?')) {
                                void runAdminAction({
                                  action: 'revoke_session',
                                  sessionId: s.sessionId,
                                  reason: 'Revoked from User Diagnostics',
                                })
                              }
                            }}
                            className="px-2 py-0.5 rounded-lg text-[10.5px] font-semibold"
                            style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                          >
                            {actionBusy === `revoke:${s.sessionId}` ? 'Revoking…' : 'Revoke'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      <span className="flex items-center gap-1"><DeviceIcon cat={s.deviceCategory} /> {s.browser} · {s.os}</span>
                      {s.ip && <span className="flex items-center gap-1"><Globe size={11} />{s.ip}</span>}
                      {s.lastModule && <span className="flex items-center gap-1"><Layers size={11} />{s.lastModule}</span>}
                      {s.currentRoute && <span className="text-[10.5px] opacity-80">{s.currentRoute}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )
          }
        </AdminCard>
      )}

      {/* Tab: Security */}
      {tab === 'security' && (
        <AdminCard padding="sm">
          <SectionHeader title="Login & Security History (30d)" subtitle="From SecurityEvent records. No passwords or tokens included." />
          {loginHistory.length === 0
            ? <EmptyState message="No security events recorded in the last 30 days." />
            : (
              <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {loginHistory.map((e, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 py-2.5 flex-wrap">
                    <div className="flex items-center gap-2">
                      {e.outcome === 'success'
                        ? <CheckCircle size={13} style={{ color: 'var(--success)' }} />
                        : <XCircle size={13} style={{ color: 'var(--danger)' }} />
                      }
                      <span className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                        {EVENT_LABELS[e.eventType] ?? e.eventType.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {e.ip && <span className="flex items-center gap-1"><Globe size={11} />{e.ip}</span>}
                      <span>{e.browser} · {e.deviceCategory}</span>
                      <span>{formatRelativeTime(e.timestamp)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )
          }
        </AdminCard>
      )}

      {/* Tab: Notifications */}
      {tab === 'notifications' && (
        <AdminCard>
          <SectionHeader
            title="User Notification Delivery Diagnostics"
            subtitle={`Sent/Delivered: ${data.notifications?.delivered ?? 0} · Failed: ${data.notifications?.failed ?? 0} · Skipped: ${data.notifications?.skipped ?? 0} · Pending: ${data.notifications?.pending ?? 0} · Dead Letter: ${data.notifications?.deadLetter ?? 0}`}
          />
          {data.notifications?.preferences && (
            <div className="mb-3 p-3 rounded-xl border text-xs flex flex-wrap gap-3" style={{ borderColor: 'var(--border)' }}>
              <span>Push &amp; In-app: <strong>{data.notifications.preferences.pushAndInAppEnabled ? 'Enabled' : 'Disabled'}</strong></span>
              <span>Email: <strong>{data.notifications.preferences.emailEnabled ? 'Enabled' : 'Disabled'}</strong></span>
              <span>Daily Summary: <strong>{String(data.notifications.preferences.summaryDeliveryTime)}</strong></span>
              <span>EOD Task Reminder: <strong>{data.notifications.preferences.endOfDayTaskReminderEnabled ? String(data.notifications.preferences.endOfDayTaskReminderTime) : 'Disabled'}</strong></span>
              <span>Push Devices: <strong>{data.notifications.registeredPushDevices?.length ?? 0}</strong></span>
              <span>Last Email: <strong>{data.notifications.lastSuccessfulEmailAt ? formatRelativeTime(data.notifications.lastSuccessfulEmailAt) : 'Never'}</strong></span>
              <span>Last Push: <strong>{data.notifications.lastSuccessfulPushAt ? formatRelativeTime(data.notifications.lastSuccessfulPushAt) : 'Never'}</strong></span>
            </div>
          )}
          {!data.notifications || data.notifications.items.length === 0 ? (
            <EmptyState message="No notifications recorded for this user." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 px-3">Channel</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Failure Reason</th>
                    <th className="py-2 px-3 text-right">Attempts</th>
                    <th className="py-2 px-3">Last Attempt</th>
                    <th className="py-2 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.notifications.items.map((n) => (
                    <tr key={n.notificationId} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2 pr-3 capitalize">{n.type.replace(/_/g, ' ')}</td>
                      <td className="py-2 px-3 uppercase text-[10.5px] font-semibold">{n.channel.replace(/_/g, ' ')}</td>
                      <td className="py-2 px-3 capitalize">{n.status.replace(/_/g, ' ')}</td>
                      <td className="py-2 px-3 max-w-[220px] truncate" title={n.failureReason || ''}>{n.failureReason || '—'}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{n.attempts}</td>
                      <td className="py-2 px-3" style={{ color: 'var(--text-muted)' }}>{n.lastAttemptAt ? formatRelativeTime(n.lastAttemptAt) : '—'}</td>
                      <td className="py-2 pl-3 text-right">
                        {(n.status === 'failed' || n.status === 'dead_letter') && (
                          <button
                            type="button"
                            disabled={retryingNotifId === n.notificationId}
                            onClick={() => void retryNotification(n.notificationId)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-50"
                            style={{ background: 'var(--accent)' }}
                          >
                            {retryingNotifId === n.notificationId ? 'Retrying…' : 'Retry'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      )}

      {/* Tab: System Issues */}
      {tab === 'issues' && (
        <AdminCard>
          <SectionHeader
            title="User-Scoped System & Sync Issues"
            subtitle={`Sync Failures: ${data.systemIssues?.syncFailuresCount ?? 0} · Logged Issues: ${data.systemIssues?.total ?? 0}`}
          />
          {!data.systemIssues || data.systemIssues.items.length === 0 ? (
            <EmptyState message="No user-scoped system issues recorded." />
          ) : (
            <div className="space-y-2">
              {data.systemIssues.items.map((iss) => (
                <div key={iss.issueId} className="rounded-xl p-3 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold capitalize">{iss.issueType.replace(/_/g, ' ')}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize border" style={{ borderColor: 'var(--border)' }}>{iss.status}</span>
                      {iss.category && <span style={{ color: 'var(--text-muted)' }}>{iss.category}</span>}
                    </div>
                    {iss.failureReason && <p className="text-rose-500 font-mono">{iss.failureReason}</p>}
                    {iss.resolutionNote && <p style={{ color: 'var(--text-muted)' }}>Note: {iss.resolutionNote}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {iss.status === 'open' && (
                      <button type="button" onClick={() => void updateIssueStatus(iss.issueId, 'reviewed')} className="px-2.5 py-1 rounded-lg border text-[11px]" style={{ borderColor: 'var(--border)' }}>
                        Mark Reviewed
                      </button>
                    )}
                    {iss.status !== 'resolved' && (
                      <button type="button" onClick={() => void updateIssueStatus(iss.issueId, 'resolved')} className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white" style={{ background: 'var(--accent)' }}>
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      )}

      {/* Tab: Timeline */}
      {tab === 'timeline' && (
        <AdminCard padding="sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <SectionHeader title="Activity Timeline (last 100 events)" subtitle="Module operations. Content never included." />
            <div className="flex flex-wrap gap-2">
              <select value={tlModuleFilter} onChange={(e) => setTlModuleFilter(e.target.value)} className="rounded-lg px-2 py-1 text-xs border" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
                <option value="all">All Features</option>
                {Array.from(new Set(timeline.map((t) => t.module))).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <select value={tlOutcomeFilter} onChange={(e) => setTlOutcomeFilter(e.target.value)} className="rounded-lg px-2 py-1 text-xs border" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
                <option value="all">All Outcomes</option>
                <option value="success">Success</option>
                <option value="failure">Failure</option>
              </select>
              <input type="date" value={tlDateFilter} onChange={(e) => setTlDateFilter(e.target.value)} className="rounded-lg px-2 py-1 text-xs border" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }} />
            </div>
          </div>
          {timeline.filter((e) =>
            (tlModuleFilter === 'all' || e.module === tlModuleFilter) &&
            (tlOutcomeFilter === 'all' || e.outcome === tlOutcomeFilter) &&
            (!tlDateFilter || e.timestamp.slice(0, 10) === tlDateFilter)
          ).length === 0
            ? <EmptyState message="No module operations match your filters." />
            : (
              <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {timeline.filter((e) =>
                  (tlModuleFilter === 'all' || e.module === tlModuleFilter) &&
                  (tlOutcomeFilter === 'all' || e.outcome === tlOutcomeFilter) &&
                  (!tlDateFilter || e.timestamp.slice(0, 10) === tlDateFilter)
                ).map((e, i) => (
                  <div key={i} className="py-2 flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2">
                        {e.outcome === 'success'
                          ? <CheckCircle size={11} style={{ color: 'var(--success)' }} />
                          : <XCircle size={11} style={{ color: 'var(--danger)' }} />
                        }
                        <span className="text-[12px] font-medium capitalize" style={{ color: 'var(--text-primary)' }}>
                          {e.module} / {e.operation.replace(/_/g, ' ')}
                        </span>
                        {e.httpStatus && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded"
                            style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-muted)' }}>
                            {e.httpStatus}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(e.timestamp)}</span>
                    </div>
                    {e.errorMessage && (
                      <p className="text-[11px] ml-5" style={{ color: 'var(--danger-text)' }}>{e.errorMessage}</p>
                    )}
                    {e.durationMs != null && (
                      <p className="text-[10px] ml-5" style={{ color: 'var(--text-muted)' }}>{e.durationMs}ms</p>
                    )}
                  </div>
                ))}
              </div>
            )
          }
        </AdminCard>
      )}
    </div>
  )
}
