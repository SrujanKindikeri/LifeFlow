'use client'

import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  FileText,
  FileUp,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import type { AcademicExamItem, AcademicSubjectItem } from './types'

interface DraftImportExam {
  tempId: string
  subjectId?: string | null
  subjectCode: string
  subjectName: string
  examName: string
  date: string
  startTime: string
  endTime: string
  durationMinutes: number
  roomNumber: string
  examType: AcademicExamItem['examType']
  examTypeLabel: string
  examCategory: 'regular' | 'reappear' | 'improvement' | 'backlog' | 'other'
  eligibilityStatus: 'allowed' | 'not_allowed' | 'awaited' | 'unknown'
  eligibilitySource: string
  instructionStatus: 'available' | 'awaited'
  instructions: string
  needsReview: boolean
  reviewReason: string
  duplicateOfId?: string | null
}

function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime()
  const b = new Date(`${toYmd}T00:00:00Z`).getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86_400_000)
}

export function ExamPrepModule({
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
  const pdfInputRef = useRef<HTMLInputElement | null>(null)

  const [filterTab, setFilterTab] = useState<'all' | 'upcoming' | 'today' | 'completed' | 'not_allowed'>('all')
  const [subjectFilter, setSubjectFilter] = useState<string>('all')

  // Manual / Edit Exam Modal
  const [manualOpen, setManualOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    subjectId: '',
    subjectCode: '',
    subjectName: '',
    examName: '',
    examType: 'final' as AcademicExamItem['examType'],
    examTypeLabel: '',
    examCategory: 'regular' as 'regular' | 'reappear' | 'improvement' | 'backlog' | 'other',
    examStatus: 'upcoming' as 'upcoming' | 'today' | 'completed' | 'cancelled',
    date: today,
    startTime: '09:30',
    endTime: '12:30',
    durationMinutes: '180',
    location: '',
    mode: 'offline' as 'offline' | 'online',
    eligibilityStatus: 'unknown' as 'allowed' | 'not_allowed' | 'awaited' | 'unknown',
    eligibilitySource: '',
    instructionStatus: 'awaited' as 'available' | 'awaited',
    instructions: '',
    notes: '',
    rem24h: true,
    rem1h: true,
    rem30m: true,
    syncToCalendar: true,
  })

  // AI Text Import Modal
  const [textImportOpen, setTextImportOpen] = useState(false)
  const [rawScheduleText, setRawScheduleText] = useState('')
  const [importing, setImporting] = useState(false)

  // Editable Confirmation Modal
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [draftExams, setDraftExams] = useState<DraftImportExam[]>([])
  const [importWarnings, setImportWarnings] = useState<string[]>([])
  const [sourcePdfId, setSourcePdfId] = useState<string | null>(null)
  const [sourceFilename, setSourceFilename] = useState('')
  const [confirming, setConfirming] = useState(false)

  // Delete Confirmation
  const [deleteTarget, setDeleteTarget] = useState<AcademicExamItem | null>(null)

  // Inline topic & note inputs
  const [topicInputs, setTopicInputs] = useState<Record<string, string>>({})

  // Live Summary Metrics
  const summary = useMemo(() => {
    const todays = exams.filter(
      (e) => e.date === today && e.examStatus !== 'completed' && e.examStatus !== 'cancelled',
    )
    const upcoming = exams.filter(
      (e) => e.date > today && e.examStatus !== 'completed' && e.examStatus !== 'cancelled',
    )
    const completed = exams.filter((e) => e.examStatus === 'completed')
    const notAllowed = exams.filter((e) => e.eligibilityStatus === 'not_allowed')

    const nextExam = [...todays, ...upcoming].sort((a, b) => {
      const dc = a.date.localeCompare(b.date)
      return dc !== 0 ? dc : (a.startTime || '').localeCompare(b.startTime || '')
    })[0] ?? null

    return {
      total: exams.length,
      todayCount: todays.length,
      upcomingCount: upcoming.length,
      completedCount: completed.length,
      notAllowedCount: notAllowed.length,
      nextExam,
      daysRemaining: nextExam ? daysBetweenYmd(today, nextExam.date) : null,
    }
  }, [exams, today])

  const filteredExams = useMemo(() => {
    return exams
      .filter((e) => {
        if (subjectFilter !== 'all') {
          const matchCode = e.subjectCode && e.subjectCode === subjectFilter
          const matchId = e.subjectId && e.subjectId === subjectFilter
          if (!matchCode && !matchId) return false
        }
        if (filterTab === 'today') {
          return e.date === today && e.examStatus !== 'completed' && e.examStatus !== 'cancelled'
        }
        if (filterTab === 'upcoming') {
          return e.date > today && e.examStatus !== 'completed' && e.examStatus !== 'cancelled'
        }
        if (filterTab === 'completed') {
          return e.examStatus === 'completed'
        }
        if (filterTab === 'not_allowed') {
          return e.eligibilityStatus === 'not_allowed'
        }
        return true
      })
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [exams, filterTab, subjectFilter, today])

  function openManualCreate() {
    setEditingId(null)
    setForm({
      subjectId: '',
      subjectCode: '',
      subjectName: '',
      examName: '',
      examType: 'final',
      examTypeLabel: '',
      examCategory: 'regular',
      examStatus: 'upcoming',
      date: today,
      startTime: '09:30',
      endTime: '12:30',
      durationMinutes: '180',
      location: '',
      mode: 'offline',
      eligibilityStatus: 'unknown',
      eligibilitySource: '',
      instructionStatus: 'awaited',
      instructions: '',
      notes: '',
      rem24h: true,
      rem1h: true,
      rem30m: true,
      syncToCalendar: true,
    })
    setManualOpen(true)
  }

  function openEditExam(ex: AcademicExamItem) {
    setEditingId(ex._id)
    const offs = ex.reminderOffsetsMinutes ?? [1440, 60, 30]
    setForm({
      subjectId: ex.subjectId ?? '',
      subjectCode: ex.subjectCode ?? '',
      subjectName: ex.subjectName ?? '',
      examName: ex.examName,
      examType: ex.examType,
      examTypeLabel: ex.examTypeLabel ?? '',
      examCategory: ex.examCategory ?? 'regular',
      examStatus: ex.examStatus ?? 'upcoming',
      date: ex.date,
      startTime: ex.startTime ?? '',
      endTime: ex.endTime ?? '',
      durationMinutes: String(ex.durationMinutes || 120),
      location: ex.location ?? '',
      mode: ex.mode ?? 'offline',
      eligibilityStatus: ex.eligibilityStatus ?? 'unknown',
      eligibilitySource: ex.eligibilitySource ?? '',
      instructionStatus: ex.instructionStatus ?? (ex.instructions ? 'available' : 'awaited'),
      instructions: ex.instructions ?? '',
      notes: ex.notes ?? '',
      rem24h: offs.includes(1440),
      rem1h: offs.includes(60),
      rem30m: offs.includes(30),
      syncToCalendar: true,
    })
    setManualOpen(true)
  }

  async function saveManualExam() {
    if (saving) return
    if (!activeSemesterId) return toastError('Select a semester first')
    const title = form.examName.trim() || [form.subjectCode.trim(), form.subjectName.trim()].filter(Boolean).join(' — ')
    if (!title) return toastError('Exam name or subject is required')

    const reminderOffsetsMinutes = [
      ...(form.rem24h ? [1440] : []),
      ...(form.rem1h ? [60] : []),
      ...(form.rem30m ? [30] : []),
    ]

    setSaving(true)
    try {
      const payload = {
        semesterId: activeSemesterId,
        subjectId: form.subjectId || null,
        subjectCode: form.subjectCode.trim().toUpperCase(),
        subjectName: form.subjectName.trim(),
        examName: title,
        examType: form.examType,
        examTypeLabel: form.examTypeLabel.trim(),
        examCategory: form.examCategory,
        examStatus: form.examStatus,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        durationMinutes: Number(form.durationMinutes) || 120,
        location: form.location.trim(),
        mode: form.mode,
        eligibilityStatus: form.eligibilityStatus,
        eligibilitySource: form.eligibilitySource.trim(),
        instructionStatus: form.instructions.trim() ? 'available' : form.instructionStatus,
        instructions: form.instructions.trim(),
        notes: form.notes.trim(),
        reminderEnabled: reminderOffsetsMinutes.length > 0,
        reminderOffsetsMinutes,
        syncToCalendar: form.syncToCalendar,
      }

      const res = await fetch('/api/academic/exams', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingId ? { id: editingId, data: payload } : payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save exam')

      success(editingId ? 'Exam updated' : 'Exam scheduled')
      setManualOpen(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save exam')
    } finally {
      setSaving(false)
    }
  }

  async function runTextImport() {
    if (importing) return
    if (rawScheduleText.trim().length < 10) {
      toastError('Paste your exam schedule text first.')
      return
    }
    setImporting(true)
    try {
      const res = await fetch('/api/academic/exams/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: rawScheduleText, semesterId: activeSemesterId }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to parse exam schedule')

      setDraftExams(d.exams ?? [])
      setImportWarnings(d.warnings ?? [])
      setSourcePdfId(null)
      setSourceFilename('')
      setTextImportOpen(false)
      setConfirmOpen(true)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Text import failed')
    } finally {
      setImporting(false)
    }
  }

  async function handlePdfSelected(file: File | undefined) {
    if (!file) return
    setImporting(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (activeSemesterId) fd.append('semesterId', activeSemesterId)

      const res = await fetch('/api/academic/exams/import', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to process exam PDF')

      setDraftExams(d.exams ?? [])
      setImportWarnings(d.warnings ?? [])
      setSourcePdfId(d.sourcePdfVaultDocumentId ?? null)
      setSourceFilename(d.sourceFilename ?? file.name)
      setConfirmOpen(true)
      success('PDF stored securely in Document Vault. Review extracted exams before importing.')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'PDF upload failed')
    } finally {
      setImporting(false)
      if (pdfInputRef.current) pdfInputRef.current.value = ''
    }
  }

  async function confirmImportExams() {
    if (confirming) return
    if (!activeSemesterId) return toastError('Select a semester first')
    if (draftExams.length === 0) return toastError('No exam entries to import')

    for (const ex of draftExams) {
      if (!ex.date || !/^\d{4}-\d{2}-\d{2}$/.test(ex.date)) {
        return toastError(`Valid date (YYYY-MM-DD) is required for ${ex.subjectCode || ex.examName}`)
      }
    }

    setConfirming(true)
    try {
      const res = await fetch('/api/academic/exams/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: activeSemesterId,
          sourcePdfVaultDocumentId: sourcePdfId,
          sourceFilename,
          exams: draftExams.map((d) => ({
            subjectId: d.subjectId || null,
            subjectCode: d.subjectCode,
            subjectName: d.subjectName,
            examName: d.examName || [d.subjectCode, d.subjectName].filter(Boolean).join(' — '),
            examType: d.examType,
            examTypeLabel: d.examTypeLabel,
            examCategory: d.examCategory,
            date: d.date,
            startTime: d.startTime,
            endTime: d.endTime,
            durationMinutes: d.durationMinutes || 120,
            location: d.roomNumber,
            eligibilityStatus: d.eligibilityStatus,
            eligibilitySource: d.eligibilitySource,
            instructionStatus: d.instructionStatus,
            instructions: d.instructions,
          })),
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Import failed')

      const dupMsg = d.skippedDuplicateCount ? ` (${d.skippedDuplicateCount} duplicate skipped)` : ''
      success(`Imported ${d.createdCount} exam(s)${dupMsg}`)
      setConfirmOpen(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to confirm exams')
    } finally {
      setConfirming(false)
    }
  }

  async function markCompleted(ex: AcademicExamItem) {
    const nextStatus = ex.examStatus === 'completed' ? 'upcoming' : 'completed'
    await fetch('/api/academic/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ex._id, data: { examStatus: nextStatus } }),
    })
    success(nextStatus === 'completed' ? 'Exam marked completed' : 'Exam reopened')
    await onRefresh()
  }

  async function confirmDeleteExam() {
    if (!deleteTarget) return
    await fetch(`/api/academic/exams?id=${encodeURIComponent(deleteTarget._id)}`, { method: 'DELETE' })
    success('Exam deleted')
    setDeleteTarget(null)
    await onRefresh()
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

  async function generateStudyPlan(exam: AcademicExamItem) {
    const res = await fetch('/api/academic/exams', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: exam._id, action: 'generate_study_plan' }),
    })
    if (res.ok) {
      success('Study plan generated')
      await onRefresh()
    } else {
      toastError('Could not generate study plan')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => void handlePdfSelected(e.target.files?.[0])}
      />

      {/* Header + 3 Import Options */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Exam Prep Manager
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            AI schedule import, eligibility tracking, syllabus checklist &amp; configurable reminders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" onClick={() => setTextImportOpen(true)}>
            <Sparkles size={13} /> AI Text Import
          </GlassButton>
          <GlassButton size="sm" loading={importing} onClick={() => pdfInputRef.current?.click()}>
            <FileUp size={13} /> Upload PDF
          </GlassButton>
          <GlassButton variant="primary" size="sm" onClick={openManualCreate}>
            <Plus size={13} /> Add Exam
          </GlassButton>
        </div>
      </div>

      {/* 4 Live Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="glass rounded-2xl p-3.5 cursor-pointer" onClick={() => setFilterTab('all')}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Exams</p>
          <p className="text-2xl font-bold tabular-nums">{summary.total}</p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            {summary.completedCount} completed
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5 cursor-pointer" onClick={() => setFilterTab('today')}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Today&apos;s Exams</p>
          <p className="text-2xl font-bold tabular-nums text-blue-600">{summary.todayCount}</p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>{today}</p>
        </div>
        <div className="glass rounded-2xl p-3.5 cursor-pointer" onClick={() => setFilterTab('upcoming')}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Upcoming Exams</p>
          <p className="text-2xl font-bold tabular-nums text-indigo-600">{summary.upcomingCount}</p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            {summary.nextExam
              ? `Next: ${summary.nextExam.subjectCode || summary.nextExam.examName} (${summary.daysRemaining}d)`
              : 'None scheduled'}
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5 cursor-pointer" onClick={() => setFilterTab('not_allowed')}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Not Allowed</p>
          <p className={cn('text-2xl font-bold tabular-nums', summary.notAllowedCount > 0 ? 'text-rose-600' : '')}>
            {summary.notAllowedCount}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>Eligibility flagged</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { k: 'all', l: 'All' },
            { k: 'upcoming', l: 'Upcoming' },
            { k: 'today', l: 'Today' },
            { k: 'completed', l: 'Completed' },
            { k: 'not_allowed', l: 'Not Allowed' },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setFilterTab(t.k as typeof filterTab)}
              className={cn(
                'px-3 py-1 rounded-xl text-xs font-semibold transition',
                filterTab === t.k ? 'bg-blue-600 text-white' : 'bg-black/[0.04] hover:bg-blue-500/10',
              )}
            >
              {t.l}
            </button>
          ))}
        </div>

        {subjects.length > 0 && (
          <div className="w-52">
            <GlassSelect
              value={subjectFilter}
              onChange={setSubjectFilter}
              options={[
                { value: 'all', label: 'All Subjects' },
                ...subjects.map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` })),
              ]}
            />
          </div>
        )}
      </div>

      {/* Exam Cards */}
      {filteredExams.length === 0 ? (
        <EmptyState
          icon="📝"
          title="No exams match this filter"
          description="Use AI Text Import, PDF Upload, or Add Exam to schedule your examinations."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {filteredExams.map((ex) => {
            const doneCount = ex.syllabusTopics.filter((t) => t.completed).length
            const daysLeft = daysBetweenYmd(today, ex.date)
            const statusBadge =
              ex.examStatus === 'completed'
                ? { label: 'Completed', cls: 'bg-emerald-500/15 text-emerald-700' }
                : ex.examStatus === 'cancelled'
                  ? { label: 'Cancelled', cls: 'bg-slate-500/15 text-slate-600' }
                  : ex.date === today
                    ? { label: 'Today', cls: 'bg-blue-500/15 text-blue-700' }
                    : ex.date > today
                      ? { label: `Upcoming · ${daysLeft}d`, cls: 'bg-indigo-500/15 text-indigo-700' }
                      : { label: 'Past Date', cls: 'bg-amber-500/15 text-amber-700' }

            const eligBadge =
              ex.eligibilityStatus === 'not_allowed'
                ? { label: 'Not Allowed', cls: 'bg-rose-500/15 text-rose-700' }
                : ex.eligibilityStatus === 'awaited'
                  ? { label: 'Eligibility Awaited', cls: 'bg-amber-500/15 text-amber-700' }
                  : ex.eligibilityStatus === 'allowed'
                    ? { label: 'Allowed', cls: 'bg-emerald-500/15 text-emerald-700' }
                    : { label: 'Eligibility Pending', cls: 'bg-black/[0.06] text-slate-600' }

            return (
              <div key={ex._id} className="glass rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {ex.subjectCode && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-bold">
                          {ex.subjectCode}
                        </span>
                      )}
                      <span className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                        {ex.subjectName || ex.examName}
                      </span>
                      <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-semibold', statusBadge.cls)}>
                        {statusBadge.label}
                      </span>
                      <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-semibold', eligBadge.cls)}>
                        {eligBadge.label}
                        {ex.eligibilitySource ? ` (${ex.eligibilitySource})` : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span className="flex items-center gap-1">
                        <Calendar size={12} /> {ex.date}
                      </span>
                      {ex.startTime && (
                        <span className="flex items-center gap-1">
                          <Clock size={12} /> {ex.startTime}{ex.endTime ? `–${ex.endTime}` : ''}
                        </span>
                      )}
                      {ex.location && <span>Room: <b>{ex.location}</b></span>}
                      <span>{ex.examTypeLabel || ex.examType}</span>
                      <span className="capitalize">{ex.examCategory || 'regular'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <GlassButton size="sm" onClick={() => void markCompleted(ex)}>
                      <CheckCircle2 size={12} />
                      {ex.examStatus === 'completed' ? 'Reopen' : 'Mark Completed'}
                    </GlassButton>
                    <GlassButton size="sm" onClick={() => openEditExam(ex)}>
                      <Edit3 size={12} />
                    </GlassButton>
                    <GlassButton size="sm" variant="danger" onClick={() => setDeleteTarget(ex)}>
                      <Trash2 size={12} />
                    </GlassButton>
                  </div>
                </div>

                {/* Instructions (only displayed if supplied, or explicitly marked Awaited) */}
                {ex.instructions ? (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-900">
                    <b>Instructions:</b> {ex.instructions}
                  </div>
                ) : ex.instructionStatus === 'awaited' ? (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Instructions: <b>Awaited</b>
                  </div>
                ) : null}

                {ex.sourcePdfVaultDocumentId && (
                  <div className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    <FileText size={12} />
                    <a
                      href={`/api/vault/documents/${encodeURIComponent(ex.sourcePdfVaultDocumentId)}/download?mode=inline`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 underline"
                    >
                      View Reference PDF ({ex.sourceFilename || 'Exam Schedule'})
                    </a>
                  </div>
                )}

                {/* Preparation Checklist + Study Plan */}
                <div className="border-t border-black/[0.08] pt-2.5 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      Prep Checklist ({doneCount}/{ex.syllabusTopics.length} topics)
                      {ex.studyPlanSessions?.length ? ` · ${ex.studyPlanSessions.length} study sessions planned` : ''}
                    </span>
                    <GlassButton size="sm" onClick={() => void generateStudyPlan(ex)}>
                      <BookOpen size={12} /> Auto-Generate Study Plan
                    </GlassButton>
                  </div>

                  {ex.syllabusTopics.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {ex.syllabusTopics.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void toggleTopic(ex, t.id)}
                          className={cn(
                            'px-2.5 py-1 rounded-lg text-xs border transition',
                            t.completed
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-800 line-through'
                              : 'bg-black/[0.03] border-black/10',
                          )}
                        >
                          {t.title}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      value={topicInputs[ex._id] ?? ''}
                      onChange={(e) => setTopicInputs((p) => ({ ...p, [ex._id]: e.target.value }))}
                      placeholder="Add syllabus topic to checklist..."
                      className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-black/15 bg-transparent"
                    />
                    <GlassButton size="sm" onClick={() => void addSyllabusTopic(ex)}>Add Topic</GlassButton>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* AI Text Import Modal */}
      <Modal isOpen={textImportOpen} onClose={() => setTextImportOpen(false)} title="AI Text Import — Exam Schedule" size="lg">
        <div className="flex flex-col gap-3">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Paste your university exam schedule below. LifeFlow AI will extract subject codes, dates, timings, rooms, eligibility, and instructions for review before saving.
          </p>
          <textarea
            rows={7}
            value={rawScheduleText}
            onChange={(e) => setRawScheduleText(e.target.value)}
            placeholder="Paste exam schedule text (e.g., CSD401 · 2026-12-22 · 09:30 - 12:30 · Room 34-201 · Practical End Term · Regular)..."
            className="w-full rounded-xl border border-black/15 bg-transparent p-3 text-xs"
          />
          <div className="flex justify-end gap-2">
            <GlassButton onClick={() => setTextImportOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={importing} onClick={() => void runTextImport()}>
              Extract Schedule
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Editable AI Confirmation Modal */}
      <Modal isOpen={confirmOpen} onClose={() => setConfirmOpen(false)} title="Confirm Extracted Exam Schedule" size="xl">
        <div className="flex flex-col gap-3 max-h-[75vh] overflow-y-auto pr-1">
          {importWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800">
              {importWarnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {draftExams.map((row, idx) => (
            <div
              key={row.tempId}
              className={cn(
                'rounded-xl border p-3 flex flex-col gap-2',
                row.duplicateOfId
                  ? 'border-rose-500/40 bg-rose-500/[0.05]'
                  : row.needsReview
                    ? 'border-amber-500/50 bg-amber-500/[0.05]'
                    : 'border-black/10 bg-black/[0.02]',
              )}
            >
              {(row.duplicateOfId || row.needsReview) && (
                <p className="text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                  <AlertTriangle size={12} />
                  {row.duplicateOfId ? 'Duplicate of existing exam (will be skipped unless edited)' : row.reviewReason}
                </p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <GlassInput
                  label="Code"
                  value={row.subjectCode}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, subjectCode: e.target.value.toUpperCase() } : x)))
                  }
                />
                <GlassInput
                  label="Subject Name"
                  value={row.subjectName}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, subjectName: e.target.value } : x)))
                  }
                />
                <GlassInput
                  label="Date"
                  type="date"
                  value={row.date}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, date: e.target.value } : x)))
                  }
                />
                <GlassInput
                  label="Start"
                  type="time"
                  value={row.startTime}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, startTime: e.target.value } : x)))
                  }
                />
                <GlassInput
                  label="Room"
                  value={row.roomNumber}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, roomNumber: e.target.value } : x)))
                  }
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                <GlassInput
                  label="Exam Type"
                  value={row.examTypeLabel}
                  onChange={(e) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, examTypeLabel: e.target.value } : x)))
                  }
                />
                <GlassSelect
                  label="Category"
                  value={row.examCategory}
                  onChange={(v) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, examCategory: v as DraftImportExam['examCategory'] } : x)))
                  }
                  options={[
                    { value: 'regular', label: 'Regular' },
                    { value: 'reappear', label: 'Reappear' },
                    { value: 'improvement', label: 'Improvement' },
                    { value: 'backlog', label: 'Backlog' },
                  ]}
                />
                <GlassSelect
                  label="Eligibility"
                  value={row.eligibilityStatus}
                  onChange={(v) =>
                    setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, eligibilityStatus: v as DraftImportExam['eligibilityStatus'] } : x)))
                  }
                  options={[
                    { value: 'unknown', label: 'Pending / Unknown' },
                    { value: 'allowed', label: 'Allowed' },
                    { value: 'not_allowed', label: 'Not Allowed' },
                    { value: 'awaited', label: 'Awaited' },
                  ]}
                />
                <div className="flex justify-end">
                  <GlassButton
                    size="sm"
                    variant="danger"
                    onClick={() => setDraftExams((p) => p.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={12} /> Remove
                  </GlassButton>
                </div>
              </div>
              <GlassInput
                label="Instructions"
                value={row.instructions}
                onChange={(e) =>
                  setDraftExams((p) => p.map((x, i) => (i === idx ? { ...x, instructions: e.target.value } : x)))
                }
                placeholder="Leave blank if awaited or not supplied"
              />
            </div>
          ))}

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setConfirmOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={confirming} onClick={() => void confirmImportExams()}>
              Confirm &amp; Import Exams
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Manual Add / Edit Modal */}
      <Modal
        isOpen={manualOpen}
        onClose={() => setManualOpen(false)}
        title={editingId ? 'Edit Examination' : 'Add Examination'}
        size="lg"
      >
        <div className="flex flex-col gap-3 max-h-[75vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <GlassInput
              label="Subject Code"
              value={form.subjectCode}
              onChange={(e) => setForm((p) => ({ ...p, subjectCode: e.target.value.toUpperCase() }))}
              placeholder="CSD401"
            />
            <GlassInput
              label="Subject Name"
              value={form.subjectName}
              onChange={(e) => setForm((p) => ({ ...p, subjectName: e.target.value }))}
              placeholder="Capstone Project"
            />
            <GlassInput
              label="Exam Title"
              value={form.examName}
              onChange={(e) => setForm((p) => ({ ...p, examName: e.target.value }))}
              placeholder="Practical End Term"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <GlassInput label="Exam Date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} />
            <GlassInput label="Start Time" type="time" value={form.startTime} onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))} />
            <GlassInput label="End Time" type="time" value={form.endTime} onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))} />
            <GlassInput label="Room / Venue" value={form.location} onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))} placeholder="34-201" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <GlassSelect
              label="Exam Type"
              value={form.examType}
              onChange={(v) => setForm((p) => ({ ...p, examType: v as AcademicExamItem['examType'] }))}
              options={[
                { value: 'final', label: 'End Term / Final' },
                { value: 'practical', label: 'Practical End Term' },
                { value: 'midterm', label: 'Mid Term' },
                { value: 'viva', label: 'Viva' },
                { value: 'quiz', label: 'Quiz' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <GlassSelect
              label="Category"
              value={form.examCategory}
              onChange={(v) => setForm((p) => ({ ...p, examCategory: v as typeof form.examCategory }))}
              options={[
                { value: 'regular', label: 'Regular' },
                { value: 'reappear', label: 'Reappear' },
                { value: 'improvement', label: 'Improvement' },
                { value: 'backlog', label: 'Backlog' },
              ]}
            />
            <GlassSelect
              label="Eligibility Status"
              value={form.eligibilityStatus}
              onChange={(v) => setForm((p) => ({ ...p, eligibilityStatus: v as typeof form.eligibilityStatus }))}
              options={[
                { value: 'unknown', label: 'Pending / Unknown' },
                { value: 'allowed', label: 'Allowed' },
                { value: 'not_allowed', label: 'Not Allowed' },
                { value: 'awaited', label: 'Awaited' },
              ]}
            />
            <GlassInput
              label="Eligibility Source"
              value={form.eligibilitySource}
              onChange={(e) => setForm((p) => ({ ...p, eligibilitySource: e.target.value }))}
              placeholder="e.g. LPU UMS"
            />
          </div>

          <GlassInput
            label="Examination Instructions (Optional)"
            value={form.instructions}
            onChange={(e) => setForm((p) => ({ ...p, instructions: e.target.value }))}
            placeholder="Only add if supplied by your university"
          />

          <GlassInput
            label="Additional Notes"
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
          />

          <div className="flex flex-wrap gap-4 text-xs pt-1" style={{ color: 'var(--text-muted)' }}>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.rem24h} onChange={(e) => setForm((p) => ({ ...p, rem24h: e.target.checked }))} />
              Remind 24h before
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.rem1h} onChange={(e) => setForm((p) => ({ ...p, rem1h: e.target.checked }))} />
              Remind 1h before
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.rem30m} onChange={(e) => setForm((p) => ({ ...p, rem30m: e.target.checked }))} />
              Remind 30m before
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setManualOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={() => void saveManualExam()}>
              {editingId ? 'Save Changes' : 'Save Exam'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} title="Delete Exam" size="sm">
        <div className="flex flex-col gap-3 text-xs">
          <p style={{ color: 'var(--text-muted)' }}>
            Are you sure you want to delete <b>{deleteTarget?.subjectCode || deleteTarget?.examName}</b> ({deleteTarget?.date})?
          </p>
          <div className="flex justify-end gap-2">
            <GlassButton onClick={() => setDeleteTarget(null)}>Cancel</GlassButton>
            <GlassButton variant="danger" onClick={() => void confirmDeleteExam()}>Delete</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
