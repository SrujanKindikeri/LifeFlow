'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import {
  Users, Bell, Activity, Database, RefreshCw, AlertCircle,
  UserCheck, UserX, TrendingUp, Layers, Wallet, GraduationCap,
  ShieldAlert, ArrowRight,
} from 'lucide-react'
import {
  StatCard, AdminCard, SectionHeader, ErrorState,
  LoadingSpinner, StatusBadge,
} from '@/components/admin/AdminCard'
import { ActiveUsersLineChart } from '@/components/admin/FeatureUsageCharts'
import { formatRelativeTime } from '@/lib/utils'

interface OverviewData {
  generatedAt: string
  database:    { status: string; name: string }
  users: {
    total: number; active: number; deleted: number;
    emailVerified: number; notificationsTested: number;
    newLast24h: number; newLast30d: number
  }
  notifications: {
    last7Days: { pending: number; processing: number; sent: number; failed: number; skipped: number }
    workerStatus: string
    lastWorkerActivityAt: string | null
  }
  recentAdminActions: Array<{
    actorName: string; actorRole: string; action: string;
    result: string; target: unknown; at: string
  }>
}

interface UsageOverviewSlice {
  overview: {
    totalRegisteredUsers: number
    dau: number
    wau: number
    mau: number
    totalInteractions: number
    mostPopularFeature: { label: string; totalInteractions: number } | null
  }
  categories: {
    personal: { activeUsers: number; errorCount?: number; mostUsedFeature: { label: string } | null }
    expenses: { activeUsers: number; errorCount?: number; mostUsedFeature: { label: string } | null }
    academic: { activeUsers: number; errorCount?: number; mostUsedFeature: { label: string } | null }
  }
  featurePopularity: {
    bottom5: Array<{ label: string; totalInteractions: number }>
  }
  charts: {
    activeUsersTrend: Array<{ day: string; activeUsers: number; totalInteractions: number }>
  }
}

interface AttentionUser {
  lifeFlowId: string
  userName: string
  reason: string
  source: 'issue' | 'notification'
}

export function AdminOverviewClient() {
  const [data, setData]       = useState<OverviewData | null>(null)
  const [usageData, setUsageData] = useState<UsageOverviewSlice | null>(null)
  const [openIssuesCount, setOpenIssuesCount] = useState(0)
  const [failedNotifCount, setFailedNotifCount] = useState(0)
  const [attentionUsers, setAttentionUsers] = useState<AttentionUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    setError(null)
    try {
      const [ovRes, usageRes, issuesRes, notifRes] = await Promise.all([
        fetch('/api/admin/overview', { cache: 'no-store' }),
        fetch('/api/admin/analytics/feature-usage?preset=30d', { cache: 'no-store' }),
        fetch('/api/admin/system-health/issues?status=open&limit=5', { cache: 'no-store' }),
        fetch('/api/admin/notifications/monitoring?status=failed_or_dead&limit=5', { cache: 'no-store' }),
      ])
      const json = await ovRes.json()
      if (!ovRes.ok) throw new Error(json.error?.message ?? 'Failed to load overview')
      setData(json)

      if (usageRes.ok) {
        setUsageData(await usageRes.json())
      }

      const attn: AttentionUser[] = []
      const seenLf = new Set<string>()
      if (issuesRes.ok) {
        const ij = await issuesRes.json()
        setOpenIssuesCount(ij.summary?.openCount ?? 0)
        for (const iss of ij.issues ?? []) {
          if (iss.lifeFlowId && !seenLf.has(iss.lifeFlowId)) {
            seenLf.add(iss.lifeFlowId)
            attn.push({
              lifeFlowId: iss.lifeFlowId,
              userName: iss.userName || 'User',
              reason: iss.failureReason || iss.issueType,
              source: 'issue',
            })
          }
        }
      }
      if (notifRes.ok) {
        const nj = await notifRes.json()
        setFailedNotifCount((nj.summary?.failed ?? 0) + (nj.summary?.deadLetter ?? 0))
        for (const n of nj.notifications ?? []) {
          if (n.lifeFlowId && n.lifeFlowId !== 'LF-UNKNOWN' && !seenLf.has(n.lifeFlowId)) {
            seenLf.add(n.lifeFlowId)
            attn.push({
              lifeFlowId: n.lifeFlowId,
              userName: n.userName || 'User',
              reason: n.failureReason || 'Notification delivery failed',
              source: 'notification',
            })
          }
        }
      }
      setAttentionUsers(attn.slice(0, 6))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load overview data')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <LoadingSpinner size="lg" />
      </div>
    )
  }

  if (error) return <ErrorState message={error} />

  const d = data!
  const notif = d.notifications.last7Days
  const workerOk = d.notifications.workerStatus.startsWith('RUNNING')

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Last updated {formatRelativeTime(d.generatedAt)}
          </p>
        </div>
        <button
          onClick={() => load(true)}
          disabled={refreshing}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* DB / system status */}
      <AdminCard>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database size={14} style={{ color: d.database.status === 'connected' ? 'var(--success)' : 'var(--danger)' }} />
            <span className="text-[13px] font-medium" style={{ color: 'var(--text-primary)' }}>
              Database: {d.database.name}
            </span>
          </div>
          <StatusBadge status={d.database.status === 'connected' ? 'success' : 'failure'} />
        </div>
      </AdminCard>

      {/* User & Engagement stats */}
      <div>
        <SectionHeader title="Users & Active Engagement" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard label="Total Registered Users" value={usageData?.overview.totalRegisteredUsers ?? d.users.total} icon={<Users size={16} />} color="default" />
          <StatCard label="DAU / WAU / MAU" value={usageData ? `${usageData.overview.dau} / ${usageData.overview.wau} / ${usageData.overview.mau}` : `${d.users.active} active`} icon={<UserCheck size={16} />} color="success" />
          <StatCard label="Active Open Issues" value={openIssuesCount} icon={<ShieldAlert size={16} />} color={openIssuesCount > 0 ? 'warning' : 'default'} />
          <StatCard label="Failed Notifications" value={failedNotifCount} icon={<AlertCircle size={16} />} color={failedNotifCount > 0 ? 'danger' : 'default'} />
          <StatCard label="Most-Used Feature" value={usageData?.overview.mostPopularFeature?.label ?? '—'} icon={<TrendingUp size={16} />} color="info" />
          <StatCard label="Least-Used Feature" value={usageData?.featurePopularity.bottom5[0]?.label ?? '—'} icon={<TrendingUp size={16} />} />
          <StatCard label="New (30 days)" value={d.users.newLast30d} icon={<TrendingUp size={16} />} sub={`${d.users.newLast24h} today`} />
          <StatCard label="Deleted Accounts" value={d.users.deleted} icon={<UserX size={16} />} color="danger" />
        </div>
      </div>

      {/* Category Usage Cards (clickable to category pages) */}
      {usageData && (
        <div>
          <SectionHeader title="Category Analytics" subtitle="Click any category to inspect feature usage, users, and issues" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                key: 'personal',
                title: 'Personal',
                href: '/admin/analytics/personal',
                icon: Layers,
                activeUsers: usageData.categories.personal.activeUsers,
                top: usageData.categories.personal.mostUsedFeature?.label ?? '—',
                errors: usageData.categories.personal.errorCount ?? 0,
              },
              {
                key: 'expenses',
                title: 'Expenses',
                href: '/admin/analytics/expenses',
                icon: Wallet,
                activeUsers: usageData.categories.expenses.activeUsers,
                top: usageData.categories.expenses.mostUsedFeature?.label ?? '—',
                errors: usageData.categories.expenses.errorCount ?? 0,
              },
              {
                key: 'academic',
                title: 'Academic',
                href: '/admin/analytics/academic',
                icon: GraduationCap,
                activeUsers: usageData.categories.academic.activeUsers,
                top: usageData.categories.academic.mostUsedFeature?.label ?? '—',
                errors: usageData.categories.academic.errorCount ?? 0,
              },
            ].map((cat) => {
              const Icon = cat.icon
              return (
                <Link key={cat.key} href={cat.href} className="block group">
                  <AdminCard>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <Icon size={16} style={{ color: 'var(--accent)' }} />
                        <span className="text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>{cat.title}</span>
                      </div>
                      <ArrowRight size={14} className="opacity-50 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <p style={{ color: 'var(--text-muted)' }}>Active Users</p>
                        <p className="text-base font-bold tabular-nums">{cat.activeUsers}</p>
                      </div>
                      <div>
                        <p style={{ color: 'var(--text-muted)' }}>Top Feature</p>
                        <p className="font-semibold truncate">{cat.top}</p>
                      </div>
                      <div>
                        <p style={{ color: 'var(--text-muted)' }}>Issues</p>
                        <p className={`text-base font-bold tabular-nums ${cat.errors > 0 ? 'text-rose-500' : ''}`}>{cat.errors}</p>
                      </div>
                    </div>
                  </AdminCard>
                </Link>
              )
            })}
          </div>
        </div>
      )}

      {/* Overall Usage Trends & Users Requiring Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {usageData && <ActiveUsersLineChart data={usageData.charts.activeUsersTrend} />}
        <AdminCard>
          <SectionHeader title="Users Requiring Attention" subtitle="Accounts with open system issues or failed notifications" />
          {attentionUsers.length === 0 ? (
            <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
              No users currently flagged with open issues or failed deliveries.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {attentionUsers.map((u) => (
                <div key={u.lifeFlowId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Link href={`/admin/user-profiles/${u.lifeFlowId}`} className="font-mono font-semibold underline" style={{ color: 'var(--accent)' }}>
                        {u.lifeFlowId}
                      </Link>
                      <span className="font-medium truncate">{u.userName}</span>
                    </div>
                    <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>{u.reason}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize bg-rose-500/15 text-rose-600 shrink-0">
                    {u.source}
                  </span>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>

      {/* Notification stats */}
      <div>
        <SectionHeader
          title="Notifications (last 7 days)"
          subtitle={`Worker: ${d.notifications.workerStatus}`}
        />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatCard label="Sent"       value={notif.sent}       color="success" icon={<Bell size={16} />} />
          <StatCard label="Pending"    value={notif.pending}    color="warning" icon={<Bell size={16} />} />
          <StatCard label="Failed"     value={notif.failed}     color="danger"  icon={<AlertCircle size={16} />} />
          <StatCard label="Processing" value={notif.processing} color="info"    icon={<Activity size={16} />} />
          <StatCard label="Skipped"    value={notif.skipped}    color="default" icon={<Bell size={16} />} />
        </div>
        {!workerOk && (
          <div
            className="mt-3 rounded-xl px-4 py-3 text-[12px]"
            style={{ background: 'var(--warning-dim)', border: '1px solid rgba(217,119,6,0.20)', color: 'var(--warning-text)' }}
          >
            ⚠ Worker status: {d.notifications.workerStatus}
          </div>
        )}
      </div>

      {/* Recent admin actions */}
      <div>
        <SectionHeader title="Recent Admin Actions" />
        <AdminCard padding="sm">
          {d.recentAdminActions.length === 0 ? (
            <p className="text-[13px] text-center py-4" style={{ color: 'var(--text-muted)' }}>
              No admin actions recorded yet.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {d.recentAdminActions.map((action, i) => (
                <div key={i} className="flex items-center justify-between py-2.5 gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                      {action.actorName}
                      <span className="font-normal ml-1" style={{ color: 'var(--text-muted)' }}>
                        · {action.action.replace(/_/g, ' ')}
                      </span>
                    </p>
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {formatRelativeTime(action.at)}
                    </p>
                  </div>
                  <StatusBadge status={action.result} />
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>
    </div>
  )
}
