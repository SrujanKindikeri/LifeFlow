'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Users, Activity, Sparkles, AlertTriangle, TrendingUp,
  Search, ChevronLeft, ChevronRight, RefreshCw, CheckCircle2,
} from 'lucide-react'
import {
  AdminCard,
  ErrorState,
  LoadingSpinner,
  SectionHeader,
  StatCard,
} from '@/components/admin/AdminCard'
import {
  ActiveUsersLineChart,
  FeaturePopularityHorizontalChart,
} from '@/components/admin/FeatureUsageCharts'

type CategoryKey = 'personal' | 'expenses' | 'academic'
type Preset = 'today' | '7d' | '30d' | '90d' | 'custom'

interface FeatureMetricRow {
  featureKey: string
  label: string
  uniqueUsers: number
  totalInteractions: number
  createdCount: number
  completedCount: number
  adoptionPct: number
  failedOps: number
  syncFailures: number
  notificationFailures: number
  usersWithIssues: number
}

interface CategoryUserRow {
  userId: string
  lifeFlowId: string
  userName: string
  userEmail: string
  accountStatus: string
  featuresUsed: string[]
  topFeature: string
  totalInteractions: number
  lastActivityAt: string | null
  issuesDetected: number
}

interface CategoryIssueRow {
  issueId: string
  source: 'system_issue' | 'notification'
  scope: 'user' | 'global'
  lifeFlowId: string | null
  userName: string
  category: string
  featureKey: string
  featureLabel: string
  issueType: string
  failureReason: string | null
  status: 'open' | 'reviewed' | 'resolved'
  resolutionNote: string | null
  timestamp: string
}

interface CategoryPayload {
  category: CategoryKey
  overview: {
    totalUsers: number
    activeUsers: number
    totalInteractions: number
    usagePct: number
    usersExperiencingIssues: number
    dau: number
    wau: number
    mau: number
    mostUsedFeature: FeatureMetricRow | null
    leastUsedFeature: FeatureMetricRow | null
  }
  features: FeatureMetricRow[]
  trend: Array<{ day: string; totalInteractions: number; activeUsers: number }>
  users: CategoryUserRow[]
  userPagination: { page: number; limit: number; total: number; totalPages: number }
  issues: CategoryIssueRow[]
}

const CATEGORY_TITLES: Record<CategoryKey, { title: string; subtitle: string }> = {
  personal: {
    title: 'Personal Analytics',
    subtitle: 'Notes, Tasks, Habits, Projects, Calendar, Vault, Drafts, and Weekly Planning',
  },
  expenses: {
    title: 'Expenses & Money Analytics',
    subtitle: 'Expenses, Subscriptions, Budgets, Savings Goals, Money Tracker, and People (aggregate metrics only)',
  },
  academic: {
    title: 'Academic Analytics',
    subtitle: 'Timetable, Attendance, Assignments, Exams, Grades, Study, Flashcards, Career, and Placement',
  },
}

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  reviewed: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  resolved: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
}

export function CategoryAnalyticsClient({ category }: { category: CategoryKey }) {
  const [preset, setPreset] = useState<Preset>('30d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')

  const [search, setSearch] = useState('')
  const [featureFilter, setFeatureFilter] = useState('all')
  const [issueOnly, setIssueOnly] = useState(false)
  const [issueType, setIssueType] = useState('all')
  const [issueStatus, setIssueStatus] = useState('all')
  const [page, setPage] = useState(1)

  const [data, setData] = useState<CategoryPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [updatingIssueId, setUpdatingIssueId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    if (preset === 'custom' && (!customFrom || !customTo)) return
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        preset,
        page: String(page),
        limit: '25',
        tzOffsetMinutes: String(new Date().getTimezoneOffset()),
      })
      if (preset === 'custom' && customFrom && customTo) {
        qs.set('from', customFrom)
        qs.set('to', customTo)
      }
      if (search.trim()) qs.set('search', search.trim())
      if (featureFilter !== 'all') qs.set('feature', featureFilter)
      if (issueOnly) qs.set('issueOnly', 'true')
      if (issueType !== 'all') qs.set('issueType', issueType)
      if (issueStatus !== 'all') qs.set('issueStatus', issueStatus)

      const res = await fetch(`/api/admin/analytics/category/${category}?${qs.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load category analytics')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load category analytics')
    } finally {
      setLoading(false)
    }
  }, [category, preset, customFrom, customTo, search, featureFilter, issueOnly, issueType, issueStatus, page])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleResolveIssue = async (issueId: string, status: 'reviewed' | 'resolved') => {
    setUpdatingIssueId(issueId)
    try {
      const res = await fetch('/api/admin/system-health/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId,
          status,
          resolutionNote: `Updated to ${status} from ${category} analytics`,
        }),
      })
      if (res.ok) await loadData()
    } finally {
      setUpdatingIssueId(null)
    }
  }

  const meta = CATEGORY_TITLES[category]

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SectionHeader title={meta.title} subtitle={meta.subtitle} />

        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { key: 'today', label: 'Today' },
            { key: '7d', label: 'Last 7 days' },
            { key: '30d', label: 'Last 30 days' },
            { key: '90d', label: 'Last 90 days' },
            { key: 'custom', label: 'Custom' },
          ] as Array<{ key: Preset; label: string }>).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setPreset(item.key)
                setPage(1)
              }}
              className="rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                background: preset === item.key ? 'var(--accent)' : 'var(--bg-surface)',
                color: preset === item.key ? '#FFFFFF' : 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              {item.label}
            </button>
          ))}

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 ml-1">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-xl px-2.5 py-1.5 text-xs border flex items-center gap-1"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <RefreshCw size={12} />
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      ) : error ? (
        <ErrorState message={error} />
      ) : data ? (
        <>
          {/* 1. TOP OVERVIEW CARDS */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Total Registered Users" value={data.overview.totalUsers} icon={<Users size={15} />} />
            <StatCard label="Active Users in Category" value={data.overview.activeUsers} icon={<Activity size={15} />} color="success" />
            <StatCard label="Total Interactions" value={data.overview.totalInteractions} icon={<Sparkles size={15} />} color="info" />
            <StatCard label="Category Adoption %" value={`${data.overview.usagePct}%`} icon={<TrendingUp size={15} />} />
            <StatCard
              label="Users With Issues"
              value={data.overview.usersExperiencingIssues}
              icon={<AlertTriangle size={15} />}
              color={data.overview.usersExperiencingIssues > 0 ? 'warning' : 'default'}
            />
            <StatCard
              label="DAU / WAU / MAU"
              value={`${data.overview.dau} / ${data.overview.wau} / ${data.overview.mau}`}
              icon={<Activity size={15} />}
            />
            <StatCard
              label="Most-Used Feature"
              value={data.overview.mostUsedFeature?.label ?? 'None'}
              icon={<TrendingUp size={15} />}
              color="success"
            />
            <StatCard
              label="Least-Used Feature"
              value={data.overview.leastUsedFeature?.label ?? 'None'}
              icon={<TrendingUp size={15} />}
            />
          </div>

          {/* 2. CHARTS: USAGE OVER TIME & FEATURE COMPARISON */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ActiveUsersLineChart data={data.trend} />
            <FeaturePopularityHorizontalChart
              data={data.features.map((f) => ({
                featureKey: f.featureKey,
                label: f.label,
                category,
                totalInteractions: f.totalInteractions,
                uniqueUsers: f.uniqueUsers,
              }))}
            />
          </div>

          {/* 3. FEATURE-BY-FEATURE COMPARISON */}
          <AdminCard>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Feature-by-Feature Analysis
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Unique users, total interactions, creation/completion counts, and operational failures
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">Feature</th>
                    <th className="py-2 px-3 text-right">Unique Users</th>
                    <th className="py-2 px-3 text-right">Interactions</th>
                    <th className="py-2 px-3 text-right">Created / Completed</th>
                    <th className="py-2 px-3 text-right">Adoption %</th>
                    <th className="py-2 px-3 text-right">Failed Ops</th>
                    <th className="py-2 px-3 text-right">Sync Issues</th>
                    <th className="py-2 px-3 text-right">Notif Fails</th>
                    <th className="py-2 pl-3 text-right">Users w/ Issues</th>
                  </tr>
                </thead>
                <tbody>
                  {data.features.map((f) => (
                    <tr key={f.featureKey} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2.5 pr-3 font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {f.label}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{f.uniqueUsers}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{f.totalInteractions}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {f.createdCount} / {f.completedCount}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{f.adoptionPct}%</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        <span className={f.failedOps > 0 ? 'text-rose-500 font-semibold' : ''}>{f.failedOps}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        <span className={f.syncFailures > 0 ? 'text-amber-600 font-semibold' : ''}>{f.syncFailures}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        <span className={f.notificationFailures > 0 ? 'text-rose-500 font-semibold' : ''}>{f.notificationFailures}</span>
                      </td>
                      <td className="py-2.5 pl-3 text-right tabular-nums">{f.usersWithIssues}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AdminCard>

          {/* 4. USER-LEVEL ANALYSIS TABLE */}
          <AdminCard>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div>
                <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  User-Level Activity
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Click any LifeFlow User ID to open their full diagnostic profile
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value)
                      setPage(1)
                    }}
                    placeholder="Search LF-XXXXXXXX or name…"
                    className="rounded-xl pl-8 pr-3 py-1.5 text-xs border"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                  />
                </div>

                <select
                  value={featureFilter}
                  onChange={(e) => {
                    setFeatureFilter(e.target.value)
                    setPage(1)
                  }}
                  className="rounded-xl px-2.5 py-1.5 text-xs border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  <option value="all">All Features</option>
                  {data.features.map((f) => (
                    <option key={f.featureKey} value={f.featureKey}>{f.label}</option>
                  ))}
                </select>

                <label className="flex items-center gap-1.5 text-xs cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={issueOnly}
                    onChange={(e) => {
                      setIssueOnly(e.target.checked)
                      setPage(1)
                    }}
                  />
                  Issues only
                </label>
              </div>
            </div>

            {data.users.length === 0 ? (
              <p className="py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                No user activity matches the current filters.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                        <th className="py-2 pr-3">LifeFlow User ID</th>
                        <th className="py-2 px-3">User Name</th>
                        <th className="py-2 px-3">Top Feature</th>
                        <th className="py-2 px-3 text-right">Interactions</th>
                        <th className="py-2 px-3">Last Activity</th>
                        <th className="py-2 px-3">Account Status</th>
                        <th className="py-2 pl-3 text-right">Issues Detected</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.users.map((u) => (
                        <tr key={u.userId} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                          <td className="py-2.5 pr-3 font-mono text-[11px]">
                            <Link
                              href={`/admin/user-profiles/${u.lifeFlowId}`}
                              className="underline font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              {u.lifeFlowId}
                            </Link>
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{u.userName}</p>
                            <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{u.userEmail}</p>
                          </td>
                          <td className="py-2.5 px-3">{u.topFeature}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{u.totalInteractions}</td>
                          <td className="py-2.5 px-3" style={{ color: 'var(--text-muted)' }}>
                            {u.lastActivityAt ? new Date(u.lastActivityAt).toLocaleString() : 'Never'}
                          </td>
                          <td className="py-2.5 px-3 capitalize">{u.accountStatus}</td>
                          <td className="py-2.5 pl-3 text-right">
                            {u.issuesDetected > 0 ? (
                              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-rose-500/15 text-rose-600">
                                {u.issuesDetected}
                              </span>
                            ) : (
                              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>0</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {data.userPagination.totalPages > 1 && (
                  <div className="flex items-center justify-between pt-3 text-xs">
                    <span style={{ color: 'var(--text-muted)' }}>
                      Page {data.userPagination.page} of {data.userPagination.totalPages} ({data.userPagination.total} users)
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 rounded-lg border disabled:opacity-40"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={page >= data.userPagination.totalPages}
                        onClick={() => setPage((p) => p + 1)}
                        className="px-2.5 py-1 rounded-lg border disabled:opacity-40"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </AdminCard>

          {/* 5. ERRORS & ISSUE MONITORING FOR THIS CATEGORY */}
          <AdminCard>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div>
                <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Category Errors & Issue Monitoring
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Notification failures, failed operations, sync errors, and API issues in {category}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={issueType}
                  onChange={(e) => setIssueType(e.target.value)}
                  className="rounded-xl px-2.5 py-1.5 text-xs border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  <option value="all">All Issue Types</option>
                  <option value="api_error">API Error</option>
                  <option value="sync_failure">Sync Failure</option>
                  <option value="email_delivery_error">Email Delivery Error</option>
                  <option value="push_notification_error">Push Notification Error</option>
                  <option value="database_error">Database Error</option>
                  <option value="job_failure">Job Failure</option>
                </select>

                <select
                  value={issueStatus}
                  onChange={(e) => setIssueStatus(e.target.value)}
                  className="rounded-xl px-2.5 py-1.5 text-xs border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  <option value="all">All Statuses</option>
                  <option value="open">Open</option>
                  <option value="reviewed">Reviewed</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>
            </div>

            {data.issues.length === 0 ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-emerald-600">
                <CheckCircle2 size={15} />
                No issues detected in {category} for the selected period.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                      <th className="py-2 pr-3">LifeFlow User ID</th>
                      <th className="py-2 px-3">User Name</th>
                      <th className="py-2 px-3">Feature</th>
                      <th className="py-2 px-3">Issue Type</th>
                      <th className="py-2 px-3">Error Reason</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Timestamp</th>
                      <th className="py-2 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.issues.map((iss) => (
                      <tr key={iss.issueId} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">
                          {iss.lifeFlowId ? (
                            <Link
                              href={`/admin/user-profiles/${iss.lifeFlowId}`}
                              className="underline font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              {iss.lifeFlowId}
                            </Link>
                          ) : (
                            'System'
                          )}
                        </td>
                        <td className="py-2.5 px-3">{iss.userName}</td>
                        <td className="py-2.5 px-3">{iss.featureLabel}</td>
                        <td className="py-2.5 px-3 capitalize">{iss.issueType.replace(/_/g, ' ')}</td>
                        <td className="py-2.5 px-3 max-w-[240px] truncate" title={iss.failureReason || ''}>
                          {iss.failureReason || '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize ${STATUS_BADGE[iss.status] ?? ''}`}>
                            {iss.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                          {new Date(iss.timestamp).toLocaleString()}
                        </td>
                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                          {iss.source === 'system_issue' && iss.status !== 'resolved' ? (
                            <button
                              type="button"
                              disabled={updatingIssueId === iss.issueId}
                              onClick={() => void handleResolveIssue(iss.issueId, 'resolved')}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-50"
                              style={{ background: 'var(--accent)' }}
                            >
                              {updatingIssueId === iss.issueId ? 'Saving…' : 'Resolve'}
                            </button>
                          ) : (
                            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {iss.resolutionNote ? 'Resolved' : '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </>
      ) : null}
    </div>
  )
}
