'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Calendar, Clock, Edit3, Plus, Trash2 } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import {
  ORDERED_WEEKDAYS,
  detectTimetableConflicts,
  timeToMinutes,
  type TimetableClassType,
} from '@/lib/academic/timetable'

export interface TimetableEntryItem {
  _id: string
  dayOfWeek: number
  dayName: string
  startTime: string
  endTime: string
  subjectCode: string
  subjectName?: string
  roomNumber?: string
  classType: TimetableClassType
  groupCode?: string
  sourceFilename?: string
}

interface PositionedEntry extends TimetableEntryItem {
  topPct: number
  heightPct: number
  lane: number
  lanes: number
  hasOverlap: boolean
}

const TYPE_STYLES: Record<TimetableClassType, { badge: string; card: string; label: string }> = {
  L: {
    badge: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
    card: 'border-indigo-500/35 bg-indigo-500/[0.08]',
    label: 'Lecture',
  },
  P: {
    badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    card: 'border-emerald-500/35 bg-emerald-500/[0.08]',
    label: 'Practical',
  },
  T: {
    badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    card: 'border-amber-500/35 bg-amber-500/[0.08]',
    label: 'Tutorial',
  },
}

function layoutDayEntries(
  dayEntries: TimetableEntryItem[],
  gridStartMin: number,
  totalMinutes: number,
): PositionedEntry[] {
  const sorted = [...dayEntries].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))
  const active: Array<{ endMin: number; lane: number }> = []
  const placed: Array<TimetableEntryItem & { lane: number; hasOverlap: boolean }> = []

  for (const entry of sorted) {
    const startMin = timeToMinutes(entry.startTime)
    const endMin = timeToMinutes(entry.endTime)
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) continue

    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].endMin <= startMin) active.splice(i, 1)
    }

    const usedLanes = new Set(active.map((a) => a.lane))
    let lane = 0
    while (usedLanes.has(lane)) lane++
    const hasOverlap = active.length > 0
    active.push({ endMin, lane })
    placed.push({ ...entry, lane, hasOverlap })
  }

  return placed.map((item) => {
    const startMin = timeToMinutes(item.startTime)
    const endMin = timeToMinutes(item.endTime)
    const overlappingPeers = placed.filter(
      (p) => timeToMinutes(p.startTime) < endMin && startMin < timeToMinutes(p.endTime),
    )
    const maxLane = overlappingPeers.reduce((m, p) => Math.max(m, p.lane), 0)
    return {
      ...item,
      topPct: ((startMin - gridStartMin) / totalMinutes) * 100,
      heightPct: Math.max(3, ((endMin - startMin) / totalMinutes) * 100),
      lanes: maxLane + 1,
      hasOverlap: overlappingPeers.length > 1,
    }
  })
}

export function WeeklyTimetableGrid({
  semesterId,
  refreshKey = 0,
}: {
  semesterId?: string
  refreshKey?: number
}) {
  const { success, error: toastError } = useToast()
  const [entries, setEntries] = useState<TimetableEntryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedMobileDay, setSelectedMobileDay] = useState<number>(1)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [form, setForm] = useState({
    dayOfWeek: '1',
    startTime: '09:00',
    endTime: '09:50',
    subjectCode: '',
    subjectName: '',
    roomNumber: '',
    classType: 'L' as TimetableClassType,
    groupCode: 'All',
  })

  const loadEntries = useCallback(async () => {
    setLoading(true)
    try {
      const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
      const res = await fetch(`/api/academic/timetable${qs}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { entries?: TimetableEntryItem[] }
      setEntries(Array.isArray(data.entries) ? data.entries : [])
    } catch {
      // ignore offline
    } finally {
      setLoading(false)
    }
  }, [semesterId])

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

  const { gridStartHour, gridEndHour, hours } = useMemo(() => {
    if (entries.length === 0) {
      return { gridStartHour: 8, gridEndHour: 18, hours: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] }
    }
    let minM = 8 * 60
    let maxM = 17 * 60
    for (const e of entries) {
      const s = timeToMinutes(e.startTime)
      const en = timeToMinutes(e.endTime)
      if (Number.isFinite(s)) minM = Math.min(minM, s)
      if (Number.isFinite(en)) maxM = Math.max(maxM, en)
    }
    const startH = Math.max(0, Math.floor(minM / 60))
    const endH = Math.min(23, Math.ceil(maxM / 60))
    const hrs: number[] = []
    for (let h = startH; h < endH; h++) hrs.push(h)
    return { gridStartHour: startH, gridEndHour: endH, hours: hrs }
  }, [entries])

  const gridStartMin = gridStartHour * 60
  const totalMinutes = Math.max(60, (gridEndHour - gridStartHour) * 60)

  const openCreate = (dayOfWeek = 1) => {
    setEditingId(null)
    setForm({
      dayOfWeek: String(dayOfWeek),
      startTime: '09:00',
      endTime: '09:50',
      subjectCode: '',
      subjectName: '',
      roomNumber: '',
      classType: 'L',
      groupCode: 'All',
    })
    setModalOpen(true)
  }

  const openEdit = (entry: TimetableEntryItem) => {
    setEditingId(entry._id)
    setForm({
      dayOfWeek: String(entry.dayOfWeek),
      startTime: entry.startTime,
      endTime: entry.endTime,
      subjectCode: entry.subjectCode,
      subjectName: entry.subjectName || '',
      roomNumber: entry.roomNumber || '',
      classType: entry.classType,
      groupCode: entry.groupCode || '',
    })
    setModalOpen(true)
  }

  const saveEntry = async () => {
    if (!form.subjectCode.trim()) {
      toastError('Subject code is required.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        ...(semesterId ? { semesterId } : {}),
        dayOfWeek: Number(form.dayOfWeek),
        startTime: form.startTime,
        endTime: form.endTime,
        subjectCode: form.subjectCode.trim().toUpperCase(),
        subjectName: form.subjectName.trim(),
        roomNumber: form.roomNumber.trim(),
        classType: form.classType,
        groupCode: form.groupCode.trim(),
      }
      const res = await fetch('/api/academic/timetable', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save timetable slot')
      success(editingId ? 'Timetable slot updated & synced to Calendar' : 'Timetable slot added & synced to Calendar')
      setModalOpen(false)
      await loadEntries()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save slot')
    } finally {
      setSaving(false)
    }
  }

  const deleteEntry = async (id: string) => {
    try {
      const res = await fetch(`/api/academic/timetable?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete slot')
      success('Timetable slot removed')
      await loadEntries()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  const clearAllTimetable = async () => {
    try {
      const qs = semesterId ? `&semesterId=${encodeURIComponent(semesterId)}` : ''
      const res = await fetch(`/api/academic/timetable?replaceAll=true${qs}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to clear timetable')
      success('Existing timetable cleared')
      setConfirmClearOpen(false)
      await loadEntries()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to clear timetable')
    }
  }

  const mobileDayEntries = useMemo(
    () =>
      entries
        .filter((e) => e.dayOfWeek === selectedMobileDay)
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime)),
    [entries, selectedMobileDay],
  )

  return (
    <div className="glass rounded-2xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
            <Clock size={13} /> Weekly Academic Timetable ({entries.length} classes)
          </h3>
          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Synced to LifeFlow Calendar under the <span className="font-semibold">Class</span> category (kept separate from personal events).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/app/calendar"
            className="px-2.5 py-1.5 rounded-xl text-xs font-medium glass-subtle flex items-center gap-1.5 hover:opacity-85"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Calendar size={12} /> Open Calendar
          </a>
          {entries.length > 0 && (
            <GlassButton size="sm" variant="secondary" onClick={() => setConfirmClearOpen(true)}>
              Clear / Replace
            </GlassButton>
          )}
          <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => openCreate(1)}>
            Add Class
          </GlassButton>
        </div>
      </div>

      {(conflicts.overlaps.length > 0 || conflicts.duplicates.length > 0) && (
        <div className="rounded-xl px-3 py-2 border border-amber-500/35 bg-amber-500/[0.08] flex items-center gap-2 text-xs text-amber-600 dark:text-amber-300">
          <AlertTriangle size={14} className="shrink-0" />
          <span>
            {conflicts.overlaps.length > 0 && `${conflicts.overlaps.length} overlapping slot(s) detected. `}
            {conflicts.duplicates.length > 0 && `${conflicts.duplicates.length} duplicate slot(s) detected. `}
            Review and edit or remove conflicting entries.
          </span>
        </div>
      )}

      {loading ? (
        <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
          Loading weekly timetable...
        </p>
      ) : entries.length === 0 ? (
        <div className="rounded-xl p-6 text-center bg-black/[0.02] dark:bg-white/[0.02] space-y-2">
          <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            No timetable entries saved yet.
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Upload your LPU timetable in Smart Scan above or add classes manually.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop & Tablet Proportional 7-Day Weekly Grid */}
          <div className="hidden md:block overflow-x-auto">
            <div className="min-w-[820px]">
              {/* Day Headers */}
              <div className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))] border-b border-black/[0.08] dark:border-white/[0.08] pb-2 mb-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider px-1" style={{ color: 'var(--text-muted)' }}>
                  Time
                </div>
                {ORDERED_WEEKDAYS.map((d) => {
                  const count = entries.filter((e) => e.dayOfWeek === d.dayOfWeek).length
                  return (
                    <div key={d.dayOfWeek} className="px-1.5 flex items-center justify-between">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {d.short}
                      </span>
                      <span className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {count}
                      </span>
                    </div>
                  )
                })}
              </div>

              {/* Proportional Time Canvas */}
              <div className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))]">
                {/* Time Axis */}
                <div className="relative" style={{ height: `${hours.length * 64}px` }}>
                  {hours.map((h, i) => (
                    <div
                      key={h}
                      className="absolute left-0 right-1 text-[10px] tabular-nums -translate-y-1.5"
                      style={{
                        top: `${(i / hours.length) * 100}%`,
                        color: 'var(--text-muted)',
                      }}
                    >
                      {String(h).padStart(2, '0')}:00
                    </div>
                  ))}
                </div>

                {/* Monday..Sunday Columns */}
                {ORDERED_WEEKDAYS.map((d) => {
                  const dayEntries = entries.filter((e) => e.dayOfWeek === d.dayOfWeek)
                  const positioned = layoutDayEntries(dayEntries, gridStartMin, totalMinutes)
                  return (
                    <div
                      key={d.dayOfWeek}
                      className="relative border-l border-black/[0.06] dark:border-white/[0.06]"
                      style={{ height: `${hours.length * 64}px` }}
                    >
                      {/* Hourly Gridlines (empty periods visible) */}
                      {hours.map((h, i) => (
                        <div
                          key={h}
                          className="absolute left-0 right-0 border-t border-black/[0.05] dark:border-white/[0.05]"
                          style={{ top: `${(i / hours.length) * 100}%`, height: `${(1 / hours.length) * 100}%` }}
                        />
                      ))}

                      {positioned.map((item) => {
                        const style = TYPE_STYLES[item.classType] ?? TYPE_STYLES.L
                        const widthPct = 100 / item.lanes
                        const leftPct = item.lane * widthPct
                        return (
                          <div
                            key={item._id}
                            className={`absolute rounded-xl border px-1.5 py-1 overflow-hidden flex flex-col justify-between group transition-shadow hover:shadow-md ${style.card} ${
                              item.hasOverlap ? 'ring-1 ring-amber-500/70' : ''
                            }`}
                            style={{
                              top: `calc(${item.topPct}% + 1px)`,
                              height: `calc(${item.heightPct}% - 2px)`,
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                            }}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[11px] font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                                  {item.subjectCode}
                                </span>
                                <span className={`text-[9px] font-bold px-1 rounded ${style.badge} shrink-0`}>
                                  {item.classType}
                                </span>
                              </div>
                              <div className="text-[10px] tabular-nums truncate" style={{ color: 'var(--text-secondary)' }}>
                                {item.startTime}–{item.endTime}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1 text-[9.5px] truncate" style={{ color: 'var(--text-muted)' }}>
                              <span className="truncate">
                                {item.roomNumber ? `R:${item.roomNumber}` : ''}
                                {item.roomNumber && item.groupCode ? ' · ' : ''}
                                {item.groupCode ? `G:${item.groupCode}` : ''}
                              </span>
                              <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEdit(item)}
                                  aria-label={`Edit ${item.subjectCode}`}
                                  className="p-0.5 rounded hover:bg-black/10"
                                >
                                  <Edit3 size={10} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteEntry(item._id)}
                                  aria-label={`Delete ${item.subjectCode}`}
                                  className="p-0.5 rounded hover:bg-rose-500/20 text-rose-500"
                                >
                                  <Trash2 size={10} />
                                </button>
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Mobile Responsive Day Selector + List */}
          <div className="md:hidden space-y-2.5">
            <div className="flex gap-1 overflow-x-auto pb-1">
              {ORDERED_WEEKDAYS.map((d) => {
                const count = entries.filter((e) => e.dayOfWeek === d.dayOfWeek).length
                const active = selectedMobileDay === d.dayOfWeek
                return (
                  <button
                    key={d.dayOfWeek}
                    type="button"
                    onClick={() => setSelectedMobileDay(d.dayOfWeek)}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-all ${
                      active ? 'nav-active-pill text-indigo-600' : 'glass-subtle'
                    }`}
                  >
                    {d.short} ({count})
                  </button>
                )
              })}
            </div>

            {mobileDayEntries.length === 0 ? (
              <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                No classes scheduled on {ORDERED_WEEKDAYS.find((d) => d.dayOfWeek === selectedMobileDay)?.dayName}.
              </p>
            ) : (
              <div className="space-y-2">
                {mobileDayEntries.map((item) => {
                  const style = TYPE_STYLES[item.classType] ?? TYPE_STYLES.L
                  return (
                    <div key={item._id} className={`rounded-xl border p-3 flex items-center justify-between gap-2 ${style.card}`}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                            {item.subjectCode}
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${style.badge}`}>
                            {style.label} ({item.classType})
                          </span>
                        </div>
                        <p className="text-[11px] tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {item.startTime} – {item.endTime}
                          {item.roomNumber ? ` · Room ${item.roomNumber}` : ''}
                          {item.groupCode ? ` · Group ${item.groupCode}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => openEdit(item)} className="p-1.5 rounded-lg glass-subtle">
                          <Edit3 size={12} />
                        </button>
                        <button type="button" onClick={() => void deleteEntry(item._id)} className="p-1.5 rounded-lg glass-subtle text-rose-500">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Add / Edit Class Modal */}
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Edit Timetable Class' : 'Add Timetable Class'} size="md">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassSelect
              label="Weekday"
              value={form.dayOfWeek}
              onChange={(val) => setForm((p) => ({ ...p, dayOfWeek: val }))}
              options={ORDERED_WEEKDAYS.map((d) => ({ value: String(d.dayOfWeek), label: d.dayName }))}
            />
            <GlassSelect
              label="Class Type"
              value={form.classType}
              onChange={(val) => setForm((p) => ({ ...p, classType: val as TimetableClassType }))}
              options={[
                { value: 'L', label: 'Lecture (L)' },
                { value: 'P', label: 'Practical (P)' },
                { value: 'T', label: 'Tutorial (T)' },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <GlassInput label="Start Time" type="time" value={form.startTime} onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))} />
            <GlassInput label="End Time" type="time" value={form.endTime} onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Subject Code" value={form.subjectCode} onChange={(e) => setForm((p) => ({ ...p, subjectCode: e.target.value }))} placeholder="CSE316" />
            <GlassInput label="Subject Name (optional)" value={form.subjectName} onChange={(e) => setForm((p) => ({ ...p, subjectName: e.target.value }))} placeholder="Operating Systems" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <GlassInput label="Room Number" value={form.roomNumber} onChange={(e) => setForm((p) => ({ ...p, roomNumber: e.target.value }))} placeholder="34-601" />
            <GlassInput label="Group / Section" value={form.groupCode} onChange={(e) => setForm((p) => ({ ...p, groupCode: e.target.value }))} placeholder="All / 1 / 2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveEntry}>
              {editingId ? 'Save Changes' : 'Add Class'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Confirm Clear / Replace Modal */}
      <Modal isOpen={confirmClearOpen} onClose={() => setConfirmClearOpen(false)} title="Clear Existing Timetable?" size="sm">
        <div className="space-y-4">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            This will remove all {entries.length} academic timetable entries for this semester and their linked Class events from your LifeFlow Calendar. Personal events will not be affected.
          </p>
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setConfirmClearOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={clearAllTimetable}>Confirm Clear</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
