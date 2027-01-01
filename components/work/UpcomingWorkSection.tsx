'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  List,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'

interface ExpectedEarningItem {
  _id: string
  amountMinor: number
  amount: number
  currency: string
  sourceName: string
  expectedDate: string
  description: string
  status: 'pending' | 'received' | 'overdue'
  reminderTiming: 'same_day' | '1_day_before' | 'custom' | 'none'
  customReminderMinutesBefore?: number | null
  reminderTime?: string
}

interface UpcomingDutyItem {
  _id: string
  title: string
  description: string
  scheduledDate: string
  startTime: string
  endTime: string
  location: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: 'pending' | 'completed' | 'cancelled'
  recurrence: 'none' | 'weekly'
  reminderTiming: '15_min_before' | '1_hour_before' | '1_day_before' | 'custom' | 'none'
  customReminderMinutesBefore?: number | null
}

interface UpcomingSummary {
  totalExpectedMinor: number
  nextExpectedPayment: ExpectedEarningItem | null
  overdueCount: number
  overdueAmountMinor: number
  pendingEarningsCount: number
  receivedEarningsCount: number
  nextScheduledDuty: UpcomingDutyItem | null
  todayDutiesCount: number
  next7DaysDutiesCount: number
  pendingDutiesCount: number
  completedDutiesCount: number
}

interface AiPreviewState {
  intent: 'expected_earning' | 'upcoming_duty' | 'ambiguous'
  needsClarification: boolean
  clarificationQuestion: string | null
  missingFields: string[]
  preview: Record<string, unknown> | null
}

const CACHE_KEY = 'lifeflow_work_upcoming_cache_v1'
const OFFLINE_QUEUE_KEY = 'lifeflow_work_upcoming_offline_queue_v1'

const AI_EXAMPLES = [
  'I expect ₹15,000 from Rahul on January 10.',
  'I have a work duty tomorrow at 9 AM.',
  'Add a freelance project payment of ₹8,000 expected next Friday.',
  'Remind me about my meeting on January 15 at 3 PM.',
  'I have a duty every Monday at 10 AM.',
]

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
  const [earnings, setEarnings] = useState<ExpectedEarningItem[]>([])
  const [duties, setDuties] = useState<UpcomingDutyItem[]>([])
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
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().toISOString().slice(0, 7))

  // AI Natural Language state
  const [aiInput, setAiInput] = useState('')
  const [aiParsing, setAiParsing] = useState(false)
  const [aiResult, setAiResult] = useState<AiPreviewState | null>(null)

  // Editable preview fields before confirmation
  const [confirmAmount, setConfirmAmount] = useState('')
  const [confirmSource, setConfirmSource] = useState('')
  const [confirmTitle, setConfirmTitle] = useState('')
  const [confirmDate, setConfirmDate] = useState('')
  const [confirmStartTime, setConfirmStartTime] = useState('09:00')
  const [confirmEndTime, setConfirmEndTime] = useState('10:00')
  const [confirmLocation, setConfirmLocation] = useState('')
  const [confirmPriority, setConfirmPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')
  const [confirmRecurrence, setConfirmRecurrence] = useState<'none' | 'weekly'>('none')
  const [confirmDesc, setConfirmDesc] = useState('')
  const [confirmReminder, setConfirmReminder] = useState('same_day')

  // Inline Edit modal
  const [editingItem, setEditingItem] = useState<
    | { itemType: 'expected_earning'; item: ExpectedEarningItem }
    | { itemType: 'upcoming_duty'; item: UpcomingDutyItem }
    | null
  >(null)
  const [editDate, setEditDate] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [editTitleOrSource, setEditTitleOrSource] = useState('')
  const [editStartTime, setEditStartTime] = useState('09:00')
  const [editEndTime, setEditEndTime] = useState('10:00')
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

      const remaining: Array<{ method: string; body: Record<string, unknown> }> = []
      for (const op of queue) {
        const res = await fetch('/api/work/upcoming', {
          method: op.method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(op.body),
        }).catch(() => null)
        if (!res || !res.ok) remaining.push(op)
      }
      if (remaining.length === 0) {
        localStorage.removeItem(OFFLINE_QUEUE_KEY)
      } else {
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining))
      }
    } catch {
      // Non-fatal
    }
  }, [])

  const loadUpcoming = useCallback(async () => {
    setErrorMsg(null)
    if (typeof window !== 'undefined' && !navigator.onLine) {
      setOffline(true)
      try {
        const cached = localStorage.getItem(CACHE_KEY)
        if (cached) {
          const parsed = JSON.parse(cached)
          setEarnings(parsed.expectedEarnings ?? [])
          setDuties(parsed.upcomingDuties ?? [])
          if (parsed.summary) setSummary(parsed.summary)
        }
      } catch {
        // Ignore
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
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [loadUpcoming])

  const handleAiParse = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!aiInput.trim()) return
    setAiParsing(true)
    setErrorMsg(null)
    setBanner(null)
    try {
      const res = await fetch('/api/work/upcoming/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: aiInput.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'AI could not process that request')
      setAiResult(json)
      const p = json.preview ?? {}
      if (p.type === 'expected_earning') {
        setConfirmAmount(p.amount != null ? String(p.amount) : '')
        setConfirmSource(String(p.sourceName ?? ''))
        setConfirmDate(String(p.expectedDate ?? ''))
        setConfirmDesc(String(p.description ?? ''))
        setConfirmReminder(String(p.reminderTiming ?? 'same_day'))
      } else if (p.type === 'upcoming_duty') {
        setConfirmTitle(String(p.title ?? 'Work Duty'))
        setConfirmDate(String(p.scheduledDate ?? ''))
        setConfirmStartTime(String(p.startTime ?? '09:00'))
        setConfirmEndTime(String(p.endTime ?? '10:00'))
        setConfirmLocation(String(p.location ?? ''))
        setConfirmPriority((p.priority as 'low' | 'medium' | 'high' | 'urgent') ?? 'medium')
        setConfirmRecurrence((p.recurrence as 'none' | 'weekly') ?? 'none')
        setConfirmDesc(String(p.description ?? ''))
        setConfirmReminder(String(p.reminderTiming ?? '1_hour_before'))
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to analyze message')
    } finally {
      setAiParsing(false)
    }
  }

  const handleConfirmSave = async () => {
    if (!aiResult?.preview) return
    const isEarning = aiResult.preview.type === 'expected_earning'
    const payload: Record<string, unknown> = isEarning
      ? {
          itemType: 'expected_earning',
          confirmed: true,
          amount: Number(confirmAmount),
          currency: String(aiResult.preview.currency ?? 'INR'),
          sourceName: confirmSource.trim(),
          expectedDate: confirmDate.trim(),
          description: confirmDesc.trim(),
          reminderTiming: confirmReminder,
          clientUpdatedAt: new Date().toISOString(),
        }
      : {
          itemType: 'upcoming_duty',
          confirmed: true,
          title: confirmTitle.trim(),
          description: confirmDesc.trim(),
          scheduledDate: confirmDate.trim(),
          startTime: confirmStartTime.trim(),
          endTime: confirmEndTime.trim(),
          location: confirmLocation.trim(),
          priority: confirmPriority,
          recurrence: confirmRecurrence,
          reminderTiming: confirmReminder,
          clientUpdatedAt: new Date().toISOString(),
        }

    setBusy(true)
    setErrorMsg(null)
    try {
      if (typeof window !== 'undefined' && !navigator.onLine) {
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
        const queue = raw ? (JSON.parse(raw) as unknown[]) : []
        queue.push({ method: 'POST', body: payload })
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue))
        setAiResult(null)
        setAiInput('')
        setBanner('Saved offline — will sync automatically when you reconnect.')
        return
      }

      const res = await fetch('/api/work/upcoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Could not save entry')
      setAiResult(null)
      setAiInput('')
      setBanner(isEarning ? 'Expected earning saved.' : 'Upcoming duty scheduled.')
      await loadUpcoming()
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Save failed')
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

  const visibleEarnings = useMemo(
    () => (showPast ? earnings : earnings.filter((e) => e.status !== 'received')),
    [earnings, showPast],
  )
  const visibleDuties = useMemo(
    () => (showPast ? duties : duties.filter((d) => d.status === 'pending')),
    [duties, showPast],
  )

  const calendarDays = useMemo(() => {
    const [y, m] = calendarMonth.split('-').map(Number)
    if (!y || !m) return []
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const list: Array<{ ymd: string; day: number; earnings: ExpectedEarningItem[]; duties: UpcomingDutyItem[] }> = []
    for (let day = 1; day <= daysInMonth; day += 1) {
      const ymd = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      list.push({
        ymd,
        day,
        earnings: visibleEarnings.filter((e) => e.expectedDate === ymd),
        duties: visibleDuties.filter((d) => d.scheduledDate === ymd),
      })
    }
    return list
  }, [calendarMonth, visibleEarnings, visibleDuties])

  return (
    <div className="space-y-5">
      {/* LifeFlow AI Natural Language Entry Bar */}
      <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-indigo-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              LifeFlow AI — Natural Language Upcoming Entry
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {offline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                <WifiOff size={11} /> Offline Mode
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowPast((v) => !v)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {showPast ? 'Hide Past / Completed' : 'Show Past & Completed'}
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

        <form onSubmit={handleAiParse} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={aiInput}
            onChange={(e) => setAiInput(e.target.value)}
            placeholder='Try: "I expect ₹15,000 from Rahul on January 10" or "I have a work duty tomorrow at 9 AM"'
            className="flex-1 min-w-[240px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
          <button
            type="submit"
            disabled={aiParsing || !aiInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Sparkles size={14} />
            {aiParsing ? 'Analyzing...' : 'Parse with AI'}
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {AI_EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setAiInput(ex)}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
            >
              {ex}
            </button>
          ))}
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

        {/* Structured Confirmation Preview */}
        {aiResult && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3 dark:border-indigo-800 dark:bg-indigo-950/30">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  {aiResult.preview?.type === 'expected_earning'
                    ? 'Confirm Expected Earning'
                    : aiResult.preview?.type === 'upcoming_duty'
                      ? 'Confirm Upcoming Duty'
                      : 'Clarification Needed'}
                </p>
                {aiResult.clarificationQuestion && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                    {aiResult.clarificationQuestion}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setAiResult(null)} className="text-slate-400 hover:text-slate-700">
                <X size={16} />
              </button>
            </div>

            {aiResult.preview?.type === 'expected_earning' && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="number"
                  step="0.01"
                  value={confirmAmount}
                  onChange={(e) => setConfirmAmount(e.target.value)}
                  placeholder="Amount"
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="text"
                  value={confirmSource}
                  onChange={(e) => setConfirmSource(e.target.value)}
                  placeholder="Client / Source"
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="date"
                  value={confirmDate}
                  onChange={(e) => setConfirmDate(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
                <select
                  value={confirmReminder}
                  onChange={(e) => setConfirmReminder(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="same_day">Remind same day (9 AM)</option>
                  <option value="1_day_before">Remind 1 day before</option>
                  <option value="none">No reminder</option>
                </select>
              </div>
            )}

            {aiResult.preview?.type === 'upcoming_duty' && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  value={confirmTitle}
                  onChange={(e) => setConfirmTitle(e.target.value)}
                  placeholder="Duty / Work Title"
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
                <input
                  type="date"
                  value={confirmDate}
                  onChange={(e) => setConfirmDate(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                />
                <div className="flex gap-1.5">
                  <input
                    type="time"
                    value={confirmStartTime}
                    onChange={(e) => setConfirmStartTime(e.target.value)}
                    className="w-1/2 rounded-xl border border-slate-200 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="time"
                    value={confirmEndTime}
                    onChange={(e) => setConfirmEndTime(e.target.value)}
                    className="w-1/2 rounded-xl border border-slate-200 bg-white px-2 py-2 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <select
                  value={confirmPriority}
                  onChange={(e) => setConfirmPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="low">Low priority</option>
                  <option value="medium">Medium priority</option>
                  <option value="high">High priority</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            )}

            {aiResult.preview && (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAiResult(null)}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    (aiResult.preview.type === 'expected_earning'
                      ? !confirmAmount || Number(confirmAmount) <= 0 || !confirmSource.trim() || !confirmDate
                      : !confirmTitle.trim() || !confirmDate || !confirmStartTime)
                  }
                  onClick={() => void handleConfirmSave()}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <Plus size={13} /> Confirm &amp; Save
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {viewMode === 'calendar' ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-4 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Upcoming Calendar ({calendarMonth})
            </h3>
            <input
              type="month"
              value={calendarMonth}
              onChange={(e) => setCalendarMonth(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
            {calendarDays.map((cell) => (
              <div
                key={cell.ymd}
                className={`min-h-[84px] rounded-xl border p-2 text-xs ${
                  cell.ymd === todayYmd
                    ? 'border-indigo-400 bg-indigo-50/60 dark:border-indigo-600 dark:bg-indigo-950/30'
                    : 'border-slate-200/70 bg-slate-50/60 dark:border-slate-800 dark:bg-slate-950/40'
                }`}
              >
                <p className="font-bold text-slate-700 dark:text-slate-300">{cell.day}</p>
                <div className="mt-1 space-y-1">
                  {cell.earnings.map((e) => (
                    <div
                      key={e._id}
                      className="truncate rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                    >
                      {formatMoney(e.amountMinor, e.currency)} · {e.sourceName}
                    </div>
                  ))}
                  {cell.duties.map((d) => (
                    <div
                      key={d._id}
                      className="truncate rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200"
                    >
                      {d.startTime} · {d.title}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Two Liquid Glass Cards */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Card 1: Expected Earnings */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <IndianRupee size={16} className="text-emerald-600" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Expected Earnings</h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Total expected: <strong>{formatMoney(summary.totalExpectedMinor)}</strong> ·{' '}
                  {summary.overdueCount > 0 ? (
                    <span className="text-rose-600 font-semibold">{summary.overdueCount} overdue</span>
                  ) : (
                    'On track'
                  )}
                </p>
              </div>
              {summary.nextExpectedPayment && (
                <div className="rounded-xl bg-emerald-50 px-3 py-1.5 text-right dark:bg-emerald-950/40">
                  <p className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                    Next Expected
                  </p>
                  <p className="text-xs font-bold text-emerald-900 dark:text-emerald-100">
                    {formatMoney(summary.nextExpectedPayment.amountMinor, summary.nextExpectedPayment.currency)} ·{' '}
                    {summary.nextExpectedPayment.expectedDate}
                  </p>
                </div>
              )}
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-4">Loading expected earnings...</p>
            ) : visibleEarnings.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No expected earnings yet. Use LifeFlow AI above to add one in plain English.
              </p>
            ) : (
              <div className="space-y-2.5">
                {visibleEarnings.map((e) => (
                  <div
                    key={e._id}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {formatMoney(e.amountMinor, e.currency)}
                        </span>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          from {e.sourceName}
                        </span>
                        {e.status === 'overdue' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                            <AlertTriangle size={10} /> Overdue
                          </span>
                        )}
                        {e.status === 'received' && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            Received
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Expected {e.expectedDate}
                        {e.description ? ` · ${e.description}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {e.status !== 'received' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handlePatchItem(
                              { itemType: 'expected_earning', id: e._id, status: 'received' },
                              'Marked earning as received.',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                        >
                          <CheckCircle2 size={11} /> Received
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingItem({ itemType: 'expected_earning', item: e })
                          setEditAmount(String(e.amount))
                          setEditTitleOrSource(e.sourceName)
                          setEditDate(e.expectedDate)
                          setEditReminder(e.reminderTiming)
                        }}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:text-slate-900 dark:border-slate-700"
                        aria-label="Edit earning"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteItem('expected_earning', e._id)}
                        className="rounded-lg border border-slate-200 p-1.5 text-rose-500 hover:bg-rose-50 dark:border-slate-700"
                        aria-label="Delete earning"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Card 2: Upcoming Duties */}
          <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/75 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Clock size={16} className="text-indigo-600" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Upcoming Duties</h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Today: <strong>{summary.todayDutiesCount}</strong> · Next 7 days:{' '}
                  <strong>{summary.next7DaysDutiesCount}</strong> · Completed: {summary.completedDutiesCount}
                </p>
              </div>
              {summary.nextScheduledDuty && (
                <div className="rounded-xl bg-indigo-50 px-3 py-1.5 text-right dark:bg-indigo-950/40">
                  <p className="text-[10px] font-semibold uppercase text-indigo-700 dark:text-indigo-300">
                    Next Duty
                  </p>
                  <p className="text-xs font-bold text-indigo-900 dark:text-indigo-100">
                    {summary.nextScheduledDuty.title} · {summary.nextScheduledDuty.scheduledDate}{' '}
                    {summary.nextScheduledDuty.startTime}
                  </p>
                </div>
              )}
            </div>

            {loading ? (
              <p className="text-xs text-slate-400 py-4">Loading upcoming duties...</p>
            ) : visibleDuties.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No upcoming duties scheduled. Ask LifeFlow AI above to schedule a duty or meeting.
              </p>
            ) : (
              <div className="space-y-2.5">
                {visibleDuties.map((d) => (
                  <div
                    key={d._id}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">{d.title}</span>
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {d.priority}
                        </span>
                        {d.recurrence === 'weekly' && (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                            Weekly
                          </span>
                        )}
                        {d.status === 'completed' && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            Completed
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                        <span>
                          {d.scheduledDate} · {d.startTime}
                          {d.endTime ? `–${d.endTime}` : ''}
                        </span>
                        {d.location && (
                          <span className="inline-flex items-center gap-0.5">
                            <MapPin size={10} /> {d.location}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {d.status === 'pending' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handlePatchItem(
                              { itemType: 'upcoming_duty', id: d._id, status: 'completed' },
                              'Marked duty as completed.',
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-500"
                        >
                          <CheckCircle2 size={11} /> Done
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingItem({ itemType: 'upcoming_duty', item: d })
                          setEditTitleOrSource(d.title)
                          setEditDate(d.scheduledDate)
                          setEditStartTime(d.startTime)
                          setEditEndTime(d.endTime || '')
                          setEditLocation(d.location || '')
                          setEditPriority(d.priority)
                          setEditReminder(d.reminderTiming)
                        }}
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
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit / Reschedule Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingItem.itemType === 'expected_earning' ? 'Edit Expected Earning' : 'Reschedule / Edit Duty'}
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
                placeholder={editingItem.itemType === 'expected_earning' ? 'Client / Source' : 'Duty Title'}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
              />
              {editingItem.itemType === 'expected_earning' && (
                <input
                  type="number"
                  step="0.01"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  placeholder="Amount"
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
                    placeholder="Location (optional)"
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
                        reminderTiming: editReminder,
                      },
                      'Expected earning updated.',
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
                        priority: editPriority,
                        reminderTiming: editReminder,
                      },
                      'Upcoming duty updated.',
                    )
                  }
                }}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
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
