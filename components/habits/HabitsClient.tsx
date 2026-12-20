'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { getCachedEntry, setCachedEntry } from '@/lib/cache/clientDataCache'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus,
  Flame,
  Edit3,
  Trash2,
  Check,
  Target,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Bell,
  Clock,
  ArrowUp,
  ArrowDown,
  SkipForward,
  StickyNote,
  BarChart3,
  Sun,
  Moon,
  Sparkles,
  WifiOff,
  AlertCircle,
  Trophy,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassTextarea, GlassSelect } from '@/components/ui/GlassInput'
import { Modal, ConfirmDialog } from '@/components/ui/Modal'
import { EmptyState, SkeletonCard } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn, HABIT_ICONS } from '@/lib/utils'
import { useDraft } from '@/hooks/useDraft'
import { SaveDraftStatus } from '@/components/drafts/SaveDraftStatus'
import { UnsavedChangesDialog } from '@/components/drafts/UnsavedChangesDialog'
import {
  HABIT_CATEGORY_META,
  WEEKDAY_LABELS,
  addDaysYmd,
  calculateHabitStats,
  calculateWeeklyReport,
  computeRoutineProgress,
  formatYmdInTimezone,
  isRoutineScheduledOnDate,
  type HabitCategory,
  type HabitLike,
  type HabitLogLike,
  type HabitScheduleType,
  type HabitStats,
  type RoutineActivityItem,
  type RoutineLike,
  type RoutineLogLike,
  type RoutineTimeOfDay,
} from '@/lib/habits/engine'
import { getOfflineDB } from '@/lib/db/offline'
import { enqueueOperation } from '@/lib/sync/outbox'
import { generateLocalId, generateMutationId, nowIso } from '@/lib/sync/ids'
import { triggerSync } from '@/lib/sync/engine'
import type { Habit, HabitLog, Routine, RoutineLog } from '@/types'

type ActiveTab = 'today' | 'routines' | 'reports'

interface HabitFormData {
  name: string
  icon: string
  description: string
  category: HabitCategory
  frequency: 'daily' | 'weekly'
  scheduleType: HabitScheduleType
  scheduledDays: number[]
  intervalDays: number
  target: number
  startDate: string
  preferredTime: string
  reminderEnabled: boolean
  reminderTime: string
}

interface RoutineFormData {
  name: string
  type: RoutineTimeOfDay
  icon: string
  description: string
  preferredTime: string
  reminderEnabled: boolean
  reminderTime: string
  scheduledDays: number[]
  activities: RoutineActivityItem[]
}

function getClientToday(tz = 'Asia/Kolkata'): string {
  try {
    return formatYmdInTimezone(new Date(), tz)
  } catch {
    return formatYmdInTimezone(new Date(), 'Asia/Kolkata')
  }
}

const ROUTINE_ICONS: Record<RoutineTimeOfDay, string> = {
  morning: '🌅',
  evening: '🌙',
  custom: '✨',
}

export function HabitsClient() {
  const searchParams = useSearchParams()
  const draftIdParam = searchParams.get('draftId') ?? undefined
  const openNew = searchParams.get('new') === '1'

  const [userId, setUserId] = useState<string>('')
  const [timezone, setTimezone] = useState<string>('Asia/Kolkata')
  const [today, setToday] = useState<string>(() => getClientToday('Asia/Kolkata'))
  const [activeTab, setActiveTab] = useState<ActiveTab>('today')
  const [offlineMode, setOfflineMode] = useState(false)

  const userIdRef = useRef<string>('')
  const timezoneRef = useRef<string>('Asia/Kolkata')
  const routinesLoadedRef = useRef(false)
  const reportLogsLoadedRef = useRef(false)

  const [habits, setHabits] = useState<Habit[]>([])
  const [logs, setLogs] = useState<HabitLog[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [routineLogs, setRoutineLogs] = useState<RoutineLog[]>([])
  const [loading, setLoading] = useState(true)

  // Filters
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<'active' | 'paused' | 'all'>('active')
  const [searchQuery, setSearchQuery] = useState('')

  // Habit modal
  const defaultHabitForm = useMemo<HabitFormData>(
    () => ({
      name: '',
      icon: '⭐',
      description: '',
      category: 'other',
      frequency: 'daily',
      scheduleType: 'daily',
      scheduledDays: [1, 2, 3, 4, 5],
      intervalDays: 2,
      target: 1,
      startDate: today,
      preferredTime: '',
      reminderEnabled: false,
      reminderTime: '09:00',
    }),
    [today],
  )
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState<string | null>(null)
  const [form, setForm] = useState<HabitFormData>(defaultHabitForm)
  const [showUnsaved, setShowUnsaved] = useState(false)
  const formRef = useRef<HabitFormData>(form)
  useEffect(() => {
    formRef.current = form
  }, [form])

  // Note modal for habit completion
  const [noteTarget, setNoteTarget] = useState<Habit | null>(null)
  const [noteDraft, setNoteDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)

  // Routine modal & state
  const [routineModalOpen, setRoutineModalOpen] = useState(false)
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null)
  const [routineDeleteTarget, setRoutineDeleteTarget] = useState<Routine | null>(null)
  const [savingRoutine, setSavingRoutine] = useState(false)
  const [togglingActivity, setTogglingActivity] = useState<string | null>(null)
  const [routineHistoryTarget, setRoutineHistoryTarget] = useState<Routine | null>(null)
  const [newActivityTitle, setNewActivityTitle] = useState('')
  const [newActivityDuration, setNewActivityDuration] = useState('10')
  const [routineForm, setRoutineForm] = useState<RoutineFormData>({
    name: '',
    type: 'morning',
    icon: '🌅',
    description: '',
    preferredTime: '07:30',
    reminderEnabled: false,
    reminderTime: '07:30',
    scheduledDays: [],
    activities: [],
  })

  // Calendar month for heatmap
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date()
    return { year: d.getFullYear(), month: d.getMonth() }
  })

  const { success, error: toastError } = useToast()

  const draft = useDraft({
    type: 'habit',
    initialDraftId: draftIdParam,
    getTitle: () => formRef.current.name || 'Habit Draft',
    getData: () => ({ ...formRef.current }),
    hasMeaningfulData: () => Boolean(formRef.current.name.trim()),
  })

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    if (!openNew) return
    if (draftIdParam) {
      fetch(`/api/drafts/${draftIdParam}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.draft?.data) {
            const data = d.draft.data as Partial<HabitFormData>
            setForm({ ...defaultHabitForm, ...data })
          }
          setEditingHabit(null)
          setIsModalOpen(true)
        })
        .catch(() => {
          setEditingHabit(null)
          setForm(defaultHabitForm)
          setIsModalOpen(true)
        })
    } else {
      setEditingHabit(null)
      setForm(defaultHabitForm)
      setIsModalOpen(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNew])

  const loadFromOfflineDexie = useCallback(async (uid: string) => {
    if (typeof window === 'undefined' || !uid) return false
    try {
      const db = getOfflineDB()
      const [hRows, lRows, rRows, rlRows] = await Promise.all([
        db.habits.where('clientUserId').equals(uid).toArray(),
        db.habitLogs.where('clientUserId').equals(uid).toArray(),
        db.routines.where('clientUserId').equals(uid).toArray(),
        db.routineLogs.where('clientUserId').equals(uid).toArray(),
      ])
      setHabits(hRows.filter((h) => !h.deleted) as Habit[])
      setLogs(lRows.filter((l) => !l.deleted) as HabitLog[])
      setRoutines(rRows.filter((r) => !r.deleted) as Routine[])
      setRoutineLogs(rlRows.filter((l) => !l.deleted) as RoutineLog[])
      return true
    } catch {
      return false
    }
  }, [])

  const cacheToOfflineDexie = useCallback(
    async (uid: string, hList: Habit[], lList: HabitLog[], rList: Routine[], rlList: RoutineLog[]) => {
      if (typeof window === 'undefined' || !uid) return
      try {
        const db = getOfflineDB()
        await db.transaction('rw', [db.habits, db.habitLogs, db.routines, db.routineLogs], async () => {
          for (const h of hList) {
            const existing = await db.habits.get(h._id)
            if (existing?.syncStatus === 'pending_sync') continue
            await db.habits.put({
              ...h,
              clientUserId: uid,
              syncStatus: 'synced',
              serverRevision: existing?.serverRevision ?? 0,
            })
          }
          for (const l of lList) {
            const existing = await db.habitLogs.get(l._id)
            if (existing?.syncStatus === 'pending_sync') continue
            await db.habitLogs.put({
              ...l,
              clientUserId: uid,
              syncStatus: 'synced',
              serverRevision: existing?.serverRevision ?? 0,
            })
          }
          for (const r of rList) {
            const existing = await db.routines.get(r._id)
            if (existing?.syncStatus === 'pending_sync') continue
            await db.routines.put({
              ...r,
              clientUserId: uid,
              syncStatus: 'synced',
              serverRevision: existing?.serverRevision ?? 0,
            })
          }
          for (const rl of rlList) {
            const existing = await db.routineLogs.get(rl._id)
            if (existing?.syncStatus === 'pending_sync') continue
            await db.routineLogs.put({
              ...rl,
              clientUserId: uid,
              syncStatus: 'synced',
              serverRevision: existing?.serverRevision ?? 0,
            })
          }
        })
      } catch {
        // IndexedDB quota or private browsing
      }
    },
    [],
  )

  const fetchRoutinesData = useCallback(async (resolvedTz: string, resolvedUid: string, signal?: AbortSignal) => {
    try {
      const [rr, rlr] = await Promise.all([
        fetch('/api/routines', { signal }),
        fetch(`/api/routines/log?range=30&tz=${encodeURIComponent(resolvedTz)}`, { signal }),
      ])
      if (signal?.aborted || !rr.ok || !rlr.ok) return null
      const [rd, rld] = await Promise.all([rr.json(), rlr.json()])
      if (signal?.aborted) return null
      const rList: Routine[] = rd.routines ?? []
      const rlList: RoutineLog[] = rld.logs ?? []
      routinesLoadedRef.current = true
      setRoutines(rList)
      setRoutineLogs(rlList)
      if (resolvedUid) {
        setCachedEntry(resolvedUid, 'habits:routines', { routines: rList, routineLogs: rlList })
      }
      return { routines: rList, routineLogs: rlList }
    } catch {
      return null
    }
  }, [])

  const fetchReportLogs = useCallback(async (resolvedTz: string, resolvedUid: string, signal?: AbortSignal) => {
    if (reportLogsLoadedRef.current) return
    try {
      const res = await fetch(`/api/habits/log?range=120&tz=${encodeURIComponent(resolvedTz)}`, { signal })
      if (signal?.aborted || !res.ok) return
      const data = await res.json()
      if (signal?.aborted) return
      const lList: HabitLog[] = data.logs ?? []
      reportLogsLoadedRef.current = true
      setLogs(lList)
      if (resolvedUid) {
        setCachedEntry(resolvedUid, 'habits:logs120', lList)
      }
    } catch {
      // Keep existing 35-day logs on transient error
    }
  }, [])

  const fetchData = useCallback(async (signal?: AbortSignal) => {
    // Synchronously hydrate from per-user cache on mount for instant shell + data
    const knownUid = userIdRef.current || (typeof window !== 'undefined' ? localStorage.getItem('lifeflow_last_uid') ?? '' : '')
    if (knownUid) {
      const cachedCore = getCachedEntry<{ habits: Habit[]; logs: HabitLog[]; today: string }>(knownUid, 'habits:core')
      if (cachedCore) {
        setHabits(cachedCore.data.habits)
        setLogs(cachedCore.data.logs)
        if (cachedCore.data.today) setToday(cachedCore.data.today)
        setLoading(false)
      }
      const cachedRoutines = getCachedEntry<{ routines: Routine[]; routineLogs: RoutineLog[] }>(knownUid, 'habits:routines')
      if (cachedRoutines) {
        setRoutines(cachedRoutines.data.routines)
        setRoutineLogs(cachedRoutines.data.routineLogs)
        routinesLoadedRef.current = true
      }
    }

    try {
      const initialTz = timezoneRef.current
      const logRange = reportLogsLoadedRef.current ? 120 : 35

      // Run auth/me and primary Today & Habits fetches in parallel (no sequential waterfall)
      const [me, hr, lr] = await Promise.all([
        userIdRef.current ? Promise.resolve(null) : fetchAuthMeOnce().catch(() => null),
        fetch('/api/habits', { signal }),
        fetch(`/api/habits/log?range=${logRange}&tz=${encodeURIComponent(initialTz)}`, { signal }),
      ])

      if (signal?.aborted) return

      let resolvedUid = userIdRef.current
      let resolvedTz = timezoneRef.current
      const meUser = me?.data?.user as { _id?: string; timezone?: string } | undefined
      if (meUser?._id) {
        resolvedUid = String(meUser._id)
        userIdRef.current = resolvedUid
        setUserId(resolvedUid)
      }
      if (meUser?.timezone) {
        resolvedTz = String(meUser.timezone)
        timezoneRef.current = resolvedTz
        setTimezone(resolvedTz)
        setToday(getClientToday(resolvedTz))
      }

      if (!hr.ok || !lr.ok) {
        throw new Error('Offline or unavailable')
      }

      const [hd, ld] = await Promise.all([hr.json(), lr.json()])
      if (signal?.aborted) return

      const hList: Habit[] = hd.habits ?? []
      const lList: HabitLog[] = ld.logs ?? []
      const nextToday: string = ld.today || getClientToday(resolvedTz)
      if (ld.today) setToday(ld.today)

      setHabits(hList)
      setLogs(lList)
      setOfflineMode(false)
      setLoading(false)

      if (resolvedUid) {
        setCachedEntry(resolvedUid, 'habits:core', { habits: hList, logs: lList, today: nextToday })
      }

      // Progressive non-blocking load for Routines in background
      void fetchRoutinesData(resolvedTz, resolvedUid, signal).then((rData) => {
        if (resolvedUid) {
          void cacheToOfflineDexie(
            resolvedUid,
            hList,
            lList,
            rData?.routines ?? [],
            rData?.routineLogs ?? [],
          )
        }
      })
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      setOfflineMode(true)
      const uid = userIdRef.current || (typeof window !== 'undefined' ? localStorage.getItem('lifeflow_last_uid') ?? '' : '')
      const ok = uid ? await loadFromOfflineDexie(uid) : false
      if (!ok) {
        toastError('Offline mode — unable to load cached habits')
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [cacheToOfflineDexie, fetchRoutinesData, loadFromOfflineDexie, toastError])

  useEffect(() => {
    if (userId && typeof window !== 'undefined') {
      localStorage.setItem('lifeflow_last_uid', userId)
    }
  }, [userId])

  useEffect(() => {
    const controller = new AbortController()
    void fetchData(controller.signal)
    return () => controller.abort()
  }, [fetchData])

  // Load 120-day logs or routines on demand when switching tabs
  useEffect(() => {
    const controller = new AbortController()
    if (activeTab === 'reports' && !reportLogsLoadedRef.current) {
      void fetchReportLogs(timezoneRef.current, userIdRef.current, controller.signal)
    } else if (activeTab === 'routines' && !routinesLoadedRef.current) {
      void fetchRoutinesData(timezoneRef.current, userIdRef.current, controller.signal)
    }
    return () => controller.abort()
  }, [activeTab, fetchReportLogs, fetchRoutinesData])

  // Derived stats
  const statsByHabit = useMemo(() => {
    const map = new Map<string, HabitStats>()
    for (const h of habits) {
      const hLogs = logs.filter((l) => l.habitId === h._id) as HabitLogLike[]
      map.set(h._id, calculateHabitStats(h as HabitLike, hLogs, today))
    }
    return map
  }, [habits, logs, today])

  const weeklyReport = useMemo(
    () => (activeTab === 'reports'
      ? calculateWeeklyReport(habits as HabitLike[], logs as HabitLogLike[], today)
      : calculateWeeklyReport([], [], today)),
    [activeTab, habits, logs, today],
  )

  const routineProgressMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeRoutineProgress>>()
    for (const r of routines) {
      const todayLog = routineLogs.find((l) => l.routineId === r._id && l.date === today)
      map.set(r._id, computeRoutineProgress(r as RoutineLike, todayLog as RoutineLogLike | undefined, today, today))
    }
    return map
  }, [routines, routineLogs, today])

  const filteredHabits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return habits.filter((h) => {
      if (statusFilter === 'active' && h.paused) return false
      if (statusFilter === 'paused' && !h.paused) return false
      if (categoryFilter !== 'all' && (h.category ?? 'other') !== categoryFilter) return false
      if (q && !`${h.name} ${h.description ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [habits, statusFilter, categoryFilter, searchQuery])

  const activeHabits = useMemo(() => habits.filter((h) => !h.paused), [habits])
  const scheduledTodayCount = useMemo(
    () => activeHabits.filter((h) => statsByHabit.get(h._id)?.scheduledToday).length,
    [activeHabits, statsByHabit],
  )
  const completedTodayCount = useMemo(
    () => activeHabits.filter((h) => statsByHabit.get(h._id)?.completedToday).length,
    [activeHabits, statsByHabit],
  )
  const bestCurrentStreak = useMemo(
    () => habits.reduce((m, h) => Math.max(m, statsByHabit.get(h._id)?.currentStreak ?? 0), 0),
    [habits, statsByHabit],
  )

  // Habit CRUD handlers
  function openCreate() {
    setEditingHabit(null)
    setForm(defaultHabitForm)
    setIsModalOpen(true)
  }

  function openEdit(habit: Habit) {
    setEditingHabit(habit)
    setForm({
      name: habit.name,
      icon: habit.icon,
      description: habit.description ?? '',
      category: (habit.category ?? 'other') as HabitCategory,
      frequency: habit.frequency,
      scheduleType: (habit.scheduleType ?? (habit.frequency === 'weekly' ? 'custom' : 'daily')) as HabitScheduleType,
      scheduledDays: Array.isArray(habit.scheduledDays) && habit.scheduledDays.length > 0 ? habit.scheduledDays : [1, 2, 3, 4, 5],
      intervalDays: habit.intervalDays ?? 2,
      target: habit.target ?? 1,
      startDate: habit.startDate ?? today,
      preferredTime: habit.preferredTime ?? '',
      reminderEnabled: Boolean(habit.reminderEnabled),
      reminderTime: habit.reminderTime ?? habit.preferredTime ?? '09:00',
    })
    setIsModalOpen(true)
  }

  function handleModalClose() {
    if (!editingHabit && draft.hasMeaningfulData()) {
      setShowUnsaved(true)
    } else {
      setIsModalOpen(false)
    }
  }

  function toggleWeekdayInForm(day: number) {
    setForm((f) => {
      const exists = f.scheduledDays.includes(day)
      const next = exists ? f.scheduledDays.filter((d) => d !== day) : [...f.scheduledDays, day].sort()
      return { ...f, scheduledDays: next }
    })
    if (!editingHabit) draft.triggerAutosave()
  }

  async function handleSaveHabit() {
    if (!form.name.trim()) {
      toastError('Habit name is required')
      return
    }
    if ((form.scheduleType === 'weekdays' || form.scheduleType === 'custom') && form.scheduledDays.length === 0 && form.intervalDays <= 1) {
      toastError('Select at least one scheduled weekday')
      return
    }
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      icon: form.icon,
      description: form.description.trim() || undefined,
      category: form.category,
      frequency: form.scheduleType === 'daily' ? ('daily' as const) : ('weekly' as const),
      scheduleType: form.scheduleType,
      scheduledDays: form.scheduleType === 'daily' ? [] : form.scheduledDays,
      intervalDays: form.scheduleType === 'custom' && form.scheduledDays.length === 0 ? form.intervalDays : undefined,
      target: Math.max(1, form.target || 1),
      startDate: form.startDate || today,
      preferredTime: form.preferredTime || '',
      reminderEnabled: form.reminderEnabled,
      reminderTime: form.reminderEnabled ? form.reminderTime || form.preferredTime || '09:00' : '',
    }

    try {
      if (editingHabit) {
        const res = await fetch(`/api/habits/${editingHabit._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error()
      } else {
        const res = await fetch('/api/habits', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error()
        await draft.deleteDraft()
      }
      await fetchData()
      success(editingHabit ? 'Habit updated' : 'Habit created')
      setIsModalOpen(false)
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const now = nowIso()
        if (editingHabit) {
          const existing = await db.habits.get(editingHabit._id)
          await db.habits.update(editingHabit._id, {
            ...payload,
            updatedAt: now,
            syncStatus: 'pending_sync',
            lastMutationId: generateMutationId(),
          })
          await enqueueOperation({
            clientUserId: userId,
            entityType: 'habit',
            entityId: editingHabit._id,
            op: 'update',
            payload,
            serverRevision: existing?.serverRevision,
          })
          setHabits((prev) => prev.map((h) => (h._id === editingHabit._id ? { ...h, ...payload, updatedAt: now } : h)))
        } else {
          const id = generateLocalId()
          const localHabit = {
            _id: id,
            userId,
            clientUserId: userId,
            ...payload,
            paused: false,
            syncStatus: 'pending_sync' as const,
            serverRevision: 0,
            lastMutationId: generateMutationId(),
            createdAt: now,
            updatedAt: now,
          }
          await db.habits.add(localHabit)
          await enqueueOperation({
            clientUserId: userId,
            entityType: 'habit',
            entityId: id,
            op: 'create',
            payload,
          })
          setHabits((prev) => [...prev, localHabit as unknown as Habit])
          await draft.deleteDraft()
        }
        setOfflineMode(true)
        void triggerSync()
        success('Saved offline — will sync automatically')
        setIsModalOpen(false)
      } else {
        toastError('Failed to save habit')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleTogglePause(habit: Habit) {
    const nextPaused = !habit.paused
    const prevHabits = habits
    const optimistic = habits.map((h) => (h._id === habit._id ? { ...h, paused: nextPaused } : h))
    setHabits(optimistic)
    try {
      const res = await fetch(`/api/habits/${habit._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: nextPaused }),
      })
      if (!res.ok) throw new Error()
      if (userIdRef.current) {
        setCachedEntry(userIdRef.current, 'habits:core', { habits: optimistic, logs, today })
      }
      success(nextPaused ? 'Habit paused' : 'Habit resumed')
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const existing = await db.habits.get(habit._id)
        await db.habits.update(habit._id, { paused: nextPaused, syncStatus: 'pending_sync', updatedAt: nowIso() })
        await enqueueOperation({
          clientUserId: userId,
          entityType: 'habit',
          entityId: habit._id,
          op: 'update',
          payload: { paused: nextPaused },
          serverRevision: existing?.serverRevision,
        })
        void triggerSync()
        success(nextPaused ? 'Paused offline' : 'Resumed offline')
      } else {
        setHabits(prevHabits)
        toastError('Failed to update habit')
      }
    }
  }

  async function handleLogHabit(habit: Habit, status: 'completed' | 'skipped' | 'undo', noteText?: string) {
    setToggling(habit._id)
    const completed = status === 'completed'
    const payload = {
      habitId: habit._id,
      date: today,
      completed,
      ...(status === 'skipped' ? { status: 'skipped' as const } : status === 'completed' ? { status: 'completed' as const } : {}),
      ...(noteText !== undefined ? { note: noteText } : {}),
      timezone,
    }

    // Optimistic state update for immediate feedback
    const prevLogs = logs
    const optimisticLogs: HabitLog[] =
      status === 'undo'
        ? logs.filter((l) => !(l.habitId === habit._id && l.date === today))
        : [
            ...logs.filter((l) => !(l.habitId === habit._id && l.date === today)),
            {
              _id: logs.find((l) => l.habitId === habit._id && l.date === today)?._id ?? `opt-${habit._id}-${today}`,
              userId: userIdRef.current,
              habitId: habit._id,
              date: today,
              completed,
              status,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              ...(noteText !== undefined ? { note: noteText } : {}),
            },
          ]
    setLogs(optimisticLogs)

    try {
      const res = await fetch('/api/habits/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error()
      const data = await res.json().catch(() => null)
      const finalLogs: HabitLog[] =
        status === 'undo' || !data?.log
          ? optimisticLogs
          : [
              ...logs.filter((l) => !(l.habitId === habit._id && l.date === today)),
              data.log as HabitLog,
            ]
      setLogs(finalLogs)
      if (userIdRef.current) {
        setCachedEntry(userIdRef.current, 'habits:core', { habits, logs: finalLogs, today })
      }
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const now = nowIso()
        const existing = await db.habitLogs
          .where('clientUserId')
          .equals(userId)
          .and((l) => l.habitId === habit._id && l.date === today)
          .first()
        const logId = existing?._id ?? generateLocalId()

        if (status === 'undo') {
          if (existing) {
            await db.habitLogs.update(existing._id, { deleted: true, syncStatus: 'pending_sync', updatedAt: now })
            await enqueueOperation({
              clientUserId: userId,
              entityType: 'habitLog',
              entityId: existing._id,
              op: 'delete',
              payload: { habitId: habit._id, date: today, completed: false },
            })
          }
          setLogs((prev) => prev.filter((l) => !(l.habitId === habit._id && l.date === today)))
        } else {
          const localLog = {
            _id: logId,
            userId,
            clientUserId: userId,
            habitId: habit._id,
            date: today,
            completed,
            status: status as 'completed' | 'skipped',
            note: noteText,
            syncStatus: 'pending_sync' as const,
            serverRevision: existing?.serverRevision ?? 0,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
            deleted: false,
          }
          await db.habitLogs.put(localLog)
          await enqueueOperation({
            clientUserId: userId,
            entityType: 'habitLog',
            entityId: logId,
            op: existing ? 'update' : 'create',
            payload,
          })
          setLogs((prev) => [
            ...prev.filter((l) => !(l.habitId === habit._id && l.date === today)),
            localLog as unknown as HabitLog,
          ])
        }
        setOfflineMode(true)
        void triggerSync()
        success('Logged offline — will sync when online')
      } else {
        setLogs(prevLogs)
        toastError('Failed to log habit')
      }
    } finally {
      setToggling(null)
    }
  }

  async function handleSaveNote() {
    if (!noteTarget) return
    setSavingNote(true)
    const stats = statsByHabit.get(noteTarget._id)
    const targetStatus = stats?.skippedToday ? 'skipped' : 'completed'
    await handleLogHabit(noteTarget, targetStatus, noteDraft.trim())
    setSavingNote(false)
    setNoteTarget(null)
  }

  async function handleDeleteHabit() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/habits/${deleteTarget._id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      await fetchData()
      success('Habit deleted')
      setDeleteTarget(null)
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const existing = await db.habits.get(deleteTarget._id)
        await db.habits.update(deleteTarget._id, { deleted: true, syncStatus: 'pending_sync' })
        await enqueueOperation({
          clientUserId: userId,
          entityType: 'habit',
          entityId: deleteTarget._id,
          op: 'delete',
          payload: { _id: deleteTarget._id },
          serverRevision: existing?.serverRevision,
        })
        setHabits((prev) => prev.filter((h) => h._id !== deleteTarget._id))
        void triggerSync()
        success('Deleted offline')
        setDeleteTarget(null)
      } else {
        toastError('Failed to delete habit')
      }
    } finally {
      setDeleting(false)
    }
  }

  // Routine CRUD handlers
  function openCreateRoutine(presetType: RoutineTimeOfDay = 'morning') {
    setEditingRoutine(null)
    setRoutineForm({
      name: presetType === 'morning' ? 'Morning Routine' : presetType === 'evening' ? 'Evening Wind-Down' : '',
      type: presetType,
      icon: ROUTINE_ICONS[presetType],
      description: '',
      preferredTime: presetType === 'morning' ? '07:30' : presetType === 'evening' ? '21:30' : '12:00',
      reminderEnabled: false,
      reminderTime: presetType === 'morning' ? '07:30' : presetType === 'evening' ? '21:30' : '12:00',
      scheduledDays: [],
      activities: [],
    })
    setNewActivityTitle('')
    setRoutineModalOpen(true)
  }

  function openEditRoutine(r: Routine) {
    setEditingRoutine(r)
    setRoutineForm({
      name: r.name,
      type: r.type,
      icon: r.icon,
      description: r.description ?? '',
      preferredTime: r.preferredTime ?? '',
      reminderEnabled: r.reminderEnabled,
      reminderTime: r.reminderTime ?? r.preferredTime ?? '07:30',
      scheduledDays: r.scheduledDays ?? [],
      activities: [...(r.activities ?? [])].sort((a, b) => a.order - b.order),
    })
    setNewActivityTitle('')
    setRoutineModalOpen(true)
  }

  function addActivityToForm() {
    const title = newActivityTitle.trim()
    if (!title) return
    const dur = parseInt(newActivityDuration, 10)
    const item: RoutineActivityItem = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      icon: '✨',
      durationMinutes: Number.isFinite(dur) && dur > 0 ? dur : undefined,
      order: routineForm.activities.length,
    }
    setRoutineForm((f) => ({ ...f, activities: [...f.activities, item] }))
    setNewActivityTitle('')
  }

  function moveActivity(index: number, delta: -1 | 1) {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= routineForm.activities.length) return
    setRoutineForm((f) => {
      const next = [...f.activities]
      const [moved] = next.splice(index, 1)
      next.splice(targetIdx, 0, moved)
      return { ...f, activities: next.map((a, idx) => ({ ...a, order: idx })) }
    })
  }

  function removeActivityFromForm(id: string) {
    setRoutineForm((f) => ({
      ...f,
      activities: f.activities.filter((a) => a.id !== id).map((a, idx) => ({ ...a, order: idx })),
    }))
  }

  async function handleSaveRoutine() {
    if (!routineForm.name.trim()) {
      toastError('Routine name is required')
      return
    }
    setSavingRoutine(true)
    const payload = {
      name: routineForm.name.trim(),
      type: routineForm.type,
      icon: routineForm.icon || ROUTINE_ICONS[routineForm.type],
      description: routineForm.description.trim(),
      preferredTime: routineForm.preferredTime || '',
      reminderEnabled: routineForm.reminderEnabled,
      reminderTime: routineForm.reminderEnabled ? routineForm.reminderTime || routineForm.preferredTime || '07:30' : '',
      scheduledDays: routineForm.scheduledDays,
      paused: editingRoutine?.paused ?? false,
      activities: routineForm.activities.map((a, idx) => ({ ...a, order: idx })),
    }
    try {
      if (editingRoutine) {
        const res = await fetch(`/api/routines/${editingRoutine._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error()
      } else {
        const res = await fetch('/api/routines', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error()
      }
      await fetchData()
      success(editingRoutine ? 'Routine updated' : 'Routine created')
      setRoutineModalOpen(false)
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const now = nowIso()
        if (editingRoutine) {
          const existing = await db.routines.get(editingRoutine._id)
          await db.routines.update(editingRoutine._id, {
            ...payload,
            updatedAt: now,
            syncStatus: 'pending_sync',
          })
          await enqueueOperation({
            clientUserId: userId,
            entityType: 'routine',
            entityId: editingRoutine._id,
            op: 'update',
            payload,
            serverRevision: existing?.serverRevision,
          })
          setRoutines((prev) => prev.map((r) => (r._id === editingRoutine._id ? { ...r, ...payload, updatedAt: now } : r)))
        } else {
          const id = generateLocalId()
          const localR = {
            _id: id,
            userId,
            clientUserId: userId,
            ...payload,
            syncStatus: 'pending_sync' as const,
            serverRevision: 0,
            createdAt: now,
            updatedAt: now,
          }
          await db.routines.add(localR)
          await enqueueOperation({
            clientUserId: userId,
            entityType: 'routine',
            entityId: id,
            op: 'create',
            payload,
          })
          setRoutines((prev) => [...prev, localR as unknown as Routine])
        }
        setOfflineMode(true)
        void triggerSync()
        success('Routine saved offline')
        setRoutineModalOpen(false)
      } else {
        toastError('Failed to save routine')
      }
    } finally {
      setSavingRoutine(false)
    }
  }

  async function handleRoutineActivityAction(
    routine: Routine,
    activityId: string,
    status: 'completed' | 'skipped' | 'pending',
  ) {
    const key = `${routine._id}:${activityId}`
    setTogglingActivity(key)
    try {
      const res = await fetch('/api/routines/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routineId: routine._id, date: today, activityId, status, timezone }),
      })
      if (!res.ok) throw new Error()
      await fetchData()
    } catch {
      if (userId) {
        const db = getOfflineDB()
        const now = nowIso()
        const existing = await db.routineLogs
          .where('clientUserId')
          .equals(userId)
          .and((l) => l.routineId === routine._id && l.date === today)
          .first()
        const prevEntries = existing?.entries ?? []
        const filtered = prevEntries.filter((e) => e.activityId !== activityId)
        const nextEntries =
          status === 'pending'
            ? filtered
            : [...filtered, { activityId, status, completedAt: status === 'completed' ? now : undefined }]
        const logId = existing?._id ?? generateLocalId()
        const localRL = {
          _id: logId,
          userId,
          clientUserId: userId,
          routineId: routine._id,
          date: today,
          entries: nextEntries,
          syncStatus: 'pending_sync' as const,
          serverRevision: existing?.serverRevision ?? 0,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        }
        await db.routineLogs.put(localRL)
        await enqueueOperation({
          clientUserId: userId,
          entityType: 'routineLog',
          entityId: logId,
          op: existing ? 'update' : 'create',
          payload: { routineId: routine._id, date: today, entries: nextEntries, timezone },
        })
        setRoutineLogs((prev) => [
          ...prev.filter((l) => !(l.routineId === routine._id && l.date === today)),
          localRL as unknown as RoutineLog,
        ])
        setOfflineMode(true)
        void triggerSync()
        success('Saved offline')
      } else {
        toastError('Failed to update routine activity')
      }
    } finally {
      setTogglingActivity(null)
    }
  }

  async function handleDeleteRoutine() {
    if (!routineDeleteTarget) return
    try {
      const res = await fetch(`/api/routines/${routineDeleteTarget._id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      await fetchData()
      success('Routine deleted')
      setRoutineDeleteTarget(null)
    } catch {
      if (userId) {
        const db = getOfflineDB()
        await db.routines.update(routineDeleteTarget._id, { deleted: true, syncStatus: 'pending_sync' })
        await enqueueOperation({
          clientUserId: userId,
          entityType: 'routine',
          entityId: routineDeleteTarget._id,
          op: 'delete',
          payload: { _id: routineDeleteTarget._id },
        })
        setRoutines((prev) => prev.filter((r) => r._id !== routineDeleteTarget._id))
        void triggerSync()
        success('Routine deleted offline')
        setRoutineDeleteTarget(null)
      } else {
        toastError('Failed to delete routine')
      }
    }
  }

  // Monthly heatmap bounds
  const { year, month } = calendarMonth
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstDayOfWeek = new Date(year, month, 1).getDay()
  const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`
  const monthName = new Date(year, month).toLocaleString('en-US', { month: 'long', year: 'numeric' })

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
              Habits &amp; Routines
            </h1>
            {offlineMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-600">
                <WifiOff size={11} /> Offline
              </span>
            )}
          </div>
          <p className="text-[13px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {completedTodayCount}/{scheduledTodayCount} scheduled habits done today ({timezone})
          </p>
        </div>

        <div className="flex items-center gap-2">
          <GlassButton variant="secondary" onClick={() => openCreateRoutine('morning')}>
            <Sun size={14} /> <span className="hidden sm:inline">New Routine</span>
          </GlassButton>
          <GlassButton variant="primary" onClick={openCreate}>
            <Plus size={14} /> <span className="hidden sm:inline">New Habit</span><span className="sm:hidden">New</span>
          </GlassButton>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 glass rounded-2xl p-1 w-fit">
        {(
          [
            { key: 'today', label: 'Today & Habits' },
            { key: 'routines', label: `Routines (${routines.length})` },
            { key: 'reports', label: 'Weekly Report & History' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              'px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all',
              activeTab === tab.key ? 'bg-indigo-500 text-white shadow-sm' : 'hover:bg-black/[0.04]',
            )}
            style={activeTab !== tab.key ? { color: 'var(--text-secondary)' } : undefined}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Overview Stats */}
      {(habits.length > 0 || routines.length > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            {
              label: 'Active Streak',
              value: bestCurrentStreak,
              unit: 'days',
              icon: <Flame size={14} className="text-orange-500 mx-auto mt-1" />,
            },
            {
              label: 'Today',
              value: completedTodayCount,
              unit: `/ ${scheduledTodayCount}`,
              icon: <Check size={14} className="text-emerald-500 mx-auto mt-1" />,
            },
            {
              label: 'Weekly Rate',
              value: weeklyReport.completionPercentage,
              unit: '%',
              icon: <Target size={14} className="text-indigo-500 mx-auto mt-1" />,
            },
            {
              label: 'Missed (Week)',
              value: weeklyReport.missedOccurrences,
              unit: 'missed',
              icon: <AlertCircle size={14} className="text-rose-500 mx-auto mt-1" />,
            },
          ].map(({ label, value, unit, icon }) => (
            <div key={label} className="glass rounded-2xl p-3 text-center">
              <div className="text-[18px] sm:text-[22px] font-bold tabular-nums leading-tight" style={{ color: 'var(--text-primary)' }}>
                {value}
                <span className="text-[11px] sm:text-[12px] font-normal ml-1" style={{ color: 'var(--text-muted)' }}>
                  {unit}
                </span>
              </div>
              <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                {label}
              </div>
              {icon}
            </div>
          ))}
        </div>
      )}

      {/* TAB: TODAY & HABITS */}
      {activeTab === 'today' && (
        <>
          {/* Compact Morning & Evening Routines Preview */}
          {routines.length > 0 && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Daily Routines
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('routines')}
                  className="text-xs font-medium text-indigo-500 hover:underline"
                >
                  Manage all routines
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {routines.filter((r) => !r.paused && isRoutineScheduledOnDate(r as RoutineLike, today)).map((routine) => {
                  const prog = routineProgressMap.get(routine._id)
                  return (
                    <RoutineCard
                      key={routine._id}
                      routine={routine}
                      progress={prog}
                      togglingActivity={togglingActivity}
                      onActivityAction={handleRoutineActivityAction}
                      onEdit={openEditRoutine}
                      onDelete={setRoutineDeleteTarget}
                      onViewHistory={setRoutineHistoryTarget}
                    />
                  )
                })}
              </div>
            </div>
          )}

          {/* Search & Filters */}
          {habits.length > 0 && (
            <div className="glass rounded-2xl p-3 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between">
                <div className="flex-1 max-w-xs">
                  <GlassInput
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search habits..."
                    aria-label="Search habits"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {(['active', 'paused', 'all'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-xs font-medium capitalize transition-all border',
                        statusFilter === st ? 'bg-indigo-500 text-white border-indigo-500' : 'border-black/10',
                      )}
                      style={statusFilter !== st ? { color: 'var(--text-secondary)' } : undefined}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={cn(
                    'px-2.5 py-1 rounded-full text-[11px] font-medium transition-all border',
                    categoryFilter === 'all' ? 'bg-indigo-500 text-white border-indigo-500' : 'border-black/10',
                  )}
                  style={categoryFilter !== 'all' ? { color: 'var(--text-secondary)' } : undefined}
                >
                  All Categories
                </button>
                {(Object.entries(HABIT_CATEGORY_META) as Array<[HabitCategory, { label: string; emoji: string }]>).map(
                  ([key, meta]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCategoryFilter(key)}
                      className={cn(
                        'px-2.5 py-1 rounded-full text-[11px] font-medium transition-all border',
                        categoryFilter === key ? 'bg-indigo-500 text-white border-indigo-500' : 'border-black/10',
                      )}
                      style={categoryFilter !== key ? { color: 'var(--text-secondary)' } : undefined}
                    >
                      {meta.emoji} {meta.label}
                    </button>
                  ),
                )}
              </div>
            </div>
          )}

          {/* Habit List */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : habits.length === 0 ? (
            <EmptyState
              icon="🔥"
              title="No habits yet"
              description="Build positive routines by tracking custom daily, weekday, or interval habits."
              action={
                <div className="flex gap-2">
                  <GlassButton variant="secondary" size="sm" onClick={() => openCreateRoutine('morning')}>
                    <Sun size={13} /> Add Morning Routine
                  </GlassButton>
                  <GlassButton variant="primary" size="sm" onClick={openCreate}>
                    <Plus size={13} /> Create Habit
                  </GlassButton>
                </div>
              }
            />
          ) : filteredHabits.length === 0 ? (
            <EmptyState
              icon="🔍"
              title="No matching habits"
              description="Try adjusting your category, status, or search filter."
            />
          ) : (
            <div className="flex flex-col gap-2.5">
              <AnimatePresence mode="popLayout">
                {filteredHabits.map((habit) => (
                  <HabitCard
                    key={habit._id}
                    habit={habit}
                    stats={statsByHabit.get(habit._id)}
                    toggling={toggling === habit._id}
                    onToggleComplete={() => {
                      const st = statsByHabit.get(habit._id)
                      void handleLogHabit(habit, st?.completedToday ? 'undo' : 'completed')
                    }}
                    onSkip={() => void handleLogHabit(habit, 'skipped')}
                    onAddNote={() => {
                      setNoteTarget(habit)
                      setNoteDraft(statsByHabit.get(habit._id)?.todayNote ?? '')
                    }}
                    onTogglePause={() => void handleTogglePause(habit)}
                    onEdit={openEdit}
                    onDelete={setDeleteTarget}
                  />
                ))}
              </AnimatePresence>
            </div>
          )}
        </>
      )}

      {/* TAB: ROUTINES */}
      {activeTab === 'routines' && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <GlassButton variant="secondary" size="sm" onClick={() => openCreateRoutine('morning')}>
              <Sun size={13} /> + Morning Routine
            </GlassButton>
            <GlassButton variant="secondary" size="sm" onClick={() => openCreateRoutine('evening')}>
              <Moon size={13} /> + Evening Routine
            </GlassButton>
            <GlassButton variant="primary" size="sm" onClick={() => openCreateRoutine('custom')}>
              <Sparkles size={13} /> + Custom Routine
            </GlassButton>
          </div>

          {routines.length === 0 ? (
            <EmptyState
              icon="🌅"
              title="No routines yet"
              description="Create Morning, Evening, or Custom routines with ordered activities and preferred completion times."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {routines.map((routine) => (
                <RoutineCard
                  key={routine._id}
                  routine={routine}
                  progress={routineProgressMap.get(routine._id)}
                  togglingActivity={togglingActivity}
                  onActivityAction={handleRoutineActivityAction}
                  onEdit={openEditRoutine}
                  onDelete={setRoutineDeleteTarget}
                  onViewHistory={setRoutineHistoryTarget}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: WEEKLY REPORT & HISTORY */}
      {activeTab === 'reports' && (
        <div className="flex flex-col gap-5">
          {/* Weekly Summary */}
          <div className="glass rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 size={16} className="text-indigo-500" />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Weekly Progress ({weeklyReport.weekStart} to {weeklyReport.weekEnd})
                </h2>
              </div>
              <span className="text-sm font-bold text-indigo-500 tabular-nums">
                {weeklyReport.completionPercentage}%
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl p-2.5 bg-black/[0.03]">
                <div className="text-base font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {weeklyReport.totalScheduledOccurrences}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Scheduled</div>
              </div>
              <div className="rounded-xl p-2.5 bg-emerald-500/10">
                <div className="text-base font-bold tabular-nums text-emerald-600">
                  {weeklyReport.completedOccurrences}
                </div>
                <div className="text-[11px] text-emerald-700">Completed</div>
              </div>
              <div className="rounded-xl p-2.5 bg-rose-500/10">
                <div className="text-base font-bold tabular-nums text-rose-600">
                  {weeklyReport.missedOccurrences}
                </div>
                <div className="text-[11px] text-rose-700">Missed</div>
              </div>
            </div>

            {/* 7-day bar breakdown */}
            <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
              {weeklyReport.dailyBreakdown.map((pt) => {
                const label = WEEKDAY_LABELS[new Date(`${pt.date}T12:00:00Z`).getUTCDay()]
                return (
                  <div key={pt.date} className="flex flex-col items-center gap-1 h-full justify-end">
                    <span className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {pt.completed}/{pt.scheduled}
                    </span>
                    <div className="w-full max-w-[32px] h-16 rounded-lg bg-black/[0.05] flex items-end overflow-hidden">
                      <div
                        className="w-full rounded-lg bg-indigo-500 transition-all duration-500"
                        style={{ height: `${pt.percentage}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      {label}
                    </span>
                  </div>
                )
              })}
            </div>

            {/* Best & Attention */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/[0.06]">
              <div>
                <h3 className="text-xs font-semibold flex items-center gap-1.5 mb-2 text-emerald-600">
                  <Trophy size={13} /> Best Performing
                </h3>
                {weeklyReport.bestPerformingHabits.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-faint)' }}>Complete habits this week to see top performers.</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {weeklyReport.bestPerformingHabits.map((h) => (
                      <div key={h.habitId} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-emerald-500/[0.07]">
                        <span>{h.icon} {h.name}</span>
                        <span className="font-semibold text-emerald-700">{h.completionPercentage}% ({h.currentStreak}d streak)</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <h3 className="text-xs font-semibold flex items-center gap-1.5 mb-2 text-rose-600">
                  <AlertCircle size={13} /> Needs Attention
                </h3>
                {weeklyReport.habitsNeedingAttention.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-faint)' }}>All scheduled habits are on track!</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {weeklyReport.habitsNeedingAttention.map((h) => (
                      <div key={h.habitId} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-rose-500/[0.07]">
                        <span>{h.icon} {h.name}</span>
                        <span className="font-semibold text-rose-700">{h.missed} missed ({h.completionPercentage}%)</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Monthly Calendar Heatmap */}
          {habits.length > 0 && (
            <div className="glass rounded-2xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {monthName} — Habit Consistency
                </h2>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((m) => {
                        const d = new Date(m.year, m.month - 1)
                        return { year: d.getFullYear(), month: d.getMonth() }
                      })
                    }
                    className="p-1.5 rounded-lg hover:bg-black/[0.05] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((m) => {
                        const d = new Date(m.year, m.month + 1)
                        return { year: d.getFullYear(), month: d.getMonth() }
                      })
                    }
                    className="p-1.5 rounded-lg hover:bg-black/[0.05] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-xs min-w-[400px]">
                  <thead>
                    <tr>
                      <th className="text-left font-medium pb-2 pr-3 min-w-[100px] text-[11px]" style={{ color: 'var(--text-faint)' }}>
                        Habit
                      </th>
                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                        <th key={i} className="text-center font-medium pb-2 w-7 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                          {d}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {habits.slice(0, 8).map((habit) => {
                      const monthLogs = logs.filter((l) => l.habitId === habit._id && l.date.startsWith(monthStr))
                      const logMap = new Map(monthLogs.map((l) => [l.date, l]))
                      return (
                        <tr key={habit._id} style={{ borderTop: '1px solid rgba(0,0,0,0.05)' }}>
                          <td className="py-2 pr-3 truncate max-w-[110px] text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            {habit.icon} {habit.name}
                          </td>
                          {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                            <td key={`pre-${i}`} />
                          ))}
                          {Array.from({ length: daysInMonth }).map((_, i) => {
                            const day = i + 1
                            const dateStr = `${monthStr}-${String(day).padStart(2, '0')}`
                            const log = logMap.get(dateStr)
                            const done = Boolean(log && (log.completed || log.status === 'completed'))
                            const skipped = Boolean(log && log.status === 'skipped' && !done)
                            const isToday = dateStr === today
                            return (
                              <td key={day} className="py-1.5">
                                <div
                                  className={cn(
                                    'w-6 h-6 rounded-full mx-auto flex items-center justify-center text-[9px] font-medium transition-all',
                                    done
                                      ? 'bg-indigo-500 text-white shadow-[0_2px_8px_rgba(99,102,241,0.30)]'
                                      : skipped
                                        ? 'bg-amber-500/20 text-amber-700'
                                        : 'text-[11px]',
                                    isToday && !done && 'ring-1 ring-indigo-400',
                                  )}
                                  style={
                                    !done && !skipped
                                      ? { background: 'rgba(0,0,0,0.04)', color: 'var(--text-muted)' }
                                      : undefined
                                  }
                                >
                                  {done ? '✓' : skipped ? '–' : day}
                                </div>
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Habit Create / Edit Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={handleModalClose}
        title={editingHabit ? 'Edit Habit' : 'New Habit'}
        size="md"
      >
        <div className="flex flex-col gap-4">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide block mb-2" style={{ color: 'var(--text-muted)' }}>
              Icon
            </label>
            <div className="flex flex-wrap gap-1.5">
              {HABIT_ICONS.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  onClick={() => {
                    setForm((f) => ({ ...f, icon }))
                    if (!editingHabit) draft.triggerAutosave()
                  }}
                  className={cn(
                    'w-9 h-9 rounded-xl text-lg transition-all hover:scale-110',
                    form.icon === icon ? 'bg-indigo-500/15 ring-1 ring-indigo-500/45' : 'hover:bg-black/[0.05]',
                  )}
                >
                  {icon}
                </button>
              ))}
            </div>
          </div>

          <GlassInput
            label="Habit Name"
            placeholder="e.g. Drink water, Reading, Exercise..."
            value={form.name}
            onChange={(e) => {
              setForm((f) => ({ ...f, name: e.target.value }))
              if (!editingHabit) draft.triggerAutosave()
            }}
          />

          <GlassTextarea
            label="Description (optional)"
            placeholder="Notes or motivation for this habit"
            rows={2}
            value={form.description}
            onChange={(e) => {
              setForm((f) => ({ ...f, description: e.target.value }))
              if (!editingHabit) draft.triggerAutosave()
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassSelect
              label="Category"
              value={form.category}
              onChange={(v) => setForm((f) => ({ ...f, category: v as HabitCategory }))}
              options={Object.entries(HABIT_CATEGORY_META).map(([k, m]) => ({
                value: k,
                label: `${m.emoji} ${m.label}`,
              }))}
            />
            <GlassSelect
              label="Schedule"
              value={form.scheduleType}
              onChange={(v) => setForm((f) => ({ ...f, scheduleType: v as HabitScheduleType }))}
              options={[
                { value: 'daily', label: 'Every Day' },
                { value: 'weekdays', label: 'Selected Weekdays' },
                { value: 'custom', label: 'Custom Interval / Days' },
              ]}
            />
          </div>

          {(form.scheduleType === 'weekdays' || form.scheduleType === 'custom') && (
            <div className="flex flex-col gap-2">
              <label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Scheduled Days
              </label>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_LABELS.map((lbl, idx) => {
                  const selected = form.scheduledDays.includes(idx)
                  return (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => toggleWeekdayInForm(idx)}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all',
                        selected ? 'bg-indigo-500 text-white border-indigo-500' : 'border-black/15',
                      )}
                      style={!selected ? { color: 'var(--text-secondary)' } : undefined}
                    >
                      {lbl}
                    </button>
                  )
                })}
              </div>
              {form.scheduleType === 'custom' && form.scheduledDays.length === 0 && (
                <GlassInput
                  label="Repeat every N days"
                  type="number"
                  min={2}
                  max={365}
                  value={String(form.intervalDays)}
                  onChange={(e) => setForm((f) => ({ ...f, intervalDays: parseInt(e.target.value, 10) || 2 }))}
                />
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassInput
              label="Target Count"
              type="number"
              min={1}
              max={100}
              value={String(form.target)}
              onChange={(e) => setForm((f) => ({ ...f, target: parseInt(e.target.value, 10) || 1 }))}
            />
            <GlassInput
              label="Start Date"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
            />
            <GlassInput
              label="Preferred Time"
              type="time"
              value={form.preferredTime}
              onChange={(e) => setForm((f) => ({ ...f, preferredTime: e.target.value }))}
            />
          </div>

          <div className="flex items-center justify-between px-3 py-2.5 rounded-xl border border-black/10">
            <div className="flex items-center gap-2">
              <Bell size={14} className="text-indigo-500" />
              <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                Enable Reminder ({timezone})
              </span>
            </div>
            <div className="flex items-center gap-2">
              {form.reminderEnabled && (
                <input
                  type="time"
                  value={form.reminderTime}
                  onChange={(e) => setForm((f) => ({ ...f, reminderTime: e.target.value }))}
                  className="text-xs px-2 py-1 rounded-lg border border-black/15 bg-transparent"
                />
              )}
              <input
                type="checkbox"
                checked={form.reminderEnabled}
                onChange={(e) => setForm((f) => ({ ...f, reminderEnabled: e.target.checked }))}
                className="w-4 h-4 accent-indigo-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            {!editingHabit && <SaveDraftStatus status={draft.saveStatus} />}
            <div className="flex gap-2 ml-auto">
              {!editingHabit && (
                <GlassButton variant="secondary" size="sm" onClick={() => draft.saveDraft()}>
                  Save Draft
                </GlassButton>
              )}
              <GlassButton variant="secondary" onClick={handleModalClose}>
                Cancel
              </GlassButton>
              <GlassButton variant="primary" onClick={handleSaveHabit} loading={saving}>
                {editingHabit ? 'Save Changes' : 'Create Habit'}
              </GlassButton>
            </div>
          </div>
        </div>
      </Modal>

      {/* Completion Note Modal */}
      <Modal
        isOpen={Boolean(noteTarget)}
        onClose={() => setNoteTarget(null)}
        title={`Completion Note — ${noteTarget?.name ?? ''}`}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <GlassTextarea
            label="Note for today"
            placeholder="How did it go today?"
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setNoteTarget(null)}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={handleSaveNote} loading={savingNote}>
              Save Note
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Routine Create / Edit Modal */}
      <Modal
        isOpen={routineModalOpen}
        onClose={() => setRoutineModalOpen(false)}
        title={editingRoutine ? 'Edit Routine' : 'New Routine'}
        size="md"
      >
        <div className="flex flex-col gap-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Routine Name"
              placeholder="e.g. Morning Routine"
              value={routineForm.name}
              onChange={(e) => setRoutineForm((f) => ({ ...f, name: e.target.value }))}
            />
            <GlassSelect
              label="Routine Type"
              value={routineForm.type}
              onChange={(v) => {
                const t = v as RoutineTimeOfDay
                setRoutineForm((f) => ({ ...f, type: t, icon: ROUTINE_ICONS[t] }))
              }}
              options={[
                { value: 'morning', label: '🌅 Morning Routine' },
                { value: 'evening', label: '🌙 Evening Routine' },
                { value: 'custom', label: '✨ Custom Routine' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Preferred Start Time"
              type="time"
              value={routineForm.preferredTime}
              onChange={(e) => setRoutineForm((f) => ({ ...f, preferredTime: e.target.value }))}
            />
            <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-black/10">
              <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                Reminder
              </span>
              <div className="flex items-center gap-2">
                {routineForm.reminderEnabled && (
                  <input
                    type="time"
                    value={routineForm.reminderTime}
                    onChange={(e) => setRoutineForm((f) => ({ ...f, reminderTime: e.target.value }))}
                    className="text-xs px-2 py-1 rounded-lg border border-black/15 bg-transparent"
                  />
                )}
                <input
                  type="checkbox"
                  checked={routineForm.reminderEnabled}
                  onChange={(e) => setRoutineForm((f) => ({ ...f, reminderEnabled: e.target.checked }))}
                  className="w-4 h-4 accent-indigo-600"
                />
              </div>
            </div>
          </div>

          {/* Activities Builder */}
          <div className="border border-black/10 rounded-xl p-3 flex flex-col gap-2.5">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Activities ({routineForm.activities.length})
            </span>
            <div className="flex gap-2">
              <div className="flex-1">
                <GlassInput
                  placeholder="Add step (e.g. Hydrate, Stretch, Journal)..."
                  value={newActivityTitle}
                  onChange={(e) => setNewActivityTitle(e.target.value)}
                />
              </div>
              <div className="w-20">
                <GlassInput
                  type="number"
                  min={1}
                  max={240}
                  placeholder="Min"
                  value={newActivityDuration}
                  onChange={(e) => setNewActivityDuration(e.target.value)}
                />
              </div>
              <GlassButton type="button" variant="secondary" onClick={addActivityToForm}>
                Add
              </GlassButton>
            </div>
            {routineForm.activities.length > 0 && (
              <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                {routineForm.activities.map((act, idx) => (
                  <div key={act.id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-black/[0.03] text-xs">
                    <span className="truncate flex-1" style={{ color: 'var(--text-primary)' }}>
                      {idx + 1}. {act.title}
                      {act.durationMinutes ? ` (${act.durationMinutes}m)` : ''}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveActivity(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 rounded hover:bg-black/[0.06] disabled:opacity-30"
                        aria-label="Move up"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveActivity(idx, 1)}
                        disabled={idx === routineForm.activities.length - 1}
                        className="p-1 rounded hover:bg-black/[0.06] disabled:opacity-30"
                        aria-label="Move down"
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeActivityFromForm(act.id)}
                        className="p-1 rounded hover:bg-red-500/10 text-red-500"
                        aria-label="Remove activity"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <GlassButton variant="secondary" onClick={() => setRoutineModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" onClick={handleSaveRoutine} loading={savingRoutine}>
              {editingRoutine ? 'Save Routine' : 'Create Routine'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Routine History Modal */}
      <Modal
        isOpen={Boolean(routineHistoryTarget)}
        onClose={() => setRoutineHistoryTarget(null)}
        title={`Routine History — ${routineHistoryTarget?.name ?? ''}`}
        size="md"
      >
        {routineHistoryTarget && (
          <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
            {Array.from({ length: 14 }).map((_, i) => {
              const d = addDaysYmd(today, -i)
              const log = routineLogs.find((l) => l.routineId === routineHistoryTarget._id && l.date === d)
              const prog = computeRoutineProgress(routineHistoryTarget as RoutineLike, log as RoutineLogLike | undefined, d, today)
              return (
                <div key={d} className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/[0.03] text-xs">
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {d === today ? `${d} (Today)` : d}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-emerald-600">{prog.completedCount} done</span>
                    {prog.skippedCount > 0 && <span className="text-amber-600">{prog.skippedCount} skipped</span>}
                    {prog.missedCount > 0 && <span className="text-rose-600">{prog.missedCount} missed</span>}
                    <span className="font-semibold tabular-nums">{prog.percentage}%</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Modal>

      <UnsavedChangesDialog
        isOpen={showUnsaved}
        onContinueEditing={() => setShowUnsaved(false)}
        onSaveAsDraft={async () => {
          await draft.saveDraft()
          setShowUnsaved(false)
          setIsModalOpen(false)
        }}
        onDiscard={() => {
          draft.deleteDraft()
          setShowUnsaved(false)
          setIsModalOpen(false)
        }}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteHabit}
        title="Delete Habit"
        message={`"${deleteTarget?.name}" and all its history will be permanently deleted.`}
        confirmLabel="Delete"
        danger
        loading={deleting}
      />

      <ConfirmDialog
        isOpen={!!routineDeleteTarget}
        onClose={() => setRoutineDeleteTarget(null)}
        onConfirm={handleDeleteRoutine}
        title="Delete Routine"
        message={`"${routineDeleteTarget?.name}" and its routine logs will be permanently deleted.`}
        confirmLabel="Delete"
        danger
      />
    </div>
  )
}

/* ── Routine Card ───────────────────────────────────────────────────────────── */
function RoutineCard({
  routine,
  progress,
  togglingActivity,
  onActivityAction,
  onEdit,
  onDelete,
  onViewHistory,
}: {
  routine: Routine
  progress?: ReturnType<typeof computeRoutineProgress>
  togglingActivity: string | null
  onActivityAction: (r: Routine, activityId: string, status: 'completed' | 'skipped' | 'pending') => void
  onEdit: (r: Routine) => void
  onDelete: (r: Routine) => void
  onViewHistory: (r: Routine) => void
}) {
  const pct = progress?.percentage ?? 0
  return (
    <div className="glass rounded-2xl p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center text-lg shrink-0">
            {routine.icon}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              {routine.name}
            </h3>
            <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <span className="capitalize">{routine.type}</span>
              {routine.preferredTime && (
                <span className="inline-flex items-center gap-0.5">
                  <Clock size={10} /> {routine.preferredTime}
                </span>
              )}
              <span>
                {progress?.completedCount ?? 0}/{routine.activities.length} ({pct}%)
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onViewHistory(routine)}
            className="px-2 py-1 rounded-lg text-[11px] hover:bg-black/[0.05]"
            style={{ color: 'var(--text-secondary)' }}
          >
            History
          </button>
          <button
            type="button"
            onClick={() => onEdit(routine)}
            className="p-1.5 rounded-lg hover:bg-black/[0.05]"
            style={{ color: 'var(--text-faint)' }}
            aria-label={`Edit ${routine.name}`}
          >
            <Edit3 size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(routine)}
            className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500"
            style={{ color: 'var(--text-faint)' }}
            aria-label={`Delete ${routine.name}`}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full rounded-full bg-black/[0.06] overflow-hidden">
        <div className="h-full bg-indigo-500 rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>

      {/* Activities */}
      {routine.activities.length === 0 ? (
        <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
          No activities added yet. Edit this routine to add steps.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {routine.activities.map((act) => {
            const st = progress?.activityStatuses[act.id] ?? 'pending'
            const isBusy = togglingActivity === `${routine._id}:${act.id}`
            return (
              <div
                key={act.id}
                className={cn(
                  'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors',
                  st === 'completed'
                    ? 'bg-emerald-500/10'
                    : st === 'skipped'
                      ? 'bg-amber-500/10'
                      : 'bg-black/[0.025]',
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onActivityAction(routine, act.id, st === 'completed' ? 'pending' : 'completed')}
                    className={cn(
                      'w-5 h-5 rounded-md flex items-center justify-center border transition-all shrink-0',
                      st === 'completed' ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-black/20',
                    )}
                    aria-label={`Toggle ${act.title}`}
                  >
                    {st === 'completed' && <Check size={12} strokeWidth={3} />}
                  </button>
                  <span
                    className={cn('truncate', st === 'completed' && 'line-through opacity-75')}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {act.title}
                  </span>
                  {act.durationMinutes && (
                    <span className="text-[10px] shrink-0" style={{ color: 'var(--text-faint)' }}>
                      {act.durationMinutes}m
                    </span>
                  )}
                </div>
                {st !== 'completed' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onActivityAction(routine, act.id, st === 'skipped' ? 'pending' : 'skipped')}
                    className="text-[10px] px-1.5 py-0.5 rounded hover:bg-black/[0.05] shrink-0"
                    style={{ color: st === 'skipped' ? '#d97706' : 'var(--text-faint)' }}
                  >
                    {st === 'skipped' ? 'Skipped' : 'Skip'}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ── Habit Card ─────────────────────────────────────────────────────────────── */
function HabitCard({
  habit,
  stats,
  toggling,
  onToggleComplete,
  onSkip,
  onAddNote,
  onTogglePause,
  onEdit,
  onDelete,
}: {
  habit: Habit
  stats?: HabitStats
  toggling: boolean
  onToggleComplete: () => void
  onSkip: () => void
  onAddNote: () => void
  onTogglePause: () => void
  onEdit: (h: Habit) => void
  onDelete: (h: Habit) => void
}) {
  const catMeta = HABIT_CATEGORY_META[(habit.category ?? 'other') as HabitCategory] ?? HABIT_CATEGORY_META.other
  const streak = stats?.currentStreak ?? 0
  const bestStreak = stats?.longestStreak ?? 0
  const rate = stats?.completionPercentage ?? 0
  const completedToday = stats?.completedToday ?? false
  const skippedToday = stats?.skippedToday ?? false

  const scheduleLabel =
    habit.scheduleType === 'weekdays' && habit.scheduledDays?.length
      ? habit.scheduledDays.map((d) => WEEKDAY_LABELS[d]).join(', ')
      : habit.scheduleType === 'custom'
        ? habit.scheduledDays?.length
          ? habit.scheduledDays.map((d) => WEEKDAY_LABELS[d]).join(', ')
          : `Every ${habit.intervalDays ?? 2}d`
        : habit.frequency === 'weekly'
          ? 'Weekly'
          : 'Daily'

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className={cn(
        'glass rounded-2xl p-4 flex items-center gap-3.5 group transition-all',
        completedToday && 'border-indigo-500/20 bg-indigo-500/[0.035]',
        habit.paused && 'opacity-65',
      )}
    >
      <div
        className={cn(
          'w-11 h-11 rounded-xl flex items-center justify-center text-[20px] flex-shrink-0 transition-all',
          completedToday ? 'bg-indigo-500/15' : 'bg-black/[0.04]',
        )}
      >
        {habit.icon}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            {habit.name}
          </span>
          <span
            className="text-[10px] px-2 py-0.5 rounded-full font-medium"
            style={{ background: `${catMeta.color}1a`, color: catMeta.color }}
          >
            {catMeta.label}
          </span>
          {habit.paused && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-600 font-medium">
              Paused
            </span>
          )}
          {skippedToday && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 font-medium">
              Skipped today
            </span>
          )}
          {streak > 0 && (
            <span className="flex items-center gap-0.5 text-[11px] text-orange-500 font-semibold">
              <Flame size={11} /> {streak}d (best {bestStreak}d)
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 mt-1.5 flex-wrap">
          <div className="flex items-center gap-1.5">
            <div className="h-1.5 w-20 rounded-full overflow-hidden bg-black/[0.07]">
              <div
                className="h-full bg-indigo-500 rounded-full transition-all duration-500"
                style={{ width: `${rate}%` }}
              />
            </div>
            <span className="text-[10px] tabular-nums" style={{ color: 'var(--text-faint)' }}>
              {rate}%
            </span>
          </div>
          <span className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
            {scheduleLabel}
          </span>
          {habit.reminderEnabled && habit.reminderTime && (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-indigo-500">
              <Bell size={10} /> {habit.reminderTime}
            </span>
          )}
          {stats?.todayNote && (
            <span className="text-[10px] truncate max-w-[160px]" style={{ color: 'var(--text-muted)' }}>
              📝 {stats.todayNote}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1">
        <div className="flex gap-0.5 sm:opacity-0 sm:group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity touch-visible">
          {!habit.paused && !completedToday && (
            <button
              type="button"
              onClick={onSkip}
              className="p-1.5 rounded-lg hover:bg-amber-500/10 text-amber-600"
              aria-label={`Skip ${habit.name}`}
              title="Skip today"
            >
              <SkipForward size={12} />
            </button>
          )}
          <button
            type="button"
            onClick={onAddNote}
            className="p-1.5 rounded-lg hover:bg-black/[0.05]"
            style={{ color: 'var(--text-faint)' }}
            aria-label={`Note for ${habit.name}`}
            title="Completion note"
          >
            <StickyNote size={12} />
          </button>
          <button
            type="button"
            onClick={onTogglePause}
            className="p-1.5 rounded-lg hover:bg-black/[0.05]"
            style={{ color: 'var(--text-faint)' }}
            aria-label={habit.paused ? `Resume ${habit.name}` : `Pause ${habit.name}`}
            title={habit.paused ? 'Resume' : 'Pause'}
          >
            {habit.paused ? <Play size={12} /> : <Pause size={12} />}
          </button>
          <button
            type="button"
            onClick={() => onEdit(habit)}
            className="p-1.5 rounded-lg hover:bg-black/[0.05]"
            style={{ color: 'var(--text-faint)' }}
            aria-label={`Edit ${habit.name}`}
          >
            <Edit3 size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(habit)}
            className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500"
            style={{ color: 'var(--text-faint)' }}
            aria-label={`Delete ${habit.name}`}
          >
            <Trash2 size={12} />
          </button>
        </div>

        <motion.button
          type="button"
          onClick={onToggleComplete}
          disabled={toggling || habit.paused}
          whileTap={{ scale: 0.88 }}
          className={cn(
            'w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-200',
            completedToday
              ? 'bg-indigo-500 text-white shadow-[0_4px_14px_rgba(99,102,241,0.30)]'
              : 'glass hover:bg-black/[0.06]',
          )}
          style={!completedToday ? { color: 'var(--text-muted)' } : undefined}
          aria-label={`Toggle ${habit.name}`}
        >
          {toggling ? (
            <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
          ) : (
            <Check size={16} strokeWidth={completedToday ? 3 : 1.5} />
          )}
        </motion.button>
      </div>
    </motion.div>
  )
}
