'use client'

/**
 * AcademicVerificationClient.tsx
 * Admin client component for the Academic Verification Dashboard.
 *
 * Displays:
 *   - Seven status counters (global totals, independent of search/filter)
 *   - Searchable, filterable, paginated student table
 *   - Per-student detail drawer with correction request + email delivery history
 *
 * Error safety: stats API failure shows error state, never zero counts.
 */

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Mail, AlertCircle, CheckCircle, Clock, XCircle, RotateCcw } from 'lucide-react'
import {
  VERIFICATION_STATUS_LABELS,
  VERIFICATION_STATUS_COLORS,
  VERIFICATION_STATUSES,
  type VerificationStatus,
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
    if (s.profileId) void loadDeliveries(s.profileId)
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
