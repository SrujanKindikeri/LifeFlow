'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Eye,
  Search,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ExternalLink,
  Calendar,
} from 'lucide-react'
import { AdminCard, LoadingSpinner, StatCard } from './AdminCard'

interface VerificationProfileRow {
  _id: string
  userId: string
  lifeFlowId: string
  email: string | null
  fullName: string
  enrollmentNumber: string
  universityName: string
  degree: string
  department: string
  verificationStatus: string
  submissionVersion: number
  latestSubmissionId?: string | null
  submittedAt: string | null
  reviewedAt: string | null
  reviewedByAdminName?: string | null
  documents: Array<{ docKey: string; label: string }>
}

interface VerificationPayload {
  counts: {
    totalSubmitted: number
    pendingCount: number
    underReviewCount: number
    changesRequestedCount: number
    resubmittedCount: number
    verifiedCount: number
    rejectedCount: number
  }
  profiles: VerificationProfileRow[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  under_review: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  resubmitted: 'bg-purple-500/15 text-purple-600 dark:text-purple-400',
  verified: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  changes_requested: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
  rejected: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
}

export function AcademicVerificationPanel() {
  const [data, setData] = useState<VerificationPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('all')
  const [q, setQ] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({ status: statusFilter, page: String(page), limit: '20' })
      if (q.trim()) qs.set('q', q.trim())
      if (dateFrom) qs.set('dateFrom', dateFrom)
      if (dateTo) qs.set('dateTo', dateTo)
      const res = await fetch(`/api/admin/academic-verification?${qs.toString()}`, { cache: 'no-store' })
      if (res.ok) {
        setData(await res.json())
      }
    } finally {
      setLoading(false)
    }
  }, [statusFilter, q, dateFrom, dateTo, page])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          <StatCard label="Total Submitted" value={data.counts.totalSubmitted} color="default" />
          <StatCard label="Pending" value={data.counts.pendingCount} color={data.counts.pendingCount > 0 ? 'warning' : 'default'} />
          <StatCard label="Under Review" value={data.counts.underReviewCount} color="info" />
          <StatCard label="Changes Requested" value={data.counts.changesRequestedCount} color="warning" />
          <StatCard label="Resubmitted" value={data.counts.resubmittedCount} color="info" />
          <StatCard label="Verified" value={data.counts.verifiedCount} color="success" />
          <StatCard label="Rejected" value={data.counts.rejectedCount} color={data.counts.rejectedCount > 0 ? 'danger' : 'default'} />
        </div>
      )}

      <AdminCard>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Academic Verification Submissions
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Showing only students with submitted verification records. Click Review to open in a dedicated tab.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                type="search"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setPage(1)
                }}
                placeholder="Search name, email, LF ID…"
                className="rounded-xl pl-8 pr-3 py-1.5 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>

            <div className="flex items-center gap-1 text-xs">
              <Calendar size={12} className="opacity-60" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value)
                  setPage(1)
                }}
                aria-label="Submitted from date"
                className="rounded-xl px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <span className="opacity-50">–</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value)
                  setPage(1)
                }}
                aria-label="Submitted to date"
                className="rounded-xl px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>

            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap gap-1.5 mb-3 text-[11px]">
          {[
            { value: 'all', label: 'All Submissions' },
            { value: 'pending', label: 'Pending' },
            { value: 'under_review', label: 'Under Review' },
            { value: 'changes_requested', label: 'Changes Requested' },
            { value: 'resubmitted', label: 'Resubmitted' },
            { value: 'verified', label: 'Verified' },
            { value: 'rejected', label: 'Rejected' },
          ].map((chip) => (
            <button
              key={chip.value}
              type="button"
              onClick={() => {
                setStatusFilter(chip.value)
                setPage(1)
              }}
              className={`px-2.5 py-1 rounded-full border font-semibold transition ${
                statusFilter === chip.value
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'opacity-80 hover:opacity-100'
              }`}
              style={statusFilter === chip.value ? undefined : { borderColor: 'var(--border)' }}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-10 flex justify-center"><LoadingSpinner /></div>
        ) : !data || data.profiles.length === 0 ? (
          <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            No submitted verification records match the selected filters.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">LifeFlow ID</th>
                    <th className="py-2 px-3">Student &amp; Email</th>
                    <th className="py-2 px-3">Institution &amp; Program</th>
                    <th className="py-2 px-3">Documents</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Submitted</th>
                    <th className="py-2 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.profiles.map((p) => {
                    const reviewTarget = p.latestSubmissionId || p._id
                    return (
                      <tr key={p._id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                        <td className="py-2.5 pr-3 font-mono font-semibold">{p.lifeFlowId}</td>
                        <td className="py-2.5 px-3">
                          <p className="font-semibold">{p.fullName || '—'}</p>
                          <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            {p.email || '—'} · Enroll: {p.enrollmentNumber || '—'}
                          </p>
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="truncate max-w-[220px]">{p.universityName || '—'}</p>
                          <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            {p.degree} · {p.department}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-[11px]">
                          {p.documents.length} file(s) · v{p.submissionVersion}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize ${STATUS_STYLE[p.verificationStatus] ?? ''}`}>
                            {p.verificationStatus === 'pending' ? 'Pending' : p.verificationStatus.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                          {p.submittedAt ? new Date(p.submittedAt).toLocaleDateString() : '—'}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <a
                            href={`/admin/academic-verification/review/${encodeURIComponent(reviewTarget)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <Eye size={12} /> Review <ExternalLink size={10} />
                          </a>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-3 text-xs">
              <span style={{ color: 'var(--text-muted)' }}>
                Showing {data.profiles.length} of {data.pagination.total} submitted record(s) · Page {data.pagination.page} of {data.pagination.totalPages}
              </span>
              {data.pagination.totalPages > 1 && (
                <div className="flex gap-1.5">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-1.5 rounded-lg border disabled:opacity-40" style={{ borderColor: 'var(--border)' }}>
                    <ChevronLeft size={13} />
                  </button>
                  <button type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)} className="p-1.5 rounded-lg border disabled:opacity-40" style={{ borderColor: 'var(--border)' }}>
                    <ChevronRight size={13} />
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </AdminCard>
    </div>
  )
}
