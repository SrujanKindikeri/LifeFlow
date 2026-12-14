'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Bell, CheckCircle2, AlertTriangle, Clock, RefreshCw, XOctagon, Search, X,
} from 'lucide-react'
import { AdminCard, ErrorState, LoadingSpinner, StatCard } from './AdminCard'

interface AttemptEntry {
  attemptNumber: number
  attemptedAt: string
  status: string
  errorMessage?: string | null
  providerResponse?: string | null
}

interface RetryEntry {
  retriedByAdminId: string
  retriedAt: string
  note?: string | null
}

interface NotificationRow {
  notificationId: string
  userId: string | null
  lifeFlowId: string
  userName: string
  userEmail: string | null
  accountStatus: string
  notificationType: string
  triggeringEvent?: string
  emailSubject?: string | null
  channel: string
  provider?: string | null
  providerMessageId?: string | null
  status: string
  canRetry?: boolean
  failureReason: string | null
  errorCategory: string | null
  providerResponse: string | null
  attempts: number
  maxAttempts: number
  lastAttemptAt: string
  nextRetryAt: string | null
  sentAt: string | null
  forDate: string
  attemptHistory: AttemptEntry[]
  retryHistory: RetryEntry[]
}

interface MonitoringPayload {
  summary: {
    total: number
    acceptedByProvider?: number
    delivered: number
    bounced?: number
    complained?: number
    deferred?: number
    failed: number
    pending: number
    retrying: number
    deadLetter: number
    deliverySuccessPct: number
  }
  notifications: NotificationRow[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

const STATUS_BADGE: Record<string, string> = {
  sent_to_smtp: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  delivered: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  pending: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  processing: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  deferred: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  bounced: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  rejected: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  complained: 'bg-red-700/20 text-red-700 dark:text-red-400',
  failed: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  dead_letter: 'bg-red-700/20 text-red-700 dark:text-red-400',
  skipped: 'bg-zinc-500/15 text-zinc-500',
}

export function NotificationMonitoringPanel({
  fromIso,
  toIso,
}: {
  fromIso?: string
  toIso?: string
}) {
  const [data, setData] = useState<MonitoringPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState('failed_or_dead')
  const [channelFilter, setChannelFilter] = useState('all')
  const [userSearch, setUserSearch] = useState('')
  const [page, setPage] = useState(1)

  const [selected, setSelected] = useState<NotificationRow | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [retryNote, setRetryNote] = useState('')
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        channel: channelFilter,
        page: String(page),
        limit: '25',
      })
      if (userSearch.trim()) qs.set('userId', userSearch.trim())
      if (fromIso) qs.set('from', fromIso.slice(0, 10))
      if (toIso) qs.set('to', toIso.slice(0, 10))

      const res = await fetch(`/api/admin/notifications/monitoring?${qs.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load notification monitoring')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load notification monitoring')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, channelFilter, userSearch, page, fromIso, toIso])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleRetry = async (notificationId: string) => {
    setRetryingId(notificationId)
    setActionMsg(null)
    try {
      const res = await fetch('/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'retry',
          logId: notificationId,
          note: retryNote.trim() || 'Manual admin retry from monitoring center',
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Retry failed')
      setActionMsg({ ok: true, text: json.message ?? 'Notification queued for retry.' })
      setRetryNote('')
      await loadData()
      if (selected?.notificationId === notificationId) {
        setSelected((prev) =>
          prev
            ? {
                ...prev,
                status: 'pending',
                failureReason: null,
                retryHistory: json.retryHistory ?? prev.retryHistory,
              }
            : null
        )
      }
    } catch (e) {
      setActionMsg({ ok: false, text: e instanceof Error ? e.message : 'Retry failed' })
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
          <StatCard label="Total Notifications" value={data.summary.total} icon={<Bell size={14} />} />
          <StatCard label="Accepted by Provider" value={data.summary.acceptedByProvider ?? 0} icon={<CheckCircle2 size={14} />} color="info" />
          <StatCard label="Confirmed Delivered" value={data.summary.delivered} icon={<CheckCircle2 size={14} />} color="success" />
          <StatCard label="Bounced / Complained" value={(data.summary.bounced ?? 0) + (data.summary.complained ?? 0)} icon={<XOctagon size={14} />} color={(data.summary.bounced ?? 0) + (data.summary.complained ?? 0) > 0 ? 'danger' : 'default'} />
          <StatCard label="Failed" value={data.summary.failed} icon={<AlertTriangle size={14} />} color={data.summary.failed > 0 ? 'warning' : 'default'} />
          <StatCard label="Pending" value={data.summary.pending} icon={<Clock size={14} />} />
          <StatCard label="Retrying" value={data.summary.retrying} icon={<RefreshCw size={14} />} color="info" />
          <StatCard label="Dead Letter" value={data.summary.deadLetter} icon={<XOctagon size={14} />} color={data.summary.deadLetter > 0 ? 'danger' : 'default'} />
        </div>
      )}

      <AdminCard>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Notification Delivery & Failures
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Inspect failed email, web push, and Android push deliveries by LifeFlow User ID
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
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value)
                setPage(1)
              }}
              className="rounded-xl px-2.5 py-1.5 text-xs border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
            >
              <option value="all">All Channels</option>
              <option value="email">Email</option>
              <option value="web_push">Web Push</option>
              <option value="android_push">Android Push</option>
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
              <option value="failed_or_dead">Failed & Dead Letter</option>
              <option value="all">All Statuses</option>
              <option value="failed">Failed</option>
              <option value="dead_letter">Dead Letter</option>
              <option value="pending">Pending</option>
              <option value="retrying">Retrying</option>
              <option value="sent_to_smtp">Delivered</option>
            </select>
          </div>
        </div>

        {actionMsg && (
          <div
            className={`mb-3 px-3 py-2 rounded-xl text-xs font-medium ${
              actionMsg.ok ? 'bg-emerald-500/15 text-emerald-600' : 'bg-rose-500/15 text-rose-600'
            }`}
          >
            {actionMsg.text}
          </div>
        )}

        {loading ? (
          <div className="py-10 flex justify-center">
            <LoadingSpinner />
          </div>
        ) : error ? (
          <ErrorState message={error} />
        ) : !data || data.notifications.length === 0 ? (
          <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            No notifications match the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                  <th className="py-2 pr-3">LifeFlow User ID</th>
                  <th className="py-2 px-3">User Name</th>
                  <th className="py-2 px-3">Notification ID</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Channel</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Failure Reason</th>
                  <th className="py-2 px-3 text-right">Attempts</th>
                  <th className="py-2 px-3">Last Attempt</th>
                  <th className="py-2 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.notifications.map((row) => (
                  <tr
                    key={row.notificationId}
                    className="border-b last:border-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <td className="py-2.5 pr-3 font-mono text-[11px]">
                      {row.lifeFlowId !== 'LF-UNKNOWN' ? (
                        <Link
                          href={`/admin/user-profiles/${row.lifeFlowId}`}
                          className="underline font-semibold"
                          style={{ color: 'var(--accent)' }}
                        >
                          {row.lifeFlowId}
                        </Link>
                      ) : (
                        row.lifeFlowId
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium" style={{ color: 'var(--text-primary)' }}>{row.userName}</p>
                      {row.userEmail && (
                        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{row.userEmail}</p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {row.notificationId.slice(-8)}
                    </td>
                    <td className="py-2.5 px-3 capitalize">{row.notificationType.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 px-3 uppercase text-[10.5px] font-semibold">{row.channel.replace(/_/g, ' ')}</td>
                    <td className="py-2.5 px-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${STATUS_BADGE[row.status] ?? ''}`}>
                        {row.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 max-w-[220px] truncate" title={row.failureReason || ''}>
                      {row.failureReason || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {row.attempts}/{row.maxAttempts}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                      {row.lastAttemptAt ? new Date(row.lastAttemptAt).toLocaleString() : '—'}
                    </td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setSelected(row)}
                        className="px-2 py-1 rounded-lg border text-[11px] font-medium"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        Inspect
                      </button>
                      {(row.status === 'failed' || row.status === 'dead_letter') && (
                        <button
                          type="button"
                          disabled={retryingId === row.notificationId}
                          onClick={() => void handleRetry(row.notificationId)}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-50"
                          style={{ background: 'var(--accent)' }}
                        >
                          {retryingId === row.notificationId ? 'Retrying…' : 'Retry'}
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

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl p-5 border shadow-xl space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Notification Troubleshooting
                </h4>
                <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                  {selected.lifeFlowId} · {selected.notificationId} · {selected.channel}
                </p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <X size={14} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl p-2.5 border" style={{ borderColor: 'var(--border)' }}>
                <p style={{ color: 'var(--text-muted)' }}>User</p>
                <p className="font-semibold">{selected.userName}</p>
              </div>
              <div className="rounded-xl p-2.5 border" style={{ borderColor: 'var(--border)' }}>
                <p style={{ color: 'var(--text-muted)' }}>Status</p>
                <p className="font-semibold capitalize">{selected.status.replace(/_/g, ' ')}</p>
              </div>
              <div className="rounded-xl p-2.5 border" style={{ borderColor: 'var(--border)' }}>
                <p style={{ color: 'var(--text-muted)' }}>Error Category</p>
                <p className="font-semibold">{selected.errorCategory || '—'}</p>
              </div>
            </div>

            {selected.failureReason && (
              <div className="rounded-xl p-3 border text-xs bg-rose-500/5 border-rose-500/20">
                <p className="font-semibold text-rose-600 mb-1">Sanitized Error Message</p>
                <p className="font-mono break-words">{selected.failureReason}</p>
                {selected.providerResponse && (
                  <p className="mt-1.5 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Provider: {selected.providerResponse}
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="text-xs font-semibold mb-1.5">Attempt History ({selected.attemptHistory.length})</p>
              {selected.attemptHistory.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No attempt history recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {selected.attemptHistory.map((a, idx) => (
                    <div key={idx} className="rounded-xl p-2 border text-xs flex justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <span className="font-semibold">Attempt #{a.attemptNumber}</span> · {a.status}
                        {a.errorMessage && <p className="text-rose-500 mt-0.5">{a.errorMessage}</p>}
                      </div>
                      <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                        {new Date(a.attemptedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold mb-1.5">Admin Retry History ({selected.retryHistory.length})</p>
              {selected.retryHistory.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No manual retries recorded.</p>
              ) : (
                <div className="space-y-1.5">
                  {selected.retryHistory.map((r, idx) => (
                    <div key={idx} className="rounded-xl p-2 border text-xs flex justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
                      <div>
                        <span className="font-semibold">Admin {r.retriedByAdminId.slice(-6)}</span>
                        {r.note && <span className="ml-2" style={{ color: 'var(--text-muted)' }}>{r.note}</span>}
                      </div>
                      <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                        {new Date(r.retriedAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {(selected.status === 'failed' || selected.status === 'dead_letter') && (
              <div className="pt-2 border-t flex flex-col sm:flex-row gap-2" style={{ borderColor: 'var(--border)' }}>
                <input
                  type="text"
                  value={retryNote}
                  onChange={(e) => setRetryNote(e.target.value)}
                  placeholder="Optional retry note for audit log…"
                  className="flex-1 rounded-xl px-3 py-1.5 text-xs border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
                <button
                  type="button"
                  disabled={retryingId === selected.notificationId}
                  onClick={() => void handleRetry(selected.notificationId)}
                  className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white disabled:opacity-50"
                  style={{ background: 'var(--accent)' }}
                >
                  {retryingId === selected.notificationId ? 'Retrying…' : 'Trigger Manual Retry'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
