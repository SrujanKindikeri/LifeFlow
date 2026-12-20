'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Calendar,
  Clock,
  Edit3,
  MapPin,
  Plus,
  Trash2,
  UserCheck,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import {
  detectTimetableConflicts,
  timeToMinutes,
  type TimetableClassType,
} from '@/lib/academic/timetable'
import { TimetableImageImport } from './TimetableImageImport'

export interface TimetableEntryItem {
  _id: string
  dayOfWeek: number
  dayName: string
  startTime: string
  endTime: string
  subjectCode: string
  subjectName?: string
  roomNumber?: string
  facultyName?: string
  academicTerm?: string
  color?: string
  classType: TimetableClassType
  groupCode?: string
  sourceFilename?: string
}

export interface TimetableSubjectItem {
  _id: string
  semesterId: string
  name: string
  code: string
  facultyName?: string
}

interface AttendanceSummaryItem {
  subjectId: string
  percentage: number
  totalCountedClasses: number
}

const MON_FRI_DAYS = [
  { value: '1', label: 'Monday', short: 'Mon', dayOfWeek: 1 },
  { value: '2', label: 'Tuesday', short: 'Tue', dayOfWeek: 2 },
  { value: '3', label: 'Wednesday', short: 'Wed', dayOfWeek: 3 },
  { value: '4', label: 'Thursday', short: 'Thu', dayOfWeek: 4 },
  { value: '5', label: 'Friday', short: 'Fri', dayOfWeek: 5 },
]

const MON_SAT_DAYS = [
  ...MON_FRI_DAYS,
  { value: '6', label: 'Saturday', short: 'Sat', dayOfWeek: 6 },
]

const ALL_WEEKDAY_CHIPS = [
  ...MON_SAT_DAYS,
  { value: '0', label: 'Sunday', short: 'Sun', dayOfWeek: 0 },
]

const SUBJECT_COLOR_PALETTE = [
  '#4f46e5',
  '#059669',
  '#d97706',
  '#db2777',
  '#0284c7',
  '#7c3aed',
]

function pickSubjectColor(code: string, explicitColor?: string): string {
  if (explicitColor) return explicitColor
  let hash = 0
  for (let i = 0; i < code.length; i++) {
    hash = (hash * 31 + code.charCodeAt(i)) >>> 0
  }
  return SUBJECT_COLOR_PALETTE[hash % SUBJECT_COLOR_PALETTE.length]
}

function getNowInTimezone(tz: string): { dayOfWeek: number; currentMinutes: number; ymd: string } {
  try {
    const now = new Date()
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
    const ymd = `${get('year')}-${get('month')}-${get('day')}`
    const dayOfWeek = new Date(`${ymd}T00:00:00Z`).getUTCDay()
    const h = Number(get('hour')) % 24
    const m = Number(get('minute'))
    return { dayOfWeek, currentMinutes: h * 60 + m, ymd }
  } catch {
    const d = new Date()
    return {
      dayOfWeek: d.getDay(),
      currentMinutes: d.getHours() * 60 + d.getMinutes(),
      ymd: d.toISOString().slice(0, 10),
    }
  }
}

function formatCountdown(minsUntil: number): string {
  if (minsUntil <= 0) return 'In progress'
  const h = Math.floor(minsUntil / 60)
  const m = minsUntil % 60
  if (h > 0) return `Starts in ${h}h ${m}m`
  return `Starts in ${m}m`
}

export function WeeklyTimetableGrid({
  semesterId,
  refreshKey = 0,
  onEntriesCountChange,
}: {
  semesterId?: string
  refreshKey?: number
  onEntriesCountChange?: (count: number) => void
}) {
  const { success, error: toastError } = useToast()
  const [entries, setEntries] = useState<TimetableEntryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [editMode, setEditMode] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [mobileSelectedDay, setMobileSelectedDay] = useState<number>(() => {
    const dow = new Date().getDay()
    return dow >= 1 && dow <= 5 ? dow : 1
  })

  const [classModalOpen, setClassModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Subjects panel state (displayed directly below Next Class)
  const [subjects, setSubjects] = useState<TimetableSubjectItem[]>([])
  const [attendanceBySubject, setAttendanceBySubject] = useState<Map<string, AttendanceSummaryItem>>(new Map())
  const [subjectModalOpen, setSubjectModalOpen] = useState(false)
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null)
  const [subjectForm, setSubjectForm] = useState({ name: '', code: '', facultyName: '' })
  const [savingSubject, setSavingSubject] = useState(false)

  const [form, setForm] = useState({
    dayOfWeek: '1',
    daysOfWeek: [1] as number[],
    repeatDaysOfWeek: [] as number[],
    startTime: '09:00',
    endTime: '09:50',
    subjectCode: '',
    subjectName: '',
    roomNumber: '',
    facultyName: '',
    color: SUBJECT_COLOR_PALETTE[0],
    classType: 'L' as TimetableClassType,
  })

  useEffect(() => {
    fetchAuthMeOnce()
      .then((res) => {
        const tz = (res.data?.user as { timezone?: string } | undefined)?.timezone
        if (tz) setTimezone(tz)
      })
      .catch(() => {})
  }, [])

  const loadEntries = useCallback(async () => {
    setLoading(true)
    try {
      const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
      const res = await fetch(`/api/academic/timetable${qs}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { entries?: TimetableEntryItem[] }
      const next = Array.isArray(data.entries) ? data.entries : []
      setEntries(next)
      onEntriesCountChange?.(next.length)
    } catch {
      // ignore offline
    } finally {
      setLoading(false)
    }
  }, [semesterId, onEntriesCountChange])

  const loadSubjectsAndAttendance = useCallback(async () => {
    try {
      const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
      const [foundRes, attRes] = await Promise.all([
        fetch(`/api/academic/foundation${qs}`, { cache: 'no-store' }),
        fetch(`/api/academic/attendance${qs}`, { cache: 'no-store' }).catch(() => null),
      ])
      if (foundRes.ok) {
        const fData = (await foundRes.json()) as { subjects?: TimetableSubjectItem[] }
        setSubjects(Array.isArray(fData.subjects) ? fData.subjects : [])
      }
      if (attRes?.ok) {
        const aData = (await attRes.json()) as { summaries?: AttendanceSummaryItem[] }
        const map = new Map<string, AttendanceSummaryItem>()
        for (const s of aData.summaries ?? []) {
          map.set(s.subjectId, s)
        }
        setAttendanceBySubject(map)
      }
    } catch {
      // ignore offline
    }
  }, [semesterId])

  useEffect(() => {
    void loadEntries()
    void loadSubjectsAndAttendance()
  }, [loadEntries, loadSubjectsAndAttendance, refreshKey])

  const conflicts = useMemo(
    () =>
      detectTimetableConflicts(
        entries.map((e) => ({
          id: e._id,
          dayOfWeek: e.dayOfWeek,
          dayName: e.dayName,
          startTime: e.startTime,
          endTime: e.endTime,
          subjectCode: e.subjectCode,
          subjectName: e.subjectName,
          roomNumber: e.roomNumber,
          classType: e.classType,
          groupCode: e.groupCode,
        })),
      ),
    [entries],
  )

  const timetableSubjectSuggestions = useMemo(() => {
    const normCode = (v?: string | null) => (v ?? '').trim().replace(/\s+/g, '').toUpperCase()
    const normName = (v?: string | null) => (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

    const byKey = new Map<
      string,
      {
        key: string
        code: string
        name: string
        facultyName: string
        sessionCount: number
      }
    >()

    for (const entry of entries) {
      const code = (entry.subjectCode ?? '').trim().toUpperCase()
      const name = (entry.subjectName ?? '').trim() || code
      const nCode = normCode(code)
      const nName = normName(name)
      const key = nCode || nName
      if (!key) continue

      const existing = byKey.get(key)
      const fac = (entry.facultyName ?? '').trim()
      if (existing) {
        existing.sessionCount += 1
        if (!existing.facultyName && fac) existing.facultyName = fac
        if (existing.name === existing.code && name && name !== code) existing.name = name
      } else {
        byKey.set(key, {
          key,
          code,
          name,
          facultyName: fac,
          sessionCount: 1,
        })
      }
    }

    return Array.from(byKey.values())
      .map((item) => {
        const nCode = normCode(item.code)
        const nName = normName(item.name)
        const existingSubject =
          subjects.find((s) => (nCode && normCode(s.code) === nCode) || (nName && normName(s.name) === nName)) ??
          null
        return {
          ...item,
          existingSubject,
        }
      })
      .sort((a, b) => Number(Boolean(a.existingSubject)) - Number(Boolean(b.existingSubject)))
  }, [entries, subjects])

  const { todayClasses, nextClass, nextClassCountdown, remainingClasses, completedTodayCount } =
    useMemo(() => {
      const { dayOfWeek, currentMinutes } = getNowInTimezone(timezone)
      const todays = entries
        .filter((e) => e.dayOfWeek === dayOfWeek)
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))

      const completed = todays.filter((e) => timeToMinutes(e.endTime) <= currentMinutes).length
      const remaining = todays.filter((e) => timeToMinutes(e.endTime) > currentMinutes)
      const next = remaining[0] ?? null
      const minsUntil = next ? timeToMinutes(next.startTime) - currentMinutes : 0

      return {
        todayClasses: todays,
        nextClass: next,
        nextClassCountdown: next ? formatCountdown(minsUntil) : null,
        remainingClasses: remaining,
        completedTodayCount: completed,
      }
    }, [entries, timezone])

  const uniqueTimeSlots = useMemo(() => {
    const map = new Map<string, { key: string; startTime: string; endTime: string }>()
    for (const e of entries) {
      if (e.dayOfWeek < 1 || e.dayOfWeek > 5) continue
      const key = `${e.startTime}-${e.endTime}`
      if (!map.has(key)) {
        map.set(key, { key, startTime: e.startTime, endTime: e.endTime })
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        timeToMinutes(a.startTime) - timeToMinutes(b.startTime) ||
        timeToMinutes(a.endTime) - timeToMinutes(b.endTime),
    )
  }, [entries])

  // Real-time overlap warning across all selected days inside the Add/Edit Class modal
  const formOverlapConflicts = useMemo(() => {
    const startMin = timeToMinutes(form.startTime)
    const endMin = timeToMinutes(form.endTime)
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return []
    const targetDays = editingId
      ? Array.from(new Set([Number(form.dayOfWeek), ...form.repeatDaysOfWeek]))
      : form.daysOfWeek
    const list: Array<{ dayName: string; entry: TimetableEntryItem }> = []
    for (const dayNum of targetDays) {
      const match = entries.find(
        (e) =>
          e._id !== editingId &&
          e.dayOfWeek === dayNum &&
          timeToMinutes(e.startTime) < endMin &&
          startMin < timeToMinutes(e.endTime),
      )
      if (match) {
        const dayLabel = ALL_WEEKDAY_CHIPS.find((d) => d.dayOfWeek === dayNum)?.label ?? `Day ${dayNum}`
        list.push({ dayName: dayLabel, entry: match })
      }
    }
    return list
  }, [entries, form.dayOfWeek, form.daysOfWeek, form.repeatDaysOfWeek, form.startTime, form.endTime, editingId])

  function openAddClassModal(dayOfWeek = 1) {
    setEditingId(null)
    setForm({
      dayOfWeek: String(dayOfWeek),
      daysOfWeek: [dayOfWeek],
      repeatDaysOfWeek: [],
      startTime: '09:00',
      endTime: '09:50',
      subjectCode: '',
      subjectName: '',
      roomNumber: '',
      facultyName: '',
      color: SUBJECT_COLOR_PALETTE[entries.length % SUBJECT_COLOR_PALETTE.length],
      classType: 'L',
    })
    setClassModalOpen(true)
  }

  function openEditClassModal(entry: TimetableEntryItem) {
    setEditingId(entry._id)
    setForm({
      dayOfWeek: String(entry.dayOfWeek),
      daysOfWeek: [entry.dayOfWeek],
      repeatDaysOfWeek: [],
      startTime: entry.startTime,
      endTime: entry.endTime,
      subjectCode: entry.subjectCode,
      subjectName: entry.subjectName ?? '',
      roomNumber: entry.roomNumber ?? '',
      facultyName: entry.facultyName ?? '',
      color: pickSubjectColor(entry.subjectCode, entry.color),
      classType: entry.classType,
    })
    setClassModalOpen(true)
  }

  function toggleDayChip(dayNum: number) {
    if (editingId) {
      if (dayNum === Number(form.dayOfWeek)) return
      setForm((p) => ({
        ...p,
        repeatDaysOfWeek: p.repeatDaysOfWeek.includes(dayNum)
          ? p.repeatDaysOfWeek.filter((d) => d !== dayNum)
          : [...p.repeatDaysOfWeek, dayNum],
      }))
      return
    }
    setForm((p) => {
      const exists = p.daysOfWeek.includes(dayNum)
      const next = exists ? p.daysOfWeek.filter((d) => d !== dayNum) : [...p.daysOfWeek, dayNum]
      return { ...p, daysOfWeek: next }
    })
  }

  async function handleSaveClass() {
    const cleanName = form.subjectName.trim()
    const rawCode = form.subjectCode.trim().toUpperCase()
    if (!cleanName && !rawCode) {
      toastError('Subject name is required')
      return
    }
    const derivedCode =
      rawCode ||
      cleanName
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 8) ||
      'CLASS'
    const startMin = timeToMinutes(form.startTime)
    const endMin = timeToMinutes(form.endTime)
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      toastError('End time must be after start time')
      return
    }

    const selectedDays = editingId ? [Number(form.dayOfWeek)] : form.daysOfWeek
    if (selectedDays.length === 0) {
      toastError('Select at least one day of the week')
      return
    }
    if (formOverlapConflicts.length > 0) {
      const first = formOverlapConflicts[0]
      toastError(`Overlaps on ${first.dayName} with ${first.entry.subjectCode} (${first.entry.startTime}–${first.entry.endTime})`)
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/academic/timetable', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          ...(semesterId ? { semesterId } : {}),
          dayOfWeek: Number(form.dayOfWeek),
          ...(!editingId ? { daysOfWeek: form.daysOfWeek } : {}),
          startTime: form.startTime,
          endTime: form.endTime,
          subjectCode: derivedCode,
          subjectName: cleanName || undefined,
          roomNumber: form.roomNumber.trim() || undefined,
          facultyName: form.facultyName.trim() || undefined,
          color: form.color,
          classType: form.classType,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toastError(data?.error ?? 'Failed to save class')
        return
      }

      if (editingId && form.repeatDaysOfWeek.length > 0) {
        const repeatRes = await fetch('/api/academic/timetable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(semesterId ? { semesterId } : {}),
            daysOfWeek: form.repeatDaysOfWeek,
            startTime: form.startTime,
            endTime: form.endTime,
            subjectCode: derivedCode,
            subjectName: cleanName || undefined,
            roomNumber: form.roomNumber.trim() || undefined,
            facultyName: form.facultyName.trim() || undefined,
            color: form.color,
            classType: form.classType,
          }),
        })
        if (!repeatRes.ok) {
          const rData = await repeatRes.json().catch(() => null)
          toastError(rData?.error ?? 'Updated class, but could not repeat on some days')
          await loadEntries()
          return
        }
      }

      success(
        editingId
          ? form.repeatDaysOfWeek.length > 0
            ? `Class updated and repeated on ${form.repeatDaysOfWeek.length} more day(s)`
            : 'Class updated'
          : form.daysOfWeek.length > 1
            ? `Class added across ${form.daysOfWeek.length} days`
            : 'Class added to timetable',
      )
      setClassModalOpen(false)
      await loadEntries()
    } catch {
      toastError('Failed to save class')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteClass(id: string) {
    try {
      const res = await fetch(`/api/academic/timetable?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error()
      success('Class removed')
      await loadEntries()
    } catch {
      toastError('Failed to delete class')
    }
  }

  async function handleSaveSubject() {
    if (!subjectForm.name.trim() || !subjectForm.code.trim()) {
      toastError('Subject name and code are required')
      return
    }
    if (!semesterId && !editingSubjectId) {
      toastError('Please select or create a semester first')
      return
    }
    setSavingSubject(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: editingSubjectId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editingSubjectId
            ? {
                entity: 'subject',
                id: editingSubjectId,
                data: {
                  name: subjectForm.name.trim(),
                  code: subjectForm.code.trim().toUpperCase(),
                  facultyName: subjectForm.facultyName.trim() || undefined,
                },
              }
            : {
                entity: 'subject',
                data: {
                  semesterId,
                  name: subjectForm.name.trim(),
                  code: subjectForm.code.trim().toUpperCase(),
                  facultyName: subjectForm.facultyName.trim() || undefined,
                },
              },
        ),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toastError(data?.error ?? 'Failed to save subject')
        return
      }
      success(editingSubjectId ? 'Subject updated' : 'Subject added')
      setSubjectModalOpen(false)
      setEditingSubjectId(null)
      setSubjectForm({ name: '', code: '', facultyName: '' })
      await loadSubjectsAndAttendance()
    } catch {
      toastError('Failed to save subject')
    } finally {
      setSavingSubject(false)
    }
  }

  async function handleDeleteSubject(id: string) {
    try {
      const res = await fetch(`/api/academic/foundation?entity=subject&id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error()
      success('Subject removed')
      await loadSubjectsAndAttendance()
    } catch {
      toastError('Failed to remove subject')
    }
  }

  return (
    <div className="space-y-4">
      {/* Simple Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => openAddClassModal(1)}>
            Add Class
          </GlassButton>
          <GlassButton size="sm" variant="secondary" onClick={() => setShowImport((v) => !v)}>
            {showImport ? 'Hide Import' : 'Import Timetable'}
          </GlassButton>
          <GlassButton
            size="sm"
            variant={editMode ? 'primary' : 'ghost'}
            icon={<Edit3 size={14} />}
            onClick={() => setEditMode((v) => !v)}
          >
            {editMode ? 'Done Editing' : 'Edit Timetable'}
          </GlassButton>
        </div>
        <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Weekly classes: <strong>{entries.length}</strong> · Today: <strong>{completedTodayCount}/{todayClasses.length}</strong> completed
        </div>
      </div>

      {showImport && (
        <TimetableImageImport
          semesterId={semesterId}
          entries={entries}
          onScheduleSaved={async () => {
            setShowImport(false)
            await Promise.all([loadEntries(), loadSubjectsAndAttendance()])
          }}
          onOpenAddClass={() => openAddClassModal(1)}
        />
      )}

      {conflicts.overlaps.length > 0 && (
        <GlassCard padding="sm" className="flex items-center gap-2.5 border border-amber-500/30 bg-amber-500/[0.06]">
          <AlertTriangle size={15} className="text-amber-600 shrink-0" />
          <p className="text-xs text-amber-800 dark:text-amber-200">
            {conflicts.overlaps.length} overlapping timetable slot{conflicts.overlaps.length === 1 ? '' : 's'} detected.
          </p>
        </GlassCard>
      )}

      {/* Main Section: Medium-Size Responsive Weekly Timetable */}
      <div className="min-w-0">
        {loading ? (
          <GlassCard padding="sm" className="space-y-2.5">
            <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-8 rounded-lg animate-pulse" style={{ background: 'rgba(0,0,0,0.04)' }} />
              ))}
            </div>
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-16 rounded-lg animate-pulse" style={{ background: 'rgba(0,0,0,0.03)' }} />
            ))}
          </GlassCard>
        ) : (
          <GlassCard padding="none" className="overflow-hidden">
            {/* Mobile (< 768px): Weekday Selector + Compact Daily Schedule */}
            <div className="md:hidden">
              <div className="grid grid-cols-5 gap-1 p-2 border-b border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03]">
                {MON_FRI_DAYS.map((day) => {
                  const active = mobileSelectedDay === day.dayOfWeek
                  const count = entries.filter((e) => e.dayOfWeek === day.dayOfWeek).length
                  return (
                    <button
                      key={day.dayOfWeek}
                      type="button"
                      onClick={() => setMobileSelectedDay(day.dayOfWeek)}
                      className={`px-1.5 py-1.5 rounded-lg text-center transition-colors ${
                        active
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                      }`}
                      style={active ? undefined : { color: 'var(--text-primary)' }}
                    >
                      <span className="block text-[11px] font-bold">{day.short}</span>
                      <span
                        className={`block text-[10px] tabular-nums ${
                          active ? 'text-blue-100' : ''
                        }`}
                        style={active ? undefined : { color: 'var(--text-muted)' }}
                      >
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="p-2.5 space-y-2">
                {(() => {
                  const dayEntries = entries
                    .filter((e) => e.dayOfWeek === mobileSelectedDay)
                    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))
                  if (dayEntries.length === 0) {
                    const dayLabel = MON_FRI_DAYS.find((d) => d.dayOfWeek === mobileSelectedDay)?.label ?? 'this day'
                    return (
                      <p className="py-6 text-center text-xs" style={{ color: 'var(--text-faint)' }}>
                        No classes scheduled for {dayLabel}.
                      </p>
                    )
                  }
                  return dayEntries.map((entry) => {
                    const color = pickSubjectColor(entry.subjectCode, entry.color)
                    return (
                      <div
                        key={entry._id}
                        className="rounded-lg p-2.5 border border-black/[0.07] dark:border-white/[0.09] bg-white/95 dark:bg-slate-900/75 flex flex-col gap-0.5"
                        style={{ borderLeftWidth: 3, borderLeftColor: color }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p
                              className="text-xs font-semibold leading-snug break-words"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {entry.subjectName || entry.subjectCode}
                            </p>
                            {entry.subjectName && (
                              <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                                {entry.subjectCode}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditClassModal(entry)}
                              className="p-1 rounded hover:bg-black/[0.06]"
                              style={{ color: 'var(--text-muted)' }}
                              aria-label={`Edit ${entry.subjectCode}`}
                            >
                              <Edit3 size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteClass(entry._id)}
                              className="p-1 rounded hover:bg-red-50"
                              style={{ color: 'var(--danger)' }}
                              aria-label={`Delete ${entry.subjectCode}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        <p className="text-[11px] flex items-center gap-1 tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          <Clock size={11} className="shrink-0" /> {entry.startTime} – {entry.endTime}
                        </p>
                        {entry.facultyName && (
                          <p className="text-[11px] leading-snug break-words" style={{ color: 'var(--text-secondary)' }}>
                            {entry.facultyName}
                          </p>
                        )}
                        {entry.roomNumber && (
                          <p className="text-[11px] leading-snug break-words" style={{ color: 'var(--text-faint)' }}>
                            Room {entry.roomNumber}
                          </p>
                        )}
                      </div>
                    )
                  })
                })()}
              </div>
            </div>

            {/* Tablet (768px+), Laptop (1024px+), Desktop (1200px+): Unified CSS Grid Timetable */}
            <div className="hidden md:block overflow-x-auto scroll-smooth">
              <div className="min-w-[790px] lg:min-w-0 divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {/* Header Row */}
                <div className="grid grid-cols-[70px_repeat(5,minmax(142px,1fr))] lg:grid-cols-[74px_repeat(5,minmax(0,1fr))] xl:grid-cols-[84px_repeat(5,minmax(0,1fr))] bg-black/[0.02] dark:bg-white/[0.03]">
                  <div
                    className="sticky left-0 z-10 px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider border-r border-black/[0.06] dark:border-white/[0.08] bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm flex items-center"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Time
                  </div>
                  {MON_FRI_DAYS.map((day) => {
                    const dayCount = entries.filter((e) => e.dayOfWeek === day.dayOfWeek).length
                    return (
                      <div
                        key={day.dayOfWeek}
                        className="px-2.5 py-2 border-r last:border-r-0 border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-1 min-w-0"
                      >
                        <span
                          className="text-[clamp(0.7rem,0.85vw,0.78rem)] font-bold uppercase tracking-wider truncate"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {day.label}
                        </span>
                        <span
                          className="text-[10px] font-medium tabular-nums px-1.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] shrink-0"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {dayCount}
                        </span>
                      </div>
                    )
                  })}
                </div>

                {/* Time Rows */}
                {uniqueTimeSlots.length === 0 ? (
                  <div className="px-6 py-8 text-center text-xs" style={{ color: 'var(--text-faint)' }}>
                    No classes scheduled Monday–Friday. Click <strong>+ Add Class</strong> or <strong>Import Timetable</strong> to build your weekly schedule.
                  </div>
                ) : (
                  uniqueTimeSlots.map((slot) => (
                    <div
                      key={slot.key}
                      className="grid grid-cols-[70px_repeat(5,minmax(142px,1fr))] lg:grid-cols-[74px_repeat(5,minmax(0,1fr))] xl:grid-cols-[84px_repeat(5,minmax(0,1fr))] transition-colors hover:bg-black/[0.01] dark:hover:bg-white/[0.01]"
                    >
                      <div className="sticky left-0 z-10 px-2.5 py-2.5 border-r border-black/[0.06] dark:border-white/[0.08] bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm flex flex-col justify-center">
                        <span
                          className="text-[clamp(0.68rem,0.8vw,0.75rem)] font-semibold tabular-nums leading-tight"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {slot.startTime}
                        </span>
                        <span
                          className="text-[clamp(0.625rem,0.72vw,0.7rem)] tabular-nums mt-0.5 leading-tight"
                          style={{ color: 'var(--text-faint)' }}
                        >
                          {slot.endTime}
                        </span>
                      </div>

                      {MON_FRI_DAYS.map((day) => {
                        const cellEntries = entries
                          .filter(
                            (e) =>
                              e.dayOfWeek === day.dayOfWeek &&
                              e.startTime === slot.startTime &&
                              e.endTime === slot.endTime,
                          )
                          .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode))

                        return (
                          <div
                            key={`${slot.key}-${day.dayOfWeek}`}
                            className="p-1.5 border-r last:border-r-0 border-black/[0.06] dark:border-white/[0.08] min-w-0 flex flex-col justify-center"
                          >
                            {cellEntries.length === 0 ? (
                              <div
                                className="py-2 text-center text-[11px] select-none"
                                style={{ color: 'var(--text-faint)' }}
                              >
                                —
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                {cellEntries.map((entry) => {
                                  const color = pickSubjectColor(entry.subjectCode, entry.color)
                                  return (
                                    <div
                                      key={entry._id}
                                      className="rounded-lg p-2 border border-black/[0.07] dark:border-white/[0.09] bg-white/95 dark:bg-slate-900/75 hover:shadow-sm hover:border-black/[0.12] dark:hover:border-white/[0.16] transition-all flex flex-col gap-0.5 min-w-0"
                                      style={{ borderLeftWidth: 3, borderLeftColor: color }}
                                    >
                                      <div className="flex items-start justify-between gap-1">
                                        <p
                                          className="text-[clamp(0.7rem,0.82vw,0.78rem)] font-semibold leading-tight break-words min-w-0 flex-1"
                                          style={{ color: 'var(--text-primary)' }}
                                        >
                                          {entry.subjectName || entry.subjectCode}
                                        </p>
                                        <div className={`flex items-center gap-0.5 shrink-0 ${editMode ? '' : 'opacity-80'}`}>
                                          <button
                                            type="button"
                                            onClick={() => openEditClassModal(entry)}
                                            className="p-0.5 rounded hover:bg-black/[0.06]"
                                            style={{ color: 'var(--text-muted)' }}
                                            aria-label={`Edit ${entry.subjectCode}`}
                                          >
                                            <Edit3 size={11} />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteClass(entry._id)}
                                            className="p-0.5 rounded hover:bg-red-50"
                                            style={{ color: 'var(--danger)' }}
                                            aria-label={`Delete ${entry.subjectCode}`}
                                          >
                                            <Trash2 size={11} />
                                          </button>
                                        </div>
                                      </div>

                                      {entry.subjectName && (
                                        <p
                                          className="text-[clamp(0.64rem,0.74vw,0.7rem)] font-medium leading-tight"
                                          style={{ color: 'var(--text-muted)' }}
                                        >
                                          {entry.subjectCode}
                                        </p>
                                      )}

                                      <p
                                        className="text-[clamp(0.64rem,0.74vw,0.7rem)] flex items-center gap-1 tabular-nums leading-tight mt-0.5"
                                        style={{ color: 'var(--text-muted)' }}
                                      >
                                        <Clock size={10} className="shrink-0" /> {entry.startTime}–{entry.endTime}
                                      </p>

                                      {entry.facultyName && (
                                        <p
                                          className="text-[clamp(0.64rem,0.74vw,0.7rem)] leading-tight break-words"
                                          style={{ color: 'var(--text-secondary)' }}
                                        >
                                          {entry.facultyName}
                                        </p>
                                      )}

                                      {entry.roomNumber && (
                                        <p
                                          className="text-[clamp(0.625rem,0.7vw,0.68rem)] leading-tight break-words"
                                          style={{ color: 'var(--text-faint)' }}
                                        >
                                          Room {entry.roomNumber}
                                        </p>
                                      )}
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>
          </GlassCard>
        )}
      </div>

      {/* Supporting Panels Below Timetable: Next Class + Subjects */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <GlassCard padding="md" className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <Calendar size={15} /> Next Class
              </h2>
              {nextClassCountdown && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                  {nextClassCountdown}
                </span>
              )}
            </div>

            {nextClass ? (
              <div
                className="rounded-xl p-3.5 border border-black/[0.08] space-y-1.5"
                style={{
                  borderLeftWidth: 4,
                  borderLeftColor: pickSubjectColor(nextClass.subjectCode, nextClass.color),
                  background: 'rgba(79,70,229,0.04)',
                }}
              >
                <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {nextClass.subjectName ?? nextClass.subjectCode}
                </p>
                <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  {nextClass.subjectCode} · {nextClass.startTime} – {nextClass.endTime}
                </p>
                {nextClass.facultyName && (
                  <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                    <UserCheck size={12} /> {nextClass.facultyName}
                  </p>
                )}
                {nextClass.roomNumber && (
                  <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                    <MapPin size={12} /> {nextClass.roomNumber}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs py-2" style={{ color: 'var(--text-faint)' }}>
                No upcoming classes remaining today.
              </p>
            )}

            <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Today&apos;s Remaining ({remainingClasses.length})
              </p>
              {remainingClasses.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
                  All scheduled classes for today are complete.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {remainingClasses.map((c) => (
                    <div key={c._id} className="flex items-center justify-between text-xs py-1">
                      <span className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                        {c.subjectName ?? c.subjectCode}
                      </span>
                      <span className="shrink-0 ml-2" style={{ color: 'var(--text-muted)' }}>
                        {c.startTime}–{c.endTime}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </GlassCard>

          {/* Subjects Panel directly below Next Class */}
          <GlassCard padding="md" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Subjects ({subjects.length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  setEditingSubjectId(null)
                  setSubjectForm({ name: '', code: '', facultyName: '' })
                  setSubjectModalOpen(true)
                }}
                className="text-xs font-semibold px-2 py-1 rounded-lg hover:bg-black/[0.05] inline-flex items-center gap-1"
                style={{ color: 'var(--accent-text)' }}
              >
                <Plus size={12} /> Add Subject
              </button>
            </div>

            {subjects.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--text-faint)' }}>
                No subjects added yet.
              </p>
            ) : (
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                {subjects.map((sub) => {
                  const weeklyCount = entries.filter(
                    (e) => e.subjectCode.toUpperCase() === sub.code.toUpperCase(),
                  ).length
                  const att = attendanceBySubject.get(sub._id)
                  const hasAtt = att && att.totalCountedClasses > 0

                  return (
                    <div key={sub._id} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {sub.name}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                            {sub.code}
                          </span>
                        </div>
                        <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {[
                            sub.facultyName || null,
                            `${weeklyCount} ${weeklyCount === 1 ? 'class' : 'classes'}/wk`,
                            hasAtt ? `${att.percentage}% attendance` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSubjectId(sub._id)
                            setSubjectForm({
                              name: sub.name,
                              code: sub.code,
                              facultyName: sub.facultyName ?? '',
                            })
                            setSubjectModalOpen(true)
                          }}
                          className="p-1 rounded-lg hover:bg-black/[0.05]"
                          style={{ color: 'var(--text-muted)' }}
                          aria-label={`Edit ${sub.code}`}
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSubject(sub._id)}
                          className="p-1 rounded-lg hover:bg-red-50"
                          style={{ color: 'var(--danger)' }}
                          aria-label={`Remove ${sub.code}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </GlassCard>
      </div>

      {/* Add / Edit Class Modal */}
      <Modal
        isOpen={classModalOpen}
        onClose={() => setClassModalOpen(false)}
        title={editingId ? 'Edit Class' : 'Add Class'}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Subject Name"
              placeholder="e.g. Data Structures"
              value={form.subjectName}
              onChange={(e) => setForm((p) => ({ ...p, subjectName: e.target.value }))}
            />
            <GlassInput
              label="Subject Code (optional)"
              placeholder="e.g. CS201"
              value={form.subjectCode}
              onChange={(e) => setForm((p) => ({ ...p, subjectCode: e.target.value }))}
            />
          </div>
          {editingId && (
            <GlassSelect
              label="Day"
              value={form.dayOfWeek}
              onChange={(v) => setForm((p) => ({ ...p, dayOfWeek: v }))}
              options={ALL_WEEKDAY_CHIPS.map((d) => ({ value: d.value, label: d.label }))}
            />
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium block" style={{ color: 'var(--text-secondary)' }}>
              {editingId ? 'Also repeat this class on:' : 'Repeat this class on:'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_WEEKDAY_CHIPS.map((d) => {
                const isPrimaryEditDay = Boolean(editingId) && d.dayOfWeek === Number(form.dayOfWeek)
                const active = editingId
                  ? isPrimaryEditDay || form.repeatDaysOfWeek.includes(d.dayOfWeek)
                  : form.daysOfWeek.includes(d.dayOfWeek)
                return (
                  <button
                    key={d.dayOfWeek}
                    type="button"
                    disabled={isPrimaryEditDay}
                    onClick={() => toggleDayChip(d.dayOfWeek)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-black/15 dark:border-white/15 hover:bg-black/[0.04]'
                    } ${isPrimaryEditDay ? 'opacity-70 cursor-default' : ''}`}
                    style={!active ? { color: 'var(--text-secondary)' } : undefined}
                  >
                    {d.short}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <GlassInput
              label="Start Time"
              type="time"
              value={form.startTime}
              onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
            />
            <GlassInput
              label="End Time"
              type="time"
              value={form.endTime}
              onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Room (optional)"
              placeholder="e.g. B-204"
              value={form.roomNumber}
              onChange={(e) => setForm((p) => ({ ...p, roomNumber: e.target.value }))}
            />
            <GlassInput
              label="Faculty (optional)"
              placeholder="e.g. Dr. Rao"
              value={form.facultyName}
              onChange={(e) => setForm((p) => ({ ...p, facultyName: e.target.value }))}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Color:</span>
            {SUBJECT_COLOR_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setForm((p) => ({ ...p, color: c }))}
                className={`w-5 h-5 rounded-full ${form.color === c ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white' : ''}`}
                style={{ backgroundColor: c }}
                aria-label={`Select color ${c}`}
              />
            ))}
          </div>
          {formOverlapConflicts.length > 0 && (
            <div className="space-y-1">
              {formOverlapConflicts.map((c) => (
                <p key={c.dayName} className="text-xs text-amber-600 flex items-center gap-1">
                  <AlertTriangle size={13} /> {c.dayName}: overlaps with {c.entry.subjectCode} ({c.entry.startTime}–{c.entry.endTime})
                </p>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton size="sm" variant="ghost" onClick={() => setClassModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton size="sm" variant="primary" loading={saving} onClick={() => void handleSaveClass()}>
              {editingId ? 'Save Changes' : 'Add Class'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Add / Edit Subject Modal */}
      <Modal
        isOpen={subjectModalOpen}
        onClose={() => {
          setSubjectModalOpen(false)
          setEditingSubjectId(null)
        }}
        title={editingSubjectId ? 'Edit Subject' : 'Add Subject'}
        size="sm"
      >
        <div className="flex flex-col gap-3">
          {!editingSubjectId && timetableSubjectSuggestions.length > 0 && (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-900/40 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                  Detected from Timetable
                </p>
                <span className="text-[11px] text-slate-400">Click to pre-fill or edit</span>
              </div>
              <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-0.5">
                {timetableSubjectSuggestions.map((item) => {
                  const isAdded = Boolean(item.existingSubject)
                  const missingFaculty = isAdded && !item.existingSubject?.facultyName?.trim()
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        if (item.existingSubject) {
                          setEditingSubjectId(item.existingSubject._id)
                          setSubjectForm({
                            name: item.existingSubject.name,
                            code: item.existingSubject.code,
                            facultyName: item.existingSubject.facultyName ?? item.facultyName ?? '',
                          })
                        } else {
                          setSubjectForm({
                            name: item.name,
                            code: item.code,
                            facultyName: item.facultyName,
                          })
                        }
                      }}
                      className="w-full text-left flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-slate-700/60 bg-white dark:bg-slate-800/70 px-2.5 py-1.5 hover:border-indigo-300 dark:hover:border-indigo-500/60 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.existingSubject?.name ?? item.name}
                          </span>
                          {item.code && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                              {item.code}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.existingSubject?.facultyName || item.facultyName || 'Faculty not set'} ·{' '}
                          {item.sessionCount} {item.sessionCount === 1 ? 'class' : 'classes'}/wk
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                          isAdded
                            ? missingFaculty
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                            : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
                        }`}
                      >
                        {isAdded ? (missingFaculty ? 'Added · Add faculty' : 'Added') : 'Use'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <GlassInput
            label="Subject Name"
            placeholder="e.g. Data Structures"
            value={subjectForm.name}
            onChange={(e) => setSubjectForm((p) => ({ ...p, name: e.target.value }))}
          />
          <GlassInput
            label="Subject Code"
            placeholder="e.g. CS201"
            value={subjectForm.code}
            onChange={(e) => setSubjectForm((p) => ({ ...p, code: e.target.value }))}
          />
          <GlassInput
            label="Faculty Name (optional)"
            placeholder="e.g. Dr. Rao"
            value={subjectForm.facultyName}
            onChange={(e) => setSubjectForm((p) => ({ ...p, facultyName: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton
              size="sm"
              variant="ghost"
              onClick={() => {
                setSubjectModalOpen(false)
                setEditingSubjectId(null)
              }}
            >
              Cancel
            </GlassButton>
            <GlassButton
              size="sm"
              variant="primary"
              loading={savingSubject}
              onClick={() => void handleSaveSubject()}
            >
              {editingSubjectId ? 'Save Changes' : 'Add Subject'}
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
