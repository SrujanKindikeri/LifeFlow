'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  GraduationCap,
  History,
  ListChecks,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { SendVerificationRequestModal } from './SendVerificationRequestModal'

interface CorrectionItem {
  targetType?: 'field' | 'document'
  field: string
  label: string
  reason: string
  instruction: string
  additionalNotes?: string
  previousValue?: string
  newValue?: string
  resolved?: boolean
}

interface SubmittedDocItem {
  docKey: string
  docType: string
  label: string
  vaultDocumentId: string
  originalFilename: string
  mimeType: string
  sizeBytes: number
  uploadedAt: string
  version: number
  isMandatory: boolean
  reviewStatus: 'not_reviewed' | 'verified' | 'invalid' | 'unreadable' | 'missing' | 'correction_required'
  reviewReason: string | null
  reviewedByAdminName: string | null
  reviewedAt: string | null
}

interface VerificationProfileRow {
  _id: string
  userId: string
  lifeFlowId: string
  email?: string | null
  phone?: string | null
  fullName: string
  enrollmentNumber: string
  universityName: string
  collegeName?: string | null
  campus?: string | null
  country?: string
  state?: string
  city?: string | null
  degree: string
  department: string
  branch?: string | null
  specialization?: string | null
  admissionYear: number
  expectedGraduationYear: number
  academicYear?: string
  currentSemester?: string
  sectionOrBatch?: string | null
  studentStatus?: string
  gradingSystem?: string
  maxGpaScale?: number
  cgpa?: number | null
  totalCredits?: number
  skills?: string[]
  certifications?: string[]
  achievements?: string[]
  previousRecords?: Array<{
    id: string
    level: string
    institutionName: string
    boardOrUniversity?: string
    yearOfPassing?: string
    scoreOrGpa?: string
  }>
  verificationStatus: string
  submissionVersion: number
  verifiedVersion?: number | null
  assignedReviewerName?: string | null
  submittedAt?: string | null
  reviewedAt?: string | null
  updatedAt?: string | null
  verificationReason?: string | null
  correctionsRequired?: string | null
  correctionItems?: CorrectionItem[]
  lastCorrectionRequest?: {
    requestedAt: string
    requestedByAdminName: string
    itemCount: number
    emailSent: boolean
    emailStatus: 'sent' | 'failed' | 'pending'
    emailError?: string | null
    resubmittedAt?: string | null
  } | null
  internalAdminNotes?: string
  verificationChecklist?: {
    profileInfoReviewed: boolean
    academicDetailsReviewed: boolean
  }
  documents?: SubmittedDocItem[]
  docSummary?: {
    total: number
    reviewed: number
    pending: number
    correctionRequired: number
  }
  verificationHistory?: Array<{
    status: string
    previousStatus?: string
    profileVersion?: number
    actionByRole: 'student' | 'admin'
    actorName?: string
    reason?: string
    correctionsRequired?: string
    at: string
  }>
}

const BASE_FIELD_OPTIONS = [
  { field: 'fullName', label: 'Full Name' },
  { field: 'enrollmentNumber', label: 'Enrollment / Roll Number' },
  { field: 'universityName', label: 'University Name' },
  { field: 'collegeName', label: 'College / Campus' },
  { field: 'degree', label: 'Degree / Course' },
  { field: 'department', label: 'Department' },
  { field: 'branch', label: 'Branch / Stream' },
  { field: 'expectedGraduationYear', label: 'Expected Graduation Year' },
  { field: 'currentSemester', label: 'Current Semester' },
  { field: 'resume', label: 'Document: Resume / CV' },
  { field: 'id_card_front', label: 'Document: Student ID Card (Front)' },
  { field: 'id_card_back', label: 'Document: Student ID Card (Back)' },
]

const STATUS_BADGE: Record<string, string> = {
  not_submitted: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  pending_verification: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  under_review: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  changes_requested: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  resubmitted: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  verified: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
}

const DOC_STATUS_BADGE: Record<string, string> = {
  not_reviewed: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  verified: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  invalid: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  unreadable: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  missing: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  correction_required: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function AcademicVerificationClient() {
  const { success, error: toastError } = useToast()
  const [counts, setCounts] = useState({
    notSubmittedCount: 0,
    pendingCount: 0,
    underReviewCount: 0,
    changesRequestedCount: 0,
    resubmittedCount: 0,
    verifiedCount: 0,
    rejectedCount: 0,
  })
  const [profiles, setProfiles] = useState<VerificationProfileRow[]>([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('submittedAt')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(true)

  const [selected, setSelected] = useState<VerificationProfileRow | null>(null)
  const [activeDocKey, setActiveDocKey] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [docStatusDraft, setDocStatusDraft] = useState<SubmittedDocItem['reviewStatus']>('verified')
  const [docReasonDraft, setDocReasonDraft] = useState('')
  const [savingDocReview, setSavingDocReview] = useState(false)

  const [reviewMode, setReviewMode] = useState<'none' | 'changes' | 'reject'>('none')
  const [internalNotes, setInternalNotes] = useState('')
  const [decisionReason, setDecisionReason] = useState('')
  const [sendReqOpen, setSendReqOpen] = useState(false)
  const [corrections, setCorrections] = useState<CorrectionItem[]>([
    { field: 'id_card_front', label: 'Document: Student ID Card (Front)', reason: '', instruction: '', additionalNotes: '' },
  ])
  const [submitting, setSubmitting] = useState(false)

  const loadQueue = useCallback(async (keepSelectedId?: string) => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        q: search.trim(),
        sort: sortBy,
        page: String(page),
        limit: '20',
      })
      const res = await fetch(`/api/admin/academic-verification?${qs.toString()}`, { cache: 'no-store' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Failed to load verification queue')
      setCounts(d.counts ?? {})
      const list: VerificationProfileRow[] = d.profiles ?? []
      setProfiles(list)
      setTotalPages(d.pagination?.totalPages ?? 1)
      if (keepSelectedId) {
        const refreshed = list.find((p) => p._id === keepSelectedId)
        if (refreshed) setSelected(refreshed)
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Unable to load verification queue')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, search, sortBy, page, toastError])

  useEffect(() => {
    void loadQueue()
  }, [loadQueue])

  const openProfile = (p: VerificationProfileRow) => {
    setSelected(p)
    const firstDoc = p.documents?.[0] ?? null
    setActiveDocKey(firstDoc?.docKey ?? null)
    setZoom(1)
    setDocStatusDraft(firstDoc?.reviewStatus ?? 'not_reviewed')
    setDocReasonDraft(firstDoc?.reviewReason ?? '')
    setInternalNotes(p.internalAdminNotes ?? '')
    setReviewMode('none')
    setDecisionReason('')
    setCorrections([
      { field: 'id_card_front', label: 'Document: Student ID Card (Front)', reason: '', instruction: '', additionalNotes: '' },
    ])
  }

  const activeDoc = selected?.documents?.find((d) => d.docKey === activeDocKey) ?? null

  const selectDocument = (d: SubmittedDocItem) => {
    setActiveDocKey(d.docKey)
    setZoom(1)
    setDocStatusDraft(d.reviewStatus)
    setDocReasonDraft(d.reviewReason ?? '')
  }

  const saveDocumentReview = async () => {
    if (!selected || !activeDoc) return
    setSavingDocReview(true)
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: selected._id,
          action: 'review_document',
          docKey: activeDoc.docKey,
          docType: activeDoc.docType,
          label: activeDoc.label,
          vaultDocumentId: activeDoc.vaultDocumentId,
          status: docStatusDraft,
          reason: docReasonDraft.trim(),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Failed to save document review')
      success(`${activeDoc.label} marked ${docStatusDraft.replace(/_/g, ' ')}`)
      await loadQueue(selected._id)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save document review')
    } finally {
      setSavingDocReview(false)
    }
  }

  const toggleChecklist = async (field: 'profileInfoReviewed' | 'academicDetailsReviewed', val: boolean) => {
    if (!selected) return
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: selected._id,
          action: 'update_checklist',
          [field]: val,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Checklist update failed')
      await loadQueue(selected._id)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Checklist update failed')
    }
  }

  const submitDecision = async (action: 'approve' | 'reject' | 'request_changes' | 'mark_under_review') => {
    if (!selected || submitting) return
    if (action === 'approve' && !window.confirm(`Approve and verify ${selected.fullName} (v${selected.submissionVersion || 1})?`)) {
      return
    }
    const meaningful = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').length >= 3
    if (action === 'reject') {
      if (!meaningful(decisionReason)) {
        toastError('Please enter a clear rejection reason (at least 3 alphanumeric characters).')
        return
      }
      if (!window.confirm(`Reject Academic Profile for ${selected.fullName}?`)) return
    }
    if (action === 'request_changes') {
      if (corrections.length === 0) {
        toastError('Add at least one correction item.')
        return
      }
      for (const c of corrections) {
        if (!c.field || !meaningful(c.reason) || !meaningful(c.instruction)) {
          toastError(`Complete a valid reason and instruction for "${c.label || c.field || 'correction item'}" (at least 3 alphanumeric characters).`)
          return
        }
      }
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: selected._id,
          action,
          reason: decisionReason.trim() || undefined,
          internalAdminNotes: internalNotes,
          ...(action === 'request_changes'
            ? {
                correctionItems: corrections.map((c) => ({
                  ...c,
                  targetType: ['resume', 'id_card_front', 'id_card_back'].includes(c.field) || c.field.startsWith('supporting:') ? 'document' : 'field',
                })),
              }
            : {}),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Action failed')

      if (action === 'request_changes') {
        if (d.emailDelivery && !d.emailDelivery.emailSent) {
          success('Correction request saved & in-app notification sent. Email delivery failed and is logged for retry.')
        } else {
          success('Correction request saved, email queued/sent, and student notified.')
        }
      } else {
        success(
          action === 'approve'
            ? 'Academic Profile verified and student notified'
            : action === 'reject'
              ? 'Profile rejected and student notified'
              : 'Marked as Under Review',
        )
      }
      setSelected(null)
      await loadQueue()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to submit decision')
    } finally {
      setSubmitting(false)
    }
  }

  const dynamicCorrectionOptions = [
    ...BASE_FIELD_OPTIONS,
    ...(selected?.documents ?? [])
      .filter((d) => !['resume', 'id_card_front', 'id_card_back'].includes(d.docKey))
      .map((d) => ({ field: d.docKey, label: `Document: ${d.label}` })),
  ]

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Status Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
        {[
          { key: 'not_submitted', label: 'Not Submitted', count: counts.notSubmittedCount },
          { key: 'pending_verification', label: 'Pending', count: counts.pendingCount },
          { key: 'under_review', label: 'Under Review', count: counts.underReviewCount },
          { key: 'changes_requested', label: 'Changes Req.', count: counts.changesRequestedCount },
          { key: 'resubmitted', label: 'Resubmitted', count: counts.resubmittedCount },
          { key: 'verified', label: 'Verified', count: counts.verifiedCount },
          { key: 'rejected', label: 'Rejected', count: counts.rejectedCount },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === item.key ? 'all' : item.key)
              setPage(1)
            }}
            className={`text-left rounded-2xl p-3 border transition-all ${
              statusFilter === item.key
                ? 'border-indigo-500 bg-indigo-500/10'
                : 'border-black/[0.06] dark:border-white/[0.08] glass-subtle'
            }`}
          >
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{item.label}</p>
            <p className="text-xl font-bold mt-0.5">{item.count}</p>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-0 w-full sm:min-w-[240px] flex-1 max-w-md">
            <Search size={13} className="absolute left-3 top-2.5 opacity-50" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              placeholder="Search student name, LifeFlow ID, enrollment, university..."
              className="glass-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
            className="glass-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">All Statuses</option>
            <option value="pending_verification">Pending Verification</option>
            <option value="resubmitted">Resubmitted</option>
            <option value="under_review">Under Review</option>
            <option value="changes_requested">Changes Requested</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
            <option value="not_submitted">Not Submitted</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="glass-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="submittedAt">Sort: Submission Date</option>
            <option value="updatedAt">Sort: Last Updated</option>
            <option value="name">Sort: Student Name</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setSendReqOpen(true)}>
            Send Verification Request
          </GlassButton>
          <GlassButton size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={() => void loadQueue()}>
            Refresh
          </GlassButton>
        </div>
      </div>

      {/* Queue Table */}
      <GlassCard className="overflow-x-auto p-0">
        {loading ? (
          <p className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>Loading verification queue...</p>
        ) : profiles.length === 0 ? (
          <p className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>No student profiles match this filter.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                <th className="py-3 px-4 font-semibold">Student</th>
                <th className="py-3 px-4 font-semibold">Course &amp; Branch</th>
                <th className="py-3 px-4 font-semibold">Docs</th>
                <th className="py-3 px-4 font-semibold">Submitted</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold">Reviewer</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {profiles.map((p) => (
                <tr key={p._id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                  <td className="py-3 px-4">
                    <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{p.fullName || 'Unnamed Student'}</p>
                    <p className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      {p.lifeFlowId} · {p.enrollmentNumber || 'No Enrollment'}
                    </p>
                  </td>
                  <td className="py-3 px-4">
                    <p className="font-medium">{p.degree || '—'} · {p.branch || p.department || '—'}</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{p.universityName || '—'}</p>
                  </td>
                  <td className="py-3 px-4 text-[11px]">
                    <span className="font-semibold">{p.docSummary?.reviewed ?? 0}/{p.docSummary?.total ?? 0}</span> verified
                  </td>
                  <td className="py-3 px-4 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {p.submittedAt ? new Date(p.submittedAt).toLocaleDateString() : '—'}
                    {p.submissionVersion > 0 && <span className="ml-1 font-semibold">(v{p.submissionVersion})</span>}
                  </td>
                  <td className="py-3 px-4">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${STATUS_BADGE[p.verificationStatus] || ''}`}>
                      {p.verificationStatus.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {p.assignedReviewerName || 'Unassigned'}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <GlassButton size="sm" variant="primary" icon={<Eye size={12} />} onClick={() => openProfile(p)}>
                      Inspect &amp; Verify
                    </GlassButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </GlassCard>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs">
          <GlassButton size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </GlassButton>
          <span>Page {page} of {totalPages}</span>
          <GlassButton size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </GlassButton>
        </div>
      )}

      {/* Full Profile & Document Verification Workspace Modal */}
      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Academic Verification Workspace — ${selected.fullName} (${selected.lifeFlowId})` : ''}
        size="xl"
      >
        {selected && (
          <div className="space-y-4 max-h-[82vh] overflow-y-auto pr-1 text-xs">
            {/* 1. Complete Verification Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] p-3">
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Status</span>
                <p className="mt-0.5">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${STATUS_BADGE[selected.verificationStatus] || ''}`}>
                    {selected.verificationStatus.replace(/_/g, ' ')}
                  </span>
                </p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Version</span>
                <p className="font-bold mt-0.5">v{selected.submissionVersion || 1}</p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Submitted Docs</span>
                <p className="font-bold mt-0.5">{selected.docSummary?.total ?? 0}</p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Verified Docs</span>
                <p className="font-bold text-emerald-600 mt-0.5">{selected.docSummary?.reviewed ?? 0}</p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Pending Review</span>
                <p className="font-bold text-amber-600 mt-0.5">{selected.docSummary?.pending ?? 0}</p>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>Needs Fix</span>
                <p className="font-bold text-rose-600 mt-0.5">{selected.docSummary?.correctionRequired ?? 0}</p>
              </div>
            </div>

            {/* 2. Complete Student Profile */}
            <div className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-bold flex items-center gap-1.5"><GraduationCap size={14} className="text-indigo-500" /> Complete Student Profile</p>
                {selected.verificationStatus === 'pending_verification' && (
                  <GlassButton size="sm" variant="secondary" loading={submitting} onClick={() => void submitDecision('mark_under_review')}>
                    Mark Under Review
                  </GlassButton>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div><span style={{ color: 'var(--text-muted)' }}>Full Name:</span> <p className="font-semibold">{selected.fullName || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Student / Enrollment ID:</span> <p className="font-semibold">{selected.enrollmentNumber || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Email:</span> <p className="font-semibold">{selected.email || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Phone:</span> <p className="font-semibold">{selected.phone || 'Not provided'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>University:</span> <p className="font-semibold">{selected.universityName || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>College / Campus:</span> <p className="font-semibold">{[selected.collegeName, selected.campus].filter(Boolean).join(' · ') || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Location:</span> <p className="font-semibold">{[selected.city, selected.state, selected.country].filter(Boolean).join(', ') || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Course &amp; Branch:</span> <p className="font-semibold">{selected.degree} · {selected.branch || selected.department}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Specialization:</span> <p className="font-semibold">{selected.specialization || '—'}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Admission – Graduation:</span> <p className="font-semibold">{selected.admissionYear} – {selected.expectedGraduationYear}</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>Current Semester:</span> <p className="font-semibold">{selected.currentSemester || '—'} ({selected.academicYear || '—'})</p></div>
                <div><span style={{ color: 'var(--text-muted)' }}>CGPA / Performance:</span> <p className="font-semibold">{selected.cgpa !== null && selected.cgpa !== undefined ? `${selected.cgpa} / ${selected.maxGpaScale ?? 10} (${selected.totalCredits ?? 0} credits)` : `Scale: ${selected.gradingSystem || 'cgpa_10'}`}</p></div>
              </div>

              {selected.previousRecords && selected.previousRecords.length > 0 && (
                <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                  <p className="font-semibold mb-1">Previous Education</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selected.previousRecords.map((pr) => (
                      <div key={pr.id} className="rounded-lg bg-black/[0.02] dark:bg-white/[0.03] p-2">
                        <p className="font-semibold">{pr.level} — {pr.institutionName}</p>
                        <p style={{ color: 'var(--text-muted)' }}>
                          {[pr.boardOrUniversity, pr.yearOfPassing, pr.scoreOrGpa].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {((selected.skills?.length ?? 0) > 0 || (selected.certifications?.length ?? 0) > 0 || (selected.achievements?.length ?? 0) > 0) && (
                <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-1">
                  <p className="font-semibold flex items-center gap-1"><Award size={12} /> Qualifications, Certifications &amp; Achievements</p>
                  {selected.skills && selected.skills.length > 0 && <p><strong>Skills:</strong> {selected.skills.join(', ')}</p>}
                  {selected.certifications && selected.certifications.length > 0 && <p><strong>Certifications:</strong> {selected.certifications.join(', ')}</p>}
                  {selected.achievements && selected.achievements.length > 0 && <p><strong>Achievements:</strong> {selected.achievements.join(', ')}</p>}
                </div>
              )}
            </div>

            {/* 3. Dedicated Documents & Attachments Verification Workspace */}
            <div className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-3">
              <p className="font-bold flex items-center gap-1.5"><FileText size={14} className="text-indigo-500" /> Documents &amp; Attachments ({selected.documents?.length ?? 0})</p>
              {(!selected.documents || selected.documents.length === 0) ? (
                <p style={{ color: 'var(--text-muted)' }}>No documents uploaded for this submission.</p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  {/* Document List */}
                  <div className="lg:col-span-5 space-y-2 max-h-96 overflow-y-auto pr-1">
                    {selected.documents.map((doc) => {
                      const isActive = doc.docKey === activeDocKey
                      return (
                        <button
                          key={doc.docKey}
                          type="button"
                          onClick={() => selectDocument(doc)}
                          className={`w-full text-left rounded-xl p-2.5 border transition-all ${
                            isActive
                              ? 'border-indigo-500 bg-indigo-500/10'
                              : 'border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate">{doc.label}</span>
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${DOC_STATUS_BADGE[doc.reviewStatus] || ''}`}>
                              {doc.reviewStatus.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {doc.originalFilename} · {formatBytes(doc.sizeBytes)} · v{doc.version}
                          </p>
                          {doc.reviewReason && (
                            <p className="text-[10px] text-amber-600 mt-0.5 truncate">Note: {doc.reviewReason}</p>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  {/* Inline Document Inspector + Review Controls */}
                  <div className="lg:col-span-7 rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3 space-y-3 bg-background/50">
                    {activeDoc ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-bold">{activeDoc.label}</p>
                            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {activeDoc.originalFilename} ({activeDoc.mimeType}, {formatBytes(activeDoc.sizeBytes)}) · Uploaded {new Date(activeDoc.uploadedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {activeDoc.mimeType.startsWith('image/') && (
                              <>
                                <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="p-1.5 rounded-lg glass-subtle" title="Zoom Out">
                                  <ZoomOut size={12} />
                                </button>
                                <span className="text-[11px] font-mono">{Math.round(zoom * 100)}%</span>
                                <button type="button" onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))} className="p-1.5 rounded-lg glass-subtle" title="Zoom In">
                                  <ZoomIn size={12} />
                                </button>
                              </>
                            )}
                            <a
                              href={`/api/admin/academic-verification?previewDocId=${activeDoc.vaultDocumentId}&profileId=${selected._id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-subtle font-semibold"
                            >
                              <ExternalLink size={11} /> Open
                            </a>
                            <a
                              href={`/api/admin/academic-verification?previewDocId=${activeDoc.vaultDocumentId}&profileId=${selected._id}&download=1`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-subtle font-semibold"
                            >
                              <Download size={11} /> Download
                            </a>
                          </div>
                        </div>

                        {/* Preview Canvas */}
                        <div className="rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.03] overflow-auto max-h-72 flex items-center justify-center p-2">
                          {activeDoc.mimeType.startsWith('image/') ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`/api/admin/academic-verification?previewDocId=${activeDoc.vaultDocumentId}&profileId=${selected._id}`}
                              alt={activeDoc.label}
                              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                              className="max-h-64 object-contain transition-transform"
                            />
                          ) : activeDoc.mimeType === 'application/pdf' ? (
                            <iframe
                              title={activeDoc.label}
                              src={`/api/admin/academic-verification?previewDocId=${activeDoc.vaultDocumentId}&profileId=${selected._id}`}
                              className="w-full h-64 rounded border-0"
                            />
                          ) : (
                            <div className="text-center py-6 space-y-2">
                              <FileText size={24} className="mx-auto opacity-60" />
                              <p>{activeDoc.originalFilename} ({activeDoc.mimeType})</p>
                              <p style={{ color: 'var(--text-muted)' }}>Use Open or Download above to inspect this format.</p>
                            </div>
                          )}
                        </div>

                        {/* Individual Document Review Form */}
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end pt-1">
                          <div className="sm:col-span-4">
                            <label className="text-[11px] font-semibold block mb-1">Document Status</label>
                            <select
                              value={docStatusDraft}
                              onChange={(e) => setDocStatusDraft(e.target.value as SubmittedDocItem['reviewStatus'])}
                              className="glass-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                            >
                              <option value="not_reviewed">Not Reviewed</option>
                              <option value="verified">Verified</option>
                              <option value="correction_required">Correction Required</option>
                              <option value="unreadable">Unreadable</option>
                              <option value="invalid">Invalid</option>
                              <option value="missing">Missing</option>
                            </select>
                          </div>
                          <div className="sm:col-span-5">
                            <GlassInput
                              label="Correction Reason (if any)"
                              value={docReasonDraft}
                              onChange={(e) => setDocReasonDraft(e.target.value)}
                              placeholder="e.g. Blurry image, incomplete marksheet"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <GlassButton size="sm" variant="primary" loading={savingDocReview} onClick={() => void saveDocumentReview()} className="w-full">
                              Save Review
                            </GlassButton>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="py-8 text-center" style={{ color: 'var(--text-muted)' }}>Select a document on the left to inspect.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 4. Profile-Level Verification Checklist */}
            <div className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-2">
              <p className="font-bold flex items-center gap-1.5"><ListChecks size={14} className="text-indigo-500" /> Profile-Level Verification Checklist</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-center gap-2 cursor-pointer rounded-lg bg-black/[0.02] dark:bg-white/[0.03] px-3 py-2">
                  <input
                    type="checkbox"
                    checked={Boolean(selected.verificationChecklist?.profileInfoReviewed)}
                    onChange={(e) => void toggleChecklist('profileInfoReviewed', e.target.checked)}
                  />
                  <span>Profile information reviewed</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer rounded-lg bg-black/[0.02] dark:bg-white/[0.03] px-3 py-2">
                  <input
                    type="checkbox"
                    checked={Boolean(selected.verificationChecklist?.academicDetailsReviewed)}
                    onChange={(e) => void toggleChecklist('academicDetailsReviewed', e.target.checked)}
                  />
                  <span>Academic details reviewed</span>
                </label>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {(selected.documents ?? []).map((d) => (
                  <span key={d.docKey} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${DOC_STATUS_BADGE[d.reviewStatus] || ''}`}>
                    {d.reviewStatus === 'verified' ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                    {d.label}: {d.reviewStatus.replace(/_/g, ' ')}
                  </span>
                ))}
              </div>
            </div>

            {/* Correction Resolution & Version Comparison */}
            {(selected.lastCorrectionRequest || (selected.correctionItems && selected.correctionItems.length > 0)) && (
              <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-indigo-700 dark:text-indigo-300">Correction Request &amp; Resolution Summary</p>
                  {selected.lastCorrectionRequest && (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Requested {new Date(selected.lastCorrectionRequest.requestedAt).toLocaleDateString()} · {selected.lastCorrectionRequest.itemCount} item(s) · Email:{' '}
                      <strong className={selected.lastCorrectionRequest.emailStatus === 'sent' ? 'text-emerald-600' : 'text-amber-600'}>
                        {selected.lastCorrectionRequest.emailStatus.toUpperCase()}
                      </strong>
                      {selected.lastCorrectionRequest.resubmittedAt && ` · Resubmitted ${new Date(selected.lastCorrectionRequest.resubmittedAt).toLocaleDateString()}`}
                    </span>
                  )}
                </div>
                {selected.correctionItems && selected.correctionItems.length > 0 && (
                  <div className="space-y-1.5">
                    {selected.correctionItems.map((ci, idx) => (
                      <div key={idx} className="rounded-lg bg-background/70 px-3 py-2 border border-black/[0.06] dark:border-white/[0.08]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{ci.label}</span>
                          <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${ci.resolved ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
                            {ci.resolved ? 'Addressed' : 'Pending'}
                          </span>
                        </div>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Reason: {ci.reason}</p>
                        {(ci.previousValue || ci.newValue) && (
                          <p className="text-[11px] mt-0.5">
                            Prev: <span className="font-mono">{ci.previousValue || '—'}</span> → New: <span className="font-mono font-semibold">{ci.newValue || '—'}</span>
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Review History */}
            {selected.verificationHistory && selected.verificationHistory.length > 0 && (
              <div className="space-y-2 rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5">
                <p className="font-bold flex items-center gap-1.5"><History size={13} /> Verification History</p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {[...selected.verificationHistory].reverse().map((h, idx) => (
                    <div key={idx} className="rounded-lg bg-black/[0.02] dark:bg-white/[0.03] px-3 py-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold uppercase">{h.status.replace(/_/g, ' ')} {h.profileVersion ? `(v${h.profileVersion})` : ''}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{new Date(h.at).toLocaleString()}</span>
                      </div>
                      <p style={{ color: 'var(--text-muted)' }}>By {h.actorName || h.actionByRole}</p>
                      {h.reason && <p className="mt-0.5">Reason: {h.reason}</p>}
                      {h.correctionsRequired && <p className="mt-0.5 text-amber-600">Corrections: {h.correctionsRequired}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Internal Admin Notes */}
            <GlassTextarea
              label="Internal Reviewer Notes (Private — never visible to student)"
              rows={2}
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
            />

            {/* Structured Request Changes Builder */}
            {reviewMode === 'changes' && (
              <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle size={13} /> Structured Correction Items (Profile Fields &amp; Documents)
                  </p>
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    icon={<Plus size={12} />}
                    onClick={() =>
                      setCorrections((prev) => [
                        ...prev,
                        { field: 'enrollmentNumber', label: 'Enrollment / Roll Number', reason: '', instruction: '', additionalNotes: '' },
                      ])
                    }
                  >
                    Add Field / Document
                  </GlassButton>
                </div>

                {corrections.map((c, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-lg border border-black/10 dark:border-white/10 p-2.5 bg-background/60">
                    <div className="sm:col-span-3">
                      <select
                        value={c.field}
                        onChange={(e) => {
                          const opt = dynamicCorrectionOptions.find((f) => f.field === e.target.value)
                          setCorrections((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, field: e.target.value, label: opt?.label || e.target.value } : row,
                            ),
                          )
                        }}
                        className="glass-input w-full px-2 py-1.5 rounded-lg text-xs"
                      >
                        {dynamicCorrectionOptions.map((f) => (
                          <option key={f.field} value={f.field}>{f.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <GlassInput
                        placeholder="Reason (e.g. Blurry ID image)"
                        value={c.reason}
                        onChange={(e) =>
                          setCorrections((prev) => prev.map((row, i) => (i === idx ? { ...row, reason: e.target.value } : row)))
                        }
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <GlassInput
                        placeholder="What student must change"
                        value={c.instruction}
                        onChange={(e) =>
                          setCorrections((prev) => prev.map((row, i) => (i === idx ? { ...row, instruction: e.target.value } : row)))
                        }
                      />
                    </div>
                    <div className="sm:col-span-1 flex items-center justify-end">
                      {corrections.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setCorrections((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <div className="flex justify-end gap-2">
                  <GlassButton size="sm" variant="secondary" onClick={() => setReviewMode('none')}>Cancel</GlassButton>
                  <GlassButton size="sm" variant="primary" loading={submitting} onClick={() => void submitDecision('request_changes')}>
                    Send Correction Request
                  </GlassButton>
                </div>
              </div>
            )}

            {/* Reject Reason Box */}
            {reviewMode === 'reject' && (
              <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <GlassTextarea
                  label="Mandatory Rejection Reason"
                  rows={2}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  placeholder="Explain clearly why the verification was rejected and whether resubmission is allowed..."
                />
                <div className="flex justify-end gap-2">
                  <GlassButton size="sm" variant="secondary" onClick={() => setReviewMode('none')}>Cancel</GlassButton>
                  <GlassButton size="sm" variant="primary" loading={submitting} onClick={() => void submitDecision('reject')}>
                    Confirm Reject Profile
                  </GlassButton>
                </div>
              </div>
            )}

            {/* Main Action Buttons */}
            {reviewMode === 'none' && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
                <GlassButton size="sm" variant="secondary" icon={<XCircle size={13} />} onClick={() => setReviewMode('reject')}>
                  Reject Profile
                </GlassButton>
                <GlassButton size="sm" variant="secondary" icon={<Clock size={13} />} onClick={() => setReviewMode('changes')}>
                  Request Changes
                </GlassButton>
                <GlassButton size="sm" variant="primary" loading={submitting} icon={<ShieldCheck size={13} />} onClick={() => void submitDecision('approve')}>
                  Approve and Verify
                </GlassButton>
              </div>
            )}
          </div>
        )}
      </Modal>

      <SendVerificationRequestModal
        isOpen={sendReqOpen}
        onClose={() => setSendReqOpen(false)}
        students={profiles.map((p) => ({
          _id: p._id,
          lifeFlowId: p.lifeFlowId,
          fullName: p.fullName,
          email: p.email ?? null,
        }))}
        onSuccess={(msg) => {
          success(msg)
          void loadQueue()
        }}
      />
    </div>
  )
}
