'use client'

import { useEffect, useState } from 'react'
import { Plus, Trash2, Play, Pause, Square, Sparkles, Upload, ExternalLink, RotateCw, Check, Clock, Monitor } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import {
  calculateRequiredTargetGpa,
  calculateWeightedGpa,
  summarizeStudyAnalytics,
  type GradeRecordLike,
} from '@/lib/academic/engine'
import { PlacementPortalSection } from './PlacementPortalSection'
import type {
  AcademicAssignmentItem,
  AcademicExamItem,
  AcademicGradeItem,
  AcademicSubjectItem,
  CareerRecordItem,
  FlashcardDeckItem,
  FlashcardItem,
  StudySessionItem,
} from './types'

// ── MODULE 5: GPA & CGPA MANAGER ──────────────────────────────────────────────
export function GpaModule({
  subjects,
  grades,
  activeSemesterId,
  maxGpaScale,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  grades: AcademicGradeItem[]
  activeSemesterId: string
  maxGpaScale: number
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [saving, setSaving] = useState(false)
  const [selectedSubId, setSelectedSubId] = useState('')
  const [pctMultiplier, setPctMultiplier] = useState(maxGpaScale === 10 ? '10' : '25')
  const [form, setForm] = useState({
    subjectName: '',
    credits: '4',
    gradeLetter: 'A+',
    gradePoints: '9',
    marksObtained: '',
    maxMarks: '100',
    isEstimated: false,
  })
  const [targetCgpa, setTargetCgpa] = useState('9.0')
  const [upcomingCredits, setUpcomingCredits] = useState('20')

  const semGrades = grades.filter((g) => g.semesterId === activeSemesterId)
  const semBreakdown = calculateWeightedGpa(semGrades as unknown as GradeRecordLike[])
  const overallBreakdown = calculateWeightedGpa(grades as unknown as GradeRecordLike[])

  const targetCalc = calculateRequiredTargetGpa({
    completedCredits: overallBreakdown.totalCredits,
    currentCgpa: overallBreakdown.gpa,
    upcomingCredits: Number(upcomingCredits) || 0,
    targetCgpa: Number(targetCgpa) || 0,
    maxScalePoints: maxGpaScale,
  })

  async function addGrade() {
    if (!activeSemesterId) return toastError('Select a semester first')
    if (!form.subjectName.trim()) return toastError('Subject name is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/gpa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: activeSemesterId,
          subjectId: selectedSubId || null,
          subjectName: form.subjectName.trim(),
          credits: Number(form.credits) || 0,
          gradeLetter: form.gradeLetter.trim(),
          gradePoints: Number(form.gradePoints) || 0,
          marksObtained: form.marksObtained ? Number(form.marksObtained) : undefined,
          maxMarks: form.maxMarks ? Number(form.maxMarks) : undefined,
          isEstimated: form.isEstimated,
          scaleLabel: `${maxGpaScale}-point`,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save grade')
      success('Grade saved')
      setForm({ subjectName: '', credits: '4', gradeLetter: 'A', gradePoints: '9', marksObtained: '', maxMarks: '100', isEstimated: false })
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save grade')
    } finally {
      setSaving(false)
    }
  }

  async function deleteGrade(id: string) {
    await fetch(`/api/academic/gpa?id=${id}`, { method: 'DELETE' })
    await onRefresh()
  }

  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
        GPA &amp; CGPA Manager (Scale: {maxGpaScale})
      </h2>

      {/* GPA Summary & Calculation Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass rounded-2xl p-4">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Semester GPA</p>
          <p className="text-2xl font-bold tabular-nums">{semBreakdown.gpa}</p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            {semBreakdown.totalQualityPoints} quality pts / {semBreakdown.totalCredits} credits
          </p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Cumulative CGPA</p>
          <p className="text-2xl font-bold tabular-nums text-indigo-600">{overallBreakdown.gpa}</p>
          <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            Official: {overallBreakdown.officialGpa ?? '—'} · {overallBreakdown.totalCredits} cr · ≈ {Math.round(overallBreakdown.gpa * (Number(pctMultiplier) || 10) * 10) / 10}% (×{pctMultiplier})
          </p>
        </div>
        <div className="glass rounded-2xl p-4 flex flex-col gap-1.5">
          <p className="text-xs font-semibold">Target CGPA Calculator</p>
          <div className="flex gap-2">
            <input type="number" step="0.1" value={targetCgpa} onChange={(e) => setTargetCgpa(e.target.value)} className="w-20 px-2 py-1 text-xs rounded border border-black/15 bg-transparent" placeholder="Target" />
            <input type="number" value={upcomingCredits} onChange={(e) => setUpcomingCredits(e.target.value)} className="w-20 px-2 py-1 text-xs rounded border border-black/15 bg-transparent" placeholder="Credits" />
          </div>
          <p className={cn('text-[11px]', targetCalc.achievable ? 'text-emerald-700' : 'text-rose-600')}>
            {targetCalc.explanation}
          </p>
        </div>
      </div>

      {/* Add Grade / What-If Form */}
      <div className="glass rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end">
        {subjects.length > 0 && (
          <div className="sm:col-span-2">
            <GlassSelect
              label="Pick Subject (or type below)"
              value={selectedSubId}
              onChange={(id) => {
                setSelectedSubId(id)
                const sub = subjects.find((s) => s._id === id)
                if (sub) {
                  setForm((p) => ({
                    ...p,
                    subjectName: `${sub.code} — ${sub.name}`,
                    credits: String(sub.credits),
                  }))
                }
              }}
              options={[
                { value: '', label: 'Custom / Manual Subject' },
                ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name} (${s.credits} cr)` })),
              ]}
            />
          </div>
        )}
        <div className={subjects.length > 0 ? 'sm:col-span-2' : 'sm:col-span-2'}>
          <GlassInput
            label="Subject"
            value={form.subjectName}
            onChange={(e) => setForm((p) => ({ ...p, subjectName: e.target.value }))}
            placeholder={subjects[0]?.name || 'Subject name'}
          />
        </div>
        <GlassInput label="Credits" type="number" value={form.credits} onChange={(e) => setForm((p) => ({ ...p, credits: e.target.value }))} />
        <GlassInput label="Grade" value={form.gradeLetter} onChange={(e) => setForm((p) => ({ ...p, gradeLetter: e.target.value }))} />
        <GlassInput label="Points" type="number" step="0.1" value={form.gradePoints} onChange={(e) => setForm((p) => ({ ...p, gradePoints: e.target.value }))} />
        <GlassInput label="% Multiplier" type="number" step="0.5" value={pctMultiplier} onChange={(e) => setPctMultiplier(e.target.value)} />
        <GlassButton variant="primary" loading={saving} onClick={addGrade}>Add Grade</GlassButton>
        <div className="sm:col-span-6 flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            <input type="checkbox" checked={form.isEstimated} onChange={(e) => setForm((p) => ({ ...p, isEstimated: e.target.checked }))} />
            What-If / Estimated Grade (kept separate from official GPA)
          </label>
          {maxGpaScale === 10 && (
            <div className="flex flex-wrap gap-1">
              {[
                { l: 'O', p: '10' },
                { l: 'A+', p: '9' },
                { l: 'A', p: '8' },
                { l: 'B+', p: '7' },
                { l: 'B', p: '6' },
                { l: 'C', p: '5' },
                { l: 'D', p: '4' },
                { l: 'F', p: '0' },
              ].map((g) => (
                <button
                  key={g.l}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, gradeLetter: g.l, gradePoints: g.p }))}
                  className="text-[10px] px-2 py-0.5 rounded bg-black/[0.05] hover:bg-indigo-500/15 font-semibold"
                >
                  {g.l} ({g.p})
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Grade Table + Quality Points Breakdown */}
      {semGrades.length === 0 ? (
        <EmptyState icon="📊" title="No grades recorded" description="Record subject credits and grade points to compute GPA and CGPA." />
      ) : (
        <div className="glass rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px] pb-1 border-b border-black/10" style={{ color: 'var(--text-muted)' }}>
            <span>Formula: Σ(Credits × Grade Points) ÷ ΣCredits = {semBreakdown.totalQualityPoints} ÷ {semBreakdown.totalCredits} = <b>{semBreakdown.gpa}</b></span>
          </div>
          {semGrades.map((g) => (
            <div key={g._id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/[0.03] text-xs">
              <div>
                <span className="font-semibold">{g.subjectName}</span>
                {g.isEstimated && (
                  <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 text-[10px]">What-If / Est.</span>
                )}
              </div>
              <div className="flex items-center gap-3 tabular-nums">
                <span>{g.credits} cr</span>
                <span className="font-bold">{g.gradeLetter || '—'} ({g.gradePoints})</span>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  = {Math.round(g.credits * g.gradePoints * 100) / 100} pts
                </span>
                <button type="button" onClick={() => void deleteGrade(g._id)} className="text-red-500"><Trash2 size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── MODULE 6: STUDY ANALYTICS ─────────────────────────────────────────────────
export function StudyAnalyticsModule({
  subjects,
  sessions,
  assignments = [],
  exams = [],
  activeSemesterId,
  today,
  onSaveOfflineFallback,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  sessions: StudySessionItem[]
  assignments?: AcademicAssignmentItem[]
  exams?: AcademicExamItem[]
  activeSemesterId: string
  today: string
  onSaveOfflineFallback: (payload: Record<string, unknown>) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [timerStatus, setTimerStatus] = useState<'idle' | 'running' | 'paused'>('idle')
  const [seconds, setSeconds] = useState(0)
  const [subjectId, setSubjectId] = useState(subjects[0]?._id ?? '')
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState('120')
  const [analyticsPeriod, setAnalyticsPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly')

  // Manual entry modal
  const [manualOpen, setManualOpen] = useState(false)
  const [manualMinutes, setManualMinutes] = useState('45')
  const [breakMinutes, setBreakMinutes] = useState('5')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  // Desktop Focus & AI Analyst
  const [desktopFocusData, setDesktopFocusData] = useState<{
    globalEnabled?: boolean
    summaries: Array<{
      date: string
      totalActiveSeconds: number
      productiveSeconds: number
      studySeconds: number
      websiteStudySeconds: number
      distractedSeconds: number
      idleSeconds: number
    }>
    preferences: {
      desktopFocusEnabled: boolean
      websiteTrackingEnabled: boolean
      studyTrackingPaused: boolean
    }
  } | null>(null)
  const [enablingFocus, setEnablingFocus] = useState(false)
  const [analystOpen, setAnalystOpen] = useState(false)
  const [analystReport, setAnalystReport] = useState<{
    loading?: boolean
    error?: string
    dateRange?: { from: string; to: string; period: string }
    compact?: { oneLiner: string; mainAchievement: string; suggestion: string }
    detailed?: {
      missingData: string[]
      recommendations: string[]
      aiNarrative: string | null
    }
  } | null>(null)

  useEffect(() => {
    if (timerStatus !== 'running') return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [timerStatus])

  async function loadDesktopFocus() {
    try {
      const r = await fetch('/api/focus/desktop?days=30')
      if (r.ok) setDesktopFocusData(await r.json())
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadDesktopFocus()
  }, [])

  async function enableDesktopMonitoring() {
    setEnablingFocus(true)
    try {
      const res = await fetch('/api/focus/desktop', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desktopFocusEnabled: true, studyTrackingPaused: false }),
      })
      if (!res.ok) throw new Error('Unable to enable monitoring')
      await loadDesktopFocus()
      success('Desktop focus monitoring enabled')
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to enable monitoring')
    } finally {
      setEnablingFocus(false)
    }
  }

  async function runAnalyst(period: 'daily' | 'weekly' | 'monthly') {
    setAnalystReport({ loading: true })
    try {
      const res = await fetch('/api/academic/study/analyst', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Analyst failed')
      setAnalystReport(json)
    } catch (err) {
      setAnalystReport({ error: err instanceof Error ? err.message : 'Unable to run AI Study Analyst' })
    }
  }

  const goalNum = Math.max(1, Number(dailyGoalMinutes) || 120)
  const analytics = summarizeStudyAnalytics(
    sessions,
    subjects.map((s) => ({ _id: s._id, name: s.name, code: s.code })),
    today,
    { dailyGoalMinutes: goalNum },
  )
  const [ty, tm, td] = today.split('-').map(Number)
  const weekStartYmd = new Date(Date.UTC(ty, tm - 1, td - 6)).toISOString().slice(0, 10)
  const consistencyDays = new Set(
    sessions.filter((s) => s.date >= weekStartYmd && s.date <= today).map((s) => s.date),
  ).size

  const periodMinutes =
    analyticsPeriod === 'daily'
      ? analytics.todayMinutes
      : analyticsPeriod === 'monthly'
        ? analytics.monthMinutes
        : analytics.weekMinutes

  // Build clean chart series for the selected period
  const chartDaysCount = analyticsPeriod === 'daily' ? 1 : analyticsPeriod === 'monthly' ? 14 : 7
  const dailyMap = new Map(analytics.dailyTotals.map((d) => [d.date, d.minutes]))
  const chartData = Array.from({ length: chartDaysCount }, (_, idx) => {
    const dt = new Date(Date.UTC(ty, tm - 1, td - (chartDaysCount - 1 - idx)))
    const ymd = dt.toISOString().slice(0, 10)
    return {
      label: ymd.slice(5),
      minutes: dailyMap.get(ymd) ?? 0,
    }
  })

  const focusTotals = (desktopFocusData?.summaries ?? []).reduce(
    (acc, s) => {
      acc.active += s.totalActiveSeconds || 0
      acc.study += s.studySeconds || 0
      acc.web += s.websiteStudySeconds || 0
      acc.idle += s.idleSeconds || 0
      return acc
    },
    { active: 0, study: 0, web: 0, idle: 0 },
  )

  async function logSession(mins: number, mode: 'focus' | 'manual') {
    if (mins < 1) return toastError('Duration must be at least 1 minute')
    setSaving(true)
    const sub = subjects.find((s) => s._id === subjectId)
    const payload = {
      semesterId: activeSemesterId || null,
      subjectId: subjectId || null,
      subjectName: sub?.name || 'General Study',
      date: today,
      durationMinutes: mins,
      plannedMinutes: goalNum,
      breakMinutes: Math.max(0, Number(breakMinutes) || 0),
      mode,
      notes: notes.trim(),
    }
    try {
      const res = await fetch('/api/academic/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to log study session')
      success(`Saved ${mins}m study session`)
      setNotes('')
      setManualOpen(false)
      await onRefresh()
    } catch (e) {
      if (e instanceof TypeError) {
        await onSaveOfflineFallback(payload)
        success(`Saved ${mins}m offline (will sync)`)
        setManualOpen(false)
      } else {
        toastError(e instanceof Error ? e.message : 'Failed to log study session')
      }
    } finally {
      setSaving(false)
    }
  }

  async function deleteSession(id: string) {
    try {
      const res = await fetch(`/api/academic/study?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete study session')
      success('Study session removed')
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to delete study session')
    }
  }

  const orderedSessions = [...sessions].sort((a, b) => b.date.localeCompare(a.date))
  const pendingAssignments = assignments.filter((a) => a.status === 'pending' || a.status === 'in_progress')
  const upcomingExams = exams.filter((e) => e.date >= today)

  return (
    <div className="flex flex-col gap-4">
      {/* A. Clean Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Study Analytics
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Focused study time, consistency, and academic progress.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-full p-0.5 bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08]">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setAnalyticsPeriod(p)}
                className={cn(
                  'px-3 py-1 rounded-full text-xs font-medium transition',
                  analyticsPeriod === p
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {p[0].toUpperCase() + p.slice(1)}
              </button>
            ))}
          </div>
          <GlassButton size="sm" variant="secondary" onClick={() => setManualOpen(true)}>
            <Plus size={13} /> Log Study
          </GlassButton>
        </div>
      </div>

      {/* B. Primary Focus Timer */}
      <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/10 text-blue-600 flex items-center justify-center shrink-0">
            <Clock size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-3xl font-bold tabular-nums tracking-tight" style={{ color: 'var(--text-primary)' }}>
                {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.08]" style={{ color: 'var(--text-secondary)' }}>
                {timerStatus === 'running' ? 'Focusing' : timerStatus === 'paused' ? 'Paused' : 'Ready'}
              </span>
            </div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Daily goal: {dailyGoalMinutes}m · {analytics.todayMinutes}m completed today
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Study subject"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="h-9 rounded-xl border border-black/10 dark:border-white/10 bg-white/70 dark:bg-white/[0.06] px-3 text-xs font-medium outline-none"
          >
            <option value="">General Study</option>
            {subjects.map((s) => (
              <option key={s._id} value={s._id}>
                {s.code ? `${s.code} — ${s.name}` : s.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={15}
            max={720}
            value={dailyGoalMinutes}
            onChange={(e) => setDailyGoalMinutes(e.target.value)}
            aria-label="Daily study goal in minutes"
            title="Daily goal (minutes)"
            className="h-9 w-20 rounded-xl border border-black/10 dark:border-white/10 bg-white/70 dark:bg-white/[0.06] px-2.5 text-xs text-center font-medium outline-none"
          />
          {timerStatus === 'idle' && (
            <GlassButton size="sm" variant="primary" onClick={() => setTimerStatus('running')}>
              <Play size={13} /> Start
            </GlassButton>
          )}
          {timerStatus === 'running' && (
            <>
              <GlassButton size="sm" variant="secondary" onClick={() => setTimerStatus('paused')}>
                <Pause size={13} /> Pause
              </GlassButton>
              <GlassButton
                size="sm"
                variant="primary"
                loading={saving}
                onClick={() => {
                  setTimerStatus('idle')
                  const mins = Math.max(1, Math.round(seconds / 60))
                  setSeconds(0)
                  void logSession(mins, 'focus')
                }}
              >
                <Square size={13} /> Finish
              </GlassButton>
            </>
          )}
          {timerStatus === 'paused' && (
            <>
              <GlassButton size="sm" variant="primary" onClick={() => setTimerStatus('running')}>
                <Play size={13} /> Resume
              </GlassButton>
              <GlassButton
                size="sm"
                variant="secondary"
                loading={saving}
                onClick={() => {
                  setTimerStatus('idle')
                  const mins = Math.max(1, Math.round(seconds / 60))
                  setSeconds(0)
                  void logSession(mins, 'focus')
                }}
              >
                <Square size={13} /> Finish
              </GlassButton>
            </>
          )}
        </div>
      </div>

      {/* C. 3-Metric Study Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass rounded-2xl p-4">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Study Time Today</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{analytics.todayMinutes}m</p>
          <div className="h-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden mt-2">
            <div
              className="h-full bg-blue-600 rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.round((analytics.todayMinutes / goalNum) * 100))}%` }}
            />
          </div>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            {analyticsPeriod === 'daily' ? 'Today' : analyticsPeriod === 'monthly' ? 'Last 30 Days' : 'This Week'}
          </p>
          <p className="text-2xl font-bold tabular-nums mt-1">{Math.round((periodMinutes / 60) * 10) / 10}h</p>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {analytics.weekOverWeekDeltaPercent !== null && analyticsPeriod === 'weekly'
              ? `${analytics.weekOverWeekDeltaPercent >= 0 ? '+' : ''}${analytics.weekOverWeekDeltaPercent}% vs previous week`
              : `${analytics.sessionCount} recorded session(s)`}
          </p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Study Consistency</p>
          <p className="text-2xl font-bold tabular-nums mt-1">{analytics.currentStreakDays}d streak</p>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {consistencyDays}/7 active days · Avg {analytics.averageSessionMinutes !== null ? `${analytics.averageSessionMinutes}m` : 'Unavailable'}
          </p>
        </div>
      </div>

      {/* D. Study Activity Chart */}
      <div className="glass rounded-2xl p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
            Study Activity ({analyticsPeriod})
          </p>
          <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
            {periodMinutes}m total
          </span>
        </div>
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
              <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip
                formatter={(val) => [`${val} min`, 'Study']}
                contentStyle={{ borderRadius: 12, fontSize: 12, border: '1px solid rgba(0,0,0,0.08)' }}
              />
              <Bar dataKey="minutes" fill="#2563EB" radius={[6, 6, 0, 0]} maxBarSize={36} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* E. Subject Analytics & Desktop Focus Integration */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
            Subject Breakdown &amp; Academic Status
          </p>
          {analytics.subjectDistribution.some((s) => s.minutes > 0) ? (
            <div className="flex flex-col gap-2">
              {analytics.subjectDistribution
                .filter((s) => s.minutes > 0)
                .slice(0, 5)
                .map((s) => {
                  const pct = periodMinutes > 0 ? Math.min(100, Math.round((s.minutes / Math.max(1, analytics.totalMinutes)) * 100)) : 0
                  return (
                    <div key={s.subjectId} className="text-xs">
                      <div className="flex justify-between mb-1">
                        <span className="font-medium truncate">{s.name}</span>
                        <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>{s.minutes}m ({s.sessions})</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                        <div className="h-full bg-blue-600 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })}
            </div>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No subject study time recorded yet.
            </p>
          )}
          {(pendingAssignments.length > 0 || upcomingExams.length > 0) && (
            <p className="text-[11px] pt-2 border-t border-black/[0.06] dark:border-white/[0.08]" style={{ color: 'var(--text-secondary)' }}>
              {pendingAssignments.length} pending assignment(s) · {upcomingExams.length} upcoming exam(s)
            </p>
          )}
        </div>

        {desktopFocusData?.globalEnabled !== false && (
          <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <Monitor size={13} /> Desktop Focus Integration
              </p>
              {!desktopFocusData?.preferences?.desktopFocusEnabled && (
                <GlassButton size="sm" variant="secondary" loading={enablingFocus} onClick={() => void enableDesktopMonitoring()}>
                  Enable Monitoring
                </GlassButton>
              )}
            </div>
            {desktopFocusData && (desktopFocusData.preferences.desktopFocusEnabled || desktopFocusData.summaries.length > 0) ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-black/[0.035] dark:bg-white/[0.04] p-2.5">
                  <p className="font-bold text-sm tabular-nums">{analytics.totalMinutes}m</p>
                  <p style={{ color: 'var(--text-muted)' }}>Manual &amp; Timer Study</p>
                </div>
                <div className="rounded-xl bg-black/[0.035] dark:bg-white/[0.04] p-2.5">
                  <p className="font-bold text-sm tabular-nums">{Math.round(focusTotals.active / 60)}m</p>
                  <p style={{ color: 'var(--text-muted)' }}>Desktop Active Focus</p>
                </div>
                <div className="rounded-xl bg-black/[0.035] dark:bg-white/[0.04] p-2.5">
                  <p className="font-bold text-sm tabular-nums">{Math.round(focusTotals.web / 60)}m</p>
                  <p style={{ color: 'var(--text-muted)' }}>Website Study Time</p>
                </div>
                <div className="rounded-xl bg-black/[0.035] dark:bg-white/[0.04] p-2.5">
                  <p className="font-bold text-sm tabular-nums">{Math.round(focusTotals.idle / 60)}m</p>
                  <p style={{ color: 'var(--text-muted)' }}>Idle Time</p>
                </div>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Desktop focus monitoring is opt-in and currently disabled. Enable monitoring to track active desktop study apps vs idle time from Windows.
              </p>
            )}
          </div>
        )}
      </div>

      {/* F. Compact AI Study Analyst */}
      <div className="glass rounded-2xl p-4 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-blue-600" />
            <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
              AI Study Analyst
            </p>
          </div>
          <div className="flex items-center gap-2">
            {analystReport?.detailed && (
              <GlassButton size="sm" variant="secondary" onClick={() => setAnalystOpen(true)}>
                Detailed Report
              </GlassButton>
            )}
            <GlassButton size="sm" variant="primary" loading={Boolean(analystReport?.loading)} onClick={() => void runAnalyst(analyticsPeriod)}>
              Analyse {analyticsPeriod}
            </GlassButton>
          </div>
        </div>
        {analystReport?.error && <p className="text-xs text-red-500">{analystReport.error}</p>}
        {analystReport?.compact ? (
          <div className="text-xs flex flex-col gap-1">
            <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{analystReport.compact.oneLiner}</p>
            <p style={{ color: 'var(--text-secondary)' }}>
              {analystReport.compact.mainAchievement} · {analystReport.compact.suggestion}
            </p>
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Analyse your study sessions, consistency, weak subjects, and focus trends using your real LifeFlow records.
          </p>
        )}
      </div>

      {/* Study Session History */}
      {orderedSessions.length === 0 ? (
        <EmptyState
          icon="⏱️"
          title="No study sessions yet"
          description="Start the focus timer or use Log Study to record your first session."
        />
      ) : (
        <div className="glass rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
              Recent Sessions
            </p>
            <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {orderedSessions.length} total
            </span>
          </div>
          <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto pr-1">
            {orderedSessions.slice(0, 25).map((s) => (
              <div
                key={s._id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {s.subjectName || 'General Study'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-blue-600/10 text-blue-600 text-[10px] capitalize">
                      {s.mode}
                    </span>
                  </div>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {s.date} · {s.durationMinutes}m{s.breakMinutes > 0 ? ` (+${s.breakMinutes}m break)` : ''}
                    {s.notes ? ` · ${s.notes}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Delete study session"
                  onClick={() => void deleteSession(s._id)}
                  className="text-red-500 shrink-0 p-1 rounded hover:bg-red-500/10"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manual Study Entry Modal */}
      <Modal isOpen={manualOpen} onClose={() => setManualOpen(false)} title="Log Study Session">
        <div className="flex flex-col gap-3">
          <GlassSelect
            label="Subject"
            value={subjectId}
            onChange={setSubjectId}
            options={[{ value: '', label: 'General Study' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]}
          />
          <div className="grid grid-cols-2 gap-2">
            <GlassInput label="Duration (minutes)" type="number" value={manualMinutes} onChange={(e) => setManualMinutes(e.target.value)} />
            <GlassInput label="Break (minutes)" type="number" value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} />
          </div>
          <GlassInput label="Study Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Topic covered..." />
          <div className="flex justify-end gap-2 pt-1">
            <GlassButton size="sm" variant="secondary" onClick={() => setManualOpen(false)}>Cancel</GlassButton>
            <GlassButton size="sm" variant="primary" loading={saving} onClick={() => void logSession(Number(manualMinutes) || 0, 'manual')}>
              Save Session
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Detailed AI Study Analyst Modal */}
      <Modal isOpen={analystOpen} onClose={() => setAnalystOpen(false)} title="AI Study Analyst — Detailed Report">
        {analystReport?.detailed ? (
          <div className="flex flex-col gap-3 text-xs">
            <p style={{ color: 'var(--text-muted)' }}>
              Analysed range: {analystReport.dateRange?.from} to {analystReport.dateRange?.to} ({analystReport.dateRange?.period})
            </p>
            {analystReport.detailed.aiNarrative && (
              <div className="rounded-xl bg-black/[0.035] dark:bg-white/[0.04] p-3 whitespace-pre-line leading-relaxed">
                {analystReport.detailed.aiNarrative}
              </div>
            )}
            {analystReport.detailed.recommendations.length > 0 && (
              <div>
                <p className="font-semibold mb-1">Recommendations</p>
                <ul className="list-disc pl-4 space-y-1" style={{ color: 'var(--text-secondary)' }}>
                  {analystReport.detailed.recommendations.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            {analystReport.detailed.missingData.length > 0 && (
              <div>
                <p className="font-semibold mb-1">Missing Data</p>
                <ul className="list-disc pl-4 space-y-1" style={{ color: 'var(--text-muted)' }}>
                  {analystReport.detailed.missingData.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

// ── MODULE 7: CAREER & PLACEMENT TRACKER ──────────────────────────────────────
export function CareerModule({
  items,
  onRefresh,
}: {
  items: CareerRecordItem[]
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [kind, setKind] = useState<'skill' | 'certification' | 'resume' | 'application'>('application')
  const [title, setTitle] = useState('')
  const [company, setCompany] = useState('')
  const [status, setStatus] = useState('applied')
  const [datePrimary, setDatePrimary] = useState('')
  const [dateSecondary, setDateSecondary] = useState('')
  const [url, setUrl] = useState('')
  const [vaultDocId, setVaultDocId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function uploadToVault(file: File) {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('title', file.name)
    fd.append('tags', `academic,${kind}`)
    const res = await fetch('/api/vault/documents', { method: 'POST', body: fd })
    const d = await res.json()
    if (!res.ok) return toastError(d.error || 'Vault upload failed')
    setVaultDocId(d.document?._id ?? null)
    success('Uploaded securely to Document Vault')
  }

  async function saveCareerItem() {
    if (!title.trim()) return toastError('Title is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/career', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          title: title.trim(),
          issuerOrCompany: company.trim(),
          status,
          datePrimary,
          dateSecondary,
          url: url.trim(),
          vaultDocumentId: vaultDocId,
          syncInterviewToCalendar: kind === 'application' && Boolean(dateSecondary),
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save')
      success('Saved')
      setTitle('')
      setCompany('')
      setUrl('')
      setVaultDocId(null)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  async function deleteItem(id: string) {
    await fetch(`/api/academic/career?id=${id}`, { method: 'DELETE' })
    await onRefresh()
  }

  const filtered = items.filter((i) => i.kind === kind)

  return (
    <div className="flex flex-col gap-5">
      <PlacementPortalSection />

      <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
        Personal Career &amp; Placement Tracker
      </h2>

      <div className="flex flex-wrap gap-1.5">
        {(['application', 'skill', 'certification', 'resume'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            className={cn(
              'px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition-all',
              kind === k ? 'bg-indigo-500 text-white' : 'glass',
            )}
          >
            {k}s ({items.filter((i) => i.kind === k).length})
          </button>
        ))}
      </div>

      <div className="glass rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <GlassInput
          label={kind === 'skill' ? 'Skill Name' : kind === 'resume' ? 'Resume Version' : kind === 'certification' ? 'Certification Name' : 'Role / Position'}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <GlassInput
          label={kind === 'application' ? 'Company' : kind === 'certification' ? 'Issuer' : 'Category / Notes'}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
        <GlassInput label="Status / Proficiency" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="applied / interviewing / advanced" />
        {(kind === 'application' || kind === 'certification') && (
          <>
            <GlassInput label={kind === 'application' ? 'Applied Date' : 'Issue Date'} type="date" value={datePrimary} onChange={(e) => setDatePrimary(e.target.value)} />
            <GlassInput label={kind === 'application' ? 'Interview Date' : 'Expiry Date'} type="date" value={dateSecondary} onChange={(e) => setDateSecondary(e.target.value)} />
          </>
        )}
        <GlassInput label="Link / Credential URL" value={url} onChange={(e) => setUrl(e.target.value)} />
        {(kind === 'resume' || kind === 'certification') && (
          <label className="text-xs flex items-center gap-2 px-3 py-2 rounded-xl border border-black/15 cursor-pointer">
            <Upload size={13} /> {vaultDocId ? 'Vault File Attached ✓' : 'Upload to Vault'}
            <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadToVault(f) }} />
          </label>
        )}
        <GlassButton variant="primary" loading={saving} onClick={saveCareerItem}>
          Add {kind}
        </GlassButton>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon="💼" title={`No ${kind}s recorded`} description="Track applications, interviews, skills, certifications, and encrypted Vault resumes." />
      ) : (
        <div className="flex flex-col gap-2.5">
          {filtered.map((item) => (
            <div key={item._id} className="glass rounded-2xl p-3.5 flex items-center justify-between text-xs">
              <div>
                <p className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
                  {item.title} {item.issuerOrCompany ? `· ${item.issuerOrCompany}` : ''}
                </p>
                <p style={{ color: 'var(--text-muted)' }}>
                  {item.status || ''} {item.datePrimary ? `· ${item.datePrimary}` : ''} {item.dateSecondary ? `→ ${item.dateSecondary}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {item.vaultDocumentId && (
                  <a
                    href={`/api/vault/documents/${item.vaultDocumentId}/download`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-1 rounded bg-indigo-500/10 text-indigo-600 flex items-center gap-1"
                  >
                    <ExternalLink size={11} /> Vault File
                  </a>
                )}
                <button type="button" onClick={() => void deleteItem(item._id)} className="text-red-500 p-1"><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── MODULE 8: SMART REVISION & FLASHCARDS ─────────────────────────────────────
export function FlashcardsModule({
  subjects,
  decks,
  today,
  onSaveOfflineFallback,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  decks: FlashcardDeckItem[]
  today: string
  onSaveOfflineFallback: (deck: FlashcardDeckItem) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [title, setTitle] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [activeDeck, setActiveDeck] = useState<FlashcardDeckItem | null>(null)
  const [showAnswer, setShowAnswer] = useState(false)

  // Notes -> Flashcards modal
  const [genModal, setGenModal] = useState(false)
  const [notes, setNotes] = useState<Array<{ _id: string; title: string }>>([])
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>([])
  const [draftCards, setDraftCards] = useState<FlashcardItem[]>([])
  const [generating, setGenerating] = useState(false)

  async function createDeckWithCard() {
    if (!title.trim() || !front.trim() || !back.trim()) {
      return toastError('Deck title, question, and answer are required')
    }
    const cards: FlashcardItem[] = [
      {
        id: `c_${Date.now()}`,
        front: front.trim(),
        back: back.trim(),
        aiGenerated: false,
        repetitions: 0,
        intervalDays: 1,
        easeFactor: 2.5,
        nextReviewDate: today,
        totalReviews: 0,
        correctReviews: 0,
      },
    ]
    const payload = { title: title.trim(), subjectId: subjectId || null, cards }
    try {
      const res = await fetch('/api/academic/flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error()
      success('Flashcard deck created')
      setTitle('')
      setFront('')
      setBack('')
      await onRefresh()
    } catch {
      await onSaveOfflineFallback({
        _id: `local_${Date.now()}`,
        title: payload.title,
        subjectId: payload.subjectId,
        linkedNoteIds: [],
        cards,
      })
      success('Saved deck offline')
    }
  }

  async function reviewCard(deck: FlashcardDeckItem, cardId: string, quality: number) {
    try {
      await fetch('/api/academic/flashcards', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deck._id, action: 'review', cardId, quality }),
      })
      setShowAnswer(false)
      await onRefresh()
    } catch {
      toastError('Unable to record review')
    }
  }

  async function openNotesGenerator() {
    setGenModal(true)
    try {
      const res = await fetch('/api/notes')
      if (res.ok) {
        const d = await res.json()
        setNotes(d.notes ?? [])
      }
    } catch {
      setNotes([])
    }
  }

  async function generateFromNotes() {
    if (selectedNoteIds.length === 0) return toastError('Select at least one note')
    setGenerating(true)
    try {
      const res = await fetch('/api/academic/flashcards/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteIds: selectedNoteIds }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to generate')
      setDraftCards(d.draftCards ?? [])
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Generation failed')
    } finally {
      setGenerating(false)
    }
  }

  async function saveDraftDeck() {
    if (draftCards.length === 0) return
    const res = await fetch('/api/academic/flashcards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: `Notes Revision (${today})`,
        linkedNoteIds: selectedNoteIds,
        cards: draftCards,
      }),
    })
    if (res.ok) {
      success('Reviewed flashcards saved')
      setGenModal(false)
      setDraftCards([])
      await onRefresh()
    }
  }

  async function deleteDeck(id: string) {
    await fetch(`/api/academic/flashcards?id=${id}`, { method: 'DELETE' })
    if (activeDeck?._id === id) setActiveDeck(null)
    await onRefresh()
  }

  const dueInActive = activeDeck?.cards.filter((c) => c.nextReviewDate <= today) ?? []
  const currentCard = dueInActive[0] ?? activeDeck?.cards[0] ?? null

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Smart Revision &amp; Flashcards (SM-2)
        </h2>
        <GlassButton size="sm" variant="secondary" onClick={openNotesGenerator}>
          <Sparkles size={13} /> Generate from Notes
        </GlassButton>
      </div>

      {/* Quick Deck + Card Creator */}
      <div className="glass rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <GlassInput label="Deck Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. OS Scheduling" />
        <GlassSelect label="Subject" value={subjectId} onChange={setSubjectId} options={[{ value: '', label: 'General' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]} />
        <GlassInput label="Question (Front)" value={front} onChange={(e) => setFront(e.target.value)} />
        <GlassInput label="Answer (Back)" value={back} onChange={(e) => setBack(e.target.value)} />
        <div className="sm:col-span-2 flex justify-end">
          <GlassButton size="sm" variant="primary" onClick={createDeckWithCard}>
            <Plus size={13} /> Create Deck &amp; Card
          </GlassButton>
        </div>
      </div>

      {/* Active Review Player */}
      {activeDeck && currentCard && (
        <div className="glass rounded-2xl p-5 flex flex-col gap-3 border border-indigo-500/30">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-indigo-600">Reviewing: {activeDeck.title} ({dueInActive.length} due)</span>
            {currentCard.aiGenerated && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 text-[10px]">
                AI-Generated from Notes — Verify Content
              </span>
            )}
          </div>
          <p className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>{currentCard.front}</p>
          {showAnswer ? (
            <div className="p-3 rounded-xl bg-black/[0.04] text-sm" style={{ color: 'var(--text-secondary)' }}>
              {currentCard.back}
            </div>
          ) : (
            <GlassButton size="sm" variant="secondary" onClick={() => setShowAnswer(true)}>
              <RotateCw size={13} /> Show Answer
            </GlassButton>
          )}
          {showAnswer && (
            <div className="flex gap-2">
              <GlassButton size="sm" variant="danger" onClick={() => void reviewCard(activeDeck, currentCard.id, 1)}>
                Needs Revision
              </GlassButton>
              <GlassButton size="sm" variant="primary" onClick={() => void reviewCard(activeDeck, currentCard.id, 4)}>
                <Check size={13} /> Known (Good)
              </GlassButton>
            </div>
          )}
        </div>
      )}

      {/* Deck List */}
      {decks.length === 0 ? (
        <EmptyState icon="🧠" title="No flashcard decks" description="Create decks manually or extract draft cards from your LifeFlow Notes." />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {decks.map((d) => {
            const dueCount = d.cards.filter((c) => c.nextReviewDate <= today).length
            return (
              <div key={d._id} className="glass rounded-2xl p-4 flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{d.title}</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {d.cards.length} cards · {dueCount} due today
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <GlassButton size="sm" variant="secondary" onClick={() => { setActiveDeck(d); setShowAnswer(false) }}>
                    Study
                  </GlassButton>
                  <button type="button" onClick={() => void deleteDeck(d._id)} className="text-red-500 p-1"><Trash2 size={13} /></button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Notes -> Flashcards Modal */}
      <Modal isOpen={genModal} onClose={() => setGenModal(false)} title="Create Flashcards from Notes" size="md">
        <div className="flex flex-col gap-3">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Select your LifeFlow Notes below. Generated cards are flagged as AI-generated so you can review them before saving.
          </p>
          <div className="max-h-40 overflow-y-auto flex flex-col gap-1.5">
            {notes.map((n) => {
              const sel = selectedNoteIds.includes(n._id)
              return (
                <label key={n._id} className="flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-black/[0.03] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sel}
                    onChange={() =>
                      setSelectedNoteIds((prev) =>
                        sel ? prev.filter((id) => id !== n._id) : [...prev, n._id],
                      )
                    }
                  />
                  {n.title}
                </label>
              )
            })}
          </div>
          <GlassButton size="sm" variant="secondary" loading={generating} onClick={generateFromNotes}>
            Generate Draft Cards
          </GlassButton>
          {draftCards.length > 0 && (
            <div className="flex flex-col gap-2 max-h-48 overflow-y-auto border-t pt-2">
              {draftCards.map((c) => (
                <div key={c.id} className="p-2 rounded-lg bg-amber-500/10 text-xs">
                  <p className="font-semibold">{c.front}</p>
                  <p style={{ color: 'var(--text-muted)' }}>{c.back}</p>
                </div>
              ))}
              <GlassButton size="sm" variant="primary" onClick={saveDraftDeck}>
                Approve &amp; Save {draftCards.length} Cards
              </GlassButton>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
