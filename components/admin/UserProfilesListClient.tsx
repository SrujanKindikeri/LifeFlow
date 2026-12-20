'use client'

/**
 * UserProfilesListClient.tsx — Live User Diagnostics overview & searchable user list.
 * Polls GET /api/admin/user-diagnostics every 8 seconds without resetting search, filters, or scroll.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Activity,
  AlertTriangle,
  Bell,
  ChevronRight,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react'
import {
  AdminCard,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  Pagination,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'

interface UserDiagRow {
  _id: string
  publicId: string
  name: string
  email: string
  accountStatus: string
  emailVerified: boolean
  createdAt: string
  presenceStatus: 'active' | 'idle' | 'inactive' | 'disconnected' | 'unknown'
  lastSeenAt: string | null
  activeSessionCount: number
  platforms: string[]
  notificationHealth: {
    failed24h: number
    sent24h: number
    pushDevices: number
  }
  syncHealth: {
    lastSyncAt: string | null
    pendingCount: number
    failedCount: number
    lastError: string | null
  }
  openIssuesCount: number
}

interface DiagnosticsListResponse {
  generatedAt: string
  thresholds: { activeMinutes: number; recentMinutes: number }
  systemOverview: {
    totalUsers: number
    activeUsers: number
    idleUsers: number
    inactiveUsers: number
    openIssues: number
    failedNotifications24h: number
    schedulerLastRunAt: string | null
  }
  users: UserDiagRow[]
  total: number
  page: number
  limit: number
  hasMore: boolean
}

type ConnectionState = 'live' | 'reconnecting' | 'offline' | 'paused'

const POLL_INTERVAL_MS = 8000

function PresenceBadge({ status }: { status: UserDiagRow['presenceStatus'] }) {
  const map = {
    active:       { bg: 'var(--success-dim)', text: 'var(--success-text)', dot: '#22c55e', label: 'Active*' },
    idle:         { bg: 'var(--warning-dim)', text: 'var(--warning-text)', dot: '#f59e0b', label: 'Idle*' },
    inactive:     { bg: 'rgba(148,163,184,0.14)', text: 'var(--text-muted)', dot: '#94a3b8', label: 'Inactive' },
    disconnected: { bg: 'rgba(148,163,184,0.14)', text: 'var(--text-muted)', dot: '#64748b', label: 'Disconnected' },
    unknown:      { bg: 'rgba(148,163,184,0.10)', text: 'var(--text-faint)', dot: '#94a3b8', label: 'Unknown' },
  }[status]

  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide"
      style={{ background: map.bg, color: map.text }}
      title="Estimated from latest verified client heartbeat"
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${status === 'active' ? 'animate-pulse' : ''}`}
        style={{ background: map.dot }}
      />
      {map.label}
    </span>
  )
}

export function UserProfilesListClient() {
  const router = useRouter()
  const [data, setData] = useState<DiagnosticsListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'idle' | 'issues'>('all')
  const [livePaused, setLivePaused] = useState(false)
  const [connState, setConnState] = useState<ConnectionState>('live')
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)

  const inFlightRef = useRef(false)

  const load = useCallback(
    async (mode: 'initial' | 'manual' | 'poll' = 'initial') => {
      if (inFlightRef.current && mode === 'poll') return
      inFlightRef.current = true
      if (mode === 'initial') setLoading(true)
      if (mode === 'manual') setRefreshing(true)

      try {
        const p = new URLSearchParams({
          page: String(page),
          limit: '25',
          status: statusFilter,
        })
        if (search.trim()) p.set('q', search.trim())
        const res = await fetch(`/api/admin/user-diagnostics?${p}`, { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load diagnostics')
        setData(json as DiagnosticsListResponse)
        setError(null)
        setLastUpdatedAt((json as DiagnosticsListResponse).generatedAt)
        setConnState(livePaused ? 'paused' : 'live')
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to load diagnostics'
        if (mode === 'initial') setError(msg)
        setConnState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting')
      } finally {
        inFlightRef.current = false
        setLoading(false)
        setRefreshing(false)
      }
    },
    [page, search, statusFilter, livePaused],
  )

  useEffect(() => {
    void load('initial')
  }, [load])

  useEffect(() => {
    if (livePaused) {
      setConnState('paused')
      return
    }
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void load('poll')
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [livePaused, load])

  const users = data?.users ?? []
  const overview = data?.systemOverview

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader
          title="User Diagnostics"
          subtitle="Live user presence, platform health, sync state, and notification diagnostics"
        />

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold"
            style={{
              background:
                connState === 'live'
                  ? 'var(--success-dim)'
                  : connState === 'reconnecting'
                    ? 'var(--warning-dim)'
                    : 'rgba(148,163,184,0.16)',
              color:
                connState === 'live'
                  ? 'var(--success-text)'
                  : connState === 'reconnecting'
                    ? 'var(--warning-text)'
                    : 'var(--text-muted)',
            }}
          >
            {connState === 'offline' ? <WifiOff size={12} /> : <Wifi size={12} />}
            {connState === 'live'
              ? 'Live (8s)'
              : connState === 'reconnecting'
                ? 'Reconnecting'
                : connState === 'paused'
                  ? 'Paused'
                  : 'Offline'}
          </span>

          {lastUpdatedAt && (
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Updated {formatRelativeTime(lastUpdatedAt)}
            </span>
          )}

          <button
            type="button"
            onClick={() => setLivePaused((p) => !p)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
          >
            {livePaused ? <Play size={11} /> : <Pause size={11} />}
            {livePaused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            onClick={() => void load('manual')}
            disabled={refreshing || loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Live System Status Overview */}
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatCard label="Total Users" value={overview.totalUsers} icon={<Activity size={14} />} />
          <StatCard label="Active Now*" value={overview.activeUsers} icon={<Wifi size={14} />} />
          <StatCard label="Idle*" value={overview.idleUsers} icon={<Monitor size={14} />} />
          <StatCard label="Open Issues / Failed 24h" value={`${overview.openIssues} / ${overview.failedNotifications24h}`} icon={<AlertTriangle size={14} />} />
          <StatCard
            label="Scheduler Heartbeat"
            value={overview.schedulerLastRunAt ? formatRelativeTime(overview.schedulerLastRunAt) : 'No runs'}
            icon={<Server size={14} />}
          />
        </div>
      )}

      {/* Search + Status Filters */}
      <AdminCard padding="sm">
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="flex items-center gap-2 flex-1 min-w-0 w-full sm:min-w-[220px]"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', borderRadius: 10, padding: '6px 10px' }}
          >
            <Search size={13} style={{ color: 'var(--text-muted)' }} />
            <input
              placeholder="Search by name, email, or LifeFlow ID…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="flex-1 bg-transparent text-[12px] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: 'all', label: 'All Users' },
                { key: 'active', label: 'Active' },
                { key: 'idle', label: 'Idle' },
                { key: 'issues', label: 'With Issues' },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(tab.key)
                    setPage(1)
                  }}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold"
                  style={{
                    background: active ? 'var(--accent)' : 'var(--glass-subtle-bg)',
                    color: active ? '#fff' : 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>
      </AdminCard>

      {/* User Diagnostic Rows */}
      <AdminCard padding="sm">
        {loading ? (
          <div className="flex justify-center py-12"><LoadingSpinner /></div>
        ) : error ? (
          <ErrorState message={error} />
        ) : users.length === 0 ? (
          <EmptyState message="No users match your current filter." />
        ) : (
          <>
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {users.map((u) => (
                <button
                  key={u._id}
                  onClick={() => router.push(`/admin/user-profiles/${encodeURIComponent(u.publicId)}`)}
                  className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 px-2 rounded-xl transition-colors text-left hover:brightness-105"
                  style={{ background: 'transparent' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
                      style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                      aria-hidden="true"
                    >
                      {u.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {u.name}
                        </p>
                        <PresenceBadge status={u.presenceStatus} />
                        <StatusBadge status={u.accountStatus} />
                      </div>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {u.email} · {u.publicId} · {u.lastSeenAt ? `Last seen ${formatRelativeTime(u.lastSeenAt)}` : 'No heartbeat recorded'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {u.platforms.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold uppercase"
                        style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                      >
                        {p === 'android' ? <Smartphone size={10} /> : <Monitor size={10} />}
                        {p === 'desktop' ? 'Windows' : p}
                      </span>
                    ))}

                    <span
                      className="inline-flex items-center gap-1 text-[11px]"
                      style={{ color: u.notificationHealth.failed24h > 0 ? 'var(--danger-text)' : 'var(--text-muted)' }}
                    >
                      <Bell size={11} />
                      {u.notificationHealth.failed24h > 0
                        ? `${u.notificationHealth.failed24h} failed`
                        : `${u.notificationHealth.pushDevices} push`}
                    </span>

                    {(u.syncHealth.pendingCount > 0 || u.syncHealth.failedCount > 0) && (
                      <span className="text-[11px] font-medium" style={{ color: 'var(--warning-text)' }}>
                        Sync: {u.syncHealth.pendingCount} pending / {u.syncHealth.failedCount} err
                      </span>
                    )}

                    {u.openIssuesCount > 0 && (
                      <span className="text-[11px] font-semibold" style={{ color: 'var(--danger-text)' }}>
                        {u.openIssuesCount} issue(s)
                      </span>
                    )}

                    <ChevronRight size={13} style={{ color: 'var(--text-muted)' }} />
                  </div>
                </button>
              ))}
            </div>
            <Pagination
              page={page}
              total={data?.total ?? 0}
              limit={25}
              hasMore={Boolean(data?.hasMore)}
              onPrev={() => setPage((p) => Math.max(1, p - 1))}
              onNext={() => setPage((p) => p + 1)}
            />
          </>
        )}
      </AdminCard>
    </div>
  )
}
