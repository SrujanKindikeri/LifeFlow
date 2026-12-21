'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Briefcase,
  Calendar,
  Clock,
  DollarSign,
  Edit3,
  Plus,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

interface JobProfile {
  _id: string
  companyName: string
  jobTitle: string
  paymentType: 'hourly' | 'daily' | 'weekly' | 'monthly'
  baseHourlyRateMinor: number
  baseDailyRateMinor: number
  baseWeeklyRateMinor: number
  baseMonthlyRateMinor: number
  weeklyWorkingDays: number
  standardWorkingHours: number
  defaultBreakMinutes: number
  currency: string
  regularPaymentDay: number
  saturdayMultiplier: number
  sundayMultiplier: number
  overtimeMultiplier: number
  holidayMultiplier: number
  customHolidayRateMinor?: number | null
  color: string
  isActive: boolean
}

interface ShiftItem {
  _id: string
  jobProfileId: string
  workDate: string
  startTime: string
  endTime: string
  isOvernight: boolean
  breakMinutes: number
  netHours: number
  shiftType: 'regular' | 'overtime' | 'extra_day' | 'saturday' | 'sunday' | 'holiday'
  calculatedEarningsMinor: number
  manualAdjustmentMinor: number
  adjustmentReason?: string
  finalEarningsMinor: number
  currency: string
  notes?: string
}

interface PaymentItem {
  _id: string
  jobProfileId: string
  employerName: string
  periodStart: string
  periodEnd: string
  expectedAmountMinor: number
  receivedAmountMinor: number
  paymentDate: string
  paymentMethod: 'upi' | 'cash' | 'card' | 'net_banking' | 'wallet' | 'other'
  status: 'pending' | 'partially_paid' | 'paid'
  notes?: string
  linkedExpenseIncomeId?: string | null
}

interface DashboardSummary {
  todayHours: number
  weekHours: number
  monthHours: number
  regularEarningsMinor: number
  overtimeEarningsMinor: number
  weekendEarningsMinor: number
  extraDayEarningsMinor: number
  totalExpectedMinor: number
  receivedIncomeMinor: number
  pendingPaymentMinor: number
  weeklySeries: Array<{ date: string; label: string; hours: number; expectedMinor: number }>
  monthlySeries: Array<{ month: string; hours: number; expectedMinor: number; receivedMinor: number }>
}

function fmtMoney(minor: number, currency = 'INR'): string {
  const val = (minor || 0) / 100
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(val)
  } catch {
    return `${currency} ${val.toFixed(2)}`
  }
}

export function WorkEarningsClient() {
  const { success, error: toastError } = useToast()
  const [loading, setLoading] = useState(true)
  const [currency, setCurrency] = useState('INR')
  const [jobs, setJobs] = useState<JobProfile[]>([])
  const [shifts, setShifts] = useState<ShiftItem[]>([])
  const [payments, setPayments] = useState<PaymentItem[]>([])
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null)
  const [tab, setTab] = useState<'overview' | 'shifts' | 'payments' | 'jobs'>('overview')

  // Job modal
  const [jobModalOpen, setJobModalOpen] = useState(false)
  const [editingJobId, setEditingJobId] = useState<string | null>(null)
  const [savingJob, setSavingJob] = useState(false)
  const [jobForm, setJobForm] = useState({
    companyName: '',
    jobTitle: '',
    paymentType: 'hourly' as JobProfile['paymentType'],
    baseHourlyRate: '250',
    baseDailyRate: '0',
    baseWeeklyRate: '0',
    baseMonthlyRate: '0',
    weeklyWorkingDays: '5',
    standardWorkingHours: '8',
    defaultBreakMinutes: '30',
    currency: 'INR',
    regularPaymentDay: '1',
    saturdayMultiplier: '1',
    sundayMultiplier: '1',
    overtimeMultiplier: '1.5',
    holidayMultiplier: '1',
    customHolidayRate: '',
  })

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false)
  const [editingShiftId, setEditingShiftId] = useState<string | null>(null)
  const [savingShift, setSavingShift] = useState(false)
  const [shiftForm, setShiftForm] = useState({
    jobProfileId: '',
    workDate: new Date().toISOString().slice(0, 10),
    startTime: '09:00',
    endTime: '17:00',
    breakMinutes: '30',
    shiftType: 'regular' as ShiftItem['shiftType'],
    notes: '',
    manualAdjustment: '0',
    adjustmentReason: '',
  })

  // Payment modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false)
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null)
  const [savingPayment, setSavingPayment] = useState(false)
  const [paymentForm, setPaymentForm] = useState({
    jobProfileId: '',
    periodStart: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10),
    periodEnd: new Date().toISOString().slice(0, 10),
    expectedAmount: '',
    receivedAmount: '0',
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentMethod: 'net_banking' as PaymentItem['paymentMethod'],
    notes: '',
  })

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/work/shifts', { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to load work & earnings')
      const data = await res.json()
      setCurrency(data.currency ?? 'INR')
      setJobs(Array.isArray(data.jobs) ? data.jobs : [])
      setShifts(Array.isArray(data.shifts) ? data.shifts : [])
      setPayments(Array.isArray(data.payments) ? data.payments : [])
      setDashboard(data.dashboard ?? null)
    } catch {
      toastError('Unable to load Work & Earnings data')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadData()
  }, [loadData])

  function openNewJobModal() {
    setEditingJobId(null)
    setJobForm({
      companyName: '',
      jobTitle: '',
      paymentType: 'hourly',
      baseHourlyRate: '250',
      baseDailyRate: '0',
      baseWeeklyRate: '0',
      baseMonthlyRate: '0',
      weeklyWorkingDays: '5',
      standardWorkingHours: '8',
      defaultBreakMinutes: '30',
      currency,
      regularPaymentDay: '1',
      saturdayMultiplier: '1',
      sundayMultiplier: '1',
      overtimeMultiplier: '1.5',
      holidayMultiplier: '1',
      customHolidayRate: '',
    })
    setJobModalOpen(true)
  }

  function openEditJobModal(j: JobProfile) {
    setEditingJobId(j._id)
    setJobForm({
      companyName: j.companyName,
      jobTitle: j.jobTitle,
      paymentType: j.paymentType,
      baseHourlyRate: String((j.baseHourlyRateMinor || 0) / 100),
      baseDailyRate: String((j.baseDailyRateMinor || 0) / 100),
      baseWeeklyRate: String((j.baseWeeklyRateMinor || 0) / 100),
      baseMonthlyRate: String((j.baseMonthlyRateMinor || 0) / 100),
      weeklyWorkingDays: String(j.weeklyWorkingDays),
      standardWorkingHours: String(j.standardWorkingHours),
      defaultBreakMinutes: String(j.defaultBreakMinutes),
      currency: j.currency,
      regularPaymentDay: String(j.regularPaymentDay),
      saturdayMultiplier: String(j.saturdayMultiplier),
      sundayMultiplier: String(j.sundayMultiplier),
      overtimeMultiplier: String(j.overtimeMultiplier),
      holidayMultiplier: String(j.holidayMultiplier ?? 1),
      customHolidayRate: j.customHolidayRateMinor ? String(j.customHolidayRateMinor / 100) : '',
    })
    setJobModalOpen(true)
  }

  async function saveJob() {
    if (!jobForm.companyName.trim() || !jobForm.jobTitle.trim()) {
      toastError('Company name and job title are required')
      return
    }
    setSavingJob(true)
    try {
      const payload = {
        ...(editingJobId ? { id: editingJobId } : {}),
        companyName: jobForm.companyName.trim(),
        jobTitle: jobForm.jobTitle.trim(),
        paymentType: jobForm.paymentType,
        baseHourlyRate: Number(jobForm.baseHourlyRate) || 0,
        baseDailyRate: Number(jobForm.baseDailyRate) || 0,
        baseWeeklyRate: Number(jobForm.baseWeeklyRate) || 0,
        baseMonthlyRate: Number(jobForm.baseMonthlyRate) || 0,
        weeklyWorkingDays: Number(jobForm.weeklyWorkingDays) || 5,
        standardWorkingHours: Number(jobForm.standardWorkingHours) || 8,
        defaultBreakMinutes: Number(jobForm.defaultBreakMinutes) || 0,
        currency: jobForm.currency.trim().toUpperCase() || 'INR',
        regularPaymentDay: Number(jobForm.regularPaymentDay) || 1,
        saturdayMultiplier: Number(jobForm.saturdayMultiplier) || 1,
        sundayMultiplier: Number(jobForm.sundayMultiplier) || 1,
        overtimeMultiplier: Number(jobForm.overtimeMultiplier) || 1,
        holidayMultiplier: Number(jobForm.holidayMultiplier) || 1,
        customHolidayRate: jobForm.customHolidayRate.trim() ? Number(jobForm.customHolidayRate) : null,
      }
      const res = await fetch('/api/work/jobs', {
        method: editingJobId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'Failed to save job profile')
      success(editingJobId ? 'Job profile updated' : 'Job profile created')
      setJobModalOpen(false)
      await loadData()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save job profile')
    } finally {
      setSavingJob(false)
    }
  }

  async function deleteJob(id: string) {
    try {
      const res = await fetch(`/api/work/jobs?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      success('Job profile removed')
      await loadData()
    } catch {
      toastError('Failed to remove job profile')
    }
  }

  function openNewShiftModal() {
    if (jobs.length === 0) {
      toastError('Create a job profile first')
      openNewJobModal()
      return
    }
    const defaultJob = jobs[0]
    setEditingShiftId(null)
    setShiftForm({
      jobProfileId: defaultJob._id,
      workDate: new Date().toISOString().slice(0, 10),
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: String(defaultJob.defaultBreakMinutes ?? 30),
      shiftType: 'regular',
      notes: '',
      manualAdjustment: '0',
      adjustmentReason: '',
    })
    setShiftModalOpen(true)
  }

  function openEditShiftModal(s: ShiftItem) {
    setEditingShiftId(s._id)
    setShiftForm({
      jobProfileId: s.jobProfileId,
      workDate: s.workDate,
      startTime: s.startTime,
      endTime: s.endTime,
      breakMinutes: String(s.breakMinutes),
      shiftType: s.shiftType,
      notes: s.notes ?? '',
      manualAdjustment: String((s.manualAdjustmentMinor || 0) / 100),
      adjustmentReason: s.adjustmentReason ?? '',
    })
    setShiftModalOpen(true)
  }

  async function saveShift() {
    setSavingShift(true)
    try {
      const payload = editingShiftId
        ? {
            id: editingShiftId,
            workDate: shiftForm.workDate,
            startTime: shiftForm.startTime,
            endTime: shiftForm.endTime,
            breakMinutes: Number(shiftForm.breakMinutes) || 0,
            shiftType: shiftForm.shiftType,
            notes: shiftForm.notes,
            manualAdjustment: Number(shiftForm.manualAdjustment) || 0,
            adjustmentReason: shiftForm.adjustmentReason,
          }
        : {
            jobProfileId: shiftForm.jobProfileId,
            workDate: shiftForm.workDate,
            startTime: shiftForm.startTime,
            endTime: shiftForm.endTime,
            breakMinutes: Number(shiftForm.breakMinutes) || 0,
            shiftType: shiftForm.shiftType,
            notes: shiftForm.notes,
          }
      const res = await fetch('/api/work/shifts', {
        method: editingShiftId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'Failed to save shift')
      success(editingShiftId ? 'Shift updated & synced to Calendar' : 'Shift logged & synced to Calendar')
      setShiftModalOpen(false)
      await loadData()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save shift')
    } finally {
      setSavingShift(false)
    }
  }

  async function deleteShift(id: string) {
    try {
      const res = await fetch(`/api/work/shifts?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      success('Shift deleted')
      await loadData()
    } catch {
      toastError('Failed to delete shift')
    }
  }

  function openNewPaymentModal() {
    if (jobs.length === 0) {
      toastError('Create a job profile first')
      openNewJobModal()
      return
    }
    setEditingPaymentId(null)
    setPaymentForm({
      jobProfileId: jobs[0]._id,
      periodStart: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10),
      periodEnd: new Date().toISOString().slice(0, 10),
      expectedAmount: '',
      receivedAmount: '0',
      paymentDate: new Date().toISOString().slice(0, 10),
      paymentMethod: 'net_banking',
      notes: '',
    })
    setPaymentModalOpen(true)
  }

  function openEditPaymentModal(p: PaymentItem) {
    setEditingPaymentId(p._id)
    setPaymentForm({
      jobProfileId: p.jobProfileId,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      expectedAmount: String((p.expectedAmountMinor || 0) / 100),
      receivedAmount: String((p.receivedAmountMinor || 0) / 100),
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      notes: p.notes ?? '',
    })
    setPaymentModalOpen(true)
  }

  async function savePayment() {
    setSavingPayment(true)
    try {
      const payload = editingPaymentId
        ? {
            id: editingPaymentId,
            expectedAmount: paymentForm.expectedAmount.trim() ? Number(paymentForm.expectedAmount) : undefined,
            receivedAmount: Number(paymentForm.receivedAmount) || 0,
            paymentDate: paymentForm.paymentDate,
            paymentMethod: paymentForm.paymentMethod,
            notes: paymentForm.notes,
          }
        : {
            jobProfileId: paymentForm.jobProfileId,
            periodStart: paymentForm.periodStart,
            periodEnd: paymentForm.periodEnd,
            ...(paymentForm.expectedAmount.trim() ? { expectedAmount: Number(paymentForm.expectedAmount) } : {}),
            receivedAmount: Number(paymentForm.receivedAmount) || 0,
            paymentDate: paymentForm.paymentDate,
            paymentMethod: paymentForm.paymentMethod,
            notes: paymentForm.notes,
          }
      const res = await fetch('/api/work/payments', {
        method: editingPaymentId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error ?? 'Failed to save payment')
      success(editingPaymentId ? 'Payment updated' : 'Payment record saved')
      setPaymentModalOpen(false)
      await loadData()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save payment')
    } finally {
      setSavingPayment(false)
    }
  }

  async function deletePayment(id: string) {
    try {
      const res = await fetch(`/api/work/payments?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      success('Payment record removed')
      await loadData()
    } catch {
      toastError('Failed to delete payment')
    }
  }

  const jobMap = new Map(jobs.map((j) => [j._id, j]))

  return (
    <div className="space-y-5">
      {/* Header & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Briefcase size={20} className="text-blue-600" /> Work &amp; Earnings
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Track part-time shifts, overtime, weekend multipliers, expected wages, and reconciled salary payments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" variant="secondary" icon={<Plus size={14} />} onClick={openNewJobModal}>
            Add Job
          </GlassButton>
          <GlassButton size="sm" variant="primary" icon={<Clock size={14} />} onClick={openNewShiftModal}>
            Log Shift
          </GlassButton>
          <GlassButton size="sm" variant="secondary" icon={<DollarSign size={14} />} onClick={openNewPaymentModal}>
            Record Payment
          </GlassButton>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 glass rounded-xl w-fit">
        {(['overview', 'shifts', 'payments', 'jobs'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition-all ${
              tab === k ? 'glass-segment-active text-white' : 'hover:bg-black/[0.04]'
            }`}
            style={tab === k ? undefined : { color: 'var(--text-muted)' }}
          >
            {k === 'jobs' ? `Job Profiles (${jobs.length})` : k}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-2xl animate-pulse" style={{ background: 'rgba(0,0,0,0.04)' }} />
          ))}
        </div>
      ) : (
        <>
          {tab === 'overview' && dashboard && (
            <div className="space-y-4">
              {/* Top KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Today&apos;s Hours</p>
                  <p className="text-lg font-bold tabular-nums mt-0.5">{dashboard.todayHours}h</p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>This Week</p>
                  <p className="text-lg font-bold tabular-nums mt-0.5">{dashboard.weekHours}h</p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>This Month</p>
                  <p className="text-lg font-bold tabular-nums mt-0.5">{dashboard.monthHours}h</p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Total Expected</p>
                  <p className="text-lg font-bold tabular-nums text-blue-600 mt-0.5">
                    {fmtMoney(dashboard.totalExpectedMinor, currency)}
                  </p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Received Income</p>
                  <p className="text-lg font-bold tabular-nums text-emerald-600 mt-0.5">
                    {fmtMoney(dashboard.receivedIncomeMinor, currency)}
                  </p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Pending Payment</p>
                  <p className="text-lg font-bold tabular-nums text-amber-600 mt-0.5">
                    {fmtMoney(dashboard.pendingPaymentMinor, currency)}
                  </p>
                </GlassCard>
              </div>

              {/* Earnings Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Regular Earnings</p>
                  <p className="text-sm font-bold tabular-nums mt-0.5">
                    {fmtMoney(dashboard.regularEarningsMinor, currency)}
                  </p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Overtime Earnings</p>
                  <p className="text-sm font-bold tabular-nums mt-0.5">
                    {fmtMoney(dashboard.overtimeEarningsMinor, currency)}
                  </p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Weekend Earnings</p>
                  <p className="text-sm font-bold tabular-nums mt-0.5">
                    {fmtMoney(dashboard.weekendEarningsMinor, currency)}
                  </p>
                </GlassCard>
                <GlassCard padding="sm">
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Extra-Day / Holiday</p>
                  <p className="text-sm font-bold tabular-nums mt-0.5">
                    {fmtMoney(dashboard.extraDayEarningsMinor, currency)}
                  </p>
                </GlassCard>
              </div>

              {/* Weekly & Monthly Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <GlassCard padding="md" className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <Calendar size={14} /> Weekly Hours (Mon–Sun)
                  </h2>
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashboard.weeklySeries}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="hours" name="Hours" fill="#2563eb" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </GlassCard>

                <GlassCard padding="md" className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <TrendingUp size={14} /> Monthly Expected vs Received
                  </h2>
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={dashboard.monthlySeries.map((m) => ({
                          month: m.month,
                          Expected: Math.round((m.expectedMinor / 100) * 100) / 100,
                          Received: Math.round((m.receivedMinor / 100) * 100) / 100,
                        }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="Expected" fill="#6366f1" radius={[6, 6, 0, 0]} />
                        <Bar dataKey="Received" fill="#059669" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </GlassCard>
              </div>
            </div>
          )}

          {tab === 'shifts' && (
            <GlassCard padding="md" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Work Shifts ({shifts.length})</h2>
                <GlassButton size="sm" variant="primary" onClick={openNewShiftModal}>
                  + Log Shift
                </GlassButton>
              </div>
              {shifts.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: 'var(--text-faint)' }}>
                  No shifts recorded yet. Click Log Shift to track hours and calculate expected earnings.
                </p>
              ) : (
                <div className="space-y-2">
                  {shifts.map((s) => {
                    const job = jobMap.get(s.jobProfileId)
                    return (
                      <div
                        key={s._id}
                        className="rounded-xl p-3 border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {job ? `${job.companyName} — ${job.jobTitle}` : 'Job Shift'} ·{' '}
                            <span className="capitalize">{s.shiftType.replace('_', ' ')}</span>
                          </p>
                          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {s.workDate} · {s.startTime}–{s.endTime}
                            {s.isOvernight ? ' (+1d)' : ''} · Break {s.breakMinutes}m · Net{' '}
                            <strong>{s.netHours}h</strong>
                          </p>
                          {s.notes && (
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
                              {s.notes}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs font-bold tabular-nums text-blue-600">
                            {fmtMoney(s.finalEarningsMinor, s.currency)}
                          </span>
                          <button type="button" onClick={() => openEditShiftModal(s)} aria-label="Edit shift">
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteShift(s._id)}
                            className="text-red-500"
                            aria-label="Delete shift"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </GlassCard>
          )}

          {tab === 'payments' && (
            <GlassCard padding="md" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Salary &amp; Payment Records ({payments.length})</h2>
                <GlassButton size="sm" variant="primary" onClick={openNewPaymentModal}>
                  + Record Payment
                </GlassButton>
              </div>
              {payments.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: 'var(--text-faint)' }}>
                  No payment records yet. Expected wages remain separate until a payment is confirmed.
                </p>
              ) : (
                <div className="space-y-2">
                  {payments.map((p) => (
                    <div
                      key={p._id}
                      className="rounded-xl p-3 border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {p.employerName} · <span className="capitalize">{p.status.replace('_', ' ')}</span>
                        </p>
                        <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Period {p.periodStart} to {p.periodEnd} · Due/Paid {p.paymentDate} · {p.paymentMethod}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right text-xs tabular-nums">
                          <div className="font-bold text-emerald-600">
                            {fmtMoney(p.receivedAmountMinor, currency)} received
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            of {fmtMoney(p.expectedAmountMinor, currency)} expected
                          </div>
                        </div>
                        <button type="button" onClick={() => openEditPaymentModal(p)} aria-label="Edit payment">
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deletePayment(p._id)}
                          className="text-red-500"
                          aria-label="Delete payment"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}

          {tab === 'jobs' && (
            <GlassCard padding="md" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Job Profiles ({jobs.length})</h2>
                <GlassButton size="sm" variant="primary" onClick={openNewJobModal}>
                  + Add Job Profile
                </GlassButton>
              </div>
              {jobs.length === 0 ? (
                <p className="text-xs py-6 text-center" style={{ color: 'var(--text-faint)' }}>
                  No job profiles configured. Add your workplace, pay type, and overtime/weekend multipliers.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {jobs.map((j) => (
                    <div
                      key={j._id}
                      className="rounded-xl p-3.5 border border-black/[0.07] dark:border-white/[0.09] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold">{j.companyName}</p>
                          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                            {j.jobTitle} · {j.paymentType.toUpperCase()} ({j.currency})
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => openEditJobModal(j)} aria-label="Edit job">
                            <Edit3 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteJob(j._id)}
                            className="text-red-500"
                            aria-label="Delete job"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Hourly {fmtMoney(j.baseHourlyRateMinor, j.currency)} · Daily{' '}
                        {fmtMoney(j.baseDailyRateMinor, j.currency)} · OT {j.overtimeMultiplier}x · Sat{' '}
                        {j.saturdayMultiplier}x · Sun {j.sundayMultiplier}x
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </>
      )}

      {/* Job Profile Modal */}
      <Modal
        isOpen={jobModalOpen}
        onClose={() => setJobModalOpen(false)}
        title={editingJobId ? 'Edit Job Profile' : 'Add Job Profile'}
        size="md"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <GlassInput
            label="Workplace / Company"
            value={jobForm.companyName}
            onChange={(e) => setJobForm((p) => ({ ...p, companyName: e.target.value }))}
          />
          <GlassInput
            label="Job Title"
            value={jobForm.jobTitle}
            onChange={(e) => setJobForm((p) => ({ ...p, jobTitle: e.target.value }))}
          />
          <GlassSelect
            label="Payment Type"
            value={jobForm.paymentType}
            onChange={(v) => setJobForm((p) => ({ ...p, paymentType: v as JobProfile['paymentType'] }))}
            options={[
              { value: 'hourly', label: 'Hourly' },
              { value: 'daily', label: 'Daily' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'monthly', label: 'Monthly' },
            ]}
          />
          <GlassInput
            label="Currency"
            value={jobForm.currency}
            onChange={(e) => setJobForm((p) => ({ ...p, currency: e.target.value }))}
          />
          <GlassInput
            label="Base Hourly Rate"
            type="number"
            value={jobForm.baseHourlyRate}
            onChange={(e) => setJobForm((p) => ({ ...p, baseHourlyRate: e.target.value }))}
          />
          <GlassInput
            label="Base Daily Rate"
            type="number"
            value={jobForm.baseDailyRate}
            onChange={(e) => setJobForm((p) => ({ ...p, baseDailyRate: e.target.value }))}
          />
          <GlassInput
            label="Overtime Multiplier"
            type="number"
            step="0.1"
            value={jobForm.overtimeMultiplier}
            onChange={(e) => setJobForm((p) => ({ ...p, overtimeMultiplier: e.target.value }))}
          />
          <GlassInput
            label="Saturday Multiplier"
            type="number"
            step="0.1"
            value={jobForm.saturdayMultiplier}
            onChange={(e) => setJobForm((p) => ({ ...p, saturdayMultiplier: e.target.value }))}
          />
          <GlassInput
            label="Sunday Multiplier"
            type="number"
            step="0.1"
            value={jobForm.sundayMultiplier}
            onChange={(e) => setJobForm((p) => ({ ...p, sundayMultiplier: e.target.value }))}
          />
          <GlassInput
            label="Default Break (mins)"
            type="number"
            value={jobForm.defaultBreakMinutes}
            onChange={(e) => setJobForm((p) => ({ ...p, defaultBreakMinutes: e.target.value }))}
          />
          <GlassInput
            label="Weekly Working Days"
            type="number"
            value={jobForm.weeklyWorkingDays}
            onChange={(e) => setJobForm((p) => ({ ...p, weeklyWorkingDays: e.target.value }))}
          />
          <GlassInput
            label="Custom Holiday Rate (optional)"
            type="number"
            value={jobForm.customHolidayRate}
            onChange={(e) => setJobForm((p) => ({ ...p, customHolidayRate: e.target.value }))}
          />
        </div>
        <div className="flex justify-end gap-2 pt-4">
          <GlassButton size="sm" variant="ghost" onClick={() => setJobModalOpen(false)}>
            Cancel
          </GlassButton>
          <GlassButton size="sm" variant="primary" loading={savingJob} onClick={() => void saveJob()}>
            Save Job
          </GlassButton>
        </div>
      </Modal>

      {/* Shift Modal */}
      <Modal
        isOpen={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title={editingShiftId ? 'Edit Work Shift' : 'Log Work Shift'}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {!editingShiftId && (
            <GlassSelect
              label="Job Profile"
              value={shiftForm.jobProfileId}
              onChange={(v) => setShiftForm((p) => ({ ...p, jobProfileId: v }))}
              options={jobs.map((j) => ({ value: j._id, label: `${j.companyName} — ${j.jobTitle}` }))}
            />
          )}
          <GlassInput
            label="Work Date"
            type="date"
            value={shiftForm.workDate}
            onChange={(e) => setShiftForm((p) => ({ ...p, workDate: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-2">
            <GlassInput
              label="Start Time"
              type="time"
              value={shiftForm.startTime}
              onChange={(e) => setShiftForm((p) => ({ ...p, startTime: e.target.value }))}
            />
            <GlassInput
              label="End Time"
              type="time"
              value={shiftForm.endTime}
              onChange={(e) => setShiftForm((p) => ({ ...p, endTime: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <GlassInput
              label="Break (mins)"
              type="number"
              value={shiftForm.breakMinutes}
              onChange={(e) => setShiftForm((p) => ({ ...p, breakMinutes: e.target.value }))}
            />
            <GlassSelect
              label="Shift Type"
              value={shiftForm.shiftType}
              onChange={(v) => setShiftForm((p) => ({ ...p, shiftType: v as ShiftItem['shiftType'] }))}
              options={[
                { value: 'regular', label: 'Regular' },
                { value: 'overtime', label: 'Overtime' },
                { value: 'extra_day', label: 'Extra Day' },
                { value: 'saturday', label: 'Saturday' },
                { value: 'sunday', label: 'Sunday' },
                { value: 'holiday', label: 'Holiday' },
              ]}
            />
          </div>
          {editingShiftId && (
            <div className="grid grid-cols-2 gap-2">
              <GlassInput
                label="Manual Adjustment"
                type="number"
                value={shiftForm.manualAdjustment}
                onChange={(e) => setShiftForm((p) => ({ ...p, manualAdjustment: e.target.value }))}
              />
              <GlassInput
                label="Adjustment Reason"
                value={shiftForm.adjustmentReason}
                onChange={(e) => setShiftForm((p) => ({ ...p, adjustmentReason: e.target.value }))}
              />
            </div>
          )}
          <GlassInput
            label="Notes"
            value={shiftForm.notes}
            onChange={(e) => setShiftForm((p) => ({ ...p, notes: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton size="sm" variant="ghost" onClick={() => setShiftModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton size="sm" variant="primary" loading={savingShift} onClick={() => void saveShift()}>
              Save Shift
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Payment Modal */}
      <Modal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={editingPaymentId ? 'Update Payment' : 'Record Salary / Payment'}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {!editingPaymentId && (
            <GlassSelect
              label="Job Profile"
              value={paymentForm.jobProfileId}
              onChange={(v) => setPaymentForm((p) => ({ ...p, jobProfileId: v }))}
              options={jobs.map((j) => ({ value: j._id, label: `${j.companyName} — ${j.jobTitle}` }))}
            />
          )}
          <div className="grid grid-cols-2 gap-2">
            <GlassInput
              label="Period Start"
              type="date"
              value={paymentForm.periodStart}
              onChange={(e) => setPaymentForm((p) => ({ ...p, periodStart: e.target.value }))}
            />
            <GlassInput
              label="Period End"
              type="date"
              value={paymentForm.periodEnd}
              onChange={(e) => setPaymentForm((p) => ({ ...p, periodEnd: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <GlassInput
              label="Expected (auto if blank)"
              type="number"
              value={paymentForm.expectedAmount}
              onChange={(e) => setPaymentForm((p) => ({ ...p, expectedAmount: e.target.value }))}
            />
            <GlassInput
              label="Received Amount"
              type="number"
              value={paymentForm.receivedAmount}
              onChange={(e) => setPaymentForm((p) => ({ ...p, receivedAmount: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <GlassInput
              label="Payment Date"
              type="date"
              value={paymentForm.paymentDate}
              onChange={(e) => setPaymentForm((p) => ({ ...p, paymentDate: e.target.value }))}
            />
            <GlassSelect
              label="Method"
              value={paymentForm.paymentMethod}
              onChange={(v) => setPaymentForm((p) => ({ ...p, paymentMethod: v as PaymentItem['paymentMethod'] }))}
              options={[
                { value: 'net_banking', label: 'Bank Transfer' },
                { value: 'upi', label: 'UPI' },
                { value: 'cash', label: 'Cash' },
                { value: 'card', label: 'Card' },
                { value: 'wallet', label: 'Wallet' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </div>
          <GlassInput
            label="Notes"
            value={paymentForm.notes}
            onChange={(e) => setPaymentForm((p) => ({ ...p, notes: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton size="sm" variant="ghost" onClick={() => setPaymentModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton size="sm" variant="primary" loading={savingPayment} onClick={() => void savePayment()}>
              Save Payment
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
