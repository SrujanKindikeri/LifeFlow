'use client'

import { useCallback, useEffect, useState } from 'react'
import { Download, RefreshCw, Search } from 'lucide-react'
import { AdminCard, SectionHeader, ErrorState, LoadingSpinner, StatusBadge, Pagination, EmptyState } from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'

interface AuditEntry {
  _id: string; actorId?: string; actorName: string; actorRole: string; action: string;
  module?: string; ipAddress?: string | null;
  result: string; target: { type: string; id: string } | null;
  metadata: Record<string, unknown>; createdAt: string
}

export function AuditLogsClient() {
  const [logs, setLogs]       = useState<AuditEntry[]>([])
  const [total, setTotal]     = useState(0)
  const [page, setPage]       = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [action, setAction]   = useState('')
  const [role, setRole]       = useState('')
  const [moduleFilter, setModuleFilter] = useState('')
  const [result, setResult]   = useState('')
  const [search, setSearch]   = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate]   = useState('')
  const limit = 25

  const buildQueryParams = useCallback((p: number, extra?: Record<string, string>) => {
    const params = new URLSearchParams({ page: String(p), limit: String(limit) })
    if (action) params.set('action', action)
    if (role) params.set('role', role)
    if (moduleFilter) params.set('module', moduleFilter)
    if (result) params.set('result', result)
    if (search.trim()) params.set('q', search.trim())
    if (fromDate) params.set('from', fromDate)
    if (toDate) params.set('to', `${toDate}T23:59:59.999Z`)
    if (extra) {
      for (const [k, v] of Object.entries(extra)) params.set(k, v)
    }
    return params
  }, [action, role, moduleFilter, result, search, fromDate, toDate, limit])

  const load = useCallback(async (p = page) => {
    setLoading(true); setError(null)
    try {
      const params = buildQueryParams(p)
      const res  = await fetch(`/api/admin/audit-logs?${params}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      setLogs(json.logs); setTotal(json.total)
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed') }
    finally { setLoading(false) }
  }, [page, buildQueryParams])

  useEffect(() => { void load(page) }, [page, load])

  return (
    <div className="space-y-4">
      {/* Filters */}
      <AdminCard padding="sm">
        <div className="flex gap-2 flex-wrap items-center">
          <div className="relative min-w-0 w-full sm:min-w-[200px] flex-1">
            <Search size={13} className="absolute left-3 top-2.5 opacity-50" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              placeholder="Search actor, target ID, role, module..."
              className="w-full pl-8 pr-3 py-2 text-[13px] rounded-xl outline-none"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            />
          </div>
          <select value={moduleFilter} onChange={(e) => { setModuleFilter(e.target.value); setPage(1) }}
            className="px-3 py-2 text-[13px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
            <option value="">All Modules</option>
            {['auth','staff_management','role_management','placement','academic_verification','users','notifications','security','audit_logs'].map((m) => (
              <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <select value={role} onChange={(e) => { setRole(e.target.value); setPage(1) }}
            className="px-3 py-2 text-[13px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
            <option value="">All Roles</option>
            {['super_admin','admin','support','academic_reviewer','placement_admin','auditor'].map((r) => (
              <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <select value={action} onChange={(e) => { setAction(e.target.value); setPage(1) }}
            className="px-3 py-2 text-[13px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
            <option value="">All Actions</option>
            {['admin_login','admin_logout','admin_login_failed','admin_otp_requested','admin_otp_verified','admin_otp_failed',
              'staff_created','staff_activated','staff_activation_resent','staff_suspended','staff_revoked','staff_updated',
              'role_created','role_updated','role_deleted','permission_changed','permission_denied',
              'placement_created','placement_edited','placement_published','placement_closed','placement_archived',
              'academic_profile_verified','academic_profile_rejected','academic_profile_changes_requested',
              'user_viewed','user_suspended','user_activated','user_deleted','user_restored',
              'notification_retry','announcement_created','announcement_updated','setting_updated','data_exported'].map((a) => (
              <option key={a} value={a}>{a.replace(/_/g, ' ')}</option>
            ))}
          </select>
          <select value={result} onChange={(e) => { setResult(e.target.value); setPage(1) }}
            className="px-3 py-2 text-[13px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}>
            <option value="">All Results</option>
            <option value="success">Success</option>
            <option value="failure">Failure</option>
            <option value="denied">Denied</option>
          </select>
          <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1) }}
            className="px-2.5 py-2 text-[12px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} />
          <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1) }}
            className="px-2.5 py-2 text-[12px] rounded-xl outline-none"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} />
          <button onClick={() => { setAction(''); setRole(''); setModuleFilter(''); setResult(''); setSearch(''); setFromDate(''); setToDate(''); setPage(1) }}
            className="px-3 py-2 rounded-xl text-[12px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            Clear
          </button>
          <a
            href={`/api/admin/audit-logs?${buildQueryParams(1, { format: 'csv' }).toString()}`}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-[12px] font-medium"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
          >
            <Download size={13} /> Export CSV
          </a>
          <button onClick={() => load(page)} className="p-2 rounded-xl"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
            <RefreshCw size={14} />
          </button>
        </div>
      </AdminCard>

      <SectionHeader title={`Audit Log (${total} entries)`} subtitle="Immutable — records cannot be edited or deleted" />

      {loading ? <div className="flex justify-center py-12"><LoadingSpinner /></div>
      : error   ? <ErrorState message={error} />
      : !logs.length ? <EmptyState message="No audit log entries match the current filter." />
      : (
        <AdminCard padding="sm">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {['Actor', 'Role', 'Action', 'Target', 'Result', 'Time'].map((h) => (
                    <th key={h} className="text-left py-2 px-3 text-[11px] font-semibold uppercase tracking-wide"
                      style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log._id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td className="py-2 px-3 font-medium" style={{ color: 'var(--text-primary)' }}>{log.actorName}</td>
                    <td className="py-2 px-3"><StatusBadge status={log.actorRole} /></td>
                    <td className="py-2 px-3" style={{ color: 'var(--text-secondary)' }}>{log.action.replace(/_/g, ' ')}</td>
                    <td className="py-2 px-3 text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      {log.target ? `${log.target.type}: ${log.target.id}` : '—'}
                    </td>
                    <td className="py-2 px-3"><StatusBadge status={log.result} /></td>
                    <td className="py-2 px-3" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(log.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} hasMore={page * limit < total} total={total} limit={limit}
            onPrev={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} />
        </AdminCard>
      )}
    </div>
  )
}
