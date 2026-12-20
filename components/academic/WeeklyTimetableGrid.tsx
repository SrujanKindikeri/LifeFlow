'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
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

const MON_SAT_DAYS = [
  { value: '1', label: 'Monday', short: 'Mon', dayOfWeek: 1 },
  { value: '2', label: 'Tuesday', short: 'Tue', dayOfWeek: 2 },
  { value: '3', label: 'Wednesday', short: 'Wed', dayOfWeek: 3 },
  { value: '4', label: 'Thursday', short: 'Thu', dayOfWeek: 4 },
  { value: '5', label: 'Friday', short: 'Fri', dayOfWeek: 5 },
  { value: '6', label: 'Saturday', short: 'Sat', dayOfWeek: 6 },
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

  const [classModalOpen, setClassModalOpen] = useState(false)
  const [subjectModalOpen, setSubjectModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [subjectForm, setSubjectForm] = useState({ name: '', code: '' })
  const [form, setForm] = useState({
    dayOfWeek: '1',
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

  useEffect(() => {
    void loadEntries()
  }, [loadEntries, refreshKey])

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

  // Real-time overlap warning inside the Add/Edit Class modal
  const formOverlapWarning = useMemo(() => {
    const startMin = timeToMinutes(form.startTime)
    const endMin = timeToMinutes(form.endTime)
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return null
    const dayNum = Number(form.dayOfWeek)
    return entries.find(
      (e) =>
        e._id !== editingId &&
        e.dayOfWeek === dayNum &&
        timeToMinutes(e.startTime) < endMin &&
        startMin < timeToMinutes(e.endTime),
    )
  }, [entries, form.dayOfWeek, form.startTime, form.endTime, editingId])

  function openAddClassModal(dayOfWeek = 1) {
    setEditingId(null)
    setForm({
      dayOfWeek: String(dayOfWeek),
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

  async function handleSaveClass() {
    if (!form.subjectCode.trim()) {
      toastError('Subject code is required')
      return
    }
    const startMin = timeToMinutes(form.startTime)
    const endMin = timeToMinutes(form.endTime)
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      toastError('End time must be after start time')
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
          startTime: form.startTime,
          endTime: form.endTime,
          subjectCode: form.subjectCode.trim().toUpperCase(),
          subjectName: form.subjectName.trim() || undefined,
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
      success(editingId ? 'Class updated' : 'Class added to timetable')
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

  async function handleCreateSubject() {
    if (!subjectForm.name.trim() || !subjectForm.code.trim()) {
      toastError('Subject name and code are required')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'subject',
          semesterId,
          name: subjectForm.name.trim(),
          code: subjectForm.code.trim().toUpperCase(),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        toastError(data?.error ?? 'Failed to add subject')
        return
      }
      success(`Subject ${subjectForm.code.toUpperCase()} added`)
      setSubjectModalOpen(false)
      setSubjectForm({ name: '', code: '' })
    } catch {
      toastError('Failed to add subject')
    } finally {
      setSaving(false)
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
          <GlassButton size="sm" variant="secondary" icon={<BookOpen size={14} />} onClick={() => setSubjectModalOpen(true)}>
            Add Subject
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
            await loadEntries()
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

      {/* Main 2-Column Layout: Left = Weekly Timetable (Mon-Sat), Right = Next Class */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 space-y-3">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-36 rounded-2xl animate-pulse" style={{ background: 'rgba(0,0,0,0.04)' }} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {MON_SAT_DAYS.map((day) => {
                const dayEntries = entries
                  .filter((e) => e.dayOfWeek === day.dayOfWeek)
                  .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))
                return (
                  <GlassCard key={day.dayOfWeek} padding="md" className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                        {day.label}
                      </h3>
                      <button
                        type="button"
                        onClick={() => openAddClassModal(day.dayOfWeek)}
                        className="text-xs font-medium px-2 py-1 rounded-lg hover:bg-black/[0.05]"
                        style={{ color: 'var(--accent-text)' }}
                      >
                        + Add
                      </button>
                    </div>

                    {dayEntries.length === 0 ? (
                      <p className="text-xs py-3" style={{ color: 'var(--text-faint)' }}>
                        No classes scheduled
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {dayEntries.map((entry) => {
                          const color = pickSubjectColor(entry.subjectCode, entry.color)
                          return (
                            <div
                              key={entry._id}
                              className="rounded-xl p-2.5 border border-black/[0.06] dark:border-white/[0.08] flex items-start justify-between gap-2"
                              style={{ borderLeftWidth: 4, borderLeftColor: color, background: 'rgba(0,0,0,0.02)' }}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                  {entry.subjectName ? `${entry.subjectName} (${entry.subjectCode})` : entry.subjectCode}
                                </p>
                                <p className="text-[11px] mt-0.5 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                  <Clock size={11} /> {entry.startTime} – {entry.endTime}
                                </p>
                                {(entry.facultyName || entry.roomNumber) && (
                                  <p className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-faint)' }}>
                                    {[entry.facultyName, entry.roomNumber].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                              </div>
                              <div className={`flex items-center gap-1 shrink-0 ${editMode ? '' : 'opacity-80'}`}>
                                <button
                                  type="button"
                                  onClick={() => openEditClassModal(entry)}
                                  className="p-1 rounded-lg hover:bg-black/[0.06]"
                                  style={{ color: 'var(--text-muted)' }}
                                  aria-label={`Edit ${entry.subjectCode}`}
                                >
                                  <Edit3 size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteClass(entry._id)}
                                  className="p-1 rounded-lg hover:bg-red-50"
                                  style={{ color: 'var(--danger)' }}
                                  aria-label={`Delete ${entry.subjectCode}`}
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
                )
              })}
            </div>
          )}
        </div>

        {/* Right Section: Next Class & Today's Remaining Classes */}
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
              label="Subject Code"
              placeholder="e.g. CS201"
              value={form.subjectCode}
              onChange={(e) => setForm((p) => ({ ...p, subjectCode: e.target.value }))}
            />
          </div>
          <GlassSelect
            label="Day"
            value={form.dayOfWeek}
            onChange={(v) => setForm((p) => ({ ...p, dayOfWeek: v }))}
            options={MON_SAT_DAYS.map((d) => ({ value: d.value, label: d.label }))}
          />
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
          {formOverlapWarning && (
            <p className="text-xs text-amber-600 flex items-center gap-1">
              <AlertTriangle size={13} /> Overlaps with {formOverlapWarning.subjectCode} ({formOverlapWarning.startTime}–{formOverlapWarning.endTime})
            </p>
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

      {/* Add Subject Modal */}
      <Modal
        isOpen={subjectModalOpen}
        onClose={() => setSubjectModalOpen(false)}
        title="Add Subject"
        size="sm"
      >
        <div className="flex flex-col gap-3">
          <GlassInput
            label="Subject Name"
            placeholder="e.g. Operating Systems"
            value={subjectForm.name}
            onChange={(e) => setSubjectForm((p) => ({ ...p, name: e.target.value }))}
          />
          <GlassInput
            label="Subject Code"
            placeholder="e.g. CS301"
            value={subjectForm.code}
            onChange={(e) => setSubjectForm((p) => ({ ...p, code: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton size="sm" variant="ghost" onClick={() => setSubjectModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton size="sm" variant="primary" loading={saving} onClick={() => void handleCreateSubject()}>
              Add Subject
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
