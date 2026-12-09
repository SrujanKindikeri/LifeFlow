'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ShieldAlert, Globe, UserX, CheckCircle2, Search, X } from 'lucide-react'
import { AdminCard, ErrorState, LoadingSpinner, StatCard } from './AdminCard'

interface IssueRow {
  issueId: string
  scope: 'user' | 'global'
  userId: string | null
  lifeFlowId: string | null
  userName: string
  userEmail: string | null
  accountStatus: string | null
  category: string | null
  featureKey: string | null
  issueType: string
  errorCategory: string | null
  correlationId: string | null
  failureReason: string | null
  status: 'open' | 'reviewed' | 'resolved'
  resolutionNote: string | null
  reviewedAt: string | null
  timestamp: string
}

interface IssuesPayload {
  summary: {
    total: number
    userCount: number
    globalCount: number
    openCount: number
    reviewedCount: number
    resolvedCount: number
    moduleFailuresByCategory: { Personal: number; Expenses: number; Academic: number }
  }
  issues: IssueRow[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

const SCOPE_BADGE: Record<string, string> = {
  global: 'bg-purple-500/15 text-purple-600 dark:text-purple-400',
  user: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
}

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  reviewed: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  resolved: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
}

export function SystemIssuesPanel({ fromIso, toIso }: { fromIso?: string; toIso?: string }) {
  const [data, setData] = useState<IssuesPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [scopeFilter, setScopeFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [userSearch, setUserSearch] = useState('')
  const [page, setPage] = useState(1)

  const [reviewing, setReviewing] = useState<IssueRow | null>(null)
  const [resolutionNote, setResolutionNote] = useState('')
  const [saving, setSaving] = useState(false)

  const loadIssues = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        scope: scopeFilter,
        status: statusFilter,
        issueType: typeFilter,
        page: String(page),
        limit: '25',
      })
      if (userSearch.trim()) qs.set('userId', userSearch.trim())
      if (fromIso) qs.set('from', fromIso.slice(0, 10))
      if (toIso) qs.set('to', toIso.slice(0, 10))

      const res = await fetch(`/api/admin/system-health/issues?${qs.toString()}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load system issues')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load system issues')
    } finally {
      setLoading(false)
    }
  }, [scopeFilter, statusFilter, typeFilter, userSearch, page, fromIso, toIso])

  useEffect(() => {
    void loadIssues()
  }, [loadIssues])

  const submitStatus = async (status: 'reviewed' | 'resolved') => {
    if (!reviewing) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/system-health/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId: reviewing.issueId,
          status,
          resolutionNote: resolutionNote.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to update issue')
      setReviewing(null)
      setResolutionNote('')
      await loadIssues()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update issue')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label="Total Issues" value={data.summary.total} icon={<ShieldAlert size={14} />} />
          <StatCard label="Global Infra Issues" value={data.summary.globalCount} icon={<Globe size={14} />} color={data.summary.globalCount > 0 ? 'warning' : 'default'} />
          <StatCard label="User-Scoped Issues" value={data.summary.userCount} icon={<UserX size={14} />} color="info" />
          <StatCard label="Open" value={data.summary.openCount} color={data.summary.openCount > 0 ? 'danger' : 'default'} />
          <StatCard label="Reviewed" value={data.summary.reviewedCount} color="warning" />
          <StatCard label="Resolved" value={data.summary.resolvedCount} icon={<CheckCircle2 size={14} />} color="success" />
        </div>
      )}

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <StatCard label="Personal Module Failures" value={data.summary.moduleFailuresByCategory.Personal} />
          <StatCard label="Expenses Module Failures" value={data.summary.moduleFailuresByCategory.Expenses} />
          <StatCard label="Academic Module Failures" value={data.summary.moduleFailuresByCategory.Academic} />
        </div>
      )}

      <AdminCard>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              System Health & User Issues
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Distinguishes global infrastructure failures from user-specific errors
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => {
                  setUserSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Search LF-XXXXXXXX…"
                className="rounded-xl pl-8 pr-3 py-1.5 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>

            <select
              value={scopeFilter}
              onChange={(e) => {
                setScopeFilter(e.target.value)
                setPage(1)
              }}
              className="rounded-xl px-2.5 py-1.5 text-xs border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
            >
              <option value="all">All Scopes</option>
              <option value="global">Global Infrastructure</option>
              <option value="user">User-Specific</option>
            </select>

            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value)
                setPage(1)
              }}
              className="rounded-xl px-2.5 py-1.5 text-xs border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
            >
              <option value="all">All Issue Types</option>
              <option value="api_error">API Error</option>
              <option value="database_error">Database Error</option>
              <option value="job_failure">Job Failure</option>
              <option value="notification_worker_failure">Notification Worker</option>
              <option value="sync_failure">Sync Failure</option>
              <option value="email_delivery_error">Email Delivery Error</option>
              <option value="push_notification_error">Push Notification Error</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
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

        {loading ? (
          <div className="py-10 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : error ? (
          <ErrorState message={error} />
        ) : !data || data.issues.length === 0 ? (
          <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            No system or user issues found for the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                  <th className="py-2 pr-3">Scope</th>
                  <th className="py-2 px-3">LifeFlow ID</th>
                  <th className="py-2 px-3">Issue Type</th>
                  <th className="py-2 px-3">Category / Feature</th>
                  <th className="py-2 px-3">Failure Reason</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Timestamp</th>
                  <th className="py-2 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.issues.map((row) => (
                  <tr
                    key={row.issueId}
                    className="border-b last:border-0"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold uppercase ${SCOPE_BADGE[row.scope] ?? ''}`}>
                        {row.scope}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {row.lifeFlowId ? (
                        <Link
                          href={`/admin/user-profiles/${row.lifeFlowId}`}
                          className="underline font-semibold"
                          style={{ color: 'var(--accent)' }}
                        >
                          {row.lifeFlowId}
                        </Link>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>System-wide</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 capitalize">{row.issueType.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 px-3 capitalize">
                      {row.category || '—'} {row.featureKey ? `· ${row.featureKey}` : ''}
                    </td>
                    <td className="py-2.5 px-3 max-w-[240px] truncate" title={row.failureReason || ''}>
                      {row.failureReason || '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize ${STATUS_BADGE[row.status] ?? ''}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                      {new Date(row.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewing(row)
                          setResolutionNote(row.resolutionNote || '')
                        }}
                        className="px-2.5 py-1 rounded-lg border text-[11px] font-medium"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        Review / Resolve
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      {reviewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-lg rounded-2xl p-5 border shadow-xl space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Review System Issue
                </h4>
                <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                  {reviewing.scope.toUpperCase()} · {reviewing.issueType.replace(/_/g, ' ')}
                  {reviewing.lifeFlowId ? ` · ${reviewing.lifeFlowId}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => setReviewing(null)} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <X size={14} />
              </button>
            </div>

            {reviewing.failureReason && (
              <div className="rounded-xl p-3 border text-xs bg-rose-500/5 border-rose-500/20">
                <p className="font-mono break-words">{reviewing.failureReason}</p>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Resolution Note</label>
              <textarea
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Document root cause or action taken…"
                className="w-full rounded-xl p-2.5 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitStatus('reviewed')}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border disabled:opacity-50"
                style={{ borderColor: 'var(--border)' }}
              >
                Mark Reviewed
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitStatus('resolved')}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--accent)' }}
              >
                Mark Resolved
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
