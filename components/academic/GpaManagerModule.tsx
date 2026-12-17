'use client'

import { useMemo, useState } from 'react'
import {
  Award,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Edit3,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import {
  DEFAULT_GRADE_SCALE_10,
  calculateRequiredTargetGpa,
  calculateWeightedGpa,
  evaluateAcademicPassStatus,
  resolveGradeFromPercentage,
  resolvePointsFromGradeLetter,
  type AcademicCourseType,
  type GradeRecordLike,
  type GradeScaleEntry,
} from '@/lib/academic/engine'
import type {
  AcademicGradeItem,
  AcademicSemesterItem,
  AcademicSubjectItem,
} from './types'

interface SubjectFormState {
  subjectId: string
  subjectName: string
  credits: string
  marksObtained: string
  gradeLetter: string
  gradePoints: string
  isEstimated: boolean
  courseType: AcademicCourseType
  caObtained: string
  caMax: string
  attendanceObtained: string
  attendanceMax: string
  mteObtained: string
  mteMax: string
  eteObtained: string
  eteMax: string
  practicalEteObtained: string
  practicalEteMax: string
}

function emptySubjectForm(scale: GradeScaleEntry[]): SubjectFormState {
  const defaultEntry = scale.find((s) => s.letter === 'A+') ?? scale[0] ?? { letter: 'A+', points: 9 }
  return {
    subjectId: '',
    subjectName: '',
    credits: '4',
    marksObtained: '',
    gradeLetter: defaultEntry.letter,
    gradePoints: String(defaultEntry.points),
    isEstimated: false,
    courseType: 'theory',
    caObtained: '',
    caMax: '',
    attendanceObtained: '',
    attendanceMax: '',
    mteObtained: '',
    mteMax: '',
    eteObtained: '',
    eteMax: '',
    practicalEteObtained: '',
    practicalEteMax: '',
  }
}

function parseOptionalNum(val: string): number | undefined {
  const trimmed = val.trim()
  if (!trimmed) return undefined
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : undefined
}

export function GpaManagerModule({
  semesters,
  subjects,
  grades,
  activeSemesterId,
  onSelectSemester,
  institutionId,
  maxGpaScale,
  gradeScale,
  onRefresh,
}: {
  semesters: AcademicSemesterItem[]
  subjects: AcademicSubjectItem[]
  grades: AcademicGradeItem[]
  activeSemesterId: string
  onSelectSemester?: (semesterId: string) => void
  institutionId?: string | null
  maxGpaScale: number
  gradeScale?: GradeScaleEntry[]
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const activeScale = useMemo(
    () => (gradeScale && gradeScale.length > 0 ? gradeScale : DEFAULT_GRADE_SCALE_10),
    [gradeScale],
  )

  const currentTerm = useMemo(
    () => semesters.find((s) => s._id === activeSemesterId) ?? semesters[0] ?? null,
    [semesters, activeSemesterId],
  )
  const effectiveSemesterId = currentTerm?._id ?? activeSemesterId

  // Term Modals
  const [addTermOpen, setAddTermOpen] = useState(false)
  const [newTermName, setNewTermName] = useState('')
  const [newTermYear, setNewTermYear] = useState(() => {
    const y = new Date().getFullYear()
    return `${y}-${String((y + 1) % 100).padStart(2, '0')}`
  })
  const [termBusy, setTermBusy] = useState(false)

  const [renameTermOpen, setRenameTermOpen] = useState(false)
  const [renameTermName, setRenameTermName] = useState('')
  const [resetTermOpen, setResetTermOpen] = useState(false)

  // Subject Add / Edit Modal
  const [subjectModalOpen, setSubjectModalOpen] = useState(false)
  const [editingGradeId, setEditingGradeId] = useState<string | null>(null)
  const [showAssessments, setShowAssessments] = useState(false)
  const [form, setForm] = useState<SubjectFormState>(() => emptySubjectForm(activeScale))
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Target CGPA & Reference Accordions
  const [targetCgpa, setTargetCgpa] = useState('9.0')
  const [upcomingCredits, setUpcomingCredits] = useState('20')
  const [showGuidelines, setShowGuidelines] = useState(false)
  const [showGradeRef, setShowGradeRef] = useState(false)

  // Live Calculations
  const semGrades = useMemo(
    () => grades.filter((g) => g.semesterId === effectiveSemesterId),
    [grades, effectiveSemesterId],
  )
  const semBreakdown = useMemo(
    () => calculateWeightedGpa(semGrades as unknown as GradeRecordLike[]),
    [semGrades],
  )
  const overallBreakdown = useMemo(
    () => calculateWeightedGpa(grades as unknown as GradeRecordLike[]),
    [grades],
  )

  const termMetrics = useMemo(() => {
    return semesters.map((sem) => {
      const sGrades = grades.filter((g) => g.semesterId === sem._id)
      const calc = calculateWeightedGpa(sGrades as unknown as GradeRecordLike[])
      return {
        semester: sem,
        ...calc,
        rawCount: sGrades.length,
      }
    })
  }, [semesters, grades])

  const includedTerms = useMemo(
    () => termMetrics.filter((t) => t.totalCredits > 0),
    [termMetrics],
  )

  const semPassStats = useMemo(() => {
    let passed = 0
    let failed = 0
    let unavailable = 0
    for (const g of semGrades) {
      const ev = evaluateAcademicPassStatus(
        g.assessments ? { courseType: g.courseType ?? 'theory', ...g.assessments } : null,
      )
      if (ev.status === 'pass') passed++
      else if (ev.status === 'fail') failed++
      else unavailable++
    }
    return { passed, failed, unavailable }
  }, [semGrades])

  const overallPassStats = useMemo(() => {
    let passed = 0
    let failed = 0
    let unavailable = 0
    for (const g of grades) {
      const ev = evaluateAcademicPassStatus(
        g.assessments ? { courseType: g.courseType ?? 'theory', ...g.assessments } : null,
      )
      if (ev.status === 'pass') passed++
      else if (ev.status === 'fail') failed++
      else unavailable++
    }
    return { passed, failed, unavailable }
  }, [grades])

  const targetCalc = calculateRequiredTargetGpa({
    completedCredits: overallBreakdown.totalCredits,
    currentCgpa: overallBreakdown.gpa,
    upcomingCredits: Number(upcomingCredits) || 0,
    targetCgpa: Number(targetCgpa) || 0,
    maxScalePoints: maxGpaScale,
  })

  const liveFormPreviewPass = useMemo(() => {
    return evaluateAcademicPassStatus({
      courseType: form.courseType,
      caObtained: parseOptionalNum(form.caObtained),
      caMax: parseOptionalNum(form.caMax),
      attendanceObtained: parseOptionalNum(form.attendanceObtained),
      attendanceMax: parseOptionalNum(form.attendanceMax),
      mteObtained: parseOptionalNum(form.mteObtained),
      mteMax: parseOptionalNum(form.mteMax),
      eteObtained: parseOptionalNum(form.eteObtained),
      eteMax: parseOptionalNum(form.eteMax),
      practicalEteObtained: parseOptionalNum(form.practicalEteObtained),
      practicalEteMax: parseOptionalNum(form.practicalEteMax),
    })
  }, [form])

  // Handlers for marks <-> grade synchronization
  function handleMarksChange(raw: string) {
    if (!raw.trim()) {
      setForm((p) => ({ ...p, marksObtained: '' }))
      return
    }
    const num = Number(raw)
    if (Number.isFinite(num) && num >= 0 && num <= 100) {
      const resolved = resolveGradeFromPercentage(num, activeScale)
      setForm((p) => ({
        ...p,
        marksObtained: raw,
        gradeLetter: resolved.letter,
        gradePoints: String(resolved.points),
      }))
    } else {
      setForm((p) => ({ ...p, marksObtained: raw }))
    }
  }

  function handleGradeSelect(letter: string) {
    const pts = resolvePointsFromGradeLetter(letter, activeScale)
    setForm((p) => ({
      ...p,
      marksObtained: '', // Keep marks & grade consistent when selecting grade manually
      gradeLetter: letter,
      gradePoints: pts !== null ? String(pts) : p.gradePoints,
    }))
  }

  function openAddSubject() {
    if (!effectiveSemesterId) {
      toastError('Create or select a term first')
      return
    }
    setEditingGradeId(null)
    setForm(emptySubjectForm(activeScale))
    setShowAssessments(false)
    setSubjectModalOpen(true)
  }

  function openEditSubject(g: AcademicGradeItem) {
    setEditingGradeId(g._id)
    const a = g.assessments ?? {}
    const hasAnyAssessment =
      typeof a.eteObtained === 'number' ||
      typeof a.practicalEteObtained === 'number' ||
      typeof a.mteObtained === 'number' ||
      typeof a.caObtained === 'number'
    setShowAssessments(hasAnyAssessment)
    setForm({
      subjectId: g.subjectId ?? '',
      subjectName: g.subjectName,
      credits: String(g.credits),
      marksObtained: typeof g.marksObtained === 'number' ? String(g.marksObtained) : '',
      gradeLetter: g.gradeLetter ?? 'O',
      gradePoints: String(g.gradePoints),
      isEstimated: Boolean(g.isEstimated),
      courseType: g.courseType ?? 'theory',
      caObtained: typeof a.caObtained === 'number' ? String(a.caObtained) : '',
      caMax: typeof a.caMax === 'number' ? String(a.caMax) : '',
      attendanceObtained: typeof a.attendanceObtained === 'number' ? String(a.attendanceObtained) : '',
      attendanceMax: typeof a.attendanceMax === 'number' ? String(a.attendanceMax) : '',
      mteObtained: typeof a.mteObtained === 'number' ? String(a.mteObtained) : '',
      mteMax: typeof a.mteMax === 'number' ? String(a.mteMax) : '',
      eteObtained: typeof a.eteObtained === 'number' ? String(a.eteObtained) : '',
      eteMax: typeof a.eteMax === 'number' ? String(a.eteMax) : '',
      practicalEteObtained: typeof a.practicalEteObtained === 'number' ? String(a.practicalEteObtained) : '',
      practicalEteMax: typeof a.practicalEteMax === 'number' ? String(a.practicalEteMax) : '',
    })
    setSubjectModalOpen(true)
  }

  async function handleSaveSubject() {
    if (saving) return
    if (!effectiveSemesterId) return toastError('Select a term first')
    const name = form.subjectName.trim()
    if (!name) return toastError('Subject name is required')

    const credits = Number(form.credits)
    if (!Number.isFinite(credits) || credits < 0 || credits > 30) {
      return toastError('Credits must be between 0 and 30')
    }

    const marksNum = parseOptionalNum(form.marksObtained)
    if (form.marksObtained.trim() && (marksNum === undefined || marksNum < 0 || marksNum > 100)) {
      return toastError('Marks must be between 0 and 100')
    }

    const gradePointsNum = Number(form.gradePoints)
    if (!Number.isFinite(gradePointsNum) || gradePointsNum < 0 || gradePointsNum > maxGpaScale) {
      return toastError(`Grade points must be between 0 and ${maxGpaScale}`)
    }

    const assessments = {
      caObtained: parseOptionalNum(form.caObtained),
      caMax: parseOptionalNum(form.caMax),
      attendanceObtained: parseOptionalNum(form.attendanceObtained),
      attendanceMax: parseOptionalNum(form.attendanceMax),
      mteObtained: parseOptionalNum(form.mteObtained),
      mteMax: parseOptionalNum(form.mteMax),
      eteObtained: parseOptionalNum(form.eteObtained),
      eteMax: parseOptionalNum(form.eteMax),
      practicalEteObtained: parseOptionalNum(form.practicalEteObtained),
      practicalEteMax: parseOptionalNum(form.practicalEteMax),
    }

    setSaving(true)
    try {
      const mutationId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `gpa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

      const payload: Record<string, unknown> = {
        semesterId: effectiveSemesterId,
        subjectId: form.subjectId || null,
        subjectName: name,
        credits,
        marksObtained: marksNum ?? (editingGradeId ? null : undefined),
        maxMarks: marksNum !== undefined ? 100 : undefined,
        gradeLetter: form.gradeLetter.trim(),
        gradePoints: gradePointsNum,
        isEstimated: form.isEstimated,
        includeInGpa: true,
        scaleLabel: `${maxGpaScale}-point`,
        courseType: form.courseType,
        assessments,
        lastMutationId: mutationId,
      }

      const res = await fetch('/api/academic/gpa', {
        method: editingGradeId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingGradeId ? { id: editingGradeId, data: payload } : payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save subject')

      success(editingGradeId ? 'Subject updated' : 'Subject added')
      setSubjectModalOpen(false)
      setEditingGradeId(null)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save subject')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteSubject(id: string) {
    if (deletingId) return
    setDeletingId(id)
    try {
      const res = await fetch(`/api/academic/gpa?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to remove subject')
      success('Subject removed')
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to remove subject')
    } finally {
      setDeletingId(null)
    }
  }

  async function handleAddTerm() {
    if (termBusy) return
    const name = newTermName.trim() || `Term ${semesters.length + 1}`
    setTermBusy(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'semester',
          data: {
            institutionId: institutionId ?? null,
            academicYear: newTermYear.trim() || '2026-27',
            name,
            status: 'active',
            isActive: semesters.length === 0,
          },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to create term')
      success(`Added ${name}`)
      setAddTermOpen(false)
      setNewTermName('')
      await onRefresh()
      if (d.semester?._id && onSelectSemester) {
        onSelectSemester(String(d.semester._id))
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to create term')
    } finally {
      setTermBusy(false)
    }
  }

  async function handleRenameTerm() {
    if (termBusy || !currentTerm) return
    const name = renameTermName.trim()
    if (!name) return toastError('Term name is required')
    setTermBusy(true)
    try {
      const res = await fetch('/api/academic/foundation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'semester',
          id: currentTerm._id,
          data: { name },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to rename term')
      success('Term renamed')
      setRenameTermOpen(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to rename term')
    } finally {
      setTermBusy(false)
    }
  }

  async function handleResetTerm() {
    if (termBusy || !effectiveSemesterId) return
    setTermBusy(true)
    try {
      const res = await fetch(
        `/api/academic/gpa?semesterId=${encodeURIComponent(effectiveSemesterId)}&resetTerm=true`,
        { method: 'DELETE' },
      )
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to reset term')
      success('Term subjects cleared')
      setResetTermOpen(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to reset term')
    } finally {
      setTermBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* 1. LIVE ACADEMIC SUMMARY */}
      <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award size={18} className="text-blue-600" />
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Live Academic Summary
            </h2>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-700 font-medium">
            Estimates based on configured grade table
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Current TGPA</p>
            <p className="text-2xl font-bold tabular-nums text-blue-600">{semBreakdown.gpa.toFixed(2)}</p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              {currentTerm?.name ?? 'No term'}
            </p>
          </div>
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Overall CGPA</p>
            <p className="text-2xl font-bold tabular-nums text-indigo-600">{overallBreakdown.gpa.toFixed(2)}</p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              {includedTerms.length} term{includedTerms.length === 1 ? '' : 's'} included
            </p>
          </div>
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Current Term</p>
            <p className="text-sm font-bold truncate mt-1" style={{ color: 'var(--text-primary)' }}>
              {currentTerm?.name ?? '—'}
            </p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              {currentTerm?.academicYear ?? ''}
            </p>
          </div>
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Total Credits</p>
            <p className="text-2xl font-bold tabular-nums">{overallBreakdown.totalCredits}</p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              Term: {semBreakdown.totalCredits} cr
            </p>
          </div>
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Total Subjects</p>
            <p className="text-2xl font-bold tabular-nums">{grades.length}</p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              Term: {semGrades.length}
            </p>
          </div>
          <div className="rounded-xl bg-black/[0.03] p-3">
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Pass / Fail</p>
            <p className="text-lg font-bold tabular-nums mt-0.5">
              <span className="text-emerald-600">{overallPassStats.passed}P</span>
              {' / '}
              <span className="text-rose-600">{overallPassStats.failed}F</span>
            </p>
            <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
              {overallPassStats.unavailable} pending details
            </p>
          </div>
        </div>

        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
          {includedTerms.length > 0
            ? `CGPA includes: ${includedTerms.map((t) => `${t.semester.name} (${t.totalCredits} cr)`).join(' · ')}. Empty or zero-credit terms are excluded safely.`
            : 'Add subjects with credits > 0 in any term to calculate CGPA.'}
        </p>
      </div>

      {/* 2. TERM SELECTOR & TERM MANAGEMENT */}
      <div className="glass rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {semesters.length === 0 ? (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No terms yet — add Term 1 to begin.
              </span>
            ) : (
              termMetrics.map(({ semester, gpa, totalCredits }) => {
                const active = semester._id === effectiveSemesterId
                return (
                  <button
                    key={semester._id}
                    type="button"
                    onClick={() => onSelectSemester?.(semester._id)}
                    className={cn(
                      'px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 border',
                      active
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-black/[0.03] border-black/10 hover:bg-blue-500/10',
                    )}
                  >
                    <span>{semester.name}</span>
                    <span
                      className={cn(
                        'text-[10px] px-1.5 py-0.5 rounded-md tabular-nums',
                        active ? 'bg-white/20 text-white' : 'bg-black/[0.06]',
                      )}
                    >
                      {totalCredits > 0 ? gpa.toFixed(2) : '—'}
                    </span>
                  </button>
                )
              })
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              size="sm"
              variant="primary"
              onClick={() => {
                setNewTermName(`Term ${semesters.length + 1}`)
                setAddTermOpen(true)
              }}
            >
              <Plus size={14} /> Add Term
            </GlassButton>
            {currentTerm && (
              <>
                <GlassButton
                  size="sm"
                  onClick={() => {
                    setRenameTermName(currentTerm.name)
                    setRenameTermOpen(true)
                  }}
                >
                  <Edit3 size={13} /> Rename
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => setResetTermOpen(true)}
                  disabled={semGrades.length === 0}
                >
                  <RotateCcw size={13} /> Reset Term
                </GlassButton>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 3. SELECTED TERM SUMMARY + TARGET CALCULATOR */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="glass rounded-2xl p-4 lg:col-span-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                {currentTerm ? `${currentTerm.name} Performance` : 'Selected Term Performance'}
              </p>
              <p className="text-xl font-bold tabular-nums mt-0.5">
                TGPA: <span className="text-blue-600">{semBreakdown.gpa.toFixed(2)}</span>
                <span className="text-xs font-normal ml-2" style={{ color: 'var(--text-muted)' }}>
                  ({semBreakdown.totalQualityPoints} quality pts ÷ {semBreakdown.totalCredits} credits)
                </span>
              </p>
            </div>
            <GlassButton variant="primary" size="sm" onClick={openAddSubject}>
              <Plus size={14} /> Add Subject
            </GlassButton>
          </div>
          <div className="flex flex-wrap gap-3 text-xs pt-1" style={{ color: 'var(--text-muted)' }}>
            <span>Subjects: <b>{semGrades.length}</b></span>
            <span>Included Credits: <b>{semBreakdown.totalCredits}</b></span>
            <span className="text-emerald-600">Passed: <b>{semPassStats.passed}</b></span>
            <span className="text-rose-600">Failed: <b>{semPassStats.failed}</b></span>
            {semPassStats.unavailable > 0 && (
              <span>Assessment Pending: <b>{semPassStats.unavailable}</b></span>
            )}
          </div>
        </div>

        <div className="glass rounded-2xl p-4 flex flex-col gap-1.5">
          <p className="text-xs font-semibold">Target CGPA Calculator</p>
          <div className="flex gap-2">
            <input
              type="number"
              step="0.1"
              value={targetCgpa}
              onChange={(e) => setTargetCgpa(e.target.value)}
              className="w-24 px-2 py-1 text-xs rounded-lg border border-black/15 bg-transparent"
              placeholder="Target"
              aria-label="Target CGPA"
            />
            <input
              type="number"
              value={upcomingCredits}
              onChange={(e) => setUpcomingCredits(e.target.value)}
              className="w-24 px-2 py-1 text-xs rounded-lg border border-black/15 bg-transparent"
              placeholder="Credits"
              aria-label="Upcoming credits"
            />
          </div>
          <p className={cn('text-[11px]', targetCalc.achievable ? 'text-emerald-700' : 'text-rose-600')}>
            {targetCalc.explanation}
          </p>
        </div>
      </div>

      {/* 4. SUBJECT TABLE */}
      {semGrades.length === 0 ? (
        <EmptyState
          icon="📊"
          title={currentTerm ? `No subjects in ${currentTerm.name}` : 'No term selected'}
          description="Add subjects with marks or a grade to calculate live TGPA and CGPA."
          action={
            <GlassButton variant="primary" size="sm" onClick={openAddSubject}>
              <Plus size={14} /> Add Subject
            </GlassButton>
          }
        />
      ) : (
        <div className="glass rounded-2xl p-4 overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-black/10" style={{ color: 'var(--text-muted)' }}>
                <th className="py-2 pr-3 font-semibold">Subject</th>
                <th className="py-2 px-2 font-semibold">Credits</th>
                <th className="py-2 px-2 font-semibold">Marks</th>
                <th className="py-2 px-2 font-semibold">Grade</th>
                <th className="py-2 px-2 font-semibold">Points</th>
                <th className="py-2 px-2 font-semibold">Quality Pts</th>
                <th className="py-2 px-2 font-semibold">Result Status</th>
                <th className="py-2 pl-2 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.06]">
              {semGrades.map((g) => {
                const qp = Math.round(g.credits * g.gradePoints * 100) / 100
                const passEval = evaluateAcademicPassStatus(
                  g.assessments ? { courseType: g.courseType ?? 'theory', ...g.assessments } : null,
                )
                return (
                  <tr key={g._id} className="hover:bg-black/[0.02]">
                    <td className="py-2.5 pr-3 font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {g.subjectName}
                      {g.credits <= 0 && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-black/[0.06]" style={{ color: 'var(--text-muted)' }}>
                          0 cr (excluded)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 tabular-nums">{g.credits}</td>
                    <td className="py-2.5 px-2 tabular-nums">
                      {typeof g.marksObtained === 'number' ? `${g.marksObtained}/${g.maxMarks ?? 100}` : '—'}
                    </td>
                    <td className="py-2.5 px-2 font-bold">{g.gradeLetter || '—'}</td>
                    <td className="py-2.5 px-2 tabular-nums">{g.gradePoints}</td>
                    <td className="py-2.5 px-2 tabular-nums">{qp}</td>
                    <td className="py-2.5 px-2">
                      {passEval.status === 'pass' ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 font-semibold">
                          Pass
                        </span>
                      ) : passEval.status === 'fail' ? (
                        <span
                          title={passEval.message}
                          className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 font-semibold"
                        >
                          Fail
                        </span>
                      ) : (
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          Pass status unavailable — enter assessment details.
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditSubject(g)}
                          className="p-1 rounded hover:bg-blue-500/10 text-blue-600"
                          title="Edit subject"
                        >
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSubject(g._id)}
                          disabled={deletingId === g._id}
                          className="p-1 rounded hover:bg-rose-500/10 text-rose-600"
                          title="Remove subject"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. EXPANDABLE ACADEMIC GUIDELINES & GRADE POINT REFERENCE */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="glass rounded-2xl p-4">
          <button
            type="button"
            onClick={() => setShowGuidelines((p) => !p)}
            className="w-full flex items-center justify-between text-xs font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            <span className="flex items-center gap-2">
              <BookOpen size={14} className="text-blue-600" />
              Academic Passing Guidelines (Reference)
            </span>
            {showGuidelines ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showGuidelines && (
            <div className="mt-3 flex flex-col gap-2.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <div>
                <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Theory Course</p>
                <p>ETE ≥ 30% (or combined MTE + ETE ≥ 30%) AND overall combined (CA + Attendance + MTE + ETE) ≥ 40%.</p>
              </div>
              <div>
                <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Theory + Practical</p>
                <p>Theory ETE (or MTE + ETE) ≥ 30%, Practical ETE ≥ 30%, AND overall combined marks ≥ 40%.</p>
              </div>
              <div>
                <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Practical-only Course</p>
                <p>Practical ETE ≥ 30% AND overall combined applicable marks ≥ 40%.</p>
              </div>
              <p className="text-[11px] italic" style={{ color: 'var(--text-faint)' }}>
                General reference rules only — not a substitute for course-specific LPU regulations. Component-wise marks are required to determine Pass/Fail.
              </p>
            </div>
          )}
        </div>

        <div className="glass rounded-2xl p-4">
          <button
            type="button"
            onClick={() => setShowGradeRef((p) => !p)}
            className="w-full flex items-center justify-between text-xs font-bold"
            style={{ color: 'var(--text-primary)' }}
          >
            <span className="flex items-center gap-2">
              <Award size={14} className="text-blue-600" />
              Grade Point Reference ({maxGpaScale}-Point Scale)
            </span>
            {showGradeRef ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showGradeRef && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-black/10" style={{ color: 'var(--text-muted)' }}>
                    <th className="py-1 text-left">Marks</th>
                    <th className="py-1 text-left">Grade</th>
                    <th className="py-1 text-right">Grade Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {activeScale.map((row, idx) => {
                    const prevMin = idx === 0 ? 100 : activeScale[idx - 1].minPercent - 1
                    const rangeLabel = row.minPercent === 0 ? `Below ${prevMin + 1}` : `${row.minPercent}–${prevMin}`
                    return (
                      <tr key={row.letter}>
                        <td className="py-1">{rangeLabel}</td>
                        <td className="py-1 font-bold">{row.letter}</td>
                        <td className="py-1 text-right tabular-nums">{row.points}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ADD TERM MODAL */}
      <Modal isOpen={addTermOpen} onClose={() => setAddTermOpen(false)} title="Add Academic Term">
        <div className="flex flex-col gap-3">
          <GlassInput
            label="Term Name"
            value={newTermName}
            onChange={(e) => setNewTermName(e.target.value)}
            placeholder="e.g. Term 2, Semester 4"
          />
          <GlassInput
            label="Academic Year"
            value={newTermYear}
            onChange={(e) => setNewTermYear(e.target.value)}
            placeholder="2026-27"
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setAddTermOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={termBusy} onClick={() => void handleAddTerm()}>
              Create Term
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* RENAME TERM MODAL */}
      <Modal isOpen={renameTermOpen} onClose={() => setRenameTermOpen(false)} title="Rename Term">
        <div className="flex flex-col gap-3">
          <GlassInput
            label="Term Name"
            value={renameTermName}
            onChange={(e) => setRenameTermName(e.target.value)}
            placeholder="Term 1"
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setRenameTermOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={termBusy} onClick={() => void handleRenameTerm()}>
              Save Name
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* RESET TERM CONFIRMATION MODAL */}
      <Modal isOpen={resetTermOpen} onClose={() => setResetTermOpen(false)} title="Reset Term Subjects">
        <div className="flex flex-col gap-3 text-xs">
          <p style={{ color: 'var(--text-muted)' }}>
            This will remove all {semGrades.length} recorded subject{semGrades.length === 1 ? '' : 's'} from{' '}
            <b>{currentTerm?.name ?? 'this term'}</b>. The term itself will remain, and CGPA will recalculate immediately.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setResetTermOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="danger" loading={termBusy} onClick={() => void handleResetTerm()}>
              Reset Term
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* ADD / EDIT SUBJECT MODAL */}
      <Modal
        isOpen={subjectModalOpen}
        onClose={() => setSubjectModalOpen(false)}
        title={editingGradeId ? 'Edit Subject' : 'Add Subject'}
      >
        <div className="flex flex-col gap-3">
          {subjects.length > 0 && !editingGradeId && (
            <GlassSelect
              label="Pick Existing Subject (Optional)"
              value={form.subjectId}
              onChange={(id) => {
                const sub = subjects.find((s) => s._id === id)
                setForm((p) => ({
                  ...p,
                  subjectId: id,
                  subjectName: sub ? `${sub.code} — ${sub.name}` : p.subjectName,
                  credits: sub ? String(sub.credits) : p.credits,
                }))
              }}
              options={[
                { value: '', label: 'Custom / Manual Subject' },
                ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name} (${s.credits} cr)` })),
              ]}
            />
          )}

          <GlassInput
            label="Subject Name"
            value={form.subjectName}
            onChange={(e) => setForm((p) => ({ ...p, subjectName: e.target.value }))}
            placeholder="e.g. Data Structures"
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <GlassInput
              label="Credits"
              type="number"
              step="0.5"
              value={form.credits}
              onChange={(e) => setForm((p) => ({ ...p, credits: e.target.value }))}
            />
            <GlassInput
              label="Marks (0–100)"
              type="number"
              step="0.1"
              value={form.marksObtained}
              onChange={(e) => handleMarksChange(e.target.value)}
              placeholder="Optional"
            />
            <GlassSelect
              label="Grade"
              value={form.gradeLetter}
              onChange={handleGradeSelect}
              options={activeScale.map((row) => ({
                value: row.letter,
                label: `${row.letter} (${row.points})`,
              }))}
            />
            <GlassInput
              label="Grade Points"
              type="number"
              step="0.1"
              value={form.gradePoints}
              onChange={(e) => setForm((p) => ({ ...p, gradePoints: e.target.value }))}
            />
          </div>

          <div className="border-t border-black/10 pt-2">
            <button
              type="button"
              onClick={() => setShowAssessments((p) => !p)}
              className="w-full flex items-center justify-between text-xs font-semibold text-blue-600"
            >
              <span>Assessment Details (Optional Pass/Fail Check)</span>
              {showAssessments ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showAssessments && (
              <div className="mt-3 flex flex-col gap-2.5">
                <GlassSelect
                  label="Course Type"
                  value={form.courseType}
                  onChange={(v) => setForm((p) => ({ ...p, courseType: v as AcademicCourseType }))}
                  options={[
                    { value: 'theory', label: 'Theory Course' },
                    { value: 'theory_practical', label: 'Theory + Practical' },
                    { value: 'practical', label: 'Practical-only Course' },
                  ]}
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <GlassInput label="CA Obt." type="number" step="0.1" value={form.caObtained} onChange={(e) => setForm((p) => ({ ...p, caObtained: e.target.value }))} />
                  <GlassInput label="CA Max" type="number" step="0.1" value={form.caMax} onChange={(e) => setForm((p) => ({ ...p, caMax: e.target.value }))} />
                  <GlassInput label="Att. Obt." type="number" step="0.1" value={form.attendanceObtained} onChange={(e) => setForm((p) => ({ ...p, attendanceObtained: e.target.value }))} />
                  <GlassInput label="Att. Max" type="number" step="0.1" value={form.attendanceMax} onChange={(e) => setForm((p) => ({ ...p, attendanceMax: e.target.value }))} />
                  {form.courseType !== 'practical' && (
                    <>
                      <GlassInput label="MTE Obt." type="number" step="0.1" value={form.mteObtained} onChange={(e) => setForm((p) => ({ ...p, mteObtained: e.target.value }))} />
                      <GlassInput label="MTE Max" type="number" step="0.1" value={form.mteMax} onChange={(e) => setForm((p) => ({ ...p, mteMax: e.target.value }))} />
                      <GlassInput label="ETE Obt." type="number" step="0.1" value={form.eteObtained} onChange={(e) => setForm((p) => ({ ...p, eteObtained: e.target.value }))} />
                      <GlassInput label="ETE Max" type="number" step="0.1" value={form.eteMax} onChange={(e) => setForm((p) => ({ ...p, eteMax: e.target.value }))} />
                    </>
                  )}
                  {form.courseType !== 'theory' && (
                    <>
                      <GlassInput label="Prac ETE Obt." type="number" step="0.1" value={form.practicalEteObtained} onChange={(e) => setForm((p) => ({ ...p, practicalEteObtained: e.target.value }))} />
                      <GlassInput label="Prac ETE Max" type="number" step="0.1" value={form.practicalEteMax} onChange={(e) => setForm((p) => ({ ...p, practicalEteMax: e.target.value }))} />
                    </>
                  )}
                </div>
                <p
                  className={cn(
                    'text-[11px] font-medium',
                    liveFormPreviewPass.status === 'pass'
                      ? 'text-emerald-700'
                      : liveFormPreviewPass.status === 'fail'
                        ? 'text-rose-600'
                        : 'text-slate-500',
                  )}
                >
                  {liveFormPreviewPass.label}: {liveFormPreviewPass.message}
                </p>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setSubjectModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={() => void handleSaveSubject()}>
              {editingGradeId ? 'Save Changes' : 'Save Subject'}
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
