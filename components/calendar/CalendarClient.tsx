'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Bell,
  BellRing,
  Calendar as CalendarIcon,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Edit3,
  Filter,
  Flame,
  FolderOpen,
  GraduationCap,
  HeartPulse,
  MapPin,
  Plus,
  Repeat,
  Search,
  Sparkles,
  Target,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { formatPaise } from '@/lib/moneyCalculator'
import { getOfflineDB } from '@/lib/db/offline'
import { enqueueOperation } from '@/lib/sync/outbox'
import { generateLocalId, nowIso } from '@/lib/sync/ids'
import { triggerSync } from '@/lib/sync/engine'
import {
  addDaysYmd,
  addMonthsYmd,
  CALENDAR_CATEGORY_META,
  expandCalendarEventOccurrences,
  expandTaskOccurrenceDates,
  formatYmdInTimezone,
  getDayOfWeekYmd,
  getWeekBoundsForDate,
  SOURCE_COLORS,
  type CalendarCategory,
  type RecurrenceFrequency,
  type UnifiedCalendarItem,
} from '@/lib/calendar/engine'

type CalendarViewMode = 'month' | 'week' | 'day' | 'agenda'

interface TaskSummary {
  _id: string
  title: string
  priority: 'low' | 'medium' | 'high'
  completed?: boolean
  dueDate?: string
  dueTime?: string
  recurring?: 'none' | 'daily' | 'weekly' | 'monthly'
}

interface PersonOption {
  _id: string
  name: string
  email?: string
  linkedLifeFlowId?: string
}

interface EventFormState {
  title: string
  description: string
  category: CalendarCategory
  color: string
  location: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  allDay: boolean
  timezone: string
  recurrenceFrequency: RecurrenceFrequency
  recurrenceInterval: number
  recurrenceDays: number[]
  recurrenceEndDate: string
  recurrenceCount: string
  reminderMinutesBefore: number[]
  attendees: Array<{ name: string; email?: string; personId?: string; lifeFlowId?: string }>
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const WEEKDAY_SUN_FIRST = [
  { idx: 0, label: 'S', title: 'Sun' },
  { idx: 1, label: 'M', title: 'Mon' },
  { idx: 2, label: 'T', title: 'Tue' },
  { idx: 3, label: 'W', title: 'Wed' },
  { idx: 4, label: 'T', title: 'Thu' },
  { idx: 5, label: 'F', title: 'Fri' },
  { idx: 6, label: 'S', title: 'Sat' },
]

const REMINDER_PRESETS = [
  { minutes: 0, label: 'At start' },
  { minutes: 5, label: '5 min' },
  { minutes: 10, label: '10 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hr' },
  { minutes: 1440, label: '1 day' },
]

const CATEGORY_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'calendar_event', label: 'Events' },
  { key: 'class', label: 'Classes' },
  { key: 'meeting', label: 'Meetings' },
  { key: 'appointment', label: 'Appointments' },
  { key: 'personal', label: 'Personal' },
  { key: 'task', label: 'Tasks' },
  { key: 'habit', label: 'Habits' },
  { key: 'money_all', label: 'Money & Bills' },
  { key: 'goals_projects', label: 'Goals & Projects' },
]

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6) // 06:00 to 22:00

const TYPE_ICONS: Record<string, React.ReactNode> = {
  calendar_event: <CalendarIcon size={13} />,
  class: <GraduationCap size={13} />,
  meeting: <Users size={13} />,
  appointment: <Clock size={13} />,
  health: <HeartPulse size={13} />,
  task: <CheckSquare size={13} />,
  habit: <Flame size={13} />,
  money: <Wallet size={13} />,
  group_bill: <Users size={13} />,
  subscription: <CreditCard size={13} />,
  goal: <Target size={13} />,
  project: <FolderOpen size={13} />,
}

function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
  } catch {
    return 'Asia/Kolkata'
  }
}

function formatHumanDate(ymd: string): string {
  try {
    const [y, m, d] = ymd.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return ymd
  }
}

function formatMonthHeader(ymd: string): string {
  try {
    const [y, m] = ymd.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return ymd.slice(0, 7)
  }
}

function reminderBadgeText(status?: string | null): string | null {
  if (!status) return null
  if (status === 'sent_to_smtp') return 'Email + App Sent'
  if (status === 'sent_push') return 'Push + App Sent'
  if (status === 'sent_in_app') return 'In-App Sent'
  if (status === 'pending' || status === 'processing') return 'Reminder Queued'
  if (status === 'failed' || status === 'dead_letter') return 'Reminder Failed'
  if (status === 'skipped') return 'Reminder Skipped'
  return status
}

export function CalendarClient() {
  const searchParams = useSearchParams()
  const { success, error: showError } = useToast()

  const localTz = useMemo(() => getLocalTimezone(), [])
  const todayStr = useMemo(() => formatYmdInTimezone(new Date(), localTz), [localTz])

  const [viewMode, setViewMode] = useState<CalendarViewMode>('month')
  const [cursorDate, setCursorDate] = useState<string>(todayStr)
  const [selectedDate, setSelectedDate] = useState<string>(todayStr)

  const [events, setEvents] = useState<UnifiedCalendarItem[]>([])
  const [byDate, setByDate] = useState<Record<string, UnifiedCalendarItem[]>>({})
  const [upcoming, setUpcoming] = useState<UnifiedCalendarItem[]>([])
  const [overdueTasks, setOverdueTasks] = useState<TaskSummary[]>([])
  const [unscheduledTasks, setUnscheduledTasks] = useState<TaskSummary[]>([])

  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [offlineFallbackUsed, setOfflineFallbackUsed] = useState(false)

  // Event modal
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<UnifiedCalendarItem | null>(null)
  const [editScopePromptOpen, setEditScopePromptOpen] = useState(false)
  const [selectedEditScope, setSelectedEditScope] = useState<'series' | 'occurrence'>('series')
  const [savingEvent, setSavingEvent] = useState(false)
  const [form, setForm] = useState<EventFormState>(() => ({
    title: '',
    description: '',
    category: 'personal',
    color: CALENDAR_CATEGORY_META.personal.color,
    location: '',
    startDate: todayStr,
    endDate: todayStr,
    startTime: '09:00',
    endTime: '10:00',
    allDay: false,
    timezone: localTz,
    recurrenceFrequency: 'none',
    recurrenceInterval: 1,
    recurrenceDays: [getDayOfWeekYmd(todayStr)],
    recurrenceEndDate: '',
    recurrenceCount: '',
    reminderMinutesBefore: [15],
    attendees: [],
  }))

  // Attendee picker
  const [peopleOptions, setPeopleOptions] = useState<PersonOption[]>([])
  const [attendeeName, setAttendeeName] = useState('')
  const [attendeeEmail, setAttendeeEmail] = useState('')

  // Delete confirmation (series vs occurrence)
  const [deleteTarget, setDeleteTarget] = useState<UnifiedCalendarItem | null>(null)
  const [deleteScope, setDeleteScope] = useState<'series' | 'occurrence'>('series')
  const [deletingEvent, setDeletingEvent] = useState(false)

  // Schedule Existing Task modal
  const [scheduleTaskModalOpen, setScheduleTaskModalOpen] = useState(false)
  const [allIncompleteTasks, setAllIncompleteTasks] = useState<TaskSummary[]>([])
  const [taskToScheduleId, setTaskToScheduleId] = useState('')
  const [taskScheduleDate, setTaskScheduleDate] = useState(todayStr)
  const [taskScheduleTime, setTaskScheduleTime] = useState('09:00')
  const [taskScheduleRecurring, setTaskScheduleRecurring] = useState<'none' | 'daily' | 'weekly' | 'monthly'>('none')
  const [schedulingTask, setSchedulingTask] = useState(false)

  // Date range computed from current viewMode + cursorDate
  const { rangeFrom, rangeTo, weekDates } = useMemo(() => {
    if (viewMode === 'day') {
      return { rangeFrom: cursorDate, rangeTo: cursorDate, weekDates: [cursorDate] }
    }
    if (viewMode === 'week') {
      const wb = getWeekBoundsForDate(cursorDate)
      return { rangeFrom: wb.start, rangeTo: wb.end, weekDates: wb.dates }
    }
    if (viewMode === 'agenda') {
      const end = addDaysYmd(cursorDate, 30)
      return { rangeFrom: cursorDate, rangeTo: end, weekDates: [] as string[] }
    }
    // Month view (pad to cover leading/trailing week days cleanly too)
    const [y, m] = cursorDate.split('-').map(Number)
    const monthStart = `${cursorDate.slice(0, 7)}-01`
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const monthEnd = `${cursorDate.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`
    return { rangeFrom: monthStart, rangeTo: monthEnd, weekDates: [] as string[] }
  }, [viewMode, cursorDate])

  const loadOfflineCalendar = useCallback(async (from: string, to: string, q: string, cat: string) => {
    const meRes = await fetch('/api/auth/me').catch(() => null)
    const meData = meRes?.ok ? ((await meRes.json()) as { user?: { _id?: string } }) : null
    const uid = meData?.user?._id
    if (!uid || typeof window === 'undefined') return null

    const db = getOfflineDB()
    const [evRows, taskRows, habitRows, habitLogRows, subRows, projRows, moneyRows, billRows] =
      await Promise.all([
        db.calendarEvents.where('clientUserId').equals(uid).toArray(),
        db.tasks.where('clientUserId').equals(uid).toArray(),
        db.habits.where('clientUserId').equals(uid).toArray(),
        db.habitLogs.where('clientUserId').equals(uid).toArray(),
        db.subscriptions.where('clientUserId').equals(uid).toArray(),
        db.projects.where('clientUserId').equals(uid).toArray(),
        db.moneyRecords.where('clientUserId').equals(uid).toArray(),
        db.groupBills.where('clientUserId').equals(uid).toArray(),
      ])

    const items: UnifiedCalendarItem[] = []
    for (const ev of evRows) {
      if (ev.deleted) continue
      items.push(
        ...expandCalendarEventOccurrences(
          {
            _id: ev._id,
            userId: ev.userId,
            title: ev.title,
            description: ev.description,
            category: ev.category,
            color: ev.color,
            location: ev.location,
            startDate: ev.startDate,
            endDate: ev.endDate,
            startTime: ev.startTime,
            endTime: ev.endTime,
            allDay: ev.allDay,
            timezone: ev.timezone,
            attendees: ev.attendees,
            recurrence: ev.recurrence,
            excludedDates: ev.excludedDates,
            seriesMasterId: ev.seriesMasterId,
            occurrenceDate: ev.occurrenceDate,
            reminderMinutesBefore: ev.reminderMinutesBefore,
            lastReminderStatus: ev.lastReminderStatus ?? null,
          },
          from,
          to,
        ),
      )
    }

    for (const t of taskRows) {
      if (t.deleted) continue
      const occs = expandTaskOccurrenceDates(t, from, to)
      for (const d of occs) {
        const isOverdue = !t.completed && d < todayStr
        items.push({
          occurrenceId: `task::${t._id}::${d}`,
          id: t._id,
          date: d,
          endDate: d,
          type: 'task',
          category: 'task',
          title: t.title,
          description: t.description,
          startTime: t.dueTime || undefined,
          allDay: !t.dueTime,
          color: isOverdue ? '#dc2626' : SOURCE_COLORS.task,
          status: t.completed ? 'completed' : isOverdue ? 'overdue' : 'pending',
          overdue: isOverdue,
          isRecurring: t.recurring !== 'none',
          metadata: { priority: t.priority, completed: t.completed, dueTime: t.dueTime ?? null },
        })
      }
    }

    const hMap = new Map(habitRows.filter((h) => !h.deleted).map((h) => [h._id, h]))
    for (const hl of habitLogRows) {
      if (hl.deleted || !hl.completed || hl.date < from || hl.date > to) continue
      const h = hMap.get(hl.habitId)
      if (h) {
        items.push({
          occurrenceId: `habit::${h._id}::${hl.date}`,
          id: h._id,
          date: hl.date,
          type: 'habit',
          category: 'habit',
          title: `${h.icon} ${h.name}`,
          allDay: true,
          color: SOURCE_COLORS.habit,
          status: 'completed',
        })
      }
    }

    for (const s of subRows) {
      if (s.deleted || s.status !== 'active' || s.nextBillingDate < from || s.nextBillingDate > to) continue
      items.push({
        occurrenceId: `subscription::${s._id}::${s.nextBillingDate}`,
        id: s._id,
        date: s.nextBillingDate,
        type: 'subscription',
        category: 'subscription',
        title: `${s.serviceName} renewal`,
        allDay: true,
        color: SOURCE_COLORS.subscription,
        metadata: { amountMinor: s.amountMinor },
      })
    }

    for (const p of projRows) {
      if (p.deleted || !p.dueDate || p.dueDate < from || p.dueDate > to) continue
      items.push({
        occurrenceId: `project::${p._id}::${p.dueDate}`,
        id: p._id,
        date: p.dueDate,
        type: 'project',
        category: 'project',
        title: `Project: ${p.title}`,
        allDay: true,
        color: p.color || SOURCE_COLORS.project,
        status: p.status,
      })
    }

    for (const m of moneyRows) {
      if (m.deleted || !m.dueDate || m.dueDate < from || m.dueDate > to) continue
      items.push({
        occurrenceId: `money::${m._id}::${m.dueDate}`,
        id: m._id,
        date: m.dueDate,
        type: 'money',
        category: 'money',
        title: m.direction === 'given' ? `${m.person.name} owes you` : `You owe ${m.person.name}`,
        allDay: true,
        color: SOURCE_COLORS.money,
        status: m.status,
      })
    }

    for (const b of billRows) {
      if (b.deleted || b.date < from || b.date > to) continue
      items.push({
        occurrenceId: `group_bill::${b._id}::${b.date}`,
        id: b._id,
        date: b.date,
        type: 'group_bill',
        category: 'group_bill',
        title: b.name,
        allDay: true,
        color: SOURCE_COLORS.group_bill,
        metadata: { total: b.total },
      })
    }

    const qLower = q.trim().toLowerCase()
    const filtered = items.filter((e) => {
      if (cat && cat !== 'all') {
        if (cat === 'money_all') {
          if (!['money', 'group_bill', 'subscription'].includes(e.type)) return false
        } else if (cat === 'goals_projects') {
          if (!['goal', 'project'].includes(e.type)) return false
        } else if (e.type !== cat && e.category !== cat) {
          return false
        }
      }
      if (qLower) {
        const hay = `${e.title} ${e.description ?? ''} ${e.location ?? ''}`.toLowerCase()
        if (!hay.includes(qLower)) return false
      }
      return true
    })

    const map: Record<string, UnifiedCalendarItem[]> = {}
    for (const item of filtered) {
      if (!map[item.date]) map[item.date] = []
      map[item.date].push(item)
    }

    const overdue = taskRows
      .filter((t) => !t.deleted && !t.completed && t.dueDate && t.dueDate < todayStr)
      .map((t) => ({ _id: t._id, title: t.title, priority: t.priority, dueDate: t.dueDate, dueTime: t.dueTime, recurring: t.recurring }))

    const unscheduled = taskRows
      .filter((t) => !t.deleted && !t.completed && !t.dueDate)
      .map((t) => ({ _id: t._id, title: t.title, priority: t.priority, dueDate: t.dueDate, dueTime: t.dueTime, recurring: t.recurring }))

    return {
      events: filtered,
      byDate: map,
      upcoming: filtered.filter((e) => e.date >= todayStr && e.status !== 'completed').slice(0, 15),
      overdueTasks: overdue,
      unscheduledTasks: unscheduled,
    }
  }, [todayStr])

  const loadCalendar = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({
      from: rangeFrom,
      to: rangeTo,
      tz: localTz,
    })
    if (searchQuery.trim()) params.set('q', searchQuery.trim())
    if (categoryFilter !== 'all') params.set('category', categoryFilter)

    try {
      const res = await fetch(`/api/calendar?${params.toString()}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setEvents(data.events ?? [])
      setByDate(data.byDate ?? {})
      setUpcoming(data.upcoming ?? [])
      setOverdueTasks(data.overdueTasks ?? [])
      setUnscheduledTasks(data.unscheduledTasks ?? [])
      setOfflineFallbackUsed(false)
    } catch {
      const offline = await loadOfflineCalendar(rangeFrom, rangeTo, searchQuery, categoryFilter).catch(() => null)
      if (offline) {
        setEvents(offline.events)
        setByDate(offline.byDate)
        setUpcoming(offline.upcoming)
        setOverdueTasks(offline.overdueTasks)
        setUnscheduledTasks(offline.unscheduledTasks)
        setOfflineFallbackUsed(true)
      } else {
        showError('Failed to load calendar')
      }
    } finally {
      setLoading(false)
    }
  }, [rangeFrom, rangeTo, localTz, searchQuery, categoryFilter, loadOfflineCalendar, showError])

  useEffect(() => {
    void loadCalendar()
  }, [loadCalendar])

  // Open ?new=1 from CommandPalette
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      openCreateModal(selectedDate)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Load people for optional attendees
  useEffect(() => {
    fetch('/api/people')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.people)) setPeopleOptions(d.people)
      })
      .catch(() => undefined)
  }, [])

  function openCreateModal(targetDate = selectedDate, presetTime?: string) {
    const startT = presetTime ?? '09:00'
    const [hh, mm] = startT.split(':').map(Number)
    const endHour = String(Math.min(23, hh + 1)).padStart(2, '0')
    const endT = `${endHour}:${String(mm).padStart(2, '0')}`
    setEditingItem(null)
    setSelectedEditScope('series')
    setForm({
      title: '',
      description: '',
      category: 'personal',
      color: CALENDAR_CATEGORY_META.personal.color,
      location: '',
      startDate: targetDate,
      endDate: targetDate,
      startTime: startT,
      endTime: endT,
      allDay: false,
      timezone: localTz,
      recurrenceFrequency: 'none',
      recurrenceInterval: 1,
      recurrenceDays: [getDayOfWeekYmd(targetDate)],
      recurrenceEndDate: '',
      recurrenceCount: '',
      reminderMinutesBefore: [15],
      attendees: [],
    })
    setEventModalOpen(true)
  }

  function populateEditForm(item: UnifiedCalendarItem, scope: 'series' | 'occurrence') {
    const rec = item.recurrence ?? { frequency: 'none', interval: 1, daysOfWeek: [], endDate: null, count: null }
    setEditingItem(item)
    setSelectedEditScope(scope)
    setForm({
      title: item.title,
      description: item.description ?? '',
      category: (item.category as CalendarCategory) || 'personal',
      color: item.color || CALENDAR_CATEGORY_META.personal.color,
      location: item.location ?? '',
      startDate: item.date,
      endDate: item.endDate ?? item.date,
      startTime: item.startTime ?? '09:00',
      endTime: item.endTime ?? item.startTime ?? '10:00',
      allDay: Boolean(item.allDay),
      timezone: item.timezone || localTz,
      recurrenceFrequency: scope === 'occurrence' ? 'none' : (rec.frequency ?? 'none'),
      recurrenceInterval: rec.interval ?? 1,
      recurrenceDays: rec.daysOfWeek?.length ? rec.daysOfWeek : [getDayOfWeekYmd(item.date)],
      recurrenceEndDate: rec.endDate ?? '',
      recurrenceCount: rec.count ? String(rec.count) : '',
      reminderMinutesBefore: item.reminderMinutesBefore ?? [15],
      attendees: item.attendees ?? [],
    })
    setEventModalOpen(true)
  }

  function handleEditClick(item: UnifiedCalendarItem) {
    if (item.isRecurring && !item.seriesMasterId) {
      setEditingItem(item)
      setEditScopePromptOpen(true)
      return
    }
    populateEditForm(item, 'series')
  }

  function handleDeleteClick(item: UnifiedCalendarItem) {
    setDeleteTarget(item)
    setDeleteScope(item.isRecurring && !item.seriesMasterId ? 'occurrence' : 'series')
  }

  function stepRange(direction: -1 | 1) {
    if (viewMode === 'day') {
      const next = addDaysYmd(cursorDate, direction)
      setCursorDate(next)
      setSelectedDate(next)
      return
    }
    if (viewMode === 'week') {
      const next = addDaysYmd(cursorDate, direction * 7)
      setCursorDate(next)
      setSelectedDate(next)
      return
    }
    if (viewMode === 'agenda') {
      const next = addDaysYmd(cursorDate, direction * 14)
      setCursorDate(next)
      setSelectedDate(next)
      return
    }
    const nextMonth = addMonthsYmd(`${cursorDate.slice(0, 7)}-01`, direction, 1)
    setCursorDate(nextMonth)
    setSelectedDate(nextMonth)
  }

  function goToday() {
    setCursorDate(todayStr)
    setSelectedDate(todayStr)
  }

  async function saveEvent(e: React.FormEvent) {
    e.preventDefault()
    if (!form.title.trim()) {
      showError('Please enter an event title')
      return
    }
    if (form.endDate < form.startDate) {
      showError('End date cannot be earlier than start date')
      return
    }
    if (!form.allDay && form.endDate === form.startDate && form.endTime < form.startTime) {
      showError('End time cannot be earlier than start time')
      return
    }

    setSavingEvent(true)
    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      color: form.color,
      location: form.location.trim(),
      startDate: form.startDate,
      endDate: form.endDate,
      startTime: form.allDay ? undefined : form.startTime,
      endTime: form.allDay ? undefined : form.endTime,
      allDay: form.allDay,
      timezone: form.timezone || localTz,
      attendees: form.attendees,
      recurrence: {
        frequency: form.recurrenceFrequency,
        interval: Math.max(1, Number(form.recurrenceInterval) || 1),
        daysOfWeek:
          form.recurrenceFrequency === 'weekly' || form.recurrenceFrequency === 'custom'
            ? form.recurrenceDays
            : [],
        endDate: form.recurrenceEndDate || null,
        count: form.recurrenceCount ? Math.max(1, parseInt(form.recurrenceCount, 10) || 1) : null,
      },
      reminderMinutesBefore: form.reminderMinutesBefore,
    }

    try {
      if (editingItem) {
        const res = await fetch(`/api/calendar/events/${editingItem.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payload,
            scope: selectedEditScope,
            ...(selectedEditScope === 'occurrence' ? { occurrenceDate: editingItem.date } : {}),
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to update event')
        success(selectedEditScope === 'occurrence' ? 'Updated this occurrence' : 'Event updated')
      } else {
        const res = await fetch('/api/calendar/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to create event')
        success('Event created')
      }
      setEventModalOpen(false)
      setEditingItem(null)
      await loadCalendar()
    } catch (err) {
      // Queue offline if browser offline / network error
      const isNetwork = err instanceof TypeError
      if (isNetwork && typeof window !== 'undefined') {
        try {
          const me = await fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).catch(() => null)
          const uid = me?.user?._id
          if (uid) {
            const db = getOfflineDB()
            const now = nowIso()
            if (editingItem) {
              const existing = await db.calendarEvents.get(editingItem.id)
              await db.calendarEvents.update(editingItem.id, {
                ...payload,
                updatedAt: now,
                syncStatus: 'pending_sync',
              })
              await enqueueOperation({
                clientUserId: uid,
                entityType: 'calendarEvent',
                entityId: editingItem.id,
                op: 'update',
                payload,
                serverRevision: existing?.serverRevision,
              })
            } else {
              const localId = generateLocalId()
              await db.calendarEvents.add({
                _id: localId,
                userId: uid,
                clientUserId: uid,
                ...payload,
                startAt: now,
                endAt: now,
                excludedDates: [],
                syncStatus: 'pending_sync',
                serverRevision: 0,
                createdAt: now,
                updatedAt: now,
              })
              await enqueueOperation({
                clientUserId: uid,
                entityType: 'calendarEvent',
                entityId: localId,
                op: 'create',
                payload,
              })
            }
            setEventModalOpen(false)
            setEditingItem(null)
            success('Saved offline — will sync when online')
            void triggerSync()
            await loadCalendar()
            return
          }
        } catch {
          // Fall through to toast
        }
      }
      showError(err instanceof Error ? err.message : 'Unable to save event')
    } finally {
      setSavingEvent(false)
    }
  }

  async function confirmDeleteEvent() {
    if (!deleteTarget) return
    setDeletingEvent(true)
    try {
      const qs = new URLSearchParams({ scope: deleteScope })
      if (deleteScope === 'occurrence') qs.set('occurrenceDate', deleteTarget.date)
      const res = await fetch(`/api/calendar/events/${deleteTarget.id}?${qs.toString()}`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete event')
      success(deleteScope === 'occurrence' ? 'Occurrence removed from series' : 'Event deleted')
      setDeleteTarget(null)
      await loadCalendar()
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete event')
    } finally {
      setDeletingEvent(false)
    }
  }

  async function toggleTaskCompleted(item: UnifiedCalendarItem) {
    const currentlyCompleted = item.status === 'completed'
    try {
      const res = await fetch(`/api/tasks/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: !currentlyCompleted }),
      })
      if (!res.ok) throw new Error()
      success(!currentlyCompleted ? 'Task marked complete' : 'Task reopened')
      await loadCalendar()
    } catch {
      showError('Failed to update task status')
    }
  }

  async function openScheduleTaskModal(targetDate = selectedDate) {
    setTaskScheduleDate(targetDate)
    setScheduleTaskModalOpen(true)
    try {
      const res = await fetch('/api/tasks?completed=false')
      if (res.ok) {
        const d = await res.json()
        const list = (d.tasks ?? []) as TaskSummary[]
        setAllIncompleteTasks(list)
        if (list.length > 0 && !taskToScheduleId) {
          setTaskToScheduleId(list[0]._id)
          if (list[0].dueTime) setTaskScheduleTime(list[0].dueTime)
          if (list[0].recurring) setTaskScheduleRecurring(list[0].recurring)
        }
      }
    } catch {
      setAllIncompleteTasks([...unscheduledTasks, ...overdueTasks])
    }
  }

  async function handleScheduleTaskSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!taskToScheduleId) {
      showError('Select a task to schedule')
      return
    }
    setSchedulingTask(true)
    try {
      const res = await fetch(`/api/tasks/${taskToScheduleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dueDate: taskScheduleDate,
          dueTime: taskScheduleTime || undefined,
          recurring: taskScheduleRecurring,
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to schedule task')
      }
      success('Task scheduled on calendar')
      setScheduleTaskModalOpen(false)
      await loadCalendar()
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to schedule task')
    } finally {
      setSchedulingTask(false)
    }
  }

  // Month grid builder
  const monthCells = useMemo(() => {
    const [y, m] = cursorDate.split('-').map(Number)
    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const startOffset = firstDow === 0 ? 6 : firstDow - 1
    const cells: Array<{ day: number | null; ymd: string | null }> = [
      ...Array.from({ length: startOffset }, () => ({ day: null, ymd: null })),
      ...Array.from({ length: daysInMonth }, (_, i) => {
        const d = i + 1
        return { day: d, ymd: `${cursorDate.slice(0, 7)}-${String(d).padStart(2, '0')}` }
      }),
    ]
    while (cells.length % 7 !== 0) cells.push({ day: null, ymd: null })
    return cells
  }, [cursorDate])

  const selectedItems = byDate[selectedDate] ?? []

  const headerRangeLabel = useMemo(() => {
    if (viewMode === 'month') return formatMonthHeader(cursorDate)
    if (viewMode === 'week' && weekDates.length === 7) {
      return `${weekDates[0].slice(5)} – ${weekDates[6].slice(5)}, ${weekDates[0].slice(0, 4)}`
    }
    if (viewMode === 'day') return formatHumanDate(cursorDate)
    return `Next 30 Days (${cursorDate})`
  }, [viewMode, cursorDate, weekDates])

  function addAttendeeRow() {
    if (!attendeeName.trim()) return
    setForm((prev) => ({
      ...prev,
      attendees: [
        ...prev.attendees,
        {
          name: attendeeName.trim(),
          ...(attendeeEmail.trim() ? { email: attendeeEmail.trim() } : {}),
        },
      ],
    }))
    setAttendeeName('')
    setAttendeeEmail('')
  }

  function addExistingPersonAttendee(personId: string) {
    const p = peopleOptions.find((x) => x._id === personId)
    if (!p) return
    if (form.attendees.some((a) => a.personId === p._id)) return
    setForm((prev) => ({
      ...prev,
      attendees: [
        ...prev.attendees,
        { name: p.name, email: p.email, personId: p._id, lifeFlowId: p.linkedLifeFlowId },
      ],
    }))
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
              Calendar
            </h1>
            {offlineFallbackUsed && (
              <span
                className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                style={{ background: 'rgba(245,158,11,0.14)', color: '#d97706' }}
              >
                Offline Cache
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Events, classes, meetings, tasks, habits &amp; reminders ({localTz})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View mode switcher */}
          <div
            className="inline-flex p-1 rounded-xl border"
            style={{ background: 'var(--surface-glass)', borderColor: 'var(--border)' }}
          >
            {(['month', 'week', 'day', 'agenda'] as CalendarViewMode[]).map((mode) => {
              const active = viewMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`calendar-view-${mode}`}
                  onClick={() => setViewMode(mode)}
                  className="px-2.5 py-1 rounded-lg text-xs font-semibold capitalize transition-all"
                  style={{
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? '#fff' : 'var(--text-secondary)',
                  }}
                >
                  {mode}
                </button>
              )
            })}
          </div>

          <GlassButton size="sm" variant="secondary" onClick={goToday} data-testid="calendar-today-btn">
            Today
          </GlassButton>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepRange(-1)}
              aria-label="Previous"
              className="p-2 rounded-xl glass hover:bg-black/[0.04] transition-colors"
              style={{ color: 'var(--text-muted)' }}
            >
              <ChevronLeft size={16} />
            </button>
            <span
              className="text-xs sm:text-sm font-semibold min-w-[135px] text-center px-1"
              style={{ color: 'var(--text-primary)' }}
            >
              {headerRangeLabel}
            </span>
            <button
              type="button"
              onClick={() => stepRange(1)}
              aria-label="Next"
              className="p-2 rounded-xl glass hover:bg-black/[0.04] transition-colors"
              style={{ color: 'var(--text-muted)' }}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <GlassButton
            size="sm"
            variant="secondary"
            icon={<CheckSquare size={14} />}
            onClick={() => void openScheduleTaskModal(selectedDate)}
          >
            Schedule Task
          </GlassButton>

          <GlassButton
            size="sm"
            variant="primary"
            icon={<Plus size={14} />}
            onClick={() => openCreateModal(selectedDate)}
            data-testid="calendar-new-event-btn"
          >
            New Event
          </GlassButton>
        </div>
      </div>

      {/* Search & Category Filters */}
      <GlassCard padding="sm" className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="w-full md:w-56 shrink-0">
          <GlassInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search events, classes, tasks..."
            leftIcon={<Search size={14} />}
            aria-label="Search calendar"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 flex-1">
          <Filter size={13} className="shrink-0 mr-1" style={{ color: 'var(--text-faint)' }} />
          {CATEGORY_FILTERS.map((f) => {
            const active = categoryFilter === f.key
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setCategoryFilter(f.key)}
                className="px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap transition-all border"
                style={{
                  background: active ? 'var(--accent)' : 'transparent',
                  borderColor: active ? 'var(--accent)' : 'var(--border)',
                  color: active ? '#fff' : 'var(--text-secondary)',
                }}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </GlassCard>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Calendar Canvas */}
        <div className="xl:col-span-8 flex flex-col gap-4">
          {viewMode === 'month' && (
            <>
              {/* Desktop / Tablet Full Month Grid */}
              <GlassCard padding="none" className="hidden sm:block overflow-hidden">
                <div className="grid grid-cols-7 border-b" style={{ borderColor: 'var(--border)' }}>
                  {WEEKDAYS_MON_FIRST.map((d) => (
                    <div
                      key={d}
                      className="py-2.5 text-center text-xs font-semibold uppercase tracking-wide"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {d}
                    </div>
                  ))}
                </div>
                <div className={`grid grid-cols-7 ${loading ? 'opacity-60' : ''}`}>
                  {monthCells.map((cell, idx) => {
                    const ds = cell.ymd
                    const dayItems = ds ? (byDate[ds] ?? []) : []
                    const isToday = ds === todayStr
                    const isSelected = ds === selectedDate
                    const hasOverdue = dayItems.some((it) => it.overdue)

                    return (
                      <div
                        key={idx}
                        onClick={() => {
                          if (!ds) return
                          setSelectedDate(ds)
                          setCursorDate(ds)
                        }}
                        className={`min-h-[96px] p-1.5 border-b border-r transition-colors ${ds ? 'cursor-pointer hover:bg-black/[0.02]' : ''}`}
                        style={{
                          borderColor: 'var(--border)',
                          background: isSelected ? 'rgba(37,99,235,0.07)' : undefined,
                        }}
                      >
                        {cell.day && ds && (
                          <>
                            <div className="flex items-center justify-between mb-1">
                              <span
                                className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold"
                                style={{
                                  background: isToday ? 'var(--accent)' : 'transparent',
                                  color: isToday ? '#fff' : 'var(--text-secondary)',
                                }}
                              >
                                {cell.day}
                              </span>
                              {hasOverdue && (
                                <span
                                  className="w-2 h-2 rounded-full"
                                  style={{ background: '#dc2626' }}
                                  title="Overdue items"
                                />
                              )}
                            </div>
                            <div className="flex flex-col gap-1">
                              {dayItems.slice(0, 3).map((item) => (
                                <div
                                  key={item.occurrenceId}
                                  className="px-1.5 py-0.5 rounded text-[11px] font-medium truncate flex items-center gap-1"
                                  style={{
                                    background: `${item.color ?? '#2563eb'}1a`,
                                    color: item.color ?? '#2563eb',
                                    textDecoration: item.status === 'completed' ? 'line-through' : undefined,
                                  }}
                                  title={`${item.startTime ? item.startTime + ' ' : ''}${item.title}`}
                                >
                                  {item.startTime && (
                                    <span className="opacity-75 shrink-0">{item.startTime}</span>
                                  )}
                                  <span className="truncate">{item.title}</span>
                                </div>
                              ))}
                              {dayItems.length > 3 && (
                                <span className="text-[10px] pl-1 font-medium" style={{ color: 'var(--text-faint)' }}>
                                  +{dayItems.length - 3} more
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              </GlassCard>

              {/* Compact Mobile Month Picker */}
              <GlassCard padding="sm" className="sm:hidden">
                <div className="grid grid-cols-7 gap-1">
                  {WEEKDAYS_MON_FIRST.map((d) => (
                    <div key={d} className="text-center text-[10px] font-bold py-1" style={{ color: 'var(--text-faint)' }}>
                      {d[0]}
                    </div>
                  ))}
                  {monthCells.map((cell, idx) => {
                    const ds = cell.ymd
                    const dayItems = ds ? (byDate[ds] ?? []) : []
                    const isToday = ds === todayStr
                    const isSelected = ds === selectedDate
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => ds && setSelectedDate(ds)}
                        className={`aspect-square rounded-lg flex flex-col items-center justify-center text-xs font-semibold relative ${!ds ? 'invisible' : ''}`}
                        style={{
                          background: isToday ? 'var(--accent)' : isSelected ? 'rgba(37,99,235,0.14)' : 'transparent',
                          color: isToday ? '#fff' : 'var(--text-secondary)',
                        }}
                      >
                        {cell.day}
                        {dayItems.length > 0 && (
                          <div className="flex gap-0.5 absolute bottom-1">
                            {dayItems.slice(0, 3).map((it) => (
                              <span
                                key={it.occurrenceId}
                                className="w-1 h-1 rounded-full"
                                style={{ background: isToday ? '#fff' : it.color ?? 'var(--accent)' }}
                              />
                            ))}
                          </div>
                        )}
                      </button>
                    )
                  })}
                </div>
              </GlassCard>
            </>
          )}

          {viewMode === 'week' && (
            <GlassCard padding="none" className="overflow-hidden">
              {/* Week Header */}
              <div className="grid grid-cols-8 border-b" style={{ borderColor: 'var(--border)' }}>
                <div className="py-2.5 px-2 text-[11px] font-semibold uppercase" style={{ color: 'var(--text-faint)' }}>
                  Time
                </div>
                {weekDates.map((d) => {
                  const active = d === selectedDate
                  const isToday = d === todayStr
                  const label = new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, {
                    timeZone: 'UTC',
                    weekday: 'short',
                    day: 'numeric',
                  })
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className="py-2 px-1 text-center text-xs font-semibold border-l transition-colors"
                      style={{
                        borderColor: 'var(--border)',
                        background: active ? 'rgba(37,99,235,0.08)' : undefined,
                        color: isToday ? 'var(--accent)' : 'var(--text-primary)',
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>

              {/* All-day row */}
              <div className="grid grid-cols-8 border-b" style={{ borderColor: 'var(--border)', background: 'rgba(0,0,0,0.015)' }}>
                <div className="p-2 text-[10px] font-semibold uppercase" style={{ color: 'var(--text-faint)' }}>
                  All Day
                </div>
                {weekDates.map((d) => {
                  const allDayItems = (byDate[d] ?? []).filter((it) => it.allDay || !it.startTime)
                  return (
                    <div key={d} className="p-1 border-l flex flex-col gap-1 min-h-[42px]" style={{ borderColor: 'var(--border)' }}>
                      {allDayItems.map((it) => (
                        <div
                          key={it.occurrenceId}
                          onClick={() => setSelectedDate(d)}
                          className="px-1.5 py-0.5 rounded text-[10px] font-medium truncate cursor-pointer"
                          style={{ background: `${it.color ?? '#2563eb'}1c`, color: it.color ?? '#2563eb' }}
                        >
                          {it.title}
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>

              {/* Hourly slots */}
              <div className="max-h-[540px] overflow-y-auto">
                {HOURS.map((hr) => {
                  const hrPrefix = `${String(hr).padStart(2, '0')}:`
                  return (
                    <div key={hr} className="grid grid-cols-8 border-b min-h-[52px]" style={{ borderColor: 'var(--border)' }}>
                      <div className="p-1.5 text-[11px] font-medium" style={{ color: 'var(--text-faint)' }}>
                        {hrPrefix}00
                      </div>
                      {weekDates.map((d) => {
                        const slotItems = (byDate[d] ?? []).filter(
                          (it) => !it.allDay && it.startTime && it.startTime.startsWith(hrPrefix),
                        )
                        return (
                          <div
                            key={d}
                            onClick={() => openCreateModal(d, `${hrPrefix}00`)}
                            className="p-1 border-l cursor-pointer hover:bg-black/[0.02] flex flex-col gap-1"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            {slotItems.map((it) => (
                              <div
                                key={it.occurrenceId}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedDate(d)
                                }}
                                className="px-1.5 py-1 rounded-lg text-[11px] font-medium"
                                style={{
                                  background: `${it.color ?? '#2563eb'}20`,
                                  borderLeft: `3px solid ${it.color ?? '#2563eb'}`,
                                  color: 'var(--text-primary)',
                                }}
                              >
                                <div className="truncate font-semibold">{it.title}</div>
                                <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                                  {it.startTime}{it.endTime ? `–${it.endTime}` : ''}{it.location ? ` · ${it.location}` : ''}
                                </div>
                              </div>
                            ))}
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </GlassCard>
          )}

          {viewMode === 'day' && (
            <GlassCard padding="none" className="overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
                <div>
                  <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {formatHumanDate(cursorDate)}
                  </h2>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {(byDate[cursorDate] ?? []).length} scheduled item(s)
                  </p>
                </div>
                <GlassButton size="xs" variant="secondary" icon={<Plus size={12} />} onClick={() => openCreateModal(cursorDate)}>
                  Add to Day
                </GlassButton>
              </div>

              {/* All-day banner */}
              {(byDate[cursorDate] ?? []).some((it) => it.allDay || !it.startTime) && (
                <div className="p-3 border-b flex flex-wrap gap-2" style={{ borderColor: 'var(--border)', background: 'rgba(0,0,0,0.015)' }}>
                  <span className="text-[11px] font-semibold uppercase tracking-wide self-center mr-1" style={{ color: 'var(--text-faint)' }}>
                    All-day
                  </span>
                  {(byDate[cursorDate] ?? [])
                    .filter((it) => it.allDay || !it.startTime)
                    .map((it) => (
                      <span
                        key={it.occurrenceId}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium"
                        style={{ background: `${it.color ?? '#2563eb'}1c`, color: it.color ?? '#2563eb' }}
                      >
                        {it.title}
                      </span>
                    ))}
                </div>
              )}

              {/* Hourly Day Timeline */}
              <div className="max-h-[560px] overflow-y-auto divide-y" style={{ borderColor: 'var(--border)' }}>
                {HOURS.map((hr) => {
                  const hrPrefix = `${String(hr).padStart(2, '0')}:`
                  const slotItems = (byDate[cursorDate] ?? []).filter(
                    (it) => !it.allDay && it.startTime && it.startTime.startsWith(hrPrefix),
                  )
                  return (
                    <div
                      key={hr}
                      onClick={() => openCreateModal(cursorDate, `${hrPrefix}00`)}
                      className="flex gap-3 px-4 py-2.5 min-h-[54px] cursor-pointer hover:bg-black/[0.02]"
                    >
                      <span className="w-12 text-xs font-medium shrink-0 pt-0.5" style={{ color: 'var(--text-faint)' }}>
                        {hrPrefix}00
                      </span>
                      <div className="flex-1 flex flex-col gap-1.5">
                        {slotItems.map((it) => (
                          <div
                            key={it.occurrenceId}
                            onClick={(e) => {
                              e.stopPropagation()
                              if (it.type === 'calendar_event') handleEditClick(it)
                            }}
                            className="px-3 py-2 rounded-xl flex items-center justify-between gap-2"
                            style={{
                              background: `${it.color ?? '#2563eb'}18`,
                              borderLeft: `3px solid ${it.color ?? '#2563eb'}`,
                            }}
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                {it.title}
                              </p>
                              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                {it.startTime}{it.endTime ? ` – ${it.endTime}` : ''}{it.location ? ` · ${it.location}` : ''}
                              </p>
                            </div>
                            <span
                              className="text-[10px] px-2 py-0.5 rounded-full capitalize font-semibold shrink-0"
                              style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--text-secondary)' }}
                            >
                              {it.category ?? it.type}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </GlassCard>
          )}

          {viewMode === 'agenda' && (
            <GlassCard padding="md">
              <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--text-primary)' }}>
                Schedule Agenda ({rangeFrom} → {rangeTo})
              </h2>
              {events.length === 0 ? (
                <p className="text-sm py-8 text-center" style={{ color: 'var(--text-muted)' }}>
                  No matching events or schedules in this range.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {events.map((it) => (
                    <div
                      key={it.occurrenceId}
                      onClick={() => setSelectedDate(it.date)}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-colors hover:bg-black/[0.02]"
                      style={{ background: `${it.color ?? '#2563eb'}10` }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ background: it.color ?? '#2563eb' }}
                      />
                      <div className="w-24 text-xs font-semibold shrink-0" style={{ color: 'var(--text-secondary)' }}>
                        {it.date}
                        {it.startTime ? ` ${it.startTime}` : ''}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                          {it.title}
                        </p>
                        {it.location && (
                          <p className="text-xs flex items-center gap-1 truncate" style={{ color: 'var(--text-muted)' }}>
                            <MapPin size={11} /> {it.location}
                          </p>
                        )}
                      </div>
                      {it.isRecurring && <Repeat size={13} style={{ color: 'var(--text-faint)' }} />}
                      {it.type === 'calendar_event' && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleEditClick(it)
                            }}
                            aria-label="Edit event"
                            className="p-1 rounded-lg hover:bg-black/[0.06]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            <Edit3 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteClick(it)
                            }}
                            aria-label="Delete event"
                            className="p-1 rounded-lg hover:bg-black/[0.06]"
                            style={{ color: '#dc2626' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          )}
        </div>

        {/* Right Column: Selected Day Inspector + Overdue + Upcoming */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          {/* Selected Day Card */}
          <GlassCard padding="md" data-testid="calendar-day-inspector">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--accent)' }}>
                  Selected Day
                </p>
                <h2 className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                  {formatHumanDate(selectedDate)}
                </h2>
              </div>
              <GlassButton size="xs" variant="secondary" icon={<Plus size={12} />} onClick={() => openCreateModal(selectedDate)}>
                Add
              </GlassButton>
            </div>

            {selectedItems.length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  No events or tasks scheduled on {selectedDate}.
                </p>
                <div className="flex justify-center gap-2 mt-3">
                  <GlassButton size="xs" variant="secondary" onClick={() => openCreateModal(selectedDate)}>
                    + Add Event
                  </GlassButton>
                  <GlassButton size="xs" variant="ghost" onClick={() => void openScheduleTaskModal(selectedDate)}>
                    Schedule Task
                  </GlassButton>
                </div>
              </div>
            ) : (
              <AnimatePresence initial={false}>
                <div className="flex flex-col gap-2">
                  {selectedItems.map((item) => {
                    const deliveryLabel = reminderBadgeText(item.lastReminderStatus)
                    const iconKey = item.type === 'calendar_event' ? item.category : item.type
                    return (
                      <motion.div
                        key={item.occurrenceId}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="p-3 rounded-xl border"
                        style={{
                          background: `${item.color ?? '#2563eb'}10`,
                          borderColor: `${item.color ?? '#2563eb'}28`,
                        }}
                      >
                        <div className="flex items-start gap-2.5">
                          {item.type === 'task' ? (
                            <button
                              type="button"
                              onClick={() => void toggleTaskCompleted(item)}
                              aria-label="Toggle task completion"
                              className="w-5 h-5 rounded-md border flex items-center justify-center shrink-0 mt-0.5"
                              style={{
                                borderColor: item.color ?? '#3b82f6',
                                background: item.status === 'completed' ? item.color : 'transparent',
                                color: '#fff',
                              }}
                            >
                              {item.status === 'completed' && <Check size={12} />}
                            </button>
                          ) : (
                            <span className="mt-0.5 shrink-0" style={{ color: item.color ?? '#2563eb' }}>
                              {TYPE_ICONS[iconKey] ?? <CalendarIcon size={13} />}
                            </span>
                          )}

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p
                                className="text-sm font-semibold truncate"
                                style={{
                                  color: 'var(--text-primary)',
                                  textDecoration: item.status === 'completed' ? 'line-through' : undefined,
                                }}
                              >
                                {item.title}
                              </p>
                              {item.isRecurring && (
                                <Repeat size={12} style={{ color: 'var(--text-faint)' }} aria-label="Recurring" />
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                              <span>
                                {item.allDay
                                  ? 'All day'
                                  : item.startTime
                                    ? `${item.startTime}${item.endTime ? ` – ${item.endTime}` : ''}`
                                    : item.category}
                              </span>
                              {item.location && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin size={11} /> {item.location}
                                </span>
                              )}
                              {item.metadata?.amountMinor != null && (
                                <span>{formatPaise(Number(item.metadata.amountMinor))}</span>
                              )}
                            </div>

                            {item.description && (
                              <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                                {item.description}
                              </p>
                            )}

                            {item.attendees && item.attendees.length > 0 && (
                              <p className="text-[11px] mt-1 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                <Users size={11} /> {item.attendees.map((a) => a.name).join(', ')}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-1.5 mt-2">
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded-full capitalize font-medium"
                                style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--text-secondary)' }}
                              >
                                {(item.category || item.type).replace('_', ' ')}
                              </span>
                              {item.overdue && (
                                <span
                                  className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
                                  style={{ background: 'rgba(220,38,38,0.14)', color: '#dc2626' }}
                                >
                                  Overdue
                                </span>
                              )}
                              {item.reminderMinutesBefore && item.reminderMinutesBefore.length > 0 && (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                                  style={{ background: 'rgba(14,165,233,0.14)', color: '#0284c7' }}
                                >
                                  <Bell size={10} /> {item.reminderMinutesBefore.map((m) => (m === 0 ? '0m' : `${m}m`)).join(', ')} before
                                </span>
                              )}
                              {deliveryLabel && (
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                                  style={{ background: 'rgba(16,185,129,0.14)', color: '#059669' }}
                                >
                                  <BellRing size={10} /> {deliveryLabel}
                                </span>
                              )}
                            </div>
                          </div>

                          {item.type === 'calendar_event' && (
                            <div className="flex flex-col gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleEditClick(item)}
                                aria-label="Edit event"
                                className="p-1.5 rounded-lg hover:bg-black/[0.06]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <Edit3 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteClick(item)}
                                aria-label="Delete event"
                                className="p-1.5 rounded-lg hover:bg-black/[0.06]"
                                style={{ color: '#dc2626' }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )
                  })}
                </div>
              </AnimatePresence>
            )}
          </GlassCard>

          {/* Overdue Deadlines */}
          {overdueTasks.length > 0 && (
            <GlassCard padding="md">
              <div className="flex items-center gap-2 mb-2.5">
                <AlertTriangle size={15} style={{ color: '#dc2626' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Overdue Deadlines ({overdueTasks.length})
                </h3>
              </div>
              <div className="flex flex-col gap-2">
                {overdueTasks.slice(0, 6).map((t) => (
                  <div
                    key={t._id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl"
                    style={{ background: 'rgba(220,38,38,0.08)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {t.title}
                      </p>
                      <p className="text-[11px]" style={{ color: '#dc2626' }}>
                        Due {t.dueDate}{t.dueTime ? ` at ${t.dueTime}` : ''}
                      </p>
                    </div>
                    <GlassButton
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setTaskToScheduleId(t._id)
                        setTaskScheduleDate(todayStr)
                        setTaskScheduleTime(t.dueTime ?? '09:00')
                        setTaskScheduleRecurring(t.recurring ?? 'none')
                        void openScheduleTaskModal(todayStr)
                      }}
                    >
                      Reschedule
                    </GlassButton>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}

          {/* Upcoming Schedule */}
          <GlassCard padding="md">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Upcoming (14 Days)
                </h3>
              </div>
              <span className="text-xs" style={{ color: 'var(--text-faint)' }}>
                {upcoming.length} items
              </span>
            </div>
            {upcoming.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>
                No upcoming deadlines or events in the next 14 days.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {upcoming.slice(0, 8).map((item) => (
                  <button
                    key={item.occurrenceId}
                    type="button"
                    onClick={() => {
                      setSelectedDate(item.date)
                      setCursorDate(item.date)
                    }}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left hover:bg-black/[0.03] transition-colors"
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: item.color ?? '#2563eb' }} />
                    <span className="text-xs font-medium flex-1 truncate" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </span>
                    <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                      {item.date.slice(5)}{item.startTime ? ` ${item.startTime}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Color-Coded Legend */}
      <div className="flex flex-wrap gap-3 pr-36 md:pr-44 pb-16 sm:pb-2">
        {Object.entries(CALENDAR_CATEGORY_META).map(([key, meta]) => (
          <div key={key} className="flex items-center gap-1.5">
            <div className="w-2.5 h-2.5 rounded-full" style={{ background: meta.color }} />
            <span className="text-xs" style={{ color: 'var(--text-faint)' }}>{meta.label}</span>
          </div>
        ))}
        {(['task', 'habit', 'money', 'subscription', 'goal', 'project'] as const).map((k) => (
          <div key={k} className="flex items-center gap-1.5">
            <div className="w-2.5 h-2.5 rounded-full" style={{ background: SOURCE_COLORS[k] }} />
            <span className="text-xs capitalize" style={{ color: 'var(--text-faint)' }}>{k}</span>
          </div>
        ))}
      </div>

      {/* Create / Edit Event Modal */}
      <Modal
        isOpen={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title={
          editingItem
            ? selectedEditScope === 'occurrence'
              ? `Edit Occurrence (${editingItem.date})`
              : 'Edit Event'
            : 'New Calendar Event'
        }
        size="lg"
      >
        <form onSubmit={saveEvent} className="flex flex-col gap-4">
          <GlassInput
            label="Title"
            value={form.title}
            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
            placeholder="e.g. Algorithms Lecture, Product Sync, Dentist..."
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassSelect
              label="Category / Schedule Type"
              value={form.category}
              options={Object.entries(CALENDAR_CATEGORY_META).map(([k, m]) => ({
                value: k,
                label: m.label,
              }))}
              onChange={(val) => {
                const cat = val as CalendarCategory
                setForm((p) => ({
                  ...p,
                  category: cat,
                  color: CALENDAR_CATEGORY_META[cat]?.color ?? p.color,
                }))
              }}
            />

            <GlassInput
              label="Location"
              value={form.location}
              onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
              placeholder="Room 302, Zoom link, Clinic..."
              leftIcon={<MapPin size={14} />}
            />
          </div>

          <div className="flex items-center justify-between px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border)' }}>
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>All-Day Event</p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Timezone: {form.timezone}</p>
            </div>
            <input
              type="checkbox"
              checked={form.allDay}
              onChange={(e) => setForm((p) => ({ ...p, allDay: e.target.checked }))}
              className="w-4 h-4 accent-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Start Date"
              type="date"
              value={form.startDate}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  startDate: e.target.value,
                  endDate: p.endDate < e.target.value ? e.target.value : p.endDate,
                }))
              }
              required
            />
            <GlassInput
              label="End Date"
              type="date"
              value={form.endDate}
              onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
              required
            />
          </div>

          {!form.allDay && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GlassInput
                label="Start Time"
                type="time"
                value={form.startTime}
                onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                required
              />
              <GlassInput
                label="End Time"
                type="time"
                value={form.endTime}
                onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                required
              />
            </div>
          )}

          {/* Recurrence Section */}
          {selectedEditScope !== 'occurrence' && (
            <div className="p-3 rounded-xl border flex flex-col gap-3" style={{ borderColor: 'var(--border)' }}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <GlassSelect
                  label="Recurrence"
                  value={form.recurrenceFrequency}
                  options={[
                    { value: 'none', label: 'Does not repeat' },
                    { value: 'daily', label: 'Daily' },
                    { value: 'weekly', label: 'Weekly' },
                    { value: 'monthly', label: 'Monthly' },
                    { value: 'custom', label: 'Custom interval / weekdays' },
                  ]}
                  onChange={(val) =>
                    setForm((p) => ({ ...p, recurrenceFrequency: val as RecurrenceFrequency }))
                  }
                />

                {form.recurrenceFrequency !== 'none' && (
                  <GlassInput
                    label="Repeat Every (Interval)"
                    type="number"
                    min={1}
                    max={365}
                    value={String(form.recurrenceInterval)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        recurrenceInterval: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                      }))
                    }
                  />
                )}
              </div>

              {(form.recurrenceFrequency === 'weekly' || form.recurrenceFrequency === 'custom') && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
                    Repeat On Weekdays
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAY_SUN_FIRST.map((wd) => {
                      const active = form.recurrenceDays.includes(wd.idx)
                      return (
                        <button
                          key={wd.idx}
                          type="button"
                          title={wd.title}
                          onClick={() =>
                            setForm((p) => {
                              const next = active
                                ? p.recurrenceDays.filter((x) => x !== wd.idx)
                                : [...p.recurrenceDays, wd.idx]
                              return { ...p, recurrenceDays: next }
                            })
                          }
                          className="w-8 h-8 rounded-full text-xs font-semibold border transition-colors"
                          style={{
                            background: active ? 'var(--accent)' : 'transparent',
                            borderColor: active ? 'var(--accent)' : 'var(--border)',
                            color: active ? '#fff' : 'var(--text-secondary)',
                          }}
                        >
                          {wd.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {form.recurrenceFrequency !== 'none' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <GlassInput
                    label="End Date (Optional)"
                    type="date"
                    value={form.recurrenceEndDate}
                    onChange={(e) => setForm((p) => ({ ...p, recurrenceEndDate: e.target.value }))}
                  />
                  <GlassInput
                    label="Max Occurrences (Optional)"
                    type="number"
                    min={1}
                    max={365}
                    placeholder="e.g. 16"
                    value={form.recurrenceCount}
                    onChange={(e) => setForm((p) => ({ ...p, recurrenceCount: e.target.value }))}
                  />
                </div>
              )}
            </div>
          )}

          {/* Reminders */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
              Reminders Before Event
            </p>
            <div className="flex flex-wrap gap-1.5">
              {REMINDER_PRESETS.map((preset) => {
                const active = form.reminderMinutesBefore.includes(preset.minutes)
                return (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() =>
                      setForm((p) => ({
                        ...p,
                        reminderMinutesBefore: active
                          ? p.reminderMinutesBefore.filter((m) => m !== preset.minutes)
                          : [...p.reminderMinutesBefore, preset.minutes].slice(0, 5),
                      }))
                    }
                    className="px-2.5 py-1 rounded-full text-xs font-medium border transition-all"
                    style={{
                      background: active ? 'rgba(14,165,233,0.16)' : 'transparent',
                      borderColor: active ? '#0284c7' : 'var(--border)',
                      color: active ? '#0284c7' : 'var(--text-secondary)',
                    }}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Optional Attendees */}
          <div className="p-3 rounded-xl border flex flex-col gap-2" style={{ borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Attendees (Optional)
              </p>
              {peopleOptions.length > 0 && (
                <select
                  aria-label="Add contact as attendee"
                  className="text-xs rounded-lg px-2 py-1 border bg-transparent"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) addExistingPersonAttendee(e.target.value)
                  }}
                >
                  <option value="">+ Pick from People</option>
                  {peopleOptions.map((p) => (
                    <option key={p._id} value={p._id}>{p.name}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="text"
                value={attendeeName}
                onChange={(e) => setAttendeeName(e.target.value)}
                placeholder="Name"
                className="glass-input flex-1 rounded-xl text-xs px-3 py-2"
              />
              <input
                type="email"
                value={attendeeEmail}
                onChange={(e) => setAttendeeEmail(e.target.value)}
                placeholder="Email (optional)"
                className="glass-input flex-1 rounded-xl text-xs px-3 py-2"
              />
              <GlassButton type="button" size="xs" variant="secondary" icon={<UserPlus size={12} />} onClick={addAttendeeRow}>
                Add
              </GlassButton>
            </div>
            {form.attendees.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1">
                {form.attendees.map((a, idx) => (
                  <span
                    key={`${a.name}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs"
                    style={{ background: 'rgba(37,99,235,0.1)', color: 'var(--accent)' }}
                  >
                    {a.name}
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({ ...p, attendees: p.attendees.filter((_, i) => i !== idx) }))
                      }
                      aria-label={`Remove ${a.name}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <GlassTextarea
            label="Notes / Description"
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            placeholder="Agenda, syllabus chapter, preparation notes..."
          />

          <div className="action-row pt-2">
            <GlassButton type="button" variant="ghost" onClick={() => setEventModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" loading={savingEvent}>
              {editingItem ? 'Save Changes' : 'Create Event'}
            </GlassButton>
          </div>
        </form>
      </Modal>

      {/* Recurring Edit Scope Choice Modal */}
      <Modal
        isOpen={editScopePromptOpen}
        onClose={() => setEditScopePromptOpen(false)}
        title="Edit Recurring Event"
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            &ldquo;{editingItem?.title}&rdquo; is part of a recurring schedule. How would you like to apply your changes?
          </p>
          <GlassButton
            variant="secondary"
            fullWidth
            onClick={() => {
              setEditScopePromptOpen(false)
              if (editingItem) populateEditForm(editingItem, 'occurrence')
            }}
          >
            Only This Occurrence ({editingItem?.date})
          </GlassButton>
          <GlassButton
            variant="primary"
            fullWidth
            onClick={() => {
              setEditScopePromptOpen(false)
              if (editingItem) populateEditForm(editingItem, 'series')
            }}
          >
            Entire Recurring Series
          </GlassButton>
        </div>
      </Modal>

      {/* Delete Confirmation (with Occurrence vs Series toggle when recurring) */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Calendar Event"
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Remove &ldquo;{deleteTarget?.title}&rdquo;?
          </p>
          {deleteTarget?.isRecurring && !deleteTarget.seriesMasterId && (
            <div className="flex flex-col gap-2 p-3 rounded-xl border" style={{ borderColor: 'var(--border)' }}>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                <input
                  type="radio"
                  name="deleteScope"
                  checked={deleteScope === 'occurrence'}
                  onChange={() => setDeleteScope('occurrence')}
                />
                Only this occurrence ({deleteTarget.date})
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: 'var(--text-primary)' }}>
                <input
                  type="radio"
                  name="deleteScope"
                  checked={deleteScope === 'series'}
                  onChange={() => setDeleteScope('series')}
                />
                Entire recurring series
              </label>
            </div>
          )}
          <div className="action-row pt-1">
            <GlassButton variant="ghost" onClick={() => setDeleteTarget(null)}>Cancel</GlassButton>
            <GlassButton variant="danger" loading={deletingEvent} onClick={() => void confirmDeleteEvent()}>
              Delete
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Schedule Existing LifeFlow Task Modal */}
      <Modal
        isOpen={scheduleTaskModalOpen}
        onClose={() => setScheduleTaskModalOpen(false)}
        title="Schedule Existing Task"
        size="md"
      >
        <form onSubmit={handleScheduleTaskSubmit} className="flex flex-col gap-4">
          {allIncompleteTasks.length === 0 ? (
            <p className="text-sm py-4 text-center" style={{ color: 'var(--text-muted)' }}>
              All your tasks are already completed! Create tasks in the Tasks tab first.
            </p>
          ) : (
            <>
              <GlassSelect
                label="Choose Task (Saved via Tasks Backend)"
                value={taskToScheduleId}
                options={allIncompleteTasks.map((t) => ({
                  value: t._id,
                  label: `${t.title} ${t.dueDate ? `(currently ${t.dueDate})` : '(unscheduled)'}`,
                }))}
                onChange={(val) => setTaskToScheduleId(val)}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <GlassInput
                  label="Due Date"
                  type="date"
                  value={taskScheduleDate}
                  onChange={(e) => setTaskScheduleDate(e.target.value)}
                  required
                />
                <GlassInput
                  label="Due Time (30m reminder)"
                  type="time"
                  value={taskScheduleTime}
                  onChange={(e) => setTaskScheduleTime(e.target.value)}
                />
              </div>

              <GlassSelect
                label="Task Recurrence"
                value={taskScheduleRecurring}
                options={[
                  { value: 'none', label: 'One-time' },
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'monthly', label: 'Monthly' },
                ]}
                onChange={(val) =>
                  setTaskScheduleRecurring(val as 'none' | 'daily' | 'weekly' | 'monthly')
                }
              />
            </>
          )}

          <div className="action-row pt-1">
            <GlassButton type="button" variant="ghost" onClick={() => setScheduleTaskModalOpen(false)}>
              Cancel
            </GlassButton>
            {allIncompleteTasks.length > 0 && (
              <GlassButton type="submit" variant="primary" loading={schedulingTask}>
                Save Schedule
              </GlassButton>
            )}
          </div>
        </form>
      </Modal>

    </div>
  )
}
