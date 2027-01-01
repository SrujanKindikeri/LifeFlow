'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  IndianRupee,
  List,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'
import {
  buildCalendarMonthCells,
  filterAndSortUpcomingItems,
  formatTime12,
  formatYmdWithWeekday,
  getDutyDisplayStatus,
  getPaymentDisplayStatus,
  shiftCalendarMonth,
  type CalendarDayCell,
  type UpcomingDutyViewItem,
  type UpcomingEarningViewItem,
  type UpcomingStatusFilter,
} from '@/lib/work/upcoming-view-helpers'

interface UpcomingSummary {
  totalExpectedMinor: number
  nextExpectedPayment: UpcomingEarningViewItem | null
  overdueCount: number
  overdueAmountMinor: number
  pendingEarningsCount: number
  receivedEarningsCount: number
  nextScheduledDuty: UpcomingDutyViewItem | null
  todayDutiesCount: number
  next7DaysDutiesCount: number
  pendingDutiesCount: number
  completedDutiesCount: number
}

const CACHE_KEY = 'lifeflow_work_upcoming_cache_v1'
const OFFLINE_QUEUE_KEY = 'lifeflow_work_upcoming_offline_queue_v1'

function formatMoney(amountMinor: number, currency = 'INR'): string {
  const val = (amountMinor || 0) / 100
  const symbol = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : `${currency} `
  return `${symbol}${val.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

export function UpcomingWorkSection() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const [banner, setBanner] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [todayYmd, setTodayYmd] = useState(() => new Date().toISOString().slice(0, 10))
  const [currency, setCurrency] = useState('INR')
  const [earnings, setEarnings] = useState<UpcomingEarningViewItem[]>([])
  const [duties, setDuties] = useState<UpcomingDutyViewItem[]>([])
  const [summary, setSummary] = useState<UpcomingSummary>({
    totalExpectedMinor: 0,
    nextExpectedPayment: null,
    overdueCount: 0,
    overdueAmountMinor: 0,
    pendingEarningsCount: 0,
    receivedEarningsCount: 0,
    nextScheduledDuty: null,
    todayDutiesCount: 0,
    next7DaysDutiesCount: 0,
    pendingDutiesCount: 0,
    completedDutiesCount: 0,
  })

  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list')
  const [showPast, setShowPast] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<UpcomingStatusFilter>('active')
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [selectedDayYmd, setSelectedDayYmd] = useState<string | null>(null)

  // Add Duty / Payment Modal
  const [createType, setCreateType] = useState<'upcoming_duty' | 'expected_earning' | null>(null)
  const [createTitleOrSource, setCreateTitleOrSource] = useState('')
  const [createAmount, setCreateAmount] = useState('')
  const [createDate, setCreateDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [createStartTime, setCreateStartTime] = useState('09:00')
  const [createEndTime, setCreateEndTime] = useState('10:00')
  const [createLocation, setCreateLocation] = useState('')
  const [createNotes, setCreateNotes] = useState('')
  const [createPriority, setCreatePriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')

  // Inline Edit modal
  const [editingItem, setEditingItem] = useState<
    | { itemType: 'expected_earning'; item: UpcomingEarningViewItem }
    | { itemType: 'upcoming_duty'; item: UpcomingDutyViewItem }
    | null
  >(null)
  const [editDate, setEditDate] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [editTitleOrSource, setEditTitleOrSource] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editStartTime, setEditStartTime] = useState('')
  const [editEndTime, setEditEndTime] = useState('')
  const [editLocation, setEditLocation] = useState('')
  const [editPriority, setEditPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')
  const [editReminder, setEditReminder] = useState('same_day')

  const flushOfflineQueue = useCallback(async () => {
    if (typeof window === 'undefined' || !navigator.onLine) return
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
      if (!raw) return
      const queue = JSON.parse(raw) as Array<{ method: string; body: Record<string, unknown> }>
      if (!Array.isArray(queue) || queue.length === 0) return
      for (const item of queue) {
        await fetch('/api/work/upcoming', {
          method: item.method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.body),
        })
      }
      localStorage.removeItem(OFFLINE_QUEUE_KEY)
    } catch {
      // keep queue for next retry
    }
  }, [])

  const loadUpcoming = useCallback(async () => {
    if (typeof window !== 'undefined' && !navigator.onLine) {
      setOffline(true)
      const cached = localStorage.getItem(CACHE_KEY)
      if (cached) {
        const parsed = JSON.parse(cached)
        setEarnings(parsed.expectedEarnings ?? [])
        setDuties(parsed.upcomingDuties ?? [])
        if (parsed.summary) setSummary(parsed.summary)
      }
      setLoading(false)
      return
    }

    try {
      await flushOfflineQueue()
      const res = await fetch('/api/work/upcoming', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Failed to load upcoming entries')
      setOffline(false)
      if (json.todayYmd) setTodayYmd(json.todayYmd)
      if (json.currency) setCurrency(json.currency)
      setEarnings(json.expectedEarnings ?? [])
      setDuties(json.upcomingDuties ?? [])
      if (json.summary) setSummary(json.summary)
      if (typeof window !== 'undefined') {
        localStorage.setItem(CACHE_KEY, JSON.stringify(json))
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Unable to load upcoming work data')
    } finally {
      setLoading(false)
    }
  }, [flushOfflineQueue])

  useEffect(() => {
    void loadUpcoming()
    const onOnline = () => {
      setOffline(false)
      void loadUpcoming()
    }
    const onOffline = () => setOffline(true)
    const onUpcomingUpdated = () => {
      void loadUpcoming()
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'lifeflow_work_upcoming_refresh') {
        void loadUpcoming()
      }
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('lifeflow:work-upcoming-updated', onUpcomingUpdated)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('lifeflow:work-upcoming-updated', onUpcomingUpdated)
      window.removeEventListener('storage', onStorage)
    }
  }, [loadUpcoming])

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createType || busy) return
    setBusy(true)
    setErrorMsg(null)
    setBanner(null)
    try {
      const payload =
        createType === 'expected_earning'
          ? {
              itemType: 'expected_earning',
              confirmed: true,
              sourceName: createTitleOrSource.trim(),
              amount: Number(createAmount),
              currency,
              expectedDate: createDate,
              description: createNotes.trim(),
              reminderTiming: 'same_day',
            }
          : {
              itemType: 'upcoming_duty',
              confirmed: true,
              title: createTitleOrSource.trim(),
              description: createNotes.trim(),
              scheduledDate: createDate,
              startTime: createStartTime,
              endTime: createEndTime,
              location: createLocation.trim(),
              priority: createPriority,
              reminderTiming: '1_hour_before',
            }
      const res = await fetch('/api/work/upcoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Could not create entry')
      setCreateType(null)
      setCreateTitleOrSource('')
      setCreateAmount('')
      setCreateLocation('')
      setCreateNotes('')
      setBanner(
        json.duplicate
          ? 'Matching entry already exists — duplicate prevented.'
          : createType === 'expected_earning'
            ? 'Expected payment added.'
            : 'Upcoming duty added.',
      )
      await loadUpcoming()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create entry')
    } finally {
      setBusy(false)
    }
  }

  const handlePatchItem = async (payload: Record<string, unknown>, msg: string) => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/work/upcoming', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Update failed')
      setBanner(msg)
      setEditingItem(null)
      await loadUpcoming()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('lifeflow:work-upcoming-updated'))
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteItem = async (itemType: 'expected_earning' | 'upcoming_duty', id: string) => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/work/upcoming?itemType=${itemType}&id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Delete failed')
      setBanner('Entry deleted.')
      await loadUpcoming()
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Delete failed')
    } finally {
      setBusy(false)
    }
  }

  const { filteredEarnings, filteredDuties } = useMemo(
    () =>
      filterAndSortUpcomingItems({
        earnings,
        duties,
        todayYmd,
        search: searchQuery,
        statusFilter,
        showPast,
      }),
    [earnings, duties, todayYmd, searchQuery, statusFilter, showPast],
  )

  const calendarDays = useMemo(
    () => buildCalendarMonthCells(calendarMonth, filteredEarnings, filteredDuties),
    [calendarMonth, filteredEarnings, filteredDuties],
  )

  const selectedDayCell: CalendarDayCell | null = useMemo(() => {
    if (!selectedDayYmd) return null
    return calendarDays.find((c) => c.ymd === selectedDayYmd) ?? null
  }, [calendarDays, selectedDayYmd])

  const openEditEarning = (e: UpcomingEarningViewItem) => {
    setEditingItem({ itemType: 'expected_earning', item: e })
    setEditAmount(String(e.amount))
    setEditTitleOrSource(e.sourceName)
    setEditNotes(e.description || '')
    setEditDate(e.expectedDate)
    setEditReminder(e.reminderTiming)
  }

  const openEditDuty = (d: UpcomingDutyViewItem) => {
    setEditingItem({ itemType: 'upcoming_duty', item: d })
    setEditTitleOrSource(d.title)
    setEditNotes(d.description || '')
    setEditDate(d.scheduledDate)
    setEditStartTime(d.startTime)
    setEditEndTime(d.endTime || '')
    setEditLocation(d.location || '')
    setEditPriority(d.priority)
    setEditReminder(d.reminderTiming)
  }

  return (
    <div className="flex flex-col space-y-4">
      {/* Sticky Controls & Filter Bar */}
      <div className="sticky top-0 z-10 rounded-2xl border border-slate-200/80 bg-white/90 p-4 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/90 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Upcoming Duties &amp; Payments
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live database totals across all scheduled duties and expected payments.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {offline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                <WifiOff size={11} /> Offline Mode
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setCreateType('upcoming_duty')
                setCreateDate(todayYmd)
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Plus size={12} /> Add Duty
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateType('expected_earning')
                setCreateDate(todayYmd)
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Plus size={12} /> Add Payment
            </button>
            <button
              type="button"
              onClick={() => setShowPast((v) => !v)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {showPast ? 'Hide Completed' : 'Show Past & Completed'}
            </button>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  viewMode === 'list' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'
                }`}
              >
                <List size={12} /> List
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                  viewMode === 'calendar' ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-500'
                }`}
              >
                <Calendar size={12} /> Calendar
              </button>
            </div>
          </div>
        </div>

        {/* Search & Status Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search duties, rooms, clients, or notes..."
              className="w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as UpcomingStatusFilter)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="active">Active (Upcoming &amp; Overdue)</option>
            <option value="today">Today</option>
            <option value="overdue">Overdue Payments</option>
            <option value="completed">Completed / Received / Cancelled</option>
            <option value="all">All Records</option>
          </select>
        </div>

        {banner && (
          <div className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            {banner}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Page-Flow Upcoming Content (no outer scroll trap, generous bottom padding) */}
      <div className="space-y-5 pb-24 overflow-x-hidden">
        {/* 5 Live Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl border border-blue-200/80 bg-white/80 p-3.5 shadow-sm backdrop-blur-xl dark:border-blue-900/50 dark:bg-slate-900/75">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
              Total Upcoming Duties
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              {summary.pendingDutiesCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.completedDutiesCount} completed
            </p>
          </div>

          <div className="rounded-2xl border border-indigo-200/80 bg-white/80 p-3.5 shadow-sm backdrop-blur-xl dark:border-indigo-900/50 dark:bg-slate-900/75">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
              Duties Today
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              {summary.todayDutiesCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.next7DaysDutiesCount} in next 7 days
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-200/80 bg-white/80 p-3.5 shadow-sm backdrop-blur-xl dark:border-emerald-900/50 dark:bg-slate-900/75">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
              Total Expected Payments
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              {summary.pendingEarningsCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.receivedEarningsCount} received
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-200/80 bg-white/80 p-3.5 shadow-sm backdrop-blur-xl dark:border-emerald-900/50 dark:bg-slate-900/75">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
              Total Expected Amount
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
              {formatMoney(summary.totalExpectedMinor, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              {summary.nextExpectedPayment
                ? `Next: ${summary.nextExpectedPayment.expectedDate}`
                : 'No pending payments'}
            </p>
          </div>

          <div className="col-span-2 sm:col-span-1 rounded-2xl border border-orange-200/80 bg-white/80 p-3.5 shadow-sm backdrop-blur-xl dark:border-orange-900/50 dark:bg-slate-900/75">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-600 dark:text-orange-400">
              Overdue Payments
            </p>
            <p className="mt-1 text-2xl font-bold text-orange-600 dark:text-orange-400">
              {summary.overdueCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {formatMoney(summary.overdueAmountMinor, currency)} overdue
            </p>
          </div>
        </div>

        {viewMode === 'calendar' ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Upcoming Calendar ({calendarMonth})
                </h3>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() => setCalendarMonth((m) => shiftCalendarMonth(m, -1))}
                    className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarMonth(todayYmd.slice(0, 7))}
                    className="rounded-lg border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() => setCalendarMonth((m) => shiftCalendarMonth(m, 1))}
                    className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold">
                  <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                    <span className="w-2 h-2 rounded-full bg-blue-500" /> Duty
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" /> Payment
                  </span>
                  <span className="inline-flex items-center gap-1 text-orange-600 dark:text-orange-400">
                    <span className="w-2 h-2 rounded-full bg-orange-500" /> Overdue
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-500">
                    <span className="w-2 h-2 rounded-full bg-slate-400" /> Done/Cancelled
                  </span>
                </div>
                <input
                  type="month"
                  value={calendarMonth}
                  onChange={(e) => setCalendarMonth(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
              {calendarDays.map((cell) => {
                const combined: Array<
                  | { kind: 'duty'; item: UpcomingDutyViewItem }
                  | { kind: 'earning'; item: UpcomingEarningViewItem }
                > = [
                  ...cell.duties.map((item) => ({ kind: 'duty' as const, item })),
                  ...cell.earnings.map((item) => ({ kind: 'earning' as const, item })),
                ]
                const visibleSlice = combined.slice(0, 3)
                const overflowCount = combined.length - visibleSlice.length

                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    onClick={() => setSelectedDayYmd(cell.ymd)}
                    className={`min-h-[104px] text-left rounded-xl border p-2 text-xs transition hover:border-blue-400 ${
                      cell.ymd === todayYmd
                        ? 'border-blue-500 bg-blue-50/60 dark:border-blue-600 dark:bg-blue-950/30'
                        : 'border-slate-200/70 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-slate-800 dark:text-slate-200">{cell.day}</span>
                      {cell.totalCount > 0 && (
                        <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                          {cell.duties.length > 0 ? `${cell.duties.length}D` : ''}
                          {cell.duties.length > 0 && cell.earnings.length > 0 ? '·' : ''}
                          {cell.earnings.length > 0 ? `${cell.earnings.length}P` : ''}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {visibleSlice.map((entry) => {
                        if (entry.kind === 'duty') {
                          const d = entry.item
                          const isClosed = d.status === 'completed' || d.status === 'cancelled'
                          return (
                            <div
                              key={d._id}
                              className={`truncate rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isClosed
                                  ? 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  : 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200'
                              }`}
                            >
                              {formatTime12(d.startTime)} · {d.title}
                            </div>
                          )
                        }
                        const e = entry.item
                        const pStatus = getPaymentDisplayStatus(e, todayYmd)
                        return (
                          <div
                            key={e._id}
                            className={`truncate rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              pStatus === 'Received'
                                ? 'bg-slate-200/80 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                : pStatus === 'Overdue'
                                  ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                            }`}
                          >
                            {formatMoney(e.amountMinor, e.currency)} · {e.sourceName}
                          </div>
                        )
                      })}
                      {overflowCount > 0 && (
                        <div className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                          +{overflowCount} more
                        </div>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          /* Two Liquid Glass Cards: Upcoming Duties + Upcoming Payments */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            {/* Card 1: Upcoming Duties */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 flex flex-col space-y-4">
              <div className="sticky top-0 z-10 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md pb-2 flex items-start justify-between gap-3 border-b border-slate-200/60 dark:border-slate-800/60">
                <div>
                  <div className="flex items-center gap-2">
                    <Clock size={16} className="text-blue-600" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Upcoming Duties ({filteredDuties.length})
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Total active: <strong>{summary.pendingDutiesCount}</strong> · Today:{' '}
                    <strong>{summary.todayDutiesCount}</strong> · Completed: {summary.completedDutiesCount}
                  </p>
                </div>
                {summary.nextScheduledDuty && (
                  <div className="rounded-xl bg-blue-50 px-3 py-1.5 text-right dark:bg-blue-950/40 max-w-[200px]">
                    <p className="text-[10px] font-semibold uppercase text-blue-700 dark:text-blue-300">
                      Next Duty
                    </p>
                    <p className="text-xs font-bold text-blue-900 dark:text-blue-100 truncate">
                      {summary.nextScheduledDuty.title}
                    </p>
                    <p className="text-[10px] text-blue-700 dark:text-blue-300">
                      {summary.nextScheduledDuty.scheduledDate} · {formatTime12(summary.nextScheduledDuty.startTime)}
                    </p>
                  </div>
                )}
              </div>

              {loading ? (
                <p className="text-xs text-slate-400 py-4">Loading upcoming duties...</p>
              ) : filteredDuties.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No duties match the current filter. Use + Add Duty or paste a timetable in LifeFlow AI.
                </p>
              ) : (
                <div className="max-h-[min(62dvh,560px)] overflow-y-auto overscroll-contain pr-1.5 space-y-2.5 scroll-smooth">
                  {filteredDuties.map((d) => {
                    const { dateLabel, weekday } = formatYmdWithWeekday(d.scheduledDate)
                    const displayStatus = getDutyDisplayStatus(d, todayYmd)
                    return (
                      <div
                        key={d._id}
                        className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40 flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white break-words">
                              {d.title}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                displayStatus === 'Today'
                                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200'
                                  : displayStatus === 'Upcoming'
                                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-200'
                                    : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {displayStatus}
                            </span>
                            {d.recurrence === 'weekly' && (
                              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                Weekly
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              {dateLabel} ({weekday}) · {formatTime12(d.startTime)}
                              {d.endTime ? ` – ${formatTime12(d.endTime)}` : ''}
                            </span>
                            {d.location && (
                              <span className="inline-flex items-center gap-0.5 font-medium">
                                <MapPin size={10} /> {d.location}
                              </span>
                            )}
                          </p>
                          {d.description && (
                            <p className="text-[11px] text-slate-500 break-words">{d.description}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {d.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handlePatchItem(
                                  { itemType: 'upcoming_duty', id: d._id, status: 'completed' },
                                  'Duty marked as completed and added to Daily Log.',
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
                            >
                              <CheckCircle2 size={11} /> Done
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditDuty(d)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700"
                            aria-label="Edit duty"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem('upcoming_duty', d._id)}
                            className="rounded-lg border border-slate-200 p-1.5 text-rose-500 hover:bg-rose-50 dark:border-slate-700"
                            aria-label="Delete duty"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Card 2: Upcoming Payments */}
            <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 flex flex-col space-y-4">
              <div className="sticky top-0 z-10 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md pb-2 flex items-start justify-between gap-3 border-b border-slate-200/60 dark:border-slate-800/60">
                <div>
                  <div className="flex items-center gap-2">
                    <IndianRupee size={16} className="text-emerald-600" />
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Upcoming Payments ({filteredEarnings.length})
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Expected total: <strong>{formatMoney(summary.totalExpectedMinor, currency)}</strong> ·{' '}
                    {summary.overdueCount > 0 ? (
                      <span className="text-orange-600 font-semibold">{summary.overdueCount} overdue</span>
                    ) : (
                      'On track'
                    )}
                  </p>
                </div>
                {summary.nextExpectedPayment && (
                  <div className="rounded-xl bg-emerald-50 px-3 py-1.5 text-right dark:bg-emerald-950/40 max-w-[200px]">
                    <p className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                      Next Payment
                    </p>
                    <p className="text-xs font-bold text-emerald-900 dark:text-emerald-100 truncate">
                      {formatMoney(summary.nextExpectedPayment.amountMinor, summary.nextExpectedPayment.currency)} ·{' '}
                      {summary.nextExpectedPayment.sourceName}
                    </p>
                    <p className="text-[10px] text-emerald-700 dark:text-emerald-300">
                      {summary.nextExpectedPayment.expectedDate}
                    </p>
                  </div>
                )}
              </div>

              {loading ? (
                <p className="text-xs text-slate-400 py-4">Loading upcoming payments...</p>
              ) : filteredEarnings.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No expected payments match the current filter.
                </p>
              ) : (
                <div className="max-h-[min(62dvh,560px)] overflow-y-auto overscroll-contain pr-1.5 space-y-2.5 scroll-smooth">
                  {filteredEarnings.map((e) => {
                    const displayStatus = getPaymentDisplayStatus(e, todayYmd)
                    const { dateLabel } = formatYmdWithWeekday(e.expectedDate)
                    return (
                      <div
                        key={e._id}
                        className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40 flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {formatMoney(e.amountMinor, e.currency)}
                            </span>
                            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 break-words">
                              {e.sourceName}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                displayStatus === 'Overdue'
                                  ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/50 dark:text-orange-200'
                                  : displayStatus === 'Received'
                                    ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200'
                              }`}
                            >
                              {displayStatus === 'Overdue' && <AlertTriangle size={10} />}
                              {displayStatus}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Expected {dateLabel} ({e.expectedDate})
                          </p>
                          {e.description && (
                            <p className="text-[11px] text-slate-500 break-words">Notes: {e.description}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {e.status !== 'received' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handlePatchItem(
                                  { itemType: 'expected_earning', id: e._id, status: 'received' },
                                  'Marked payment as received.',
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                            >
                              <CheckCircle2 size={11} /> Received
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditEarning(e)}
                            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700"
                            aria-label="Edit payment"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem('expected_earning', e._id)}
                            className="rounded-lg border border-slate-200 p-1.5 text-rose-500 hover:bg-rose-50 dark:border-slate-700"
                            aria-label="Delete payment"
                          >
                            <Trash2 size={12} />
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
      </div>

      {/* Calendar Day Detail Modal */}
      {selectedDayCell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Schedule for {formatYmdWithWeekday(selectedDayCell.ymd).dateLabel} ({formatYmdWithWeekday(selectedDayCell.ymd).weekday})
                </h4>
                <p className="text-xs text-slate-500">
                  {selectedDayCell.duties.length} duties · {selectedDayCell.earnings.length} payments
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayYmd(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close day detail"
              >
                <X size={16} />
              </button>
            </div>

            {selectedDayCell.totalCount === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No duties or payments scheduled for this date.</p>
            ) : (
              <div className="space-y-3">
                {selectedDayCell.duties.map((d) => (
                  <div
                    key={d._id}
                    className="rounded-xl border border-blue-200/70 bg-blue-50/40 p-3 dark:border-blue-900/50 dark:bg-blue-950/20 flex items-start justify-between gap-2"
                  >
                    <div className="space-y-0.5 text-xs min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white break-words">
                        {d.title} ({getDutyDisplayStatus(d, todayYmd)})
                      </p>
                      <p className="text-slate-600 dark:text-slate-300">
                        {formatTime12(d.startTime)}
                        {d.endTime ? ` – ${formatTime12(d.endTime)}` : ''}
                        {d.location ? ` · Room ${d.location}` : ''}
                      </p>
                      {d.description && <p className="text-slate-500 break-words">{d.description}</p>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {d.status === 'pending' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handlePatchItem(
                              { itemType: 'upcoming_duty', id: d._id, status: 'completed' },
                              'Duty marked as completed and added to Daily Log.',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-500"
                        >
                          <CheckCircle2 size={11} /> Done
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDayYmd(null)
                          openEditDuty(d)
                        }}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700"
                        aria-label="Edit duty"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteItem('upcoming_duty', d._id)}
                        className="rounded-lg border border-slate-200 p-1.5 text-rose-500 dark:border-slate-700"
                        aria-label="Delete duty"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}

                {selectedDayCell.earnings.map((e) => {
                  const pStatus = getPaymentDisplayStatus(e, todayYmd)
                  return (
                    <div
                      key={e._id}
                      className={`rounded-xl border p-3 flex items-start justify-between gap-2 ${
                        pStatus === 'Overdue'
                          ? 'border-orange-200/80 bg-orange-50/40 dark:border-orange-900/50 dark:bg-orange-950/20'
                          : 'border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                      }`}
                    >
                      <div className="space-y-0.5 text-xs min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white break-words">
                          {formatMoney(e.amountMinor, e.currency)} · {e.sourceName} ({pStatus})
                        </p>
                        {e.description && <p className="text-slate-500 break-words">{e.description}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDayYmd(null)
                            openEditEarning(e)
                          }}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700"
                          aria-label="Edit payment"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteItem('expected_earning', e._id)}
                          className="rounded-lg border border-slate-200 p-1.5 text-rose-500 dark:border-slate-700"
                          aria-label="Delete payment"
                        >
                          <Trash2 size={12} />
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

      {/* Create Duty / Payment Modal */}
      {createType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={(e) => void handleCreateItem(e)}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {createType === 'expected_earning' ? 'Add Expected Payment' : 'Add Upcoming Duty'}
              </h4>
              <button type="button" onClick={() => setCreateType(null)} className="text-slate-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <input
                type="text"
                required
                value={createTitleOrSource}
                onChange={(e) => setCreateTitleOrSource(e.target.value)}
                placeholder={createType === 'expected_earning' ? 'Payer / Client Name' : 'Duty Title'}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              {createType === 'expected_earning' && (
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={createAmount}
                  onChange={(e) => setCreateAmount(e.target.value)}
                  placeholder="Expected Amount (INR)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              )}
              <input
                type="date"
                required
                value={createDate}
                onChange={(e) => setCreateDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              {createType === 'upcoming_duty' && (
                <>
                  <div className="flex gap-2">
                    <input
                      type="time"
                      required
                      value={createStartTime}
                      onChange={(e) => setCreateStartTime(e.target.value)}
                      className="w-1/2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                    <input
                      type="time"
                      value={createEndTime}
                      onChange={(e) => setCreateEndTime(e.target.value)}
                      className="w-1/2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <input
                    type="text"
                    value={createLocation}
                    onChange={(e) => setCreateLocation(e.target.value)}
                    placeholder="Room / Location (optional)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <select
                    value={createPriority}
                    onChange={(e) => setCreatePriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="low">Low Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="high">High Priority</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </>
              )}
              <input
                type="text"
                value={createNotes}
                onChange={(e) => setCreateNotes(e.target.value)}
                placeholder="Notes / Description (optional)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateType(null)}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit / Reschedule Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingItem.itemType === 'expected_earning' ? 'Edit Expected Payment' : 'Reschedule / Edit Duty'}
              </h4>
              <button type="button" onClick={() => setEditingItem(null)} className="text-slate-400">
                <X size={16} />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <input
                type="text"
                value={editTitleOrSource}
                onChange={(e) => setEditTitleOrSource(e.target.value)}
                placeholder={editingItem.itemType === 'expected_earning' ? 'Payer / Client Name' : 'Duty Title'}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              {editingItem.itemType === 'expected_earning' && (
                <input
                  type="number"
                  step="0.01"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  placeholder="Amount (INR)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              )}
              <input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              {editingItem.itemType === 'upcoming_duty' && (
                <>
                  <div className="flex gap-2">
                    <input
                      type="time"
                      value={editStartTime}
                      onChange={(e) => setEditStartTime(e.target.value)}
                      className="w-1/2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                    <input
                      type="time"
                      value={editEndTime}
                      onChange={(e) => setEditEndTime(e.target.value)}
                      className="w-1/2 rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                    />
                  </div>
                  <input
                    type="text"
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    placeholder="Room / Location (optional)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  />
                  <select
                    value={editPriority}
                    onChange={(e) => setEditPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </>
              )}
              <input
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Notes / Description (optional)"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <select
                value={editReminder}
                onChange={(e) => setEditReminder(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              >
                {editingItem.itemType === 'expected_earning' ? (
                  <>
                    <option value="same_day">Remind same day</option>
                    <option value="1_day_before">Remind 1 day before</option>
                    <option value="none">No reminder</option>
                  </>
                ) : (
                  <>
                    <option value="15_min_before">15 min before</option>
                    <option value="1_hour_before">1 hour before</option>
                    <option value="1_day_before">1 day before</option>
                    <option value="none">No reminder</option>
                  </>
                )}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (editingItem.itemType === 'expected_earning') {
                    void handlePatchItem(
                      {
                        itemType: 'expected_earning',
                        id: editingItem.item._id,
                        sourceName: editTitleOrSource,
                        amount: Number(editAmount),
                        expectedDate: editDate,
                        description: editNotes,
                        reminderTiming: editReminder,
                      },
                      'Expected payment updated.',
                    )
                  } else {
                    void handlePatchItem(
                      {
                        itemType: 'upcoming_duty',
                        id: editingItem.item._id,
                        title: editTitleOrSource,
                        scheduledDate: editDate,
                        startTime: editStartTime,
                        endTime: editEndTime,
                        location: editLocation,
                        description: editNotes,
                        priority: editPriority,
                        reminderTiming: editReminder,
                      },
                      'Upcoming duty updated.',
                    )
                  }
                }}
                className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
