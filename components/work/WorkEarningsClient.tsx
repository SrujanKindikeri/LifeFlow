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
import { UpcomingWorkSection } from '@/components/work/UpcomingWorkSection'

type PaymentType = 'hourly' | 'daily'
type SectionTab = 'overview' | 'upcoming' | 'jobs' | 'daily_log' | 'payments'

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
  dutyTitle?: string
  location?: string
  sourceUpcomingDutyId?: string | null
}

interface PaymentAllocationItem {
  shiftId: string
  workDate: string
  allocatedMinor: number
}

interface PaymentItem {
  _id: string
  jobProfileId: string
  employerName: string
  receivedAmountMinor: number
  paymentDate: string
  paymentMethod?: string
  nextPaymentDate?: string | null
  currency: string
  notes?: string
  allocations?: PaymentAllocationItem[]
}

interface DailyLedgerRow {
  shiftId: string
  workDate: string
  jobProfileId: string
  jobTitle: string
  companyName: string
  paymentType: PaymentType
  quantity: number
  rateMinor: number
  earnedMinor: number
  paidMinor: number
  remainingMinor: number
  status: 'paid' | 'partially_paid' | 'unpaid'
}

interface PaymentOverviewSummary {
  totalEarnedMinor: number
  totalPaidMinor: number
  remainingMinor: number
  nextPaymentDate: string | null
  paidWorkDays: number
  unpaidWorkDays: number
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
  weekEarningsMinor: number
  monthEarningsMinor: number
  monthReceivedMinor: number
  monthPendingMinor: number
  monthWorkDays: number
  completedShiftsCount: number
  totalEarningsMinor: number
  receivedMinor: number
  pendingMinor: number
  jobBalances: JobBalance[]
}

const EMPTY_DASHBOARD: DashboardSummary = {
  weekEarningsMinor: 0,
  monthEarningsMinor: 0,
  monthReceivedMinor: 0,
  monthPendingMinor: 0,
  monthWorkDays: 0,
  completedShiftsCount: 0,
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
    weekEarningsMinor: typeof d.weekEarningsMinor === 'number' ? d.weekEarningsMinor : 0,
    monthEarningsMinor: typeof d.monthEarningsMinor === 'number' ? d.monthEarningsMinor : 0,
    monthReceivedMinor: typeof d.monthReceivedMinor === 'number' ? d.monthReceivedMinor : 0,
    monthPendingMinor: typeof d.monthPendingMinor === 'number' ? d.monthPendingMinor : 0,
    monthWorkDays: typeof d.monthWorkDays === 'number' ? d.monthWorkDays : 0,
    completedShiftsCount: typeof d.completedShiftsCount === 'number' ? d.completedShiftsCount : 0,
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
  const [ledger, setLedger] = useState<DailyLedgerRow[]>([])
  const [paymentOverview, setPaymentOverview] = useState<PaymentOverviewSummary>({
    totalEarnedMinor: 0,
    totalPaidMinor: 0,
    remainingMinor: 0,
    nextPaymentDate: null,
    paidWorkDays: 0,
    unpaidWorkDays: 0,
  })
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
  const [paySelectedShiftIds, setPaySelectedShiftIds] = useState<string[]>([])
  const [payPerShiftAmount, setPayPerShiftAmount] = useState<Record<string, string>>({})
  const [payRangeStart, setPayRangeStart] = useState('')
  const [payRangeEnd, setPayRangeEnd] = useState('')
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('net_banking')
  const [payNextDate, setPayNextDate] = useState('')
  const [payNotes, setPayNotes] = useState('')
  const [expandedPaymentId, setExpandedPaymentId] = useState<string | null>(null)
  const [selectedActivityDate, setSelectedActivityDate] = useState<string | null>(null)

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
      const nextLedger = Array.isArray(data.ledger) ? (data.ledger as DailyLedgerRow[]) : []
      const rawPo =
        data.paymentOverview && typeof data.paymentOverview === 'object'
          ? (data.paymentOverview as Record<string, unknown>)
          : {}
      const nextPo: PaymentOverviewSummary = {
        totalEarnedMinor: typeof rawPo.totalEarnedMinor === 'number' ? rawPo.totalEarnedMinor : 0,
        totalPaidMinor: typeof rawPo.totalPaidMinor === 'number' ? rawPo.totalPaidMinor : 0,
        remainingMinor: typeof rawPo.remainingMinor === 'number' ? rawPo.remainingMinor : 0,
        nextPaymentDate: typeof rawPo.nextPaymentDate === 'string' ? rawPo.nextPaymentDate : null,
        paidWorkDays: typeof rawPo.paidWorkDays === 'number' ? rawPo.paidWorkDays : 0,
        unpaidWorkDays: typeof rawPo.unpaidWorkDays === 'number' ? rawPo.unpaidWorkDays : 0,
      }
      const nextToday =
        typeof data.todayYmd === 'string' && data.todayYmd
          ? data.todayYmd
          : new Date().toISOString().slice(0, 10)

      setTodayYmd(nextToday)
      setJobs(nextJobs)
      setLogs(nextLogs)
      setPayments(nextPayments)
      setLedger(nextLedger)
      setPaymentOverview(nextPo)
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
    const onUpcomingUpdated = () => {
      void fetchAll()
    }
    window.addEventListener('lifeflow:work-upcoming-updated', onUpcomingUpdated)
    return () => {
      window.removeEventListener('lifeflow:work-upcoming-updated', onUpcomingUpdated)
    }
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

  const unpaidShiftsForPayJob = useMemo(
    () =>
      ledger
        .filter((r) => r.jobProfileId === payJobId && r.remainingMinor > 0)
        .sort((a, b) => a.workDate.localeCompare(b.workDate)),
    [ledger, payJobId],
  )

  const initPaySelection = (unpaidRows: DailyLedgerRow[]) => {
    const ids = unpaidRows.map((r) => r.shiftId)
    const perMap: Record<string, string> = {}
    let totalMinor = 0
    for (const r of unpaidRows) {
      perMap[r.shiftId] = String(Math.round((r.remainingMinor / 100) * 100) / 100)
      totalMinor += r.remainingMinor
    }
    setPaySelectedShiftIds(ids)
    setPayPerShiftAmount(perMap)
    setPayAmount(totalMinor > 0 ? String(Math.round((totalMinor / 100) * 100) / 100) : '')
    setPayRangeStart(unpaidRows[0]?.workDate || '')
    setPayRangeEnd(unpaidRows[unpaidRows.length - 1]?.workDate || '')
  }

  const openRecordPaymentModal = (jobId?: string) => {
    const targetJobId = jobId || payJobId || jobs[0]?._id || ''
    setPayJobId(targetJobId)
    setPayDate(todayYmd)
    const unpaid = ledger
      .filter((r) => r.jobProfileId === targetJobId && r.remainingMinor > 0)
      .sort((a, b) => a.workDate.localeCompare(b.workDate))
    initPaySelection(unpaid)
    setPayMethod('net_banking')
    setPayNextDate('')
    setPayNotes('')
    setPaymentModalOpen(true)
  }

  // ── Payment Handlers ──
  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault()
    const amt = Number(payAmount)
    if (!payJobId || !Number.isFinite(amt) || amt <= 0) {
      setError('Select a job and enter a valid payment amount.')
      return
    }
    const perShiftAllocs = paySelectedShiftIds
      .map((shiftId) => ({
        shiftId,
        amount: Number(payPerShiftAmount[shiftId] || 0),
      }))
      .filter((a) => Number.isFinite(a.amount) && a.amount > 0)

    const allocSumMinor = Math.round(perShiftAllocs.reduce((s, a) => s + a.amount, 0) * 100)
    const totalAmtMinor = Math.round(amt * 100)
    const useExplicitAllocs = perShiftAllocs.length > 0 && allocSumMinor === totalAmtMinor

    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/work/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobProfileId: payJobId,
          ...(useExplicitAllocs
            ? { allocations: perShiftAllocs }
            : {
                shiftIds: paySelectedShiftIds.length > 0 ? paySelectedShiftIds : undefined,
                receivedAmount: amt,
              }),
          paymentDate: payDate,
          paymentMethod: payMethod,
          nextPaymentDate: payNextDate || null,
          notes: payNotes.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'Failed to record payment')
      setPaymentModalOpen(false)
      setPayAmount('')
      setPayNotes('')
      setPaySelectedShiftIds([])
      setPayPerShiftAmount({})
      await fetchAll()
      notify('Payment recorded')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment')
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

  const calendarMonthPrefix = dashboard.monthPrefix || todayYmd.slice(0, 7)
  const calendarDays = useMemo(() => {
    const [yr, mo] = calendarMonthPrefix.split('-').map(Number)
    if (!yr || !mo) return { startPad: 0, days: [] as Array<{ ymd: string; day: number }> }
    const firstDow = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay()
    const totalDays = new Date(Date.UTC(yr, mo, 0)).getUTCDate()
    const days: Array<{ ymd: string; day: number }> = []
    for (let d = 1; d <= totalDays; d++) {
      days.push({
        day: d,
        ymd: `${calendarMonthPrefix}-${String(d).padStart(2, '0')}`,
      })
    }
    return { startPad: firstDow, days }
  }, [calendarMonthPrefix])

  const logsByDate = useMemo(() => {
    const map = new Map<string, DailyLogItem[]>()
    for (const l of logs) {
      const arr = map.get(l.workDate) || []
      arr.push(l)
      map.set(l.workDate, arr)
    }
    return map
  }, [logs])

  return (
    <div className="w-full space-y-5 pb-8">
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

      {/* 4 Compact Summary Cards */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Total Earnings</span>
            <IndianRupee className="h-3.5 w-3.5 text-slate-400" />
          </div>
          <p className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {formatRupees(dashboard.monthEarningsMinor)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">This month</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Received</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            {formatRupees(dashboard.receivedMinor)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Payments received</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Pending</span>
            <Clock className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <p className="mt-1.5 text-xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
            {formatRupees(dashboard.pendingMinor)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Unpaid balance</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Work Days</span>
            <Calendar className="h-3.5 w-3.5 text-blue-500" />
          </div>
          <p className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {dashboard.monthWorkDays}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {paymentOverview.paidWorkDays} paid · {paymentOverview.unpaidWorkDays} unpaid
          </p>
        </div>
      </div>

      {/* 5-Tab Navigation */}
      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80">
        {(
          [
            { key: 'overview', label: 'Overview' },
            { key: 'upcoming', label: 'Upcoming' },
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
      {!loading && tab === 'upcoming' && <UpcomingWorkSection />}

      {!loading && tab === 'overview' && (
        <div className="space-y-5">
          {/* 2. Balanced Two-Column Layout: Work Summary & Payment Summary */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Left Column – Work Summary */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70 flex flex-col justify-between">
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Work Summary · Recent Logs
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
                  <div className="py-5 text-center space-y-2.5">
                    <p className="text-sm text-slate-500">
                      No daily work logs recorded yet.
                    </p>
                    <div className="flex justify-center gap-2">
                      {jobs.length === 0 ? (
                        <button
                          type="button"
                          onClick={openNewJobModal}
                          className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-slate-900"
                        >
                          + Add Job
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setTab('daily_log')}
                          className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-slate-900"
                        >
                          + Daily Log
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {logs.slice(0, 5).map((l) => {
                      const job = jobs.find((j) => j._id === l.jobProfileId)
                      return (
                        <div key={l._id} className="flex items-center justify-between py-2.5">
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              {job ? `${job.companyName} · ${job.jobTitle}` : 'Work Entry'}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {l.workDate} · {l.quantity} {l.paymentType === 'daily' ? 'day(s)' : 'hr(s)'}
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
            </div>

            {/* Right Column – Payment Summary */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70 flex flex-col justify-between">
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Payment Summary · Recent Payments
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
                  <div className="py-5 text-center space-y-2.5">
                    <p className="text-sm text-slate-500">
                      No payments received yet.
                    </p>
                    {jobs.length > 0 && paymentOverview.remainingMinor > 0 && (
                      <button
                        type="button"
                        onClick={() => openRecordPaymentModal()}
                        className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-slate-900"
                      >
                        + Record Payment
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {payments.slice(0, 5).map((p) => {
                      const covered = Array.isArray(p.allocations)
                        ? p.allocations.map((a) => a.workDate)
                        : []
                      return (
                        <div key={p._id} className="flex items-center justify-between py-2.5">
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-white">
                              {p.employerName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {p.paymentDate}
                              {covered.length > 0 ? ` · Covers ${covered.join(', ')}` : ''}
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
          </div>

          {/* 3. Earnings Breakdown (Full-Width) */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Earnings Breakdown
            </h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-slate-500">Earnings This Week</p>
                <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                  {formatRupees(dashboard.weekEarningsMinor)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Earnings This Month</p>
                <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                  {formatRupees(dashboard.monthEarningsMinor)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Total Outstanding</p>
                <p className="mt-1 text-lg font-bold text-amber-600 dark:text-amber-400">
                  {formatRupees(paymentOverview.remainingMinor)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Completed Shifts</p>
                <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                  {dashboard.completedShiftsCount}
                </p>
              </div>
            </div>
            {paymentOverview.totalEarnedMinor > 0 && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500">
                  <span>
                    Paid Progress ({Math.round((paymentOverview.totalPaidMinor / paymentOverview.totalEarnedMinor) * 100)}%)
                  </span>
                  <span>
                    {formatRupees(paymentOverview.totalPaidMinor)} of{' '}
                    {formatRupees(paymentOverview.totalEarnedMinor)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (paymentOverview.totalPaidMinor / paymentOverview.totalEarnedMinor) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* 4. Outstanding Payments & 5. Monthly Work Activity */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Outstanding Payments */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Outstanding Payments
                </h2>
                <button
                  type="button"
                  onClick={() => openRecordPaymentModal()}
                  disabled={jobs.length === 0 || paymentOverview.remainingMinor === 0}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:opacity-40 dark:text-blue-400"
                >
                  + Record Payment
                </button>
              </div>
              {dashboard.jobBalances.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No jobs or balances to display yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dashboard.jobBalances.map((jb) => {
                    const jobDates = ledger
                      .filter((r) => r.jobProfileId === jb.jobProfileId)
                      .map((r) => r.workDate)
                      .sort()
                    const dateRange =
                      jobDates.length === 0
                        ? 'No work dates'
                        : jobDates.length === 1
                          ? jobDates[0]
                          : `${jobDates[0]} → ${jobDates[jobDates.length - 1]}`
                    const statusLabel =
                      jb.earnedMinor === 0
                        ? 'Unpaid'
                        : jb.pendingMinor === 0
                          ? 'Paid'
                          : jb.receivedMinor > 0
                            ? 'Partially Paid'
                            : 'Unpaid'

                    return (
                      <div
                        key={jb.jobProfileId}
                        className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-white">
                              {jb.companyName} · {jb.jobTitle}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                statusLabel === 'Paid'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : statusLabel === 'Partially Paid'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {dateRange} · Earned {formatRupees(jb.earnedMinor)} · Paid{' '}
                            {formatRupees(jb.receivedMinor)} · Remaining{' '}
                            <span className="font-semibold text-amber-600 dark:text-amber-400">
                              {formatRupees(jb.pendingMinor)}
                            </span>
                          </p>
                        </div>
                        {jb.pendingMinor > 0 && (
                          <button
                            type="button"
                            onClick={() => openRecordPaymentModal(jb.jobProfileId)}
                            className="shrink-0 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900"
                          >
                            Record Payment
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* 5. Monthly Work Activity Calendar */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Monthly Activity ({calendarMonthPrefix})
                </h2>
                <span className="text-xs font-semibold text-slate-500">
                  {dashboard.monthWorkDays} work day(s)
                </span>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-400">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: calendarDays.startPad }).map((_, idx) => (
                  <div key={`pad-${idx}`} />
                ))}
                {calendarDays.days.map(({ day, ymd }) => {
                  const hasWork = logsByDate.has(ymd)
                  const isSelected = selectedActivityDate === ymd
                  return (
                    <button
                      key={ymd}
                      type="button"
                      onClick={() => setSelectedActivityDate(isSelected ? null : ymd)}
                      className={`h-8 rounded-lg text-xs font-semibold transition ${
                        isSelected
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : hasWork
                            ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                      }`}
                    >
                      {day}
                    </button>
                  )
                })}
              </div>

              {selectedActivityDate && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60 space-y-1">
                  <p className="font-semibold text-slate-700 dark:text-slate-200">
                    {selectedActivityDate}
                  </p>
                  {(logsByDate.get(selectedActivityDate) || []).length === 0 ? (
                    <p className="text-slate-500">No work recorded on this date.</p>
                  ) : (
                    (logsByDate.get(selectedActivityDate) || []).map((l) => {
                      const job = jobs.find((j) => j._id === l.jobProfileId)
                      return (
                        <div key={l._id} className="flex justify-between">
                          <span>
                            {job ? `${job.companyName} · ${job.jobTitle}` : 'Work'} ({l.quantity}{' '}
                            {l.paymentType === 'daily' ? 'day' : 'hr'})
                          </span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {formatRupees(l.finalEarningsMinor)}
                          </span>
                        </div>
                      )
                    })
                  )}
                </div>
              )}
            </div>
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
                            {l.dutyTitle
                              ? l.dutyTitle
                              : job
                                ? `${job.companyName} · ${job.jobTitle}`
                                : 'Work Entry'}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {l.workDate}
                          </span>
                          {l.location && (
                            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                              Room {l.location}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {l.startTime}–{l.endTime} · {l.quantity}{' '}
                          {l.paymentType === 'daily' ? 'days' : 'hrs'} ×{' '}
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
          {/* 1. Payment Overview (4 cards) */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Earned</p>
              <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
                {formatRupees(paymentOverview.totalEarnedMinor)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Paid</p>
              <p className="mt-1.5 text-xl font-bold text-emerald-600 dark:text-emerald-400">
                {formatRupees(paymentOverview.totalPaidMinor)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Remaining</p>
              <p className="mt-1.5 text-xl font-bold text-amber-600 dark:text-amber-400">
                {formatRupees(paymentOverview.remainingMinor)}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/70">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Next Payment</p>
              <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
                {paymentOverview.nextPaymentDate || 'Not set'}
              </p>
            </div>
          </div>

          {/* 2. Daily Earnings Ledger */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Daily Earnings Ledger
                </h2>
                <p className="text-xs text-slate-500">
                  Track every work date, amount paid, and remaining unpaid balance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openRecordPaymentModal()}
                disabled={jobs.length === 0 || paymentOverview.remainingMinor === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-white dark:text-slate-900"
              >
                <Wallet className="h-3.5 w-3.5" />
                Record Payment
              </button>
            </div>

            {ledger.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">
                No work records yet. Add a job and log work to build your earnings ledger.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800">
                      <th className="py-2.5 pr-3">Work Date</th>
                      <th className="py-2.5 pr-3">Job</th>
                      <th className="py-2.5 pr-3">Days / Hours</th>
                      <th className="py-2.5 pr-3">Rate</th>
                      <th className="py-2.5 pr-3 text-right">Earned</th>
                      <th className="py-2.5 pr-3 text-right">Paid</th>
                      <th className="py-2.5 pr-3 text-right">Remaining</th>
                      <th className="py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ledger.map((row) => (
                      <tr key={row.shiftId} className="text-slate-700 dark:text-slate-200">
                        <td className="py-2.5 pr-3 font-medium whitespace-nowrap">{row.workDate}</td>
                        <td className="py-2.5 pr-3">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {row.companyName}
                          </span>{' '}
                          <span className="text-slate-500">· {row.jobTitle}</span>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {row.quantity} {row.paymentType === 'daily' ? 'day(s)' : 'hr(s)'}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {formatRupees(row.rateMinor)}/{row.paymentType === 'daily' ? 'day' : 'hr'}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold whitespace-nowrap">
                          {formatRupees(row.earnedMinor)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                          {formatRupees(row.paidMinor)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                          {formatRupees(row.remainingMinor)}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              row.status === 'paid'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : row.status === 'partially_paid'
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {row.status === 'paid'
                              ? 'Paid'
                              : row.status === 'partially_paid'
                                ? 'Partially Paid'
                                : 'Unpaid'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3. Payment History */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Payment History
              </h3>
              <button
                type="button"
                onClick={() => openRecordPaymentModal()}
                disabled={jobs.length === 0 || paymentOverview.remainingMinor === 0}
                className="text-xs font-semibold text-slate-700 hover:text-slate-900 disabled:opacity-40 dark:text-slate-300"
              >
                + Record Payment
              </button>
            </div>
            {payments.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((p) => {
                  const allocs = Array.isArray(p.allocations) ? p.allocations : []
                  const coveredDates = allocs.map((a) => a.workDate)
                  const jb = (Array.isArray(dashboard.jobBalances) ? dashboard.jobBalances : []).find(
                    (b) => b.jobProfileId === p.jobProfileId,
                  )
                  const expanded = expandedPaymentId === p._id
                  return (
                    <div key={p._id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setExpandedPaymentId(expanded ? null : p._id)}
                          className="text-left flex-1"
                        >
                          <p className="text-sm font-semibold text-slate-900 dark:text-white">
                            {p.employerName}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Paid on {p.paymentDate}
                            {p.paymentMethod ? ` · ${p.paymentMethod.replace('_', ' ')}` : ''}
                            {coveredDates.length > 0
                              ? ` · Covers: ${coveredDates.join(', ')}`
                              : ''}
                            {jb ? ` · Job Remaining: ${formatRupees(jb.pendingMinor)}` : ''}
                          </p>
                        </button>
                        <div className="flex items-center gap-3 shrink-0">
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
                      {expanded && allocs.length > 0 && (
                        <div className="rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60 space-y-1">
                          <p className="font-semibold text-slate-700 dark:text-slate-200">
                            Work Entries Covered:
                          </p>
                          {allocs.map((a) => (
                            <div
                              key={`${p._id}-${a.shiftId}`}
                              className="flex items-center justify-between text-slate-600 dark:text-slate-300"
                            >
                              <span>{a.workDate}</span>
                              <span className="font-semibold">{formatRupees(a.allocatedMinor)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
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

      {/* RECORD PAYMENT MODAL */}
      {paymentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Record Payment</h3>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSavePayment} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Job
                  </label>
                  <select
                    value={payJobId}
                    onChange={(e) => {
                      const nextJobId = e.target.value
                      setPayJobId(nextJobId)
                      const unpaid = ledger
                        .filter((r) => r.jobProfileId === nextJobId && r.remainingMinor > 0)
                        .sort((a, b) => a.workDate.localeCompare(b.workDate))
                      initPaySelection(unpaid)
                    }}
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
                    Payment Received Date
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Work Dates Paid ({paySelectedShiftIds.length} selected)
                  </label>
                  {unpaidShiftsForPayJob.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allIds = unpaidShiftsForPayJob.map((r) => r.shiftId)
                        if (paySelectedShiftIds.length === allIds.length) {
                          setPaySelectedShiftIds([])
                          setPayAmount('')
                        } else {
                          initPaySelection(unpaidShiftsForPayJob)
                        }
                      }}
                      className="text-[11px] font-semibold text-blue-600 dark:text-blue-400"
                    >
                      {paySelectedShiftIds.length === unpaidShiftsForPayJob.length
                        ? 'Clear all'
                        : 'Select all unpaid'}
                    </button>
                  )}
                </div>

                {unpaidShiftsForPayJob.length > 1 && (
                  <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2 text-xs dark:bg-slate-800/60">
                    <span className="font-medium text-slate-500">Range:</span>
                    <input
                      type="date"
                      value={payRangeStart}
                      onChange={(e) => setPayRangeStart(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <span className="text-slate-400">to</span>
                    <input
                      type="date"
                      value={payRangeEnd}
                      onChange={(e) => setPayRangeEnd(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const inRange = unpaidShiftsForPayJob.filter(
                          (r) =>
                            (!payRangeStart || r.workDate >= payRangeStart) &&
                            (!payRangeEnd || r.workDate <= payRangeEnd),
                        )
                        initPaySelection(inRange)
                      }}
                      className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-slate-900"
                    >
                      Apply Range
                    </button>
                  </div>
                )}

                {unpaidShiftsForPayJob.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 p-3 text-xs text-slate-500 dark:border-slate-700">
                    All logged work dates for this job are already paid.
                  </p>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 rounded-xl border border-slate-200 p-2 dark:border-slate-700">
                    {unpaidShiftsForPayJob.map((r) => {
                      const checked = paySelectedShiftIds.includes(r.shiftId)
                      const allocStr =
                        payPerShiftAmount[r.shiftId] ??
                        String(Math.round((r.remainingMinor / 100) * 100) / 100)
                      return (
                        <div
                          key={r.shiftId}
                          className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <label className="flex flex-1 cursor-pointer items-start gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              className="mt-0.5"
                              onChange={() => {
                                const next = checked
                                  ? paySelectedShiftIds.filter((id) => id !== r.shiftId)
                                  : [...paySelectedShiftIds, r.shiftId]
                                const nextPer = { ...payPerShiftAmount }
                                if (!checked && !nextPer[r.shiftId]) {
                                  nextPer[r.shiftId] = String(
                                    Math.round((r.remainingMinor / 100) * 100) / 100,
                                  )
                                }
                                setPaySelectedShiftIds(next)
                                setPayPerShiftAmount(nextPer)
                                const sumMinor = unpaidShiftsForPayJob
                                  .filter((item) => next.includes(item.shiftId))
                                  .reduce(
                                    (s, item) =>
                                      s + Math.round((Number(nextPer[item.shiftId] || 0)) * 100),
                                    0,
                                  )
                                setPayAmount(
                                  sumMinor > 0
                                    ? String(Math.round((sumMinor / 100) * 100) / 100)
                                    : '',
                                )
                              }}
                            />
                            <div>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {r.workDate}
                              </span>{' '}
                              <span className="text-slate-500">
                                ({r.quantity} {r.paymentType === 'daily' ? 'day' : 'hr'})
                              </span>
                              <p className="text-[11px] text-slate-500">
                                Earned {formatRupees(r.earnedMinor)} · Paid{' '}
                                {formatRupees(r.paidMinor)} · Rem{' '}
                                <span className="font-semibold text-amber-600 dark:text-amber-400">
                                  {formatRupees(r.remainingMinor)}
                                </span>
                              </p>
                            </div>
                          </label>
                          {checked && (
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              max={Math.round((r.remainingMinor / 100) * 100) / 100}
                              value={allocStr}
                              aria-label={`Allocation for ${r.workDate}`}
                              onChange={(e) => {
                                const nextPer = {
                                  ...payPerShiftAmount,
                                  [r.shiftId]: e.target.value,
                                }
                                setPayPerShiftAmount(nextPer)
                                const sumMinor = unpaidShiftsForPayJob
                                  .filter((item) => paySelectedShiftIds.includes(item.shiftId))
                                  .reduce(
                                    (s, item) =>
                                      s + Math.round((Number(nextPer[item.shiftId] || 0)) * 100),
                                    0,
                                  )
                                setPayAmount(
                                  sumMinor > 0
                                    ? String(Math.round((sumMinor / 100) * 100) / 100)
                                    : '',
                                )
                              }}
                              className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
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
                    placeholder="e.g., 3000"
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Method (optional)
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="net_banking">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Next Expected (optional)
                  </label>
                  <input
                    type="date"
                    value={payNextDate}
                    onChange={(e) => setPayNextDate(e.target.value)}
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
                    placeholder="e.g., First 15 days"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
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
                  disabled={saving || unpaidShiftsForPayJob.length === 0 || paySelectedShiftIds.length === 0}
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
