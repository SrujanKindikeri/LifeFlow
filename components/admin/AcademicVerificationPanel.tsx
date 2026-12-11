'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2, XCircle, AlertTriangle, Eye, Search,
  ChevronLeft, ChevronRight, FileText, X,
} from 'lucide-react'
import { AdminCard, LoadingSpinner, StatCard } from './AdminCard'

interface VerificationProfileRow {
  _id: string
  userId: string
  lifeFlowId: string
  fullName: string
  enrollmentNumber: string
  universityName: string
  collegeName: string | null
  degree: string
  department: string
  branch: string | null
  admissionYear: number
  expectedGraduationYear: number
  verificationStatus: string
  submittedAt: string | null
  reviewedAt: string | null
  reviewedByAdminId: string | null
  verificationReason: string | null
  correctionsRequired: string | null
  verificationHistory: Array<{
    status: string
    actionByRole: string
    actorId: string
    actorName?: string
    reason?: string
    correctionsRequired?: string
    at: string
  }>
  cvDoc: { _id: string; originalFilename: string; mimeType: string; sizeBytes: number } | null
  idCardFrontDoc: { _id: string; originalFilename: string; mimeType: string; sizeBytes: number } | null
  idCardBackDoc: { _id: string; originalFilename: string; mimeType: string; sizeBytes: number } | null
}

interface VerificationPayload {
  counts: {
    pendingCount: number
    underReviewCount: number
    changesRequestedCount: number
    verifiedCount: number
    rejectedCount: number
  }
  profiles: VerificationProfileRow[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

const STATUS_STYLE: Record<string, string> = {
  pending_verification: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  under_review: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  verified: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  changes_requested: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
  rejected: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  not_submitted: 'bg-zinc-500/15 text-zinc-500',
}

export function AcademicVerificationPanel() {
  const [data, setData] = useState<VerificationPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('pending_verification')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)

  const [selected, setSelected] = useState<VerificationProfileRow | null>(null)
  const [reason, setReason] = useState('')
  const [corrections, setCorrections] = useState('')
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({ status: statusFilter, page: String(page), limit: '20' })
      if (q.trim()) qs.set('q', q.trim())
      const res = await fetch(`/api/admin/academic-verification?${qs.toString()}`, { cache: 'no-store' })
      if (res.ok) {
        setData(await res.json())
      }
    } finally {
      setLoading(false)
    }
  }, [statusFilter, q, page])

  useEffect(() => {
    void load()
  }, [load])

  const submitAction = async (action: 'mark_under_review' | 'approve' | 'reject' | 'request_changes' | 'revoke') => {
    if (!selected) return
    setSaving(true)
    setBanner(null)
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: selected._id,
          action,
          reason: reason.trim() || undefined,
          correctionsRequired: corrections.trim() || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setBanner(json.error?.message || 'Action failed')
        return
      }
      setBanner(`Profile updated to ${json.verificationStatus}`)
      setSelected(null)
      setReason('')
      setCorrections('')
      await load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard label="Pending Verification" value={data.counts.pendingCount} color={data.counts.pendingCount > 0 ? 'warning' : 'default'} />
          <StatCard label="Under Review" value={data.counts.underReviewCount} color="info" />
          <StatCard label="Corrections Requested" value={data.counts.changesRequestedCount} color="warning" />
          <StatCard label="Verified Profiles" value={data.counts.verifiedCount} color="success" />
          <StatCard label="Rejected" value={data.counts.rejectedCount} color={data.counts.rejectedCount > 0 ? 'danger' : 'default'} />
        </div>
      )}

      {banner && (
        <div className="px-3 py-2 rounded-xl text-xs font-medium bg-sky-500/10 text-sky-600 dark:text-sky-400">
          {banner}
        </div>
      )}

      <AdminCard>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Academic Profile Verification Queue
            </h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Review student credentials, ID cards, and CVs before unlocking protected Academic &amp; Placement modules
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
                placeholder="Search LF ID, name, enrollment…"
                className="rounded-xl pl-8 pr-3 py-1.5 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>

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
              <option value="pending_verification">Pending Verification</option>
              <option value="under_review">Under Review</option>
              <option value="changes_requested">Changes Requested</option>
              <option value="verified">Verified</option>
              <option value="rejected">Rejected</option>
              <option value="not_submitted">Not Submitted</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex justify-center"><LoadingSpinner /></div>
        ) : !data || data.profiles.length === 0 ? (
          <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            No student profiles match the selected verification filter.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">LifeFlow ID</th>
                    <th className="py-2 px-3">Student</th>
                    <th className="py-2 px-3">Institution &amp; Program</th>
                    <th className="py-2 px-3">Docs</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Submitted</th>
                    <th className="py-2 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.profiles.map((p) => (
                    <tr key={p._id} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2.5 pr-3 font-mono font-semibold">{p.lifeFlowId}</td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold">{p.fullName || '—'}</p>
                        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>Enroll: {p.enrollmentNumber || '—'}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="truncate max-w-[220px]">{p.universityName || '—'}</p>
                        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {p.degree} · {p.department} ({p.expectedGraduationYear})
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-[11px]">
                        {[p.cvDoc && 'CV', p.idCardFrontDoc && 'ID Front', p.idCardBackDoc && 'ID Back']
                          .filter(Boolean)
                          .join(', ') || 'None'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold capitalize ${STATUS_STYLE[p.verificationStatus] ?? ''}`}>
                          {p.verificationStatus.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                        {p.submittedAt ? new Date(p.submittedAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(p)
                            setReason(p.verificationReason || '')
                            setCorrections(p.correctionsRequired || '')
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <Eye size={12} /> Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {data.pagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-3 text-xs">
                <span style={{ color: 'var(--text-muted)' }}>
                  Page {data.pagination.page} of {data.pagination.totalPages}
                </span>
                <div className="flex gap-1.5">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-1.5 rounded-lg border disabled:opacity-40" style={{ borderColor: 'var(--border)' }}>
                    <ChevronLeft size={13} />
                  </button>
                  <button type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)} className="p-1.5 rounded-lg border disabled:opacity-40" style={{ borderColor: 'var(--border)' }}>
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </AdminCard>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-5 border shadow-xl space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-start justify-between">
              <div>
                <h4 className="text-base font-bold">{selected.fullName} ({selected.lifeFlowId})</h4>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {selected.universityName} · {selected.degree} · {selected.department} · Enroll: {selected.enrollmentNumber}
                </p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <X size={14} />
              </button>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              {selected.cvDoc && (
                <a
                  href={`/api/admin/academic-verification?previewDocId=${selected.cvDoc._id}&profileId=${selected._id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-semibold"
                  style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
                >
                  <FileText size={13} /> Preview CV ({selected.cvDoc.originalFilename})
                </a>
              )}
              {selected.idCardFrontDoc && (
                <a
                  href={`/api/admin/academic-verification?previewDocId=${selected.idCardFrontDoc._id}&profileId=${selected._id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-semibold"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <FileText size={13} /> ID Card Front
                </a>
              )}
              {selected.idCardBackDoc && (
                <a
                  href={`/api/admin/academic-verification?previewDocId=${selected.idCardBackDoc._id}&profileId=${selected._id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-semibold"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <FileText size={13} /> ID Card Back
                </a>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="block font-semibold mb-1">Approval / Rejection Reason (mandatory for Reject or Revoke)</label>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason for approval, rejection, or revocation…"
                  className="w-full rounded-xl p-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Corrections Required (for Request Changes)</label>
                <textarea
                  rows={2}
                  value={corrections}
                  onChange={(e) => setCorrections(e.target.value)}
                  placeholder="Explain what the student needs to fix…"
                  className="w-full rounded-xl p-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
              </div>
            </div>

            {selected.verificationHistory.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-semibold">Verification History</p>
                <div className="max-h-32 overflow-y-auto space-y-1 text-[11px]">
                  {selected.verificationHistory.map((h, i) => (
                    <div key={i} className="rounded-lg p-2 border flex justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <span>
                        <strong className="capitalize">{h.status.replace(/_/g, ' ')}</strong> by {h.actorName || h.actionByRole}
                        {h.reason ? ` — ${h.reason}` : ''}
                        {h.correctionsRequired ? ` — Corrections: ${h.correctionsRequired}` : ''}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>{new Date(h.at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitAction('mark_under_review')}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold border disabled:opacity-50"
                style={{ borderColor: 'var(--border)' }}
              >
                Under Review
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitAction('request_changes')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-white disabled:opacity-50"
              >
                <AlertTriangle size={12} /> Request Changes
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitAction(selected.verificationStatus === 'verified' ? 'revoke' : 'reject')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white disabled:opacity-50"
              >
                <XCircle size={12} /> {selected.verificationStatus === 'verified' ? 'Revoke' : 'Reject'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void submitAction('approve')}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
              >
                <CheckCircle2 size={12} /> Approve &amp; Verify
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
