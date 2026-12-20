'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Eye,
  GraduationCap,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import type { AdminRole } from '@/models/AdminUser'

interface VerificationRow {
  _id: string
  userId: string
  universityName: string
  collegeName?: string
  fullName?: string
  enrollmentNumber?: string
  degree?: string
  department?: string
  submissionStatus: string
  verificationNotes?: string
  idCardFront: { _id: string; title?: string; originalFilename?: string } | null
  idCardBack: { _id: string; title?: string; originalFilename?: string } | null
  user: { name: string; email: string } | null
  updatedAt: string
}

interface Props {
  adminName: string
  adminRole: AdminRole
}

const STATUS_BADGES: Record<string, { label: string; className: string }> = {
  not_submitted:        { label: 'Not Submitted', className: 'bg-zinc-500/20 text-zinc-400' },
  pending_verification: { label: 'Pending', className: 'bg-amber-500/20 text-amber-400' },
  verified:             { label: 'Verified', className: 'bg-emerald-500/20 text-emerald-400' },
  rejected:             { label: 'Rejected', className: 'bg-red-500/20 text-red-400' },
  changes_requested:    { label: 'Changes Requested', className: 'bg-blue-500/20 text-blue-400' },
}

export default function AcademicVerificationClient({ adminName, adminRole }: Props) {
  const { success, error: toastError } = useToast()
  const [loading, setLoading] = useState(true)
  const [verifications, setVerifications] = useState<VerificationRow[]>([])
  const [total, setTotal] = useState(0)
  const [statusFilter, setStatusFilter] = useState('pending_verification')
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [selected, setSelected] = useState<VerificationRow | null>(null)
  const [actionModal, setActionModal] = useState<null | 'approve' | 'reject' | 'changes'>(null)
  const [notes, setNotes] = useState('')
  const [acting, setActing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(
        `/api/admin/academic/verifications?status=${encodeURIComponent(statusFilter)}&page=${page}&limit=20`,
      )
      if (!res.ok) throw new Error('Failed to load')
      const data = await res.json()
      setVerifications(data.verifications ?? [])
      setTotal(data.total ?? 0)
      setPages(data.pages ?? 1)
    } catch {
      toastError('Failed to load verifications')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, page, toastError])

  useEffect(() => {
    void load()
  }, [load])

  const handleAction = async () => {
    if (!selected || !actionModal) return
    setActing(true)
    try {
      const actionMap = {
        approve: 'approve_verification',
        reject: 'reject_verification',
        changes: 'request_changes',
      }
      const res = await fetch(`/api/admin/academic/verifications/${selected.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: actionMap[actionModal], notes }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error ?? 'Action failed')
      }
      success(
        actionModal === 'approve'
          ? 'Profile verified successfully'
          : actionModal === 'reject'
          ? 'Profile rejected'
          : 'Changes requested',
      )
      setActionModal(null)
      setSelected(null)
      setNotes('')
      void load()
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setActing(false)
    }
  }

  const statusOpts = [
    { value: 'pending_verification', label: 'Pending Verification' },
    { value: 'verified', label: 'Verified' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'changes_requested', label: 'Changes Requested' },
    { value: 'not_submitted', label: 'Not Submitted' },
  ]

  void adminName
  void adminRole

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2">
          <GraduationCap size={22} className="text-blue-400" />
          <h1 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Academic Profile Verifications
          </h1>
          <span className="text-sm px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400">
            {total} total
          </span>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="text-sm px-3 py-1.5 rounded-lg border border-white/10 bg-white/5"
            style={{ color: 'var(--text-primary)' }}
          >
            {statusOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <GlassButton onClick={load} disabled={loading} size="sm">
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </GlassButton>
        </div>
      </div>

      <GlassCard className="overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            Loading verifications…
          </div>
        ) : verifications.length === 0 ? (
          <div className="p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
            No profiles with status &quot;{statusFilter}&quot; found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 text-left" style={{ color: 'var(--text-secondary)' }}>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Institution</th>
                  <th className="px-4 py-3 font-medium">Degree</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">ID Cards</th>
                  <th className="px-4 py-3 font-medium">Updated</th>
                  <th className="px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {verifications.map((v) => {
                  const badge = STATUS_BADGES[v.submissionStatus] ?? STATUS_BADGES.not_submitted
                  return (
                    <tr key={v._id} className="border-b border-white/5 hover:bg-white/3">
                      <td className="px-4 py-3">
                        <div style={{ color: 'var(--text-primary)' }}>{v.user?.name ?? v.fullName ?? 'Unknown'}</div>
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{v.user?.email}</div>
                      </td>
                      <td className="px-4 py-3" style={{ color: 'var(--text-primary)' }}>
                        <div>{v.universityName}</div>
                        {v.collegeName && (
                          <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{v.collegeName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3" style={{ color: 'var(--text-primary)' }}>
                        <div>{v.degree}</div>
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{v.department}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`text-xs px-2 py-0.5 rounded-full ${badge.className}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {v.idCardFront ? '✓ Front' : '✗ Front'} · {v.idCardBack ? '✓ Back' : '✗ Back'}
                      </td>
                      <td className="px-4 py-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {new Date(v.updatedAt).toLocaleDateString('en-IN')}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => setSelected(v)}
                            className="p-1.5 rounded hover:bg-white/10"
                            title="View details"
                          >
                            <Eye size={14} style={{ color: 'var(--text-secondary)' }} />
                          </button>
                          {v.submissionStatus === 'pending_verification' && (
                            <>
                              <button
                                onClick={() => { setSelected(v); setActionModal('approve') }}
                                className="p-1.5 rounded hover:bg-emerald-500/20"
                                title="Approve"
                              >
                                <CheckCircle2 size={14} className="text-emerald-400" />
                              </button>
                              <button
                                onClick={() => { setSelected(v); setActionModal('changes') }}
                                className="p-1.5 rounded hover:bg-blue-500/20"
                                title="Request changes"
                              >
                                <AlertTriangle size={14} className="text-blue-400" />
                              </button>
                              <button
                                onClick={() => { setSelected(v); setActionModal('reject') }}
                                className="p-1.5 rounded hover:bg-red-500/20"
                                title="Reject"
                              >
                                <XCircle size={14} className="text-red-400" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Pagination */}
      {pages > 1 && (
        <div className="flex justify-center gap-2 mt-4">
          <GlassButton onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} size="sm">
            Previous
          </GlassButton>
          <span className="text-sm px-3 py-1.5" style={{ color: 'var(--text-secondary)' }}>
            {page} / {pages}
          </span>
          <GlassButton onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages} size="sm">
            Next
          </GlassButton>
        </div>
      )}

      {/* Detail modal */}
      {selected && !actionModal && (
        <Modal isOpen onClose={() => setSelected(null)} title="Profile Details">
          <div className="space-y-3 text-sm" style={{ color: 'var(--text-primary)' }}>
            <div><span style={{ color: 'var(--text-secondary)' }}>Name:</span> {selected.user?.name ?? selected.fullName}</div>
            <div><span style={{ color: 'var(--text-secondary)' }}>Email:</span> {selected.user?.email}</div>
            <div><span style={{ color: 'var(--text-secondary)' }}>Enrollment:</span> {selected.enrollmentNumber}</div>
            <div><span style={{ color: 'var(--text-secondary)' }}>University:</span> {selected.universityName}</div>
            <div><span style={{ color: 'var(--text-secondary)' }}>Degree:</span> {selected.degree} — {selected.department}</div>
            {selected.verificationNotes && (
              <div>
                <span style={{ color: 'var(--text-secondary)' }}>Admin Notes:</span>
                <p className="mt-1 p-2 rounded bg-white/5">{selected.verificationNotes}</p>
              </div>
            )}
          </div>
          <div className="mt-4 flex justify-end">
            <GlassButton onClick={() => setSelected(null)} size="sm">Close</GlassButton>
          </div>
        </Modal>
      )}

      {/* Action confirmation modal */}
      {actionModal && selected && (
        <Modal
          isOpen
          onClose={() => { setActionModal(null); setNotes('') }}
          title={
            actionModal === 'approve'
              ? 'Approve Verification'
              : actionModal === 'reject'
              ? 'Reject Verification'
              : 'Request Changes'
          }
        >
          <p className="text-sm mb-3" style={{ color: 'var(--text-secondary)' }}>
            {actionModal === 'approve'
              ? `Mark ${selected.user?.name ?? 'this student'}'s academic profile as verified.`
              : actionModal === 'reject'
              ? 'Provide a reason for rejection:'
              : 'Describe what changes are needed:'}
          </p>
          {actionModal !== 'approve' && (
            <GlassTextarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Admin notes for the student…"
              rows={3}
              maxLength={500}
            />
          )}
          <div className="mt-4 flex justify-end gap-2">
            <GlassButton onClick={() => { setActionModal(null); setNotes('') }} size="sm" disabled={acting}>
              Cancel
            </GlassButton>
            <GlassButton
              onClick={handleAction}
              size="sm"
              disabled={acting || (actionModal !== 'approve' && !notes.trim())}
              className={
                actionModal === 'approve'
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : actionModal === 'reject'
                  ? 'bg-red-500/20 text-red-400'
                  : 'bg-blue-500/20 text-blue-400'
              }
            >
              {acting ? 'Saving…' : actionModal === 'approve' ? 'Approve' : actionModal === 'reject' ? 'Reject' : 'Request Changes'}
            </GlassButton>
          </div>
        </Modal>
      )}
    </div>
  )
}
