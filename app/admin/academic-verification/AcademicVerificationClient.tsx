'use client'

/**
 * AcademicVerificationClient.tsx
 * Admin client component for the Academic Verification Dashboard.
 *
 * Displays:
 *   - Seven status counters (global totals, independent of search/filter)
 *   - Searchable, filterable, paginated student table
 *   - Per-student detail drawer with correction request + email delivery history
 *   - Send Verification Request dialog (FEAT-002)
 *
 * Error safety: stats API failure shows error state, never zero counts.
 */

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Mail, AlertCircle, CheckCircle, Clock, XCircle, RotateCcw, Send, FileCheck } from 'lucide-react'
import {
  VERIFICATION_STATUS_LABELS,
  VERIFICATION_STATUS_COLORS,
  VERIFICATION_STATUSES,
  VERIFICATION_REQUEST_STATUS_LABELS,
  VERIFICATION_REQUEST_STATUS_COLORS,
  type VerificationStatus,
  type VerificationRequestStatus,
} from '@/lib/academic/verification-status'
import type { AdminRole } from '@/models/AdminUser'

// ── Types ─────────────────────────────────────────────────────────────────────

interface StatsData {
  stats: Record<VerificationStatus, number>
  total: number
  generatedAt: string
}

interface StudentRow {
  profileId: string | null
  userId: string
  lifeFlowId: string
  name: string
  email: string
  verificationStatus: string
  verificationStatusUpdatedAt: string | null
  submittedAt: string | null
  fullName: string
  enrollmentNumber: string
  universityName: string
  degree: string
}

interface StudentsData {
  students: StudentRow[]
  total: number
  page: number
  limit: number
  hasMore: boolean
}

interface DeliveryAttempt {
  attemptNumber: number
  timestamp: string
  status: string
  providerMessageId: string | null
  errorMessage: string | null
}

interface DeliveryRecord {
  deliveryId: string
  correctionId: string | null
  notificationType: string
  recipientEmailMasked: string
  emailSubject: string
  status: string
  displayStatus: string
  isResend: boolean
  attemptCount: number
  maxAttempts: number
  lastError: string | null
  queuedAt: string | null
  sentAt: string | null
  deliveredAt: string | null
  bouncedAt: string | null
  lastAttemptAt: string | null
  createdAt: string
  attemptHistory: DeliveryAttempt[]
}

interface CorrectionItem {
  field: string
  issue: string
  suggestion?: string
}

interface VerificationRequestRecord {
  _id: string
  status: string
  attemptCount: number
  requiredDocuments: string[]
  requiredProfileFields: string[]
  adminInstructions: string
  createdAt: string
  emailSentAt: string | null
  emailDeliveredAt: string | null
  linkOpenedAt: string | null
  submissionStartedAt: string | null
  submissionCompletedAt: string | null
  expiredAt: string | null
}

interface SubmissionUpload {
  documentType: string
  mimeType: string
  fileSize: number
  versionNumber: number
  uploadedAt: string
  isLatest: boolean
}

// ── Verification request document labels ─────────────────────────────────────

const DOCUMENT_LABELS: Record<string, string> = {
  resume_cv:            'Résumé / CV',
  student_id_front:     'Student ID Card (Front)',
  student_id_back:      'Student ID Card (Back)',
  marksheet_latest:     'Latest Mark Sheet',
  marksheet_all:        'All Mark Sheets',
  bonafide_certificate: 'Bonafide Certificate',
}

const AVAILABLE_DOCUMENTS = Object.keys(DOCUMENT_LABELS)

const AVAILABLE_PROFILE_FIELDS = [
  'enrollmentNumber',
  'universityName',
  'degree',
  'department',
  'admissionYear',
  'expectedGraduationYear',
  'currentSemester',
]

// Active statuses that mean "do not show Send Verification button"
const ACTIVE_REQUEST_STATUSES = new Set<string>([
  'request_sent',
  'email_delivery_unconfirmed',
  'email_delivered',
  'link_opened',
  'in_progress',
  'submitted_pending_review',
  'under_review',
])

// ── Status icon helper ────────────────────────────────────────────────────────

function StatusIcon({ status }: { status: string }) {
  if (status === 'delivered')  return <CheckCircle className="inline w-4 h-4 text-green-600" />
  if (status === 'sent')       return <Mail        className="inline w-4 h-4 text-blue-500" />
  if (status === 'sending')    return <Clock       className="inline w-4 h-4 text-yellow-500" />
  if (status === 'queued')     return <Clock       className="inline w-4 h-4 text-gray-400" />
  if (status === 'failed')     return <XCircle     className="inline w-4 h-4 text-red-500" />
  if (status === 'bounced')    return <AlertCircle className="inline w-4 h-4 text-orange-500" />
  if (status === 'retrying')   return <RotateCcw   className="inline w-4 h-4 text-purple-500" />
  return null
}

// ── Main component ────────────────────────────────────────────────────────────

export function AcademicVerificationClient({ adminRole }: { adminRole: AdminRole }) {
  const canEdit = adminRole === 'admin' || adminRole === 'super_admin'

  // Stats state — deliberately separate from student table state
  const [stats, setStats]         = useState<StatsData | null>(null)
  const [statsError, setStatsError] = useState<string | null>(null)
  const [statsLoading, setStatsLoading] = useState(true)

  // Student table state
  const [students, setStudents]   = useState<StudentsData | null>(null)
  const [tableLoading, setTableLoading] = useState(true)
  const [tableError, setTableError]     = useState<string | null>(null)
  const [search, setSearch]       = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage]           = useState(1)
  const limit = 25

  // Selected student state
  const [selected, setSelected]           = useState<StudentRow | null>(null)
  const [deliveries, setDeliveries]       = useState<DeliveryRecord[] | null>(null)
  const [deliveriesLoading, setDeliveriesLoading] = useState(false)

  // Correction form state
  const [showCorrectionForm, setShowCorrectionForm] = useState(false)
  const [correctionMessage, setCorrectionMessage]   = useState('')
  const [correctionItems, setCorrectionItems]       = useState<CorrectionItem[]>([
    { field: '', issue: '', suggestion: '' },
  ])
  const [submitting, setSubmitting]     = useState(false)
  const [submitResult, setSubmitResult] = useState<{ ok: boolean; message: string } | null>(null)

  // Status update state
  const [updatingStatus, setUpdatingStatus] = useState(false)

  // Resend state
  const [resending, setResending] = useState<string | null>(null)

  // Verification request state
  const [verRequests, setVerRequests]                     = useState<VerificationRequestRecord[] | null>(null)
  const [verRequestsLoading, setVerRequestsLoading]       = useState(false)
  const [showVerRequestForm, setShowVerRequestForm]       = useState(false)
  const [vrRequiredDocs, setVrRequiredDocs]               = useState<string[]>([])
  const [vrRequiredFields, setVrRequiredFields]           = useState<string[]>([])
  const [vrAdminInstructions, setVrAdminInstructions]     = useState('')
  const [vrSubmitting, setVrSubmitting]                   = useState(false)
  const [vrResult, setVrResult]                           = useState<{ ok: boolean; message: string } | null>(null)
  const [vrConflict, setVrConflict]                       = useState<{ existingRequestId: string } | null>(null)
  const [vrRegenerating, setVrRegenerating]               = useState(false)
  // Review submission state
  const [reviewingRequestId, setReviewingRequestId]       = useState<string | null>(null)
  const [reviewAction, setReviewAction]                   = useState<'approve' | 'reject' | 'request_corrections' | ''>('')
  const [reviewNote, setReviewNote]                       = useState('')
  const [reviewSubmitting, setReviewSubmitting]           = useState(false)
  const [reviewResult, setReviewResult]                   = useState<{ ok: boolean; message: string } | null>(null)
  const [reviewDocs, setReviewDocs]                       = useState<SubmissionUpload[] | null>(null)
  const [reviewFieldValues, setReviewFieldValues]         = useState<Record<string, unknown> | null>(null)
  const [reviewDocsLoading, setReviewDocsLoading]         = useState(false)

  // ── Load stats ─────────────────────────────────────────────────────────────
  const loadStats = useCallback(async () => {
    setStatsLoading(true)
    setStatsError(null)
    try {
      const res  = await fetch('/api/admin/academic-verification/stats')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load stats')
      setStats(json)
    } catch (e) {
      setStatsError(e instanceof Error ? e.message : 'Failed to load verification statistics')
    } finally {
      setStatsLoading(false)
    }
  }, [])

  // ── Load student table ─────────────────────────────────────────────────────
  const loadStudents = useCallback(async (p = page) => {
    setTableLoading(true)
    setTableError(null)
    try {
      const params = new URLSearchParams({
        page:   String(p),
        limit:  String(limit),
        status: statusFilter,
      })
      if (search) params.set('search', search)
      const res  = await fetch(`/api/admin/academic-verification/students?${params}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load students')
      setStudents(json)
    } catch (e) {
      setTableError(e instanceof Error ? e.message : 'Failed to load students')
    } finally {
      setTableLoading(false)
    }
  }, [page, statusFilter, search, limit])

  // ── Load email deliveries for selected student ─────────────────────────────
  const loadDeliveries = useCallback(async (profileId: string) => {
    setDeliveriesLoading(true)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${profileId}/email-delivery`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      setDeliveries(json.deliveries ?? [])
    } catch {
      setDeliveries([])
    } finally {
      setDeliveriesLoading(false)
    }
  }, [])

  // ── Load verification requests for selected student ───────────────────────
  const loadVerRequests = useCallback(async (profileId: string) => {
    setVerRequestsLoading(true)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${profileId}/verification-request`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      setVerRequests(json.requests ?? [])
    } catch {
      setVerRequests([])
    } finally {
      setVerRequestsLoading(false)
    }
  }, [])

  // ── Load submission detail (uploaded documents + field values) ────────────
  const loadReviewDocs = useCallback(async (profileId: string, requestId: string) => {
    setReviewDocsLoading(true)
    setReviewDocs(null)
    setReviewFieldValues(null)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${profileId}/verification-request/${requestId}/submission`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      setReviewDocs(json.uploads ?? [])
      setReviewFieldValues(json.request?.currentFieldValues ?? {})
    } catch {
      setReviewDocs([])
      setReviewFieldValues({})
    } finally {
      setReviewDocsLoading(false)
    }
  }, [])

  useEffect(() => { void loadStats() }, [loadStats])
  useEffect(() => { void loadStudents(page) }, [page, statusFilter]) // eslint-disable-line

  function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    setPage(1)
    void loadStudents(1)
  }

  function handleSelectStudent(s: StudentRow) {
    setSelected(s)
    setShowCorrectionForm(false)
    setCorrectionMessage('')
    setCorrectionItems([{ field: '', issue: '', suggestion: '' }])
    setSubmitResult(null)
    setDeliveries(null)
    setVerRequests(null)
    setShowVerRequestForm(false)
    setVrRequiredDocs([])
    setVrRequiredFields([])
    setVrAdminInstructions('')
    setVrResult(null)
    setVrConflict(null)
    setReviewingRequestId(null)
    setReviewAction('')
    setReviewNote('')
    setReviewResult(null)
    setReviewDocs(null)
    setReviewFieldValues(null)
    if (s.profileId) {
      void loadDeliveries(s.profileId)
      void loadVerRequests(s.profileId)
    }
  }

  // ── Status update ──────────────────────────────────────────────────────────
  async function updateStatus(newStatus: string) {
    if (!selected?.profileId || !canEdit) return
    setUpdatingStatus(true)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${selected.profileId}/status`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ status: newStatus }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Update failed')
      // Refresh stats and table immediately
      void loadStats()
      void loadStudents(page)
      setSelected((prev) => prev ? { ...prev, verificationStatus: newStatus } : prev)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Status update failed')
    } finally {
      setUpdatingStatus(false)
    }
  }

  // ── Submit correction request ──────────────────────────────────────────────
  async function submitCorrection() {
    if (!selected?.profileId || !canEdit) return
    const cleanItems = correctionItems.filter((i) => i.field.trim() && i.issue.trim())
    if (!correctionMessage.trim() || cleanItems.length === 0) {
      setSubmitResult({ ok: false, message: 'Message and at least one valid correction item are required.' })
      return
    }
    setSubmitting(true)
    setSubmitResult(null)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${selected.profileId}/corrections`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ message: correctionMessage, items: cleanItems }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      void loadStats()
      void loadStudents(page)
      void loadDeliveries(selected.profileId)
      setSelected((prev) => prev ? { ...prev, verificationStatus: 'changes_requested' } : prev)
      setShowCorrectionForm(false)
      setCorrectionMessage('')
      setCorrectionItems([{ field: '', issue: '', suggestion: '' }])
      const warning = json.emailDelivery?.warning
      setSubmitResult({
        ok:      true,
        message: warning
          ? `Correction request saved. Warning: ${warning}`
          : 'Correction request created and email queued.',
      })
    } catch (e) {
      setSubmitResult({ ok: false, message: e instanceof Error ? e.message : 'Failed' })
    } finally {
      setSubmitting(false)
    }
  }

  // ── Resend delivery ────────────────────────────────────────────────────────
  async function resendDelivery(deliveryId: string) {
    if (!selected?.profileId || !canEdit) return
    setResending(deliveryId)
    try {
      const res  = await fetch(
        `/api/admin/academic-verification/${selected.profileId}/email-delivery/${deliveryId}/resend`,
        { method: 'POST' },
      )
      const json = await res.json()
      if (!res.ok && res.status !== 202) throw new Error(json.error?.message ?? 'Resend failed')
      void loadDeliveries(selected.profileId)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Resend failed')
    } finally {
      setResending(null)
    }
  }

  // ── Send verification request ──────────────────────────────────────────────
  async function sendVerificationRequest() {
    if (!selected?.profileId || !canEdit) return
    setVrSubmitting(true)
    setVrResult(null)
    setVrConflict(null)
    try {
      const res  = await fetch(`/api/admin/academic-verification/${selected.profileId}/verification-request`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          requiredDocuments:    vrRequiredDocs,
          requiredProfileFields: vrRequiredFields,
          adminInstructions:    vrAdminInstructions,
        }),
      })
      const json = await res.json()
      if (res.status === 409 && json.code === 'ACTIVE_REQUEST_EXISTS') {
        setVrConflict({ existingRequestId: json.existingRequestId })
        return
      }
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      void loadStats()
      void loadStudents(page)
      void loadVerRequests(selected.profileId)
      setSelected((prev) => prev ? { ...prev, verificationStatus: 'pending' } : prev)
      setShowVerRequestForm(false)
      setVrRequiredDocs([])
      setVrRequiredFields([])
      setVrAdminInstructions('')
      setVrResult({ ok: true, message: `Verification request sent. Email status: ${json.emailStatus}` })
    } catch (e) {
      setVrResult({ ok: false, message: e instanceof Error ? e.message : 'Failed' })
    } finally {
      setVrSubmitting(false)
    }
  }

  // ── Regenerate verification link ───────────────────────────────────────────
  async function regenerateVerificationLink(requestId: string) {
    if (!selected?.profileId || !canEdit) return
    setVrRegenerating(true)
    setVrConflict(null)
    setVrResult(null)
    try {
      const res  = await fetch(
        `/api/admin/academic-verification/${selected.profileId}/verification-request/${requestId}/regenerate`,
        { method: 'POST' },
      )
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      void loadVerRequests(selected.profileId)
      setShowVerRequestForm(false)
      setVrResult({ ok: true, message: `Link regenerated. Email status: ${json.emailStatus}` })
    } catch (e) {
      setVrResult({ ok: false, message: e instanceof Error ? e.message : 'Regenerate failed' })
    } finally {
      setVrRegenerating(false)
    }
  }

  // ── Revoke verification link ───────────────────────────────────────────────
  async function revokeVerificationLink(requestId: string) {
    if (!selected?.profileId || !canEdit) return
    try {
      const res  = await fetch(
        `/api/admin/academic-verification/${selected.profileId}/verification-request/${requestId}/revoke`,
        { method: 'POST' },
      )
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      void loadVerRequests(selected.profileId)
      setVrResult({ ok: true, message: 'Verification request revoked.' })
    } catch (e) {
      setVrResult({ ok: false, message: e instanceof Error ? e.message : 'Revoke failed' })
    }
  }

  // ── Review submission ──────────────────────────────────────────────────────
  async function submitReview() {
    if (!selected?.profileId || !reviewingRequestId || !reviewAction || !canEdit) return
    setReviewSubmitting(true)
    setReviewResult(null)
    try {
      const res  = await fetch(
        `/api/admin/academic-verification/${selected.profileId}/verification-request/${reviewingRequestId}/review`,
        {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ action: reviewAction, note: reviewNote }),
        },
      )
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      void loadStats()
      void loadStudents(page)
      void loadVerRequests(selected.profileId)
      const newStatus = reviewAction === 'approve' ? 'verified'
        : reviewAction === 'reject' ? 'rejected'
        : 'changes_requested'
      setSelected((prev) => prev ? { ...prev, verificationStatus: newStatus } : prev)
      setReviewingRequestId(null)
      setReviewAction('')
      setReviewNote('')
      setReviewDocs(null)
      setReviewFieldValues(null)
      setReviewResult({ ok: true, message: `Review submitted: ${reviewAction}` })
    } catch (e) {
      setReviewResult({ ok: false, message: e instanceof Error ? e.message : 'Review failed' })
    } finally {
      setReviewSubmitting(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">

      {/* ── Stats counters ── */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Verification Overview
        </h2>
        <button
          onClick={() => { void loadStats(); void loadStudents(page) }}
          className="flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400"
        >
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      </div>

      {statsError ? (
        <div className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-900/20 p-4 flex items-start gap-2">
          <AlertCircle className="w-5 h-5 text-red-600 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-medium text-red-800 dark:text-red-300">Statistics unavailable</p>
            <p className="text-sm text-red-700 dark:text-red-400 mt-0.5">{statsError}</p>
            <button
              onClick={() => void loadStats()}
              className="text-sm text-red-600 underline mt-1"
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {VERIFICATION_STATUSES.map((s) => {
            const count = statsLoading ? '—' : (stats?.stats[s] ?? 0)
            return (
              <button
                key={s}
                onClick={() => { setStatusFilter(s); setPage(1); void loadStudents(1) }}
                className={`rounded-xl p-3 text-center border transition-all hover:shadow-sm ${
                  statusFilter === s
                    ? 'ring-2 ring-blue-500 border-transparent'
                    : 'border-gray-200 dark:border-gray-700'
                } bg-white dark:bg-gray-800`}
              >
                <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {count}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-tight">
                  {VERIFICATION_STATUS_LABELS[s]}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* ── Search + filter bar ── */}
      <form onSubmit={handleSearch} className="flex gap-2 flex-wrap">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or email…"
          className="flex-1 min-w-48 rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          Search
        </button>
        <button
          type="button"
          onClick={() => { setStatusFilter('all'); setSearch(''); setPage(1); void loadStudents(1) }}
          className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
        >
          Clear
        </button>
      </form>

      {/* ── Student table ── */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        {tableError ? (
          <div className="p-6 text-center">
            <AlertCircle className="w-8 h-8 text-red-500 mx-auto mb-2" />
            <p className="text-red-600 dark:text-red-400">{tableError}</p>
            <button onClick={() => void loadStudents(page)} className="text-sm text-blue-600 underline mt-2">
              Retry
            </button>
          </div>
        ) : tableLoading ? (
          <div className="p-6 text-center text-gray-500 dark:text-gray-400">Loading students…</div>
        ) : !students || students.students.length === 0 ? (
          <div className="p-6 text-center text-gray-500 dark:text-gray-400">No students found.</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-600">
                    <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Student</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">LifeFlow ID</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Institution</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Status</th>
                    <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Updated</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {students.students.map((s) => (
                    <tr
                      key={s.userId}
                      className={`hover:bg-gray-50 dark:hover:bg-gray-700 cursor-pointer transition-colors ${
                        selected?.userId === s.userId ? 'bg-blue-50 dark:bg-blue-900/20' : ''
                      }`}
                      onClick={() => handleSelectStudent(s)}
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 dark:text-gray-100">{s.name}</div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-gray-600 dark:text-gray-300 font-mono text-xs">
                        {s.lifeFlowId}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-gray-700 dark:text-gray-300 text-xs">{s.universityName || '—'}</div>
                        <div className="text-gray-500 dark:text-gray-400 text-xs">{s.degree || '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                          VERIFICATION_STATUS_COLORS[s.verificationStatus as VerificationStatus] ?? 'bg-gray-100 text-gray-700'
                        }`}>
                          {VERIFICATION_STATUS_LABELS[s.verificationStatus as VerificationStatus] ?? s.verificationStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400">
                        {s.verificationStatusUpdatedAt
                          ? new Date(s.verificationStatusUpdatedAt).toLocaleDateString()
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={(e) => { e.stopPropagation(); handleSelectStudent(s) }}
                          className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="px-4 py-3 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between text-sm text-gray-600 dark:text-gray-400">
              <span>
                {students.total} student{students.total !== 1 ? 's' : ''}
                {statusFilter !== 'all' ? ` with status "${VERIFICATION_STATUS_LABELS[statusFilter as VerificationStatus] ?? statusFilter}"` : ''}
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                  Prev
                </button>
                <span className="px-2 py-1">Page {page}</span>
                <button
                  disabled={!students.hasMore}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── Student detail panel ── */}
      {selected && (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 space-y-6">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{selected.name}</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">{selected.email} · {selected.lifeFlowId}</p>
              {selected.universityName && (
                <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
                  {selected.universityName} — {selected.degree}
                </p>
              )}
            </div>
            <button
              onClick={() => setSelected(null)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-lg"
            >
              ✕
            </button>
          </div>

          {/* Current status + change */}
          <div className="flex flex-wrap items-center gap-3">
            <span className={`px-3 py-1 rounded-full text-sm font-medium ${
              VERIFICATION_STATUS_COLORS[selected.verificationStatus as VerificationStatus] ?? 'bg-gray-100 text-gray-700'
            }`}>
              {VERIFICATION_STATUS_LABELS[selected.verificationStatus as VerificationStatus] ?? selected.verificationStatus}
            </span>
            {canEdit && selected.profileId && (
              <div className="flex gap-2 flex-wrap">
                {VERIFICATION_STATUSES.filter((s) => s !== selected.verificationStatus).map((s) => (
                  <button
                    key={s}
                    disabled={updatingStatus}
                    onClick={() => updateStatus(s)}
                    className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40"
                  >
                    → {VERIFICATION_STATUS_LABELS[s]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Correction request form */}
          {canEdit && selected.profileId && (
            <div>
              {!showCorrectionForm ? (
                <button
                  onClick={() => setShowCorrectionForm(true)}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium"
                >
                  <Mail className="w-4 h-4" /> Request Corrections
                </button>
              ) : (
                <div className="border border-orange-200 dark:border-orange-700 rounded-xl p-4 space-y-4 bg-orange-50 dark:bg-orange-900/10">
                  <h4 className="font-medium text-orange-900 dark:text-orange-200">New Correction Request</h4>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Message to student
                    </label>
                    <textarea
                      value={correctionMessage}
                      onChange={(e) => setCorrectionMessage(e.target.value)}
                      rows={3}
                      maxLength={1000}
                      className="w-full rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                      placeholder="Explain what needs to be corrected…"
                    />
                  </div>

                  {correctionItems.map((item, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-start">
                      <input
                        value={item.field}
                        onChange={(e) => setCorrectionItems((prev) => prev.map((it, i) => i === idx ? { ...it, field: e.target.value } : it))}
                        placeholder="Field name (e.g. enrollmentNumber)"
                        maxLength={80}
                        className="rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                      />
                      <input
                        value={item.issue}
                        onChange={(e) => setCorrectionItems((prev) => prev.map((it, i) => i === idx ? { ...it, issue: e.target.value } : it))}
                        placeholder="Issue description"
                        maxLength={400}
                        className="rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                      />
                      <div className="flex gap-2">
                        <input
                          value={item.suggestion ?? ''}
                          onChange={(e) => setCorrectionItems((prev) => prev.map((it, i) => i === idx ? { ...it, suggestion: e.target.value } : it))}
                          placeholder="Suggestion (optional)"
                          maxLength={400}
                          className="flex-1 rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                        />
                        {correctionItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setCorrectionItems((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-red-500 hover:text-red-700 px-2"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  ))}

                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setCorrectionItems((prev) => [...prev, { field: '', issue: '', suggestion: '' }])}
                      className="text-sm text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      + Add item
                    </button>
                    <button
                      onClick={submitCorrection}
                      disabled={submitting}
                      className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-medium disabled:opacity-50"
                    >
                      {submitting ? 'Sending…' : 'Send Correction Request'}
                    </button>
                    <button
                      onClick={() => setShowCorrectionForm(false)}
                      className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                    >
                      Cancel
                    </button>
                  </div>

                  {submitResult && (
                    <div className={`text-sm rounded-lg p-3 ${
                      submitResult.ok
                        ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200'
                        : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'
                    }`}>
                      {submitResult.message}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {submitResult && !showCorrectionForm && (
            <div className={`text-sm rounded-lg p-3 ${
              submitResult.ok
                ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200'
                : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'
            }`}>
              {submitResult.message}
            </div>
          )}

          {/* ── Verification Request section ── */}
          {canEdit && selected.profileId && (
            <div>
              <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-3">
                Verification Request
              </h4>

              {/* Result banner */}
              {vrResult && (
                <div className={`text-sm rounded-lg p-3 mb-3 ${
                  vrResult.ok
                    ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200'
                    : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'
                }`}>
                  {vrResult.message}
                </div>
              )}

              {/* Review result banner */}
              {reviewResult && (
                <div className={`text-sm rounded-lg p-3 mb-3 ${
                  reviewResult.ok
                    ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200'
                    : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'
                }`}>
                  {reviewResult.message}
                </div>
              )}

              {/* Send button — shown when no active request */}
              {!showVerRequestForm && (() => {
                const latestRequest = verRequests?.[0]
                const hasActive = latestRequest && ACTIVE_REQUEST_STATUSES.has(latestRequest.status)
                return !hasActive ? (
                  <button
                    onClick={() => { setShowVerRequestForm(true); setVrResult(null); setVrConflict(null) }}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                  >
                    <Send className="w-4 h-4" /> Send Verification Request
                  </button>
                ) : null
              })()}

              {/* Send Verification Request form */}
              {showVerRequestForm && (
                <div className="border border-blue-200 dark:border-blue-700 rounded-xl p-4 space-y-4 bg-blue-50 dark:bg-blue-900/10">
                  <h5 className="font-medium text-blue-900 dark:text-blue-200">New Verification Request</h5>

                  {/* Student info read-only */}
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <span className="font-medium text-gray-600 dark:text-gray-300">Student: </span>
                      <span className="text-gray-900 dark:text-gray-100">{selected.name}</span>
                    </div>
                    <div>
                      <span className="font-medium text-gray-600 dark:text-gray-300">Email: </span>
                      <span className="text-gray-900 dark:text-gray-100">{selected.email}</span>
                    </div>
                  </div>

                  {/* Required documents */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Required Documents
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                      {AVAILABLE_DOCUMENTS.map((doc) => (
                        <label key={doc} className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={vrRequiredDocs.includes(doc)}
                            onChange={(e) => setVrRequiredDocs((prev) =>
                              e.target.checked ? [...prev, doc] : prev.filter((d) => d !== doc)
                            )}
                            className="rounded"
                          />
                          {DOCUMENT_LABELS[doc]}
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Required profile fields */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Required Profile Fields
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                      {AVAILABLE_PROFILE_FIELDS.map((field) => (
                        <label key={field} className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={vrRequiredFields.includes(field)}
                            onChange={(e) => setVrRequiredFields((prev) =>
                              e.target.checked ? [...prev, field] : prev.filter((f) => f !== field)
                            )}
                            className="rounded"
                          />
                          {field}
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Admin instructions */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Admin Instructions (optional)
                    </label>
                    <textarea
                      value={vrAdminInstructions}
                      onChange={(e) => setVrAdminInstructions(e.target.value)}
                      rows={3}
                      maxLength={2000}
                      className="w-full rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                      placeholder="Additional instructions for the student…"
                    />
                    <div className="text-xs text-gray-400 text-right">{vrAdminInstructions.length}/2000</div>
                  </div>

                  {/* Conflict warning */}
                  {vrConflict && (
                    <div className="rounded-lg bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-300 dark:border-yellow-700 p-3 text-sm text-yellow-800 dark:text-yellow-200">
                      <p className="font-medium mb-2">An active verification request already exists.</p>
                      <p className="mb-3">Resend the original link, or regenerate a new one to revoke the old link.</p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => regenerateVerificationLink(vrConflict.existingRequestId)}
                          disabled={vrRegenerating}
                          className="px-3 py-1.5 text-xs rounded-lg bg-yellow-600 hover:bg-yellow-700 text-white disabled:opacity-50"
                        >
                          {vrRegenerating ? 'Regenerating…' : 'Regenerate Link'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-3">
                    <button
                      onClick={sendVerificationRequest}
                      disabled={vrSubmitting}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
                    >
                      {vrSubmitting ? 'Sending…' : 'Confirm & Send'}
                    </button>
                    <button
                      onClick={() => { setShowVerRequestForm(false); setVrConflict(null) }}
                      className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Verification Request history */}
              {verRequestsLoading ? (
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-3">Loading verification requests…</p>
              ) : verRequests && verRequests.length > 0 ? (
                <div className="mt-4 space-y-3">
                  <h5 className="text-sm font-medium text-gray-700 dark:text-gray-300">Request History</h5>
                  {verRequests.map((vr) => (
                    <div key={vr._id} className="border border-gray-200 dark:border-gray-700 rounded-xl p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                            VERIFICATION_REQUEST_STATUS_COLORS[vr.status as VerificationRequestStatus] ?? 'bg-gray-100 text-gray-700'
                          }`}>
                            {VERIFICATION_REQUEST_STATUS_LABELS[vr.status as VerificationRequestStatus] ?? vr.status}
                          </span>
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            Attempt #{vr.attemptCount}
                          </span>
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400">
                          {new Date(vr.createdAt).toLocaleString()}
                        </div>
                      </div>

                      {/* Timestamps */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 text-xs text-gray-500 dark:text-gray-400">
                        {vr.emailSentAt && <div><span className="font-medium">Email Sent:</span> {new Date(vr.emailSentAt).toLocaleString()}</div>}
                        {vr.emailDeliveredAt && <div><span className="font-medium">Delivered:</span> {new Date(vr.emailDeliveredAt).toLocaleString()}</div>}
                        {vr.linkOpenedAt && <div><span className="font-medium">Link Opened:</span> {new Date(vr.linkOpenedAt).toLocaleString()}</div>}
                        {vr.submissionStartedAt && <div><span className="font-medium">Started:</span> {new Date(vr.submissionStartedAt).toLocaleString()}</div>}
                        {vr.submissionCompletedAt && <div><span className="font-medium">Submitted:</span> {new Date(vr.submissionCompletedAt).toLocaleString()}</div>}
                        {vr.expiredAt && <div><span className="font-medium">Expired:</span> {new Date(vr.expiredAt).toLocaleString()}</div>}
                      </div>

                      {/* Action buttons */}
                      {canEdit && (
                        <div className="flex flex-wrap gap-2 mt-1">
                          {/* Regenerate for active requests */}
                          {ACTIVE_REQUEST_STATUSES.has(vr.status) && (
                            <button
                              onClick={() => regenerateVerificationLink(vr._id)}
                              disabled={vrRegenerating}
                              className="flex items-center gap-1 px-3 py-1 text-xs rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {vrRegenerating ? 'Regenerating…' : 'Regenerate Link'}
                            </button>
                          )}
                          {/* Revoke for active requests */}
                          {ACTIVE_REQUEST_STATUSES.has(vr.status) && (
                            <button
                              onClick={() => revokeVerificationLink(vr._id)}
                              className="px-3 py-1 text-xs rounded-lg bg-red-600 hover:bg-red-700 text-white"
                            >
                              Revoke
                            </button>
                          )}
                          {/* Review for submitted requests */}
                          {vr.status === 'submitted_pending_review' && reviewingRequestId !== vr._id && (
                            <button
                              onClick={() => {
                                setReviewingRequestId(vr._id)
                                setReviewAction('')
                                setReviewNote('')
                                setReviewResult(null)
                                setReviewDocs(null)
                                setReviewFieldValues(null)
                                if (selected?.profileId) void loadReviewDocs(selected.profileId, vr._id)
                              }}
                              className="flex items-center gap-1 px-3 py-1 text-xs rounded-lg bg-green-600 hover:bg-green-700 text-white"
                            >
                              <FileCheck className="w-3 h-3" /> Review Submission
                            </button>
                          )}
                        </div>
                      )}

                      {/* Review form */}
                      {reviewingRequestId === vr._id && (
                        <div className="mt-2 border border-green-200 dark:border-green-700 rounded-lg p-3 bg-green-50 dark:bg-green-900/10 space-y-3">
                          <h6 className="text-sm font-medium text-green-900 dark:text-green-200">Review Submission</h6>

                          {/* Uploaded documents */}
                          {reviewDocsLoading && (
                            <p className="text-xs text-gray-500 dark:text-gray-400">Loading uploaded documents…</p>
                          )}
                          {!reviewDocsLoading && reviewDocs !== null && (
                            <div className="space-y-1">
                              <p className="text-xs font-medium text-gray-700 dark:text-gray-300">
                                Uploaded Documents ({reviewDocs.length})
                              </p>
                              {reviewDocs.length === 0 && (
                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                  No documents uploaded for this request.
                                </p>
                              )}
                              {reviewDocs.filter((u) => u.isLatest).map((u) => (
                                <div
                                  key={`${u.documentType}-${u.versionNumber}`}
                                  className="flex items-center justify-between gap-2 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1"
                                >
                                  <span className="text-xs text-gray-800 dark:text-gray-200">
                                    {DOCUMENT_LABELS[u.documentType] ?? u.documentType}
                                  </span>
                                  <span className="text-[10px] text-gray-500 dark:text-gray-400">
                                    v{u.versionNumber} · {u.mimeType} · {(u.fileSize / 1024).toFixed(0)} KB
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Submitted field values */}
                          {reviewFieldValues !== null && Object.keys(reviewFieldValues).length > 0 && (
                            <div className="space-y-1">
                              <p className="text-xs font-medium text-gray-700 dark:text-gray-300">Current Profile Values</p>
                              {Object.entries(reviewFieldValues)
                                .filter(([, v]) => v !== null && v !== '')
                                .map(([field, value]) => (
                                  <div key={field} className="text-xs text-gray-700 dark:text-gray-300">
                                    <span className="font-medium">{field}:</span> {String(value)}
                                  </div>
                                ))}
                            </div>
                          )}

                          <div className="flex gap-2 flex-wrap">
                            {(['approve', 'reject', 'request_corrections'] as const).map((a) => (
                              <button
                                key={a}
                                onClick={() => setReviewAction(a)}
                                className={`px-3 py-1.5 text-xs rounded-lg border font-medium ${
                                  reviewAction === a
                                    ? a === 'approve' ? 'bg-green-600 text-white border-green-600'
                                      : a === 'reject' ? 'bg-red-600 text-white border-red-600'
                                      : 'bg-orange-600 text-white border-orange-600'
                                    : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                }`}
                              >
                                {a === 'approve' ? 'Approve' : a === 'reject' ? 'Reject' : 'Request Changes'}
                              </button>
                            ))}
                          </div>
                          <textarea
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            rows={2}
                            maxLength={1000}
                            placeholder="Admin note (optional)"
                            className="w-full rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-sm bg-white dark:bg-gray-800 dark:text-gray-100"
                          />
                          <div className="flex gap-2">
                            <button
                              onClick={submitReview}
                              disabled={!reviewAction || reviewSubmitting}
                              className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-medium disabled:opacity-50"
                            >
                              {reviewSubmitting ? 'Submitting…' : 'Submit Review'}
                            </button>
                            <button
                              onClick={() => { setReviewingRequestId(null); setReviewAction(''); setReviewNote(''); setReviewDocs(null); setReviewFieldValues(null) }}
                              className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}

          {/* Email delivery section — admin/super_admin only */}
          {canEdit && selected.profileId && (
            <div>
              <h4 className="font-medium text-gray-900 dark:text-gray-100 mb-3">
                Email Delivery History
              </h4>

              {deliveriesLoading ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">Loading…</p>
              ) : !deliveries || deliveries.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">No email notifications sent yet.</p>
              ) : (
                <div className="space-y-3">
                  {deliveries.map((d) => (
                    <div
                      key={d.deliveryId}
                      className="border border-gray-200 dark:border-gray-700 rounded-xl p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2">
                            <StatusIcon status={d.status} />
                            <span className="font-medium text-sm text-gray-900 dark:text-gray-100">
                              {d.displayStatus}
                            </span>
                            {d.isResend && (
                              <span className="text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full">
                                Resent
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                            {d.notificationType === 'academic_correction_request'
                              ? 'Academic Correction Request'
                              : d.notificationType}
                          </div>
                        </div>
                        <div className="text-right text-xs text-gray-500 dark:text-gray-400">
                          <div>To: {d.recipientEmailMasked}</div>
                          <div>{new Date(d.createdAt).toLocaleString()}</div>
                        </div>
                      </div>

                      <div className="text-xs text-gray-600 dark:text-gray-300">
                        <span className="font-medium">Subject:</span> {d.emailSubject}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-gray-500 dark:text-gray-400">
                        <div><span className="font-medium">Attempts:</span> {d.attemptCount}/{d.maxAttempts}</div>
                        {d.sentAt && <div><span className="font-medium">Sent:</span> {new Date(d.sentAt).toLocaleString()}</div>}
                        {d.deliveredAt && <div><span className="font-medium">Delivered:</span> {new Date(d.deliveredAt).toLocaleString()}</div>}
                        {d.bouncedAt && <div><span className="font-medium">Bounced:</span> {new Date(d.bouncedAt).toLocaleString()}</div>}
                      </div>

                      {d.lastError && (
                        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded p-2">
                          <span className="font-medium">Last error:</span> {d.lastError}
                        </div>
                      )}

                      {/* Resend button for failed/retrying */}
                      {canEdit && (d.status === 'failed' || d.status === 'retrying') && (
                        <button
                          onClick={() => resendDelivery(d.deliveryId)}
                          disabled={resending === d.deliveryId}
                          className="flex items-center gap-1 px-3 py-1 text-xs rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {resending === d.deliveryId ? 'Resending…' : 'Resend'}
                        </button>
                      )}

                      {/* Attempt history */}
                      {d.attemptHistory.length > 0 && (
                        <details className="text-xs">
                          <summary className="cursor-pointer text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
                            View {d.attemptHistory.length} attempt{d.attemptHistory.length !== 1 ? 's' : ''}
                          </summary>
                          <div className="mt-2 space-y-1 pl-2 border-l-2 border-gray-200 dark:border-gray-700">
                            {d.attemptHistory.map((a) => (
                              <div key={a.attemptNumber} className="text-gray-600 dark:text-gray-300">
                                #{a.attemptNumber} · {new Date(a.timestamp).toLocaleString()} · {a.status}
                                {a.errorMessage && ` · ${a.errorMessage}`}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
