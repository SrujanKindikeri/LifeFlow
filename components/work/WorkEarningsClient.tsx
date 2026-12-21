'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  Pencil,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'

type PaymentType = 'hourly' | 'daily'
type SectionTab = 'daily_log' | 'payments' | 'jobs'

interface JobItem {
  _id: string
  companyName: string
  jobTitle: string
  paymentType: PaymentType
  rateMinor: number
  rate: number
  currency: string
  isActive: boolean
}

interface DailyLogItem {
  _id: string
  jobProfileId: string
  workDate: string
  paymentType: PaymentType
  quantity: number
  appliedRateMinor: number
  finalEarningsMinor: number
  currency: string
  notes?: string
}

interface PaymentItem {
  _id: string
  jobProfileId: string
  employerName: string
  receivedAmountMinor: number
  paymentDate: string
  currency: string
  notes?: string
}

interface JobBalance {
  jobProfileId: string
  jobTitle: string
  companyName: string
  paymentType: PaymentType
  rateMinor: number
  currency: string
  earnedMinor: number
  receivedMinor: number
  pendingMinor: number
}

interface DashboardSummary {
  monthEarningsMinor: number
  totalEarningsMinor: number
  receivedMinor: number
  pendingMinor: number
  jobBalances: JobBalance[]
}

function formatRupees(minor: number): string {
  const major = (minor || 0) / 100
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: major % 1 === 0 ? 0 : 2,
  }).format(major)
}

export function WorkEarningsClient() {
  const [tab, setTab] = useState<SectionTab>('daily_log')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [todayYmd, setTodayYmd] = useState(() => new Date().toISOString().slice(0, 10))
  const [jobs, setJobs] = useState<JobItem[]>([])
  const [logs, setLogs] = useState<DailyLogItem[]>([])
  const [payments, setPayments] = useState<PaymentItem[]>([])
  const [dashboard, setDashboard] = useState<DashboardSummary>({
    monthEarningsMinor: 0,
    totalEarningsMinor: 0,
    receivedMinor: 0,
    pendingMinor: 0,
    jobBalances: [],
  })

  // Simple date filter for Daily Log history
  const [filterDate, setFilterDate] = useState('')

  // Daily Log Form
  const [logJobId, setLogJobId] = useState('')
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [logQuantity, setLogQuantity] = useState('')
  const [logNotes, setLogNotes] = useState('')
  const [editingLogId, setEditingLogId] = useState<string | null>(null)

  // Job Modal
  const [jobModalOpen, setJobModalOpen] = useState(false)
  const [editingJobId, setEditingJobId] = useState<string | null>(null)
  const [jobTitle, setJobTitle] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [jobPayType, setJobPayType] = useState<PaymentType>('hourly')
  const [jobRate, setJobRate] = useState('')

  // Payment Modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false)
  const [payJobId, setPayJobId] = useState('')
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [payAmount, setPayAmount] = useState('')
  const [payNotes, setPayNotes] = useState('')

  const notify = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3200)
  }

  const fetchAll = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/work/shifts', { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load Work & Earnings')
      setTodayYmd(data.todayYmd || new Date().toISOString().slice(0, 10))
      setJobs(data.jobs || [])
      setLogs(data.logs || [])
      setPayments(data.payments || [])
      setDashboard(
        data.dashboard || {
          monthEarningsMinor: 0,
          totalEarningsMinor: 0,
          receivedMinor: 0,
          pendingMinor: 0,
          jobBalances: [],
        },
      )
      if ((data.jobs || []).length > 0) {
        setLogJobId((prev) => prev || data.jobs[0]._id)
        setPayJobId((prev) => prev || data.jobs[0]._id)
      }
      if (!editingLogId && data.todayYmd) {
        setLogDate((prev) => prev || data.todayYmd)
        setPayDate((prev) => prev || data.todayYmd)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load data')
    } finally {
      setLoading(false)
    }
  }, [editingLogId])

  useEffect(() => {
    void fetchAll()
  }, [fetchAll])

  const selectedLogJob = useMemo(
    () => jobs.find((j) => j._id === logJobId) || null,
    [jobs, logJobId],
  )

  const previewEarningsMinor = useMemo(() => {
    if (!selectedLogJob) return 0
    const qty = Number(logQuantity)
    if (!Number.isFinite(qty) || qty <= 0) return 0
    return Math.round(qty * selectedLogJob.rateMinor)
  }, [selectedLogJob, logQuantity])

  const filteredLogs = useMemo(() => {
    if (!filterDate) return logs
    return logs.filter((l) => l.workDate === filterDate)
  }, [logs, filterDate])

  // ── Job Handlers ──
  const openNewJobModal = () => {
    setEditingJobId(null)
    setJobTitle('')
    setCompanyName('')
    setJobPayType('hourly')
    setJobRate('')
    setJobModalOpen(true)
  }

  const openEditJobModal = (j: JobItem) => {
    setEditingJobId(j._id)
    setJobTitle(j.jobTitle)
    setCompanyName(j.companyName)
    setJobPayType(j.paymentType)
    setJobRate(String(j.rate))
    setJobModalOpen(true)
  }

  const handleSaveJob = async (e: React.FormEvent) => {
    e.preventDefault()
    const rateNum = Number(jobRate)
    if (!jobTitle.trim() || !companyName.trim() || !Number.isFinite(rateNum) || rateNum <= 0) {
      setError('Enter job name, workplace, and a valid payment amount.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/jobs', {
        method: editingJobId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editingJobId
            ? {
                id: editingJobId,
                jobTitle: jobTitle.trim(),
                companyName: companyName.trim(),
                paymentType: jobPayType,
                rate: rateNum,
              }
            : {
                jobTitle: jobTitle.trim(),
                companyName: companyName.trim(),
                paymentType: jobPayType,
                rate: rateNum,
                currency: 'INR',
              },
        ),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save job')
      setJobModalOpen(false)
      if (!editingJobId && data.job?._id) {
        setLogJobId(data.job._id)
        setPayJobId(data.job._id)
      }
      await fetchAll()
      notify(editingJobId ? 'Job updated' : 'Job added')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save job')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteJob = async (id: string) => {
    if (!confirm('Delete this job? Existing historical logs will remain intact.')) return
    setError(null)
    try {
      const res = await fetch(`/api/work/jobs?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to delete job')
      await fetchAll()
      notify('Job deleted')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete job')
    }
  }

  // ── Daily Log Handlers ──
  const handleSaveDailyLog = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!logJobId) {
      setError('Please add or select a job first.')
      return
    }
    const qty = Number(logQuantity)
    if (!Number.isFinite(qty) || qty <= 0) {
      setError(
        selectedLogJob?.paymentType === 'daily'
          ? 'Enter valid days worked.'
          : 'Enter valid hours worked.',
      )
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/shifts', {
        method: editingLogId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editingLogId
            ? {
                id: editingLogId,
                workDate: logDate,
                quantity: qty,
                notes: logNotes.trim(),
              }
            : {
                jobProfileId: logJobId,
                workDate: logDate,
                quantity: qty,
                notes: logNotes.trim() || undefined,
              },
        ),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save daily log')
      setEditingLogId(null)
      setLogQuantity('')
      setLogNotes('')
      setLogDate(todayYmd)
      await fetchAll()
      notify(editingLogId ? 'Work log updated' : 'Work logged')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save daily log')
    } finally {
      setSaving(false)
    }
  }

  const startEditLog = (l: DailyLogItem) => {
    setEditingLogId(l._id)
    setLogJobId(l.jobProfileId)
    setLogDate(l.workDate)
    setLogQuantity(String(l.quantity))
    setLogNotes(l.notes || '')
    setTab('daily_log')
  }

  const handleDeleteLog = async (id: string) => {
    if (!confirm('Remove this work log?')) return
    setError(null)
    try {
      const res = await fetch(`/api/work/shifts?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to delete log')
      await fetchAll()
      notify('Work log deleted')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete log')
    }
  }

  // ── Payment Handlers ──
  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault()
    const amt = Number(payAmount)
    if (!payJobId || !Number.isFinite(amt) || amt <= 0) {
      setError('Select a job and enter a valid payment amount.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobProfileId: payJobId,
          paymentDate: payDate,
          receivedAmount: amt,
          notes: payNotes.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to record payment')
      setPaymentModalOpen(false)
      setPayAmount('')
      setPayNotes('')
      await fetchAll()
      notify('Payment recorded')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment')
    } finally {
      setSaving(false)
    }
  }

  const handleMarkAsPaid = async (jobProfileId: string) => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobProfileId,
          paymentDate: todayYmd,
          markAllPaid: true,
          notes: 'Marked as paid',
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to mark as paid')
      await fetchAll()
      notify('Marked as paid')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark as paid')
    } finally {
      setSaving(false)
    }
  }

  const handleDeletePayment = async (id: string) => {
    if (!confirm('Delete this payment record?')) return
    setError(null)
    try {
      const res = await fetch(`/api/work/payments?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to delete payment')
      await fetchAll()
      notify('Payment deleted')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete payment')
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Work &amp; Earnings
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Add a job, log daily hours or days, and track payments received.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openNewJobModal}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-sm backdrop-blur transition hover:bg-white dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
          >
            <Plus className="h-4 w-4" />
            Add Job
          </button>
          <button
            type="button"
            onClick={() => {
              setPayDate(todayYmd)
              setPaymentModalOpen(true)
            }}
            disabled={jobs.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-40 dark:bg-white dark:text-slate-900"
          >
            <Wallet className="h-4 w-4" />
            Add Payment
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 dark:border-emerald-800/50 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {toast}
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/40 dark:text-rose-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="ml-3 text-rose-500">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Simple Dashboard: 3 KPIs only */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>This Month&apos;s Earnings</span>
            <IndianRupee className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {formatRupees(dashboard.monthEarningsMinor)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Received</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            {formatRupees(dashboard.receivedMinor)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Pending</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
            {formatRupees(dashboard.pendingMinor)}
          </p>
        </div>
      </div>

      {/* 3 Simple Sections Navigation */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80">
        {(
          [
            { key: 'daily_log', label: 'Daily Log' },
            { key: 'payments', label: 'Payments' },
            { key: 'jobs', label: `Jobs (${jobs.length})` },
          ] as Array<{ key: SectionTab; label: string }>
        ).map((item) => {
          const active = tab === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
                active
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white/70 p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
          Loading Work &amp; Earnings...
        </div>
      ) : null}

      {/* SECTION 1: DAILY LOG */}
      {!loading && tab === 'daily_log' && (
        <div className="space-y-5">
          {jobs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-8 text-center dark:border-slate-700 dark:bg-slate-900/60">
              <Briefcase className="mx-auto h-8 w-8 text-slate-400" />
              <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                Add your first job to start logging work
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Set your hourly or daily rate once, then record daily work in seconds.
              </p>
              <button
                type="button"
                onClick={openNewJobModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-slate-900"
              >
                <Plus className="h-4 w-4" />
                Add Job
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSaveDailyLog}
              className="rounded-2xl border border-slate-200/80 bg-white/85 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70"
            >
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {editingLogId ? 'Edit Daily Work Log' : 'Record Daily Work'}
                </h2>
                {editingLogId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLogId(null)
                      setLogQuantity('')
                      setLogNotes('')
                      setLogDate(todayYmd)
                    }}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Job
                  </label>
                  <select
                    value={logJobId}
                    disabled={Boolean(editingLogId)}
                    onChange={(e) => setLogJobId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {jobs.map((j) => (
                      <option key={j._id} value={j._id}>
                        {j.companyName} — {j.jobTitle} ({formatRupees(j.rateMinor)}/
                        {j.paymentType === 'daily' ? 'day' : 'hr'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Date
                  </label>
                  <input
                    type="date"
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {selectedLogJob?.paymentType === 'daily' ? 'Days Worked' : 'Hours Worked'}
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    max={selectedLogJob?.paymentType === 'daily' ? '31' : '24'}
                    value={logQuantity}
                    onChange={(e) => setLogQuantity(e.target.value)}
                    placeholder={selectedLogJob?.paymentType === 'daily' ? 'e.g., 1' : 'e.g., 6'}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Notes (optional)
                  </label>
                  <input
                    type="text"
                    value={logNotes}
                    onChange={(e) => setLogNotes(e.target.value)}
                    placeholder="Optional note"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                <div className="text-sm text-slate-600 dark:text-slate-300">
                  {selectedLogJob ? (
                    <>
                      Rate:{' '}
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {formatRupees(selectedLogJob.rateMinor)}/
                        {selectedLogJob.paymentType === 'daily' ? 'day' : 'hour'}
                      </span>{' '}
                      · Today&apos;s Earnings:{' '}
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {formatRupees(previewEarningsMinor)}
                      </span>
                    </>
                  ) : null}
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-slate-900"
                >
                  {saving ? 'Saving...' : editingLogId ? 'Update Log' : 'Save Work Log'}
                </button>
              </div>
            </form>
          )}

          {/* Daily Work History */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Recent Daily Work Logs
              </h3>
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-slate-400" />
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  aria-label="Filter logs by date"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                />
                {filterDate && (
                  <button
                    type="button"
                    onClick={() => setFilterDate('')}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                {filterDate ? 'No work entries found for this date.' : 'No daily work logs yet.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredLogs.map((l) => {
                  const job = jobs.find((j) => j._id === l.jobProfileId)
                  const unitLabel = l.paymentType === 'daily' ? 'day' : 'hr'
                  return (
                    <div
                      key={l._id}
                      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white">
                            {job ? `${job.companyName} · ${job.jobTitle}` : 'Work Entry'}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {l.workDate}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {l.quantity} {l.paymentType === 'daily' ? 'days' : 'hrs'} ×{' '}
                          {formatRupees(l.appliedRateMinor)}/{unitLabel}
                          {l.notes ? ` · ${l.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {formatRupees(l.finalEarningsMinor)}
                        </span>
                        <button
                          type="button"
                          onClick={() => startEditLog(l)}
                          title="Edit log"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteLog(l._id)}
                          title="Delete log"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2: PAYMENTS */}
      {!loading && tab === 'payments' && (
        <div className="space-y-5">
          {/* Per-job balances with Mark as Paid */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Earnings &amp; Pending Balance
              </h2>
              <span className="text-xs text-slate-500">
                Total Earned: {formatRupees(dashboard.totalEarningsMinor)}
              </span>
            </div>

            {dashboard.jobBalances.length === 0 ? (
              <p className="py-4 text-sm text-slate-500">
                Add a job and log work to see your earnings balance.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {dashboard.jobBalances.map((jb) => (
                  <div
                    key={jb.jobProfileId}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {jb.companyName} — {jb.jobTitle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Earned: {formatRupees(jb.earnedMinor)} · Received:{' '}
                        {formatRupees(jb.receivedMinor)} · Pending:{' '}
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          {formatRupees(jb.pendingMinor)}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {jb.pendingMinor > 0 ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleMarkAsPaid(jb.jobProfileId)}
                          className="rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Mark as Paid ({formatRupees(jb.pendingMinor)})
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Settled
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payment History */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Payment History
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPayDate(todayYmd)
                  setPaymentModalOpen(true)
                }}
                disabled={jobs.length === 0}
                className="text-xs font-semibold text-slate-700 hover:text-slate-900 disabled:opacity-40 dark:text-slate-300"
              >
                + Add Payment
              </button>
            </div>
            {payments.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((p) => (
                  <div
                    key={p._id}
                    className="flex items-center justify-between py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {p.employerName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {p.paymentDate}
                        {p.notes ? ` · ${p.notes}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        +{formatRupees(p.receivedAmountMinor)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeletePayment(p._id)}
                        title="Delete payment"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 3: JOBS */}
      {!loading && tab === 'jobs' && (
        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Your Jobs</h2>
            <button
              type="button"
              onClick={openNewJobModal}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Job
            </button>
          </div>
          {jobs.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              No jobs added yet. Click &quot;Add Job&quot; to get started.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {jobs.map((j) => (
                <div
                  key={j._id}
                  className="flex items-center justify-between py-3.5"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {j.jobTitle} · <span className="font-normal text-slate-600 dark:text-slate-300">{j.companyName}</span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {j.paymentType === 'daily' ? 'Per Day' : 'Per Hour'} ·{' '}
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {formatRupees(j.rateMinor)}/{j.paymentType === 'daily' ? 'day' : 'hour'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditJobModal(j)}
                      title="Edit job"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteJob(j._id)}
                      title="Delete job"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT JOB MODAL */}
      {jobModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingJobId ? 'Edit Job' : 'Add Job'}
              </h3>
              <button
                type="button"
                onClick={() => setJobModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveJob} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Job Name
                </label>
                <input
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g., Server, Delivery Partner, Tutor"
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Workplace
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g., Restaurant, Campus Store"
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Payment Type
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: 'hourly', label: 'Per Hour' },
                      { value: 'daily', label: 'Per Day' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setJobPayType(opt.value)}
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                        jobPayType === opt.value
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {jobPayType === 'daily' ? 'Daily Payment Amount (₹)' : 'Hourly Payment Amount (₹)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={jobRate}
                  onChange={(e) => setJobRate(e.target.value)}
                  placeholder={jobPayType === 'daily' ? 'e.g., 800' : 'e.g., 100'}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setJobModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900"
                >
                  {saving ? 'Saving...' : editingJobId ? 'Save Changes' : 'Save Job'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD PAYMENT MODAL */}
      {paymentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add Payment</h3>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSavePayment} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Job
                </label>
                <select
                  value={payJobId}
                  onChange={(e) => setPayJobId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {jobs.map((j) => (
                    <option key={j._id} value={j._id}>
                      {j.companyName} — {j.jobTitle}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Payment Date
                </label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Amount Received (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder="e.g., 600"
                  required
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="e.g., Cash or UPI"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaymentModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900"
                >
                  {saving ? 'Saving...' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default WorkEarningsClient
