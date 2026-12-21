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

import { computeShiftDuration } from '@/lib/work/earnings-engine'

type PaymentType = 'hourly' | 'daily'
type SectionTab = 'overview' | 'jobs' | 'daily_log' | 'payments'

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
  startTime: string
  endTime: string
  breakMinutes: number
  netMinutes: number
  netHours: number
  quantity: number
  appliedRateMinor: number
  calculatedEarningsMinor: number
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
  monthPrefix?: string
  monthEarningsMinor: number
  monthReceivedMinor: number
  monthPendingMinor: number
  monthWorkDays: number
  totalEarningsMinor: number
  receivedMinor: number
  pendingMinor: number
  jobBalances: JobBalance[]
}

const EMPTY_DASHBOARD: DashboardSummary = {
  monthEarningsMinor: 0,
  monthReceivedMinor: 0,
  monthPendingMinor: 0,
  monthWorkDays: 0,
  totalEarningsMinor: 0,
  receivedMinor: 0,
  pendingMinor: 0,
  jobBalances: [],
}

function normalizeDashboard(raw: unknown): DashboardSummary {
  if (!raw || typeof raw !== 'object') return EMPTY_DASHBOARD
  const d = raw as Record<string, unknown>
  return {
    monthPrefix: typeof d.monthPrefix === 'string' ? d.monthPrefix : undefined,
    monthEarningsMinor: typeof d.monthEarningsMinor === 'number' ? d.monthEarningsMinor : 0,
    monthReceivedMinor: typeof d.monthReceivedMinor === 'number' ? d.monthReceivedMinor : 0,
    monthPendingMinor: typeof d.monthPendingMinor === 'number' ? d.monthPendingMinor : 0,
    monthWorkDays: typeof d.monthWorkDays === 'number' ? d.monthWorkDays : 0,
    totalEarningsMinor: typeof d.totalEarningsMinor === 'number' ? d.totalEarningsMinor : 0,
    receivedMinor: typeof d.receivedMinor === 'number' ? d.receivedMinor : 0,
    pendingMinor: typeof d.pendingMinor === 'number' ? d.pendingMinor : 0,
    jobBalances: Array.isArray(d.jobBalances) ? (d.jobBalances as JobBalance[]) : [],
  }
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
  const [tab, setTab] = useState<SectionTab>('overview')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [todayYmd, setTodayYmd] = useState(() => new Date().toISOString().slice(0, 10))
  const [jobs, setJobs] = useState<JobItem[]>([])
  const [logs, setLogs] = useState<DailyLogItem[]>([])
  const [payments, setPayments] = useState<PaymentItem[]>([])
  const [dashboard, setDashboard] = useState<DashboardSummary>(EMPTY_DASHBOARD)

  // Simple date filter for Daily Log history
  const [filterDate, setFilterDate] = useState('')

  // Daily Log Form
  const [logJobId, setLogJobId] = useState('')
  const [logDate, setLogDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [logQuantity, setLogQuantity] = useState('1')
  const [logStartTime, setLogStartTime] = useState('09:00')
  const [logEndTime, setLogEndTime] = useState('17:00')
  const [logBreakMinutes, setLogBreakMinutes] = useState('0')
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
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (!res.ok || !data) {
        throw new Error(
          typeof data?.error === 'string' ? data.error : 'Failed to load Work & Earnings',
        )
      }
      const nextJobs = Array.isArray(data.jobs) ? (data.jobs as JobItem[]) : []
      const nextLogs = Array.isArray(data.logs) ? (data.logs as DailyLogItem[]) : []
      const nextPayments = Array.isArray(data.payments) ? (data.payments as PaymentItem[]) : []
      const nextToday =
        typeof data.todayYmd === 'string' && data.todayYmd
          ? data.todayYmd
          : new Date().toISOString().slice(0, 10)

      setTodayYmd(nextToday)
      setJobs(nextJobs)
      setLogs(nextLogs)
      setPayments(nextPayments)
      setDashboard(normalizeDashboard(data.dashboard))

      if (nextJobs.length > 0) {
        setLogJobId((prev) => prev || nextJobs[0]._id)
        setPayJobId((prev) => prev || nextJobs[0]._id)
      }
      if (!editingLogId) {
        setLogDate((prev) => prev || nextToday)
        setPayDate((prev) => prev || nextToday)
      }
    } catch (err) {
      setJobs((prev) => (Array.isArray(prev) ? prev : []))
      setLogs((prev) => (Array.isArray(prev) ? prev : []))
      setPayments((prev) => (Array.isArray(prev) ? prev : []))
      setDashboard((prev) => normalizeDashboard(prev))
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

  const hourlyPreview = useMemo(() => {
    if (!selectedLogJob || selectedLogJob.paymentType !== 'hourly') {
      return { valid: true, netHours: 0, error: null as string | null }
    }
    try {
      const dur = computeShiftDuration({
        startTime: logStartTime,
        endTime: logEndTime,
        breakMinutes: Number(logBreakMinutes) || 0,
      })
      return { valid: true, netHours: dur.netHours, error: null as string | null }
    } catch (err) {
      return {
        valid: false,
        netHours: 0,
        error: err instanceof Error ? err.message : 'Invalid shift timings',
      }
    }
  }, [selectedLogJob, logStartTime, logEndTime, logBreakMinutes])

  const previewEarningsMinor = useMemo(() => {
    if (!selectedLogJob) return 0
    if (selectedLogJob.paymentType === 'daily') {
      const qty = Number(logQuantity)
      if (!Number.isFinite(qty) || qty <= 0) return 0
      return Math.round(qty * selectedLogJob.rateMinor)
    }
    if (!hourlyPreview.valid || hourlyPreview.netHours <= 0) return 0
    return Math.round(hourlyPreview.netHours * selectedLogJob.rateMinor)
  }, [selectedLogJob, logQuantity, hourlyPreview])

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
    if (!logJobId || !selectedLogJob) {
      setError('Please add or select a job first.')
      return
    }

    let payload: Record<string, unknown>
    if (selectedLogJob.paymentType === 'daily') {
      const qty = Number(logQuantity)
      if (!Number.isFinite(qty) || qty <= 0 || qty > 31) {
        setError('Enter valid days worked (between 0.25 and 31).')
        return
      }
      payload = editingLogId
        ? { id: editingLogId, workDate: logDate, quantity: qty, notes: logNotes.trim() }
        : { jobProfileId: logJobId, workDate: logDate, quantity: qty, notes: logNotes.trim() || undefined }
    } else {
      if (!hourlyPreview.valid) {
        setError(hourlyPreview.error || 'Enter valid start time, end time, and break duration.')
        return
      }
      const brk = Math.max(0, Math.round(Number(logBreakMinutes) || 0))
      payload = editingLogId
        ? {
            id: editingLogId,
            workDate: logDate,
            startTime: logStartTime,
            endTime: logEndTime,
            breakMinutes: brk,
            notes: logNotes.trim(),
          }
        : {
            jobProfileId: logJobId,
            workDate: logDate,
            startTime: logStartTime,
            endTime: logEndTime,
            breakMinutes: brk,
            notes: logNotes.trim() || undefined,
          }
    }

    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/shifts', {
        method: editingLogId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Failed to save daily log')
      setEditingLogId(null)
      setLogQuantity('1')
      setLogStartTime('09:00')
      setLogEndTime('17:00')
      setLogBreakMinutes('0')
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
    setLogStartTime(l.startTime || '09:00')
    setLogEndTime(l.endTime || '17:00')
    setLogBreakMinutes(String(l.breakMinutes ?? 0))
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
            Track your earnings, received payouts, pending balance, and days worked.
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
            onClick={() => setTab('daily_log')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-sm backdrop-blur transition hover:bg-white dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
          >
            <Clock className="h-4 w-4" />
            Daily Log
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
            Record Payment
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
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700 dark:border-rose-800/50 dark:bg-rose-950/40 dark:text-rose-200">
          <span>{error}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchAll()}
              className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700"
            >
              Retry
            </button>
            <button type="button" onClick={() => setError(null)} className="text-rose-500">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Total Earnings</span>
            <IndianRupee className="h-4 w-4 text-slate-400" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {formatRupees(dashboard.monthEarningsMinor)}
          </p>
          <p className="mt-1 text-xs text-slate-500">This month</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Received</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            {formatRupees(dashboard.receivedMinor)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Payments received</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Pending</span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
            {formatRupees(dashboard.pendingMinor)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Unpaid balance</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Work Days</span>
            <Calendar className="h-4 w-4 text-blue-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {dashboard.monthWorkDays}
          </p>
          <p className="mt-1 text-xs text-slate-500">Days worked this month</p>
        </div>
      </div>

      {/* 4-Tab Navigation */}
      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80">
        {(
          [
            { key: 'overview', label: 'Overview' },
            { key: 'jobs', label: `Jobs (${jobs.length})` },
            { key: 'daily_log', label: 'Daily Log' },
            { key: 'payments', label: 'Payments' },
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

      {/* SECTION 0: OVERVIEW */}
      {!loading && tab === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Recent Work */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Recent Work
              </h2>
              <button
                type="button"
                onClick={() => setTab('daily_log')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                View All
              </button>
            </div>
            {logs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No work entries yet. Click &quot;+ Daily Log&quot; to record today&apos;s work.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {logs.slice(0, 5).map((l) => {
                  const job = jobs.find((j) => j._id === l.jobProfileId)
                  return (
                    <div key={l._id} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {job ? `${job.jobTitle} · ${job.companyName}` : 'Work Entry'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {l.workDate} · {l.quantity} {l.paymentType === 'daily' ? 'days' : 'hrs'}
                        </p>
                      </div>
                      <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {formatRupees(l.finalEarningsMinor)}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Recent Payments */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Recent Payments
              </h2>
              <button
                type="button"
                onClick={() => setTab('payments')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400"
              >
                View All
              </button>
            </div>
            {payments.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No payments recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.slice(0, 5).map((p) => {
                  const jb = (Array.isArray(dashboard.jobBalances) ? dashboard.jobBalances : []).find(
                    (b) => b.jobProfileId === p.jobProfileId,
                  )
                  const statusLabel = jb && jb.pendingMinor === 0 ? 'Paid' : 'Received'
                  return (
                    <div key={p._id} className="flex items-center justify-between py-2.5">
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">
                          {p.employerName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {p.paymentDate} · {statusLabel}
                        </p>
                      </div>
                      <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        +{formatRupees(p.receivedAmountMinor)}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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

                {selectedLogJob?.paymentType === 'daily' ? (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Days Worked
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="31"
                      value={logQuantity}
                      onChange={(e) => setLogQuantity(e.target.value)}
                      placeholder="e.g., 1"
                      required
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Start Time
                      </label>
                      <input
                        type="time"
                        value={logStartTime}
                        onChange={(e) => setLogStartTime(e.target.value)}
                        required
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        End Time
                      </label>
                      <input
                        type="time"
                        value={logEndTime}
                        onChange={(e) => setLogEndTime(e.target.value)}
                        required
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Break Duration (min, optional)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="480"
                        value={logBreakMinutes}
                        onChange={(e) => setLogBreakMinutes(e.target.value)}
                        placeholder="0"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </>
                )}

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
                    selectedLogJob.paymentType === 'hourly' && !hourlyPreview.valid ? (
                      <span className="text-rose-600 dark:text-rose-400 font-medium">
                        {hourlyPreview.error}
                      </span>
                    ) : (
                      <>
                        {selectedLogJob.paymentType === 'hourly' ? (
                          <>
                            Net Hours:{' '}
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {hourlyPreview.netHours}h
                            </span>{' '}
                            ·{' '}
                          </>
                        ) : null}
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
                    )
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

            {(Array.isArray(dashboard.jobBalances) ? dashboard.jobBalances : []).length === 0 ? (
              <p className="py-4 text-sm text-slate-500">
                Add a job and log work to see your earnings balance.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {(Array.isArray(dashboard.jobBalances) ? dashboard.jobBalances : []).map((jb) => (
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
