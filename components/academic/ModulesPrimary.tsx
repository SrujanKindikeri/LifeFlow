'use client'

import { useState } from 'react'
import { Plus, Trash2, Check, AlertTriangle, Calendar, FileText, BookOpen, Pencil } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { calculateAttendanceSummary, type AttendanceRecordLike, type AttendanceStatus } from '@/lib/academic/engine'
import { WeeklyTimetableGrid } from './WeeklyTimetableGrid'
import { AttendancePromptsBanner } from './AttendancePromptsBanner'
import type {
  AcademicAssignmentItem,
  AcademicExamItem,
  AcademicInstitutionItem,
  AcademicScheduleSlot,
  AcademicSemesterItem,
  AcademicSubjectItem,
} from './types'

// ── MODULE 1: ACADEMIC MANAGER ────────────────────────────────────────────────
export function AcademicManagerModule({
  institutions,
  semesters,
  subjects,
  activeSemesterId,
  onSelectSemester,
  onRefresh,
}: {
  institutions: AcademicInstitutionItem[]
  semesters: AcademicSemesterItem[]
  subjects: AcademicSubjectItem[]
  activeSemesterId: string
  onSelectSemester: (id: string) => void
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [instModal, setInstModal] = useState(false)
  const [semModal, setSemModal] = useState(false)
  const [subModal, setSubModal] = useState(false)
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [instForm, setInstForm] = useState({
    name: '',
    department: '',
    program: '',
    courseDurationYears: '4',
    enrollmentNumber: '',
    attendanceTargetPercent: '75',
    maxGpaScale: '10',
  })
  const [semForm, setSemForm] = useState({
    academicYear: '2026-27',
    name: '',
    startDate: '',
    endDate: '',
    status: 'active',
    isActive: true,
  })
  const [subForm, setSubForm] = useState({
    name: '',
    code: '',
    subjectType: 'core',
    credits: '4',
    facultyName: '',
    facultyContact: '',
    classSchedule: '',
    section: '',
    attendanceTargetOverride: '',
    description: '',
    progressPercent: '0',
    scheduleSlots: [] as AcademicScheduleSlot[],
  })
  const [slotDraft, setSlotDraft] = useState<AcademicScheduleSlot>({
    dayOfWeek: 1,
    startTime: '09:00',
    endTime: '10:00',
    room: '',
    classType: 'lecture',
    section: '',
  })

  async function saveInstitution() {
    if (!instForm.name.trim()) return toastError('University/Institution name is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'institution',
          data: {
            name: instForm.name.trim(),
            department: instForm.department.trim(),
            program: instForm.program.trim(),
            courseDurationYears: Number(instForm.courseDurationYears) || 4,
            enrollmentNumber: instForm.enrollmentNumber.trim(),
            attendanceTargetPercent: Number(instForm.attendanceTargetPercent) || 75,
            maxGpaScale: Number(instForm.maxGpaScale) || 10,
            isCurrent: true,
          },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save institution')
      success('Institution saved')
      setInstModal(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  async function saveSemester() {
    if (!semForm.name.trim() || !semForm.academicYear.trim()) {
      return toastError('Academic year and semester name are required')
    }
    setSaving(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'semester',
          data: {
            institutionId: institutions[0]?._id ?? null,
            ...semForm,
          },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to create semester')
      success('Semester added')
      setSemModal(false)
      if (d.semester?._id) onSelectSemester(d.semester._id)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  function openNewSubjectModal() {
    setEditingSubjectId(null)
    setSubForm({
      name: '',
      code: '',
      subjectType: 'core',
      credits: '4',
      facultyName: '',
      facultyContact: '',
      classSchedule: '',
      section: '',
      attendanceTargetOverride: '',
      description: '',
      progressPercent: '0',
      scheduleSlots: [],
    })
    setSubModal(true)
  }

  function openEditSubjectModal(sub: AcademicSubjectItem) {
    setEditingSubjectId(sub._id)
    setSubForm({
      name: sub.name,
      code: sub.code,
      subjectType: sub.subjectType,
      credits: String(sub.credits),
      facultyName: sub.facultyName || '',
      facultyContact: sub.facultyContact || '',
      classSchedule: sub.classSchedule || '',
      section: sub.section || '',
      attendanceTargetOverride: sub.attendanceTargetOverride ? String(sub.attendanceTargetOverride) : '',
      description: sub.description || '',
      progressPercent: String(sub.progressPercent ?? 0),
      scheduleSlots: sub.scheduleSlots ?? [],
    })
    setSubModal(true)
  }

  async function saveSubject() {
    if (!activeSemesterId) return toastError('Create or select a semester first')
    if (!subForm.name.trim() || !subForm.code.trim()) {
      return toastError('Subject name and code are required')
    }
    setSaving(true)
    try {
      const payload = {
        semesterId: activeSemesterId,
        name: subForm.name.trim(),
        code: subForm.code.trim().toUpperCase(),
        subjectType: subForm.subjectType,
        credits: Number(subForm.credits) || 0,
        facultyName: subForm.facultyName.trim(),
        facultyContact: subForm.facultyContact.trim(),
        classSchedule: subForm.classSchedule.trim(),
        section: subForm.section.trim(),
        attendanceTargetOverride: subForm.attendanceTargetOverride
          ? Math.min(100, Math.max(1, Number(subForm.attendanceTargetOverride)))
          : null,
        description: subForm.description.trim(),
        progressPercent: Number(subForm.progressPercent) || 0,
        scheduleSlots: subForm.scheduleSlots,
      }
      const res = await fetch('/api/academic/foundation', {
        method: editingSubjectId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          editingSubjectId
            ? { entity: 'subject', id: editingSubjectId, data: payload }
            : { entity: 'subject', data: payload },
        ),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save subject')
      success(editingSubjectId ? 'Subject updated' : 'Subject added')
      setSubModal(false)
      setEditingSubjectId(null)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save subject')
    } finally {
      setSaving(false)
    }
  }

  async function updateSubjectProgress(sub: AcademicSubjectItem, nextPct: number) {
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'subject', id: sub._id, data: { progressPercent: nextPct } }),
      })
      if (!res.ok) throw new Error()
      await onRefresh()
    } catch {
      toastError('Failed to update progress')
    }
  }

  async function deleteEntity(entity: 'institution' | 'semester' | 'subject', id: string) {
    try {
      const res = await fetch(`/api/academic/foundation?entity=${entity}&id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      success('Deleted')
      await onRefresh()
    } catch {
      toastError('Failed to delete')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Academic Manager
        </h2>
        <div className="flex flex-wrap gap-2">
          <GlassButton size="sm" variant="secondary" onClick={() => setInstModal(true)}>
            <Plus size={13} /> University
          </GlassButton>
          <GlassButton size="sm" variant="secondary" onClick={() => setSemModal(true)}>
            <Plus size={13} /> Semester
          </GlassButton>
          <GlassButton size="sm" variant="primary" onClick={openNewSubjectModal}>
            <Plus size={13} /> Subject
          </GlassButton>
        </div>
      </div>

      {/* Institutions & Semesters */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Universities &amp; Programs ({institutions.length})
          </h3>
          {institutions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
              Add your university, department, program, and attendance/GPA policy.
            </p>
          ) : (
            institutions.map((inst) => (
              <div key={inst._id} className="flex items-start justify-between p-2.5 rounded-xl bg-black/[0.03] text-xs">
                <div>
                  <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{inst.name}</p>
                  <p style={{ color: 'var(--text-muted)' }}>
                    {[inst.program, inst.department, inst.enrollmentNumber].filter(Boolean).join(' · ') || 'Configured'}
                  </p>
                  <p className="text-[11px] mt-0.5 text-indigo-500">
                    Attendance Target: {inst.attendanceTargetPercent}% · GPA Scale: {inst.maxGpaScale}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteEntity('institution', inst._id)}
                  className="p-1 text-red-500 hover:bg-red-500/10 rounded"
                  aria-label={`Delete ${inst.name}`}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Academic Years &amp; Semesters ({semesters.length})
          </h3>
          {semesters.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
              Create semesters to organize subjects, attendance, exams, and historical GPA.
            </p>
          ) : (
            semesters.map((sem) => (
              <div
                key={sem._id}
                onClick={() => onSelectSemester(sem._id)}
                className={cn(
                  'flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-all text-xs border',
                  activeSemesterId === sem._id ? 'border-indigo-500 bg-indigo-500/[0.07]' : 'border-transparent bg-black/[0.03]',
                )}
              >
                <div>
                  <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {sem.name} ({sem.academicYear})
                  </p>
                  <p className="text-[11px] capitalize" style={{ color: 'var(--text-muted)' }}>
                    Status: {sem.status} {sem.startDate ? `· ${sem.startDate}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void deleteEntity('semester', sem._id)
                  }}
                  className="p-1 text-red-500 hover:bg-red-500/10 rounded"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Subjects List */}
      <div className="glass rounded-2xl p-4 flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          Subjects in Selected Semester ({subjects.length})
        </h3>
        {subjects.length === 0 ? (
          <EmptyState
            icon="📚"
            title="No subjects in this semester"
            description="Add subjects with credits, faculty info, and class schedule."
            action={
              <GlassButton size="sm" variant="primary" onClick={() => setSubModal(true)}>
                <Plus size={13} /> Add Subject
              </GlassButton>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {subjects.map((sub) => (
              <div key={sub._id} className="p-3.5 rounded-xl bg-black/[0.03] flex flex-col gap-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-600">
                        {sub.code}
                      </span>
                      <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {sub.name}
                      </span>
                    </div>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                      {sub.credits} credits · {sub.subjectType}
                      {sub.section ? ` · Sec ${sub.section}` : ''}
                      {sub.facultyName ? ` · ${sub.facultyName}` : ''}
                      {sub.attendanceTargetOverride ? ` · Min ${sub.attendanceTargetOverride}%` : ''}
                      {sub.classSchedule ? ` · ${sub.classSchedule}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditSubjectModal(sub)}
                      className="p-1 text-indigo-600 hover:bg-indigo-500/10 rounded"
                      aria-label={`Edit ${sub.code}`}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteEntity('subject', sub._id)}
                      className="p-1 text-red-500 hover:bg-red-500/10 rounded"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1.5 rounded-full bg-black/[0.08] overflow-hidden">
                    <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${sub.progressPercent}%` }} />
                  </div>
                  <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {sub.progressPercent}%
                  </span>
                  <button
                    type="button"
                    onClick={() => void updateSubjectProgress(sub, Math.min(100, sub.progressPercent + 10))}
                    className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-600 font-medium"
                  >
                    +10%
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Weekly Academic Timetable (Proportional Mon–Sun Grid) */}
      <WeeklyTimetableGrid semesterId={activeSemesterId || undefined} />

      {/* Institution Modal */}
      <Modal isOpen={instModal} onClose={() => setInstModal(false)} title="Add University / Institution" size="md">
        <div className="flex flex-col gap-3">
          <GlassInput label="University / Institution Name" value={instForm.name} onChange={(e) => setInstForm((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. National Institute of Technology" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Program / Degree" value={instForm.program} onChange={(e) => setInstForm((p) => ({ ...p, program: e.target.value }))} placeholder="B.Tech CSE" />
            <GlassInput label="Department / School" value={instForm.department} onChange={(e) => setInstForm((p) => ({ ...p, department: e.target.value }))} placeholder="Computer Science" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <GlassInput label="Duration (Yrs)" type="number" value={instForm.courseDurationYears} onChange={(e) => setInstForm((p) => ({ ...p, courseDurationYears: e.target.value }))} />
            <GlassInput label="Attendance Target %" type="number" value={instForm.attendanceTargetPercent} onChange={(e) => setInstForm((p) => ({ ...p, attendanceTargetPercent: e.target.value }))} />
            <GlassInput label="Max GPA Scale" type="number" value={instForm.maxGpaScale} onChange={(e) => setInstForm((p) => ({ ...p, maxGpaScale: e.target.value }))} />
          </div>
          <GlassInput label="Enrollment / Roll ID" value={instForm.enrollmentNumber} onChange={(e) => setInstForm((p) => ({ ...p, enrollmentNumber: e.target.value }))} />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setInstModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveInstitution}>Save Institution</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Semester Modal */}
      <Modal isOpen={semModal} onClose={() => setSemModal(false)} title="Add Semester" size="md">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Academic Year" value={semForm.academicYear} onChange={(e) => setSemForm((p) => ({ ...p, academicYear: e.target.value }))} placeholder="2026-27" />
            <GlassInput label="Semester Name" value={semForm.name} onChange={(e) => setSemForm((p) => ({ ...p, name: e.target.value }))} placeholder="Semester 5 / Fall 2026" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <GlassInput label="Start Date" type="date" value={semForm.startDate} onChange={(e) => setSemForm((p) => ({ ...p, startDate: e.target.value }))} />
            <GlassInput label="End Date" type="date" value={semForm.endDate} onChange={(e) => setSemForm((p) => ({ ...p, endDate: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setSemModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveSemester}>Add Semester</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Subject Modal */}
      <Modal isOpen={subModal} onClose={() => setSubModal(false)} title={editingSubjectId ? 'Edit Subject & Timetable' : 'Add Subject'} size="lg">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Subject Name" value={subForm.name} onChange={(e) => setSubForm((p) => ({ ...p, name: e.target.value }))} placeholder="Operating Systems" />
            <GlassInput label="Subject Code" value={subForm.code} onChange={(e) => setSubForm((p) => ({ ...p, code: e.target.value }))} placeholder="CSE316" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <GlassSelect label="Type" value={subForm.subjectType} onChange={(v) => setSubForm((p) => ({ ...p, subjectType: v }))} options={[
              { value: 'core', label: 'Core' },
              { value: 'elective', label: 'Elective' },
              { value: 'lab', label: 'Lab' },
              { value: 'project', label: 'Project' },
            ]} />
            <GlassInput label="Credits" type="number" value={subForm.credits} onChange={(e) => setSubForm((p) => ({ ...p, credits: e.target.value }))} />
            <GlassInput label="Section / Batch" value={subForm.section} onChange={(e) => setSubForm((p) => ({ ...p, section: e.target.value }))} placeholder="K23AB" />
            <GlassInput label="Min Attendance %" type="number" value={subForm.attendanceTargetOverride} onChange={(e) => setSubForm((p) => ({ ...p, attendanceTargetOverride: e.target.value }))} placeholder="75" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassInput label="Faculty Name" value={subForm.facultyName} onChange={(e) => setSubForm((p) => ({ ...p, facultyName: e.target.value }))} />
            <GlassInput label="Faculty Contact" value={subForm.facultyContact} onChange={(e) => setSubForm((p) => ({ ...p, facultyContact: e.target.value }))} />
            <GlassInput label="Progress %" type="number" value={subForm.progressPercent} onChange={(e) => setSubForm((p) => ({ ...p, progressPercent: e.target.value }))} />
          </div>

          {/* Timetable Slots Builder */}
          <div className="rounded-xl p-3 bg-black/[0.03] flex flex-col gap-2">
            <p className="text-xs font-semibold">Weekly Timetable Slots</p>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
              <GlassSelect
                label="Day"
                value={String(slotDraft.dayOfWeek)}
                onChange={(v) => setSlotDraft((p) => ({ ...p, dayOfWeek: Number(v) }))}
                options={[
                  { value: '1', label: 'Mon' },
                  { value: '2', label: 'Tue' },
                  { value: '3', label: 'Wed' },
                  { value: '4', label: 'Thu' },
                  { value: '5', label: 'Fri' },
                  { value: '6', label: 'Sat' },
                  { value: '0', label: 'Sun' },
                ]}
              />
              <GlassInput label="Start" type="time" value={slotDraft.startTime} onChange={(e) => setSlotDraft((p) => ({ ...p, startTime: e.target.value }))} />
              <GlassInput label="End" type="time" value={slotDraft.endTime} onChange={(e) => setSlotDraft((p) => ({ ...p, endTime: e.target.value }))} />
              <GlassSelect
                label="Type"
                value={slotDraft.classType || 'lecture'}
                onChange={(v) => setSlotDraft((p) => ({ ...p, classType: v as 'lecture' | 'tutorial' | 'practical' }))}
                options={[
                  { value: 'lecture', label: 'Lecture' },
                  { value: 'tutorial', label: 'Tutorial' },
                  { value: 'practical', label: 'Practical' },
                ]}
              />
              <GlassInput label="Room / Block" value={slotDraft.room || ''} onChange={(e) => setSlotDraft((p) => ({ ...p, room: e.target.value }))} placeholder="34-201" />
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => setSubForm((p) => ({ ...p, scheduleSlots: [...p.scheduleSlots, slotDraft] }))}
              >
                + Slot
              </GlassButton>
            </div>
            {subForm.scheduleSlots.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {subForm.scheduleSlots.map((sl, idx) => {
                  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                  return (
                    <span key={idx} className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-700">
                      {dayNames[sl.dayOfWeek]} {sl.startTime}-{sl.endTime} {sl.room ? `(${sl.room})` : ''}
                      <button
                        type="button"
                        onClick={() => setSubForm((p) => ({ ...p, scheduleSlots: p.scheduleSlots.filter((_, i) => i !== idx) }))}
                        className="text-red-500 font-bold"
                      >
                        ×
                      </button>
                    </span>
                  )
                })}
              </div>
            )}
          </div>

          <GlassInput label="Schedule Summary (optional)" value={subForm.classSchedule} onChange={(e) => setSubForm((p) => ({ ...p, classSchedule: e.target.value }))} placeholder="Mon/Wed/Fri 10:00 AM" />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setSubModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveSubject}>Save Subject</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}

// ── MODULE 2: ATTENDANCE TRACKER ──────────────────────────────────────────────
export function AttendanceModule({
  subjects,
  records,
  activeSemesterId,
  targetPercent,
  countExcusedAsPresent,
  today,
  onMarkOfflineFallback,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  records: Array<AttendanceRecordLike & { _id: string; note?: string }>
  activeSemesterId: string
  targetPercent: number
  countExcusedAsPresent: boolean
  today: string
  onMarkOfflineFallback: (payload: { subjectId: string; semesterId: string; date: string; sessionLabel: string; status: AttendanceStatus }) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [subjectId, setSubjectId] = useState(subjects[0]?._id ?? '')
  const [date, setDate] = useState(today)
  const [sessionLabel, setSessionLabel] = useState('Lecture 1')
  const [status, setStatus] = useState<AttendanceStatus>('present')
  const [customTarget, setCustomTarget] = useState(String(targetPercent))
  const [simAttend, setSimAttend] = useState('0')
  const [simMiss, setSimMiss] = useState('0')
  const [saving, setSaving] = useState(false)

  const defaultTarget = Number(customTarget) || targetPercent
  const simPlusAttend = Math.max(0, Number(simAttend) || 0)
  const simPlusMiss = Math.max(0, Number(simMiss) || 0)

  // 7-day trend from recorded dates
  const [y, m, d] = today.split('-').map(Number)
  const sevenDaysAgo = new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10)
  const recentRecords = records.filter((r) => r.date >= sevenDaysAgo && r.date <= today)
  const recentPresent = recentRecords.filter((r) => r.status === 'present' || (countExcusedAsPresent && r.status === 'excused')).length
  const recentAbsent = recentRecords.filter((r) => r.status === 'absent').length

  async function submitAttendance() {
    const targetSub = subjectId || subjects[0]?._id
    if (!targetSub || !activeSemesterId) return toastError('Select a subject first')
    setSaving(true)
    const payload = { subjectId: targetSub, semesterId: activeSemesterId, date, sessionLabel: sessionLabel.trim() || 'Session 1', status }
    try {
      const res = await fetch('/api/academic/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to record attendance')
      success('Attendance recorded')
      await onRefresh()
    } catch (e) {
      if (e instanceof TypeError) {
        await onMarkOfflineFallback(payload)
        success('Recorded offline — will sync automatically')
      } else {
        toastError(e instanceof Error ? e.message : 'Failed to record attendance')
      }
    } finally {
      setSaving(false)
    }
  }

  async function deleteRecord(id: string) {
    try {
      const res = await fetch(`/api/academic/attendance?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      await onRefresh()
    } catch {
      toastError('Failed to delete record')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Attendance Tracker
        </h2>
        <div className="flex items-center gap-2 text-xs">
          <span style={{ color: 'var(--text-muted)' }}>Target %:</span>
          <input
            type="number"
            min={1}
            max={100}
            value={customTarget}
            onChange={(e) => setCustomTarget(e.target.value)}
            className="w-16 px-2 py-1 rounded-lg border border-black/15 text-xs bg-transparent"
          />
        </div>
      </div>

      {/* Post-Class Timetable Attendance Confirmations & Today's Schedule */}
      <AttendancePromptsBanner onUpdated={onRefresh} />

      {/* Record Form */}
      {subjects.length === 0 ? (
        <EmptyState icon="📋" title="No subjects found" description="Add subjects in Academic Manager to track attendance." />
      ) : (
        <div className="glass rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
          <GlassSelect
            label="Subject"
            value={subjectId || subjects[0]?._id || ''}
            onChange={setSubjectId}
            options={subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))}
          />
          <GlassInput label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <GlassInput label="Session" value={sessionLabel} onChange={(e) => setSessionLabel(e.target.value)} placeholder="Lecture 1" />
          <GlassSelect
            label="Status"
            value={status}
            onChange={(v) => setStatus(v as AttendanceStatus)}
            options={[
              { value: 'present', label: 'Present' },
              { value: 'absent', label: 'Absent' },
              { value: 'excused', label: 'Excused' },
              { value: 'cancelled', label: 'Cancelled' },
              { value: 'holiday', label: 'Holiday' },
            ]}
          />
          <GlassButton variant="primary" loading={saving} onClick={submitAttendance}>
            Record
          </GlassButton>
        </div>
      )}

      {/* Subject Summaries + Consecutive Classes Calculator */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {subjects.map((sub) => {
          const subTarget = sub.attendanceTargetOverride ?? defaultTarget
          const sum = calculateAttendanceSummary(sub._id, records, {
            targetPercentage: subTarget,
            countExcusedAsPresent,
          })
          const estAttended = sum.attendedCount + simPlusAttend
          const estTotal = sum.totalCountedClasses + simPlusAttend + simPlusMiss
          const estPct = estTotal > 0 ? Math.round((estAttended / estTotal) * 10000) / 100 : 100
          return (
            <div key={sub._id} className="glass rounded-2xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {sub.code} · {sub.name}
                </span>
                <span className={cn('text-sm font-bold tabular-nums', sum.belowTarget ? 'text-rose-600' : 'text-emerald-600')}>
                  {sum.totalCountedClasses > 0 ? `${sum.percentage}%` : '—'}
                </span>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Recorded: Attended {sum.attendedCount} / {sum.totalCountedClasses} · Missed {sum.absentCount} · Target {subTarget}%
                {sum.cancelledCount > 0 ? ` · Cancelled ${sum.cancelledCount}` : ''}
                {sum.holidayCount > 0 ? ` · Holiday ${sum.holidayCount}` : ''}
              </p>
              {(simPlusAttend > 0 || simPlusMiss > 0) && (
                <p className="text-[11px] px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-700 font-medium">
                  Estimated Future Attendance (+{simPlusAttend} attend, +{simPlusMiss} miss): <b>{estPct}%</b> ({estAttended}/{estTotal})
                </p>
              )}
              {sum.belowTarget ? (
                <div className="flex items-start gap-1.5 text-xs p-2 rounded-xl bg-rose-500/10 text-rose-700">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    {sum.impossibilityReason
                      ? sum.impossibilityReason
                      : `Attend ${sum.classesNeededToReachTarget} consecutive class(es) to reach ${sum.targetPercentage}%.`}
                  </span>
                </div>
              ) : sum.totalCountedClasses > 0 ? (
                <p className="text-xs text-emerald-700">
                  Above {sum.targetPercentage}% target (can miss up to {sum.canSkipSafelyCount} class(es)).
                </p>
              ) : null}
            </div>
          )
        })}
      </div>

      {/* Estimated Future Attendance Simulator + 7-Day Trend + Formula */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="glass rounded-2xl p-4 flex flex-col gap-2">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
            Estimated Future Attendance Simulator
          </p>
          <div className="grid grid-cols-2 gap-2">
            <GlassInput label="If I attend next (classes)" type="number" min={0} value={simAttend} onChange={(e) => setSimAttend(e.target.value)} />
            <GlassInput label="If I miss next (classes)" type="number" min={0} value={simMiss} onChange={(e) => setSimMiss(e.target.value)} />
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            Simulated estimate only — recorded attendance above remains untouched.
          </p>
        </div>
        <div className="glass rounded-2xl p-4 flex flex-col gap-1.5">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
            7-Day Trend &amp; Calculation Formula
          </p>
          <p className="text-xs" style={{ color: 'var(--text-primary)' }}>
            Last 7 days: <b>{recentPresent}</b> attended · <b>{recentAbsent}</b> missed
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Percentage = Attended ÷ (Attended + Absent) × 100. Cancelled classes &amp; holidays are excluded from the denominator.
            {countExcusedAsPresent ? ' Excused absences count as present per your institution policy.' : ' Excused absences are excluded from the denominator.'}
          </p>
        </div>
      </div>

      {/* Recent Attendance History */}
      {records.length > 0 && (
        <div className="glass rounded-2xl p-4 flex flex-col gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Recent Attendance Log ({records.length})
          </h3>
          <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5">
            {records.slice(0, 30).map((r) => {
              const sub = subjects.find((s) => s._id === r.subjectId)
              return (
                <div key={r._id} className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-black/[0.03] text-xs">
                  <span>
                    <b>{sub?.code ?? 'SUB'}</b> · {r.date} ({r.sessionLabel || 'Session'})
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="capitalize font-medium">{r.status}</span>
                    <button type="button" onClick={() => void deleteRecord(r._id)} className="text-red-500 hover:opacity-75">
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// ── MODULE 3: ASSIGNMENT & PROJECT MANAGER ────────────────────────────────────
export function AssignmentsModule({
  subjects,
  items,
  activeSemesterId,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  items: AcademicAssignmentItem[]
  activeSemesterId: string
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [modalOpen, setModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploadingVault, setUploadingVault] = useState(false)
  const [form, setForm] = useState({
    kind: 'assignment' as 'assignment' | 'project',
    projectMode: 'individual' as 'individual' | 'group',
    subjectId: '',
    title: '',
    description: '',
    dueDate: '',
    priority: 'medium' as 'low' | 'medium' | 'high',
    submissionUrl: '',
    teamMembers: '',
    vaultDocumentIds: [] as string[],
    syncToTasks: true,
    syncToCalendar: true,
  })

  async function handleVaultUpload(file: File) {
    setUploadingVault(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('title', file.name)
      fd.append('tags', 'academic,assignment')
      const res = await fetch('/api/vault/documents', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Vault upload failed')
      if (d.document?._id) {
        setForm((p) => ({ ...p, vaultDocumentIds: [...p.vaultDocumentIds, d.document._id] }))
        success('Uploaded to encrypted Document Vault')
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Vault upload failed')
    } finally {
      setUploadingVault(false)
    }
  }

  async function saveItem() {
    if (!activeSemesterId) return toastError('Select a semester first')
    if (!form.title.trim()) return toastError('Title is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          semesterId: activeSemesterId,
          subjectId: form.subjectId || null,
          teamMembers: form.teamMembers
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save')
      success(`${form.kind === 'project' ? 'Project' : 'Assignment'} created`)
      setModalOpen(false)
      setForm({
        kind: 'assignment',
        projectMode: 'individual',
        subjectId: '',
        title: '',
        description: '',
        dueDate: '',
        priority: 'medium',
        submissionUrl: '',
        teamMembers: '',
        vaultDocumentIds: [],
        syncToTasks: true,
        syncToCalendar: true,
      })
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  async function updateStatus(id: string, nextStatus: string) {
    try {
      const res = await fetch('/api/academic/assignments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, data: { status: nextStatus } }),
      })
      if (!res.ok) throw new Error()
      await onRefresh()
    } catch {
      toastError('Failed to update status')
    }
  }

  async function deleteItem(id: string) {
    try {
      const res = await fetch(`/api/academic/assignments?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      await onRefresh()
    } catch {
      toastError('Failed to delete')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Assignments &amp; Projects
        </h2>
        <GlassButton size="sm" variant="primary" onClick={() => setModalOpen(true)}>
          <Plus size={13} /> New Assignment / Project
        </GlassButton>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon="📝"
          title="No assignments or projects"
          description="Track deadlines, submissions, milestones, and attach encrypted Document Vault files."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((item) => {
            const sub = subjects.find((s) => s._id === item.subjectId)
            const st = item.effectiveStatus ?? item.status
            return (
              <div key={item._id} className="glass rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-600">
                      {item.kind}
                    </span>
                    {sub && (
                      <span className="text-[10px] px-2 py-0.5 rounded bg-black/[0.06]">
                        {sub.code}
                      </span>
                    )}
                    <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </span>
                  </div>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    Due: {item.dueDate || 'No deadline'} · Priority: {item.priority}
                    {item.vaultDocumentIds?.length > 0 ? ` · ${item.vaultDocumentIds.length} Vault file(s)` : ''}
                    {item.teamMembers?.length > 0 ? ` · Team: ${item.teamMembers.join(', ')}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={st}
                    onChange={(e) => void updateStatus(item._id, e.target.value)}
                    className="text-xs px-2.5 py-1.5 rounded-xl border border-black/15 bg-transparent"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="submitted">Submitted</option>
                    <option value="evaluated">Evaluated</option>
                    <option value="overdue">Overdue</option>
                  </select>
                  <button type="button" onClick={() => void deleteItem(item._id)} className="p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg">
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="New Assignment or Project" size="md">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <GlassSelect
              label="Type"
              value={form.kind}
              onChange={(v) => setForm((p) => ({ ...p, kind: v as 'assignment' | 'project' }))}
              options={[{ value: 'assignment', label: 'Assignment' }, { value: 'project', label: 'Project' }]}
            />
            <GlassSelect
              label="Subject"
              value={form.subjectId}
              onChange={(v) => setForm((p) => ({ ...p, subjectId: v }))}
              options={[{ value: '', label: 'General' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]}
            />
          </div>
          <GlassInput label="Title" value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. Distributed Consensus Report" />
          <GlassTextarea label="Description" rows={2} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <GlassInput label="Deadline" type="date" value={form.dueDate} onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))} />
            <GlassSelect
              label="Priority"
              value={form.priority}
              onChange={(v) => setForm((p) => ({ ...p, priority: v as 'low' | 'medium' | 'high' }))}
              options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]}
            />
          </div>
          {form.kind === 'project' && (
            <GlassInput label="Team Members (comma separated)" value={form.teamMembers} onChange={(e) => setForm((p) => ({ ...p, teamMembers: e.target.value }))} placeholder="Alice, Bob" />
          )}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-black/10 text-xs">
            <span className="flex items-center gap-1.5"><FileText size={13} /> Attach File via Document Vault</span>
            <input
              type="file"
              disabled={uploadingVault}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleVaultUpload(f)
              }}
              className="text-xs max-w-[200px]"
            />
          </div>
          <div className="flex items-center gap-4 text-xs">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.syncToTasks} onChange={(e) => setForm((p) => ({ ...p, syncToTasks: e.target.checked }))} />
              Sync to Tasks
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.syncToCalendar} onChange={(e) => setForm((p) => ({ ...p, syncToCalendar: e.target.checked }))} />
              Sync to Calendar
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveItem}>Save</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}

// ── MODULE 4: EXAM PREPARATION CENTER ─────────────────────────────────────────
export function ExamsModule({
  subjects,
  exams,
  activeSemesterId,
  today,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  exams: AcademicExamItem[]
  activeSemesterId: string
  today: string
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [modalOpen, setModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [topicInputs, setTopicInputs] = useState<Record<string, string>>({})
  const [testInputs, setTestInputs] = useState<Record<string, { title: string; score: string; max: string }>>({})
  const [form, setForm] = useState({
    examName: '',
    subjectId: '',
    examType: 'midterm',
    date: today,
    startTime: '09:30',
    durationMinutes: '120',
    location: '',
    mode: 'offline',
    syncToCalendar: true,
  })

  async function createExam() {
    if (!activeSemesterId) return toastError('Select a semester first')
    if (!form.examName.trim()) return toastError('Exam name is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          semesterId: activeSemesterId,
          subjectId: form.subjectId || null,
          durationMinutes: Number(form.durationMinutes) || 120,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to schedule exam')
      success('Exam scheduled')
      setModalOpen(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to schedule exam')
    } finally {
      setSaving(false)
    }
  }

  async function addSyllabusTopic(exam: AcademicExamItem) {
    const title = (topicInputs[exam._id] ?? '').trim()
    if (!title) return
    const nextTopics = [...exam.syllabusTopics, { id: `top_${Date.now()}`, title, completed: false }]
    await fetch('/api/academic/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: exam._id, data: { syllabusTopics: nextTopics } }),
    })
    setTopicInputs((p) => ({ ...p, [exam._id]: '' }))
    await onRefresh()
  }

  async function toggleTopic(exam: AcademicExamItem, topicId: string) {
    const nextTopics = exam.syllabusTopics.map((t) =>
      t.id === topicId ? { ...t, completed: !t.completed } : t,
    )
    await fetch('/api/academic/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: exam._id, data: { syllabusTopics: nextTopics } }),
    })
    await onRefresh()
  }

  async function addPracticeTest(exam: AcademicExamItem) {
    const inp = testInputs[exam._id]
    if (!inp?.title?.trim()) return
    const nextTests = [
      ...exam.practiceTests,
      {
        id: `pt_${Date.now()}`,
        title: inp.title.trim(),
        date: today,
        score: Number(inp.score) || 0,
        maxScore: Math.max(1, Number(inp.max) || 100),
      },
    ]
    await fetch('/api/academic/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: exam._id, data: { practiceTests: nextTests } }),
    })
    setTestInputs((p) => ({ ...p, [exam._id]: { title: '', score: '', max: '100' } }))
    await onRefresh()
  }

  async function deleteExam(id: string) {
    await fetch(`/api/academic/exams?id=${id}`, { method: 'DELETE' })
    await onRefresh()
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Exam Preparation Center
        </h2>
        <GlassButton size="sm" variant="primary" onClick={() => setModalOpen(true)}>
          <Plus size={13} /> Schedule Exam
        </GlassButton>
      </div>

      {exams.length === 0 ? (
        <EmptyState
          icon="🎓"
          title="No exams scheduled"
          description="Add exam dates, track syllabus completion, and log practice test scores."
        />
      ) : (
        <div className="flex flex-col gap-4">
          {exams.map((exam) => {
            const sub = subjects.find((s) => s._id === exam.subjectId)
            const doneTopics = exam.syllabusTopics.filter((t) => t.completed).length
            const prepPct = exam.syllabusTopics.length
              ? Math.round((doneTopics / exam.syllabusTopics.length) * 100)
              : 0
            const tInput = testInputs[exam._id] ?? { title: '', score: '', max: '100' }
            const diffDays = Math.round(
              (new Date(`${exam.date}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) /
                (1000 * 60 * 60 * 24),
            )
            const countdownLabel =
              diffDays === 0 ? 'Today' : diffDays === 1 ? 'Tomorrow' : diffDays > 1 ? `In ${diffDays} days` : 'Completed'
            const lowPracticeTests = exam.practiceTests.filter((pt) => pt.maxScore > 0 && (pt.score / pt.maxScore) * 100 < 60)
            const pendingTopics = exam.syllabusTopics.filter((t) => !t.completed)
            return (
              <div key={exam._id} className="glass rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-600">
                        {exam.examType}
                      </span>
                      <span
                        className={cn(
                          'text-[10px] font-semibold px-2 py-0.5 rounded-full',
                          diffDays >= 0 && diffDays <= 3 ? 'bg-rose-500/15 text-rose-700' : 'bg-black/[0.06]',
                        )}
                      >
                        {countdownLabel}
                      </span>
                      <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {exam.examName} {sub ? `(${sub.code})` : ''}
                      </h3>
                    </div>
                    <p className="text-xs mt-1 flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                      <Calendar size={12} /> {exam.date} {exam.startTime || ''} · {exam.durationMinutes}m · {exam.mode}
                      {exam.location ? ` · ${exam.location}` : ''}
                    </p>
                    {(lowPracticeTests.length > 0 || (diffDays >= 0 && diffDays <= 7 && pendingTopics.length > 0)) && (
                      <p className="text-[11px] mt-1 text-amber-700">
                        Focus needed:{' '}
                        {pendingTopics.length > 0 ? `${pendingTopics.length} incomplete topic(s)` : ''}
                        {pendingTopics.length > 0 && lowPracticeTests.length > 0 ? ' · ' : ''}
                        {lowPracticeTests.length > 0 ? `${lowPracticeTests.length} practice test(s) < 60%` : ''}
                      </p>
                    )}
                  </div>
                  <button type="button" onClick={() => void deleteExam(exam._id)} className="text-red-500 p-1">
                    <Trash2 size={14} />
                  </button>
                </div>

                {/* Syllabus */}
                <div className="p-3 rounded-xl bg-black/[0.03] flex flex-col gap-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1"><BookOpen size={12} /> Syllabus Preparation ({doneTopics}/{exam.syllabusTopics.length} · {prepPct}%)</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {exam.syllabusTopics.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => void toggleTopic(exam, t.id)}
                        className={cn(
                          'px-2.5 py-1 rounded-lg text-xs flex items-center gap-1 border',
                          t.completed ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700' : 'border-black/15',
                        )}
                      >
                        {t.completed && <Check size={11} />} {t.title}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={topicInputs[exam._id] ?? ''}
                      onChange={(e) => setTopicInputs((p) => ({ ...p, [exam._id]: e.target.value }))}
                      placeholder="Add syllabus topic..."
                      className="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-black/15 bg-transparent"
                    />
                    <GlassButton size="sm" variant="secondary" onClick={() => void addSyllabusTopic(exam)}>
                      Add Topic
                    </GlassButton>
                  </div>
                </div>

                {/* Practice Tests */}
                <div className="p-3 rounded-xl bg-black/[0.03] flex flex-col gap-2">
                  <span className="text-xs font-semibold">Practice Tests ({exam.practiceTests.length})</span>
                  {exam.practiceTests.map((pt) => (
                    <div key={pt.id} className="flex justify-between text-xs">
                      <span>{pt.title} ({pt.date})</span>
                      <span className="font-semibold">{pt.score} / {pt.maxScore} ({Math.round((pt.score / pt.maxScore) * 100)}%)</span>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={tInput.title}
                      onChange={(e) => setTestInputs((p) => ({ ...p, [exam._id]: { ...tInput, title: e.target.value } }))}
                      placeholder="Mock Test name"
                      className="flex-1 min-w-[140px] text-xs px-2.5 py-1.5 rounded-lg border border-black/15 bg-transparent"
                    />
                    <input
                      type="number"
                      value={tInput.score}
                      onChange={(e) => setTestInputs((p) => ({ ...p, [exam._id]: { ...tInput, score: e.target.value } }))}
                      placeholder="Score"
                      className="w-20 text-xs px-2.5 py-1.5 rounded-lg border border-black/15 bg-transparent"
                    />
                    <input
                      type="number"
                      value={tInput.max}
                      onChange={(e) => setTestInputs((p) => ({ ...p, [exam._id]: { ...tInput, max: e.target.value } }))}
                      placeholder="Max"
                      className="w-20 text-xs px-2.5 py-1.5 rounded-lg border border-black/15 bg-transparent"
                    />
                    <GlassButton size="sm" variant="secondary" onClick={() => void addPracticeTest(exam)}>
                      Log Score
                    </GlassButton>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Schedule Examination" size="md">
        <div className="flex flex-col gap-3">
          <GlassInput label="Exam Name" value={form.examName} onChange={(e) => setForm((p) => ({ ...p, examName: e.target.value }))} placeholder="e.g. Algorithms Midterm" />
          <div className="grid grid-cols-2 gap-3">
            <GlassSelect label="Subject" value={form.subjectId} onChange={(v) => setForm((p) => ({ ...p, subjectId: v }))} options={[{ value: '', label: 'General' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]} />
            <GlassSelect label="Exam Type" value={form.examType} onChange={(v) => setForm((p) => ({ ...p, examType: v }))} options={[
              { value: 'midterm', label: 'Midterm' },
              { value: 'final', label: 'Final' },
              { value: 'quiz', label: 'Quiz' },
              { value: 'practical', label: 'Practical' },
              { value: 'viva', label: 'Viva' },
            ]} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <GlassInput label="Date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} />
            <GlassInput label="Start Time" type="time" value={form.startTime} onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))} />
            <GlassInput label="Duration (min)" type="number" value={form.durationMinutes} onChange={(e) => setForm((p) => ({ ...p, durationMinutes: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <GlassInput label="Location / Room" value={form.location} onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))} />
            <GlassSelect label="Mode" value={form.mode} onChange={(v) => setForm((p) => ({ ...p, mode: v }))} options={[{ value: 'offline', label: 'Offline' }, { value: 'online', label: 'Online' }]} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={createExam}>Schedule Exam</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
