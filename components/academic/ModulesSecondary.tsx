'use client'

import { useEffect, useState } from 'react'
import { Plus, Trash2, Play, Square, Sparkles, Upload, ExternalLink, RotateCw, Check } from 'lucide-react'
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
  activeSemesterId,
  today,
  onSaveOfflineFallback,
  onRefresh,
}: {
  subjects: AcademicSubjectItem[]
  sessions: StudySessionItem[]
  activeSemesterId: string
  today: string
  onSaveOfflineFallback: (payload: Record<string, unknown>) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [running, setRunning] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [subjectId, setSubjectId] = useState(subjects[0]?._id ?? '')
  const [manualMinutes, setManualMinutes] = useState('45')
  const [breakMinutes, setBreakMinutes] = useState('5')
  const [notes, setNotes] = useState('')
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState('120')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [running])

  const analytics = summarizeStudyAnalytics(
    sessions,
    subjects.map((s) => ({ _id: s._id, name: s.name, code: s.code })),
    today,
  )
  const [ty, tm, td] = today.split('-').map(Number)
  const weekStartYmd = new Date(Date.UTC(ty, tm - 1, td - 6)).toISOString().slice(0, 10)
  const consistencyDays = new Set(
    sessions.filter((s) => s.date >= weekStartYmd && s.date <= today).map((s) => s.date),
  ).size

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
      breakMinutes: Number(breakMinutes) || 0,
      mode,
      notes: notes.trim(),
    }
    try {
      const res = await fetch('/api/academic/study', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error()
      success(`Logged ${mins}m study session`)
      setNotes('')
      await onRefresh()
    } catch (e) {
      if (e instanceof TypeError) {
        await onSaveOfflineFallback(payload)
        success(`Logged ${mins}m offline`)
      } else {
        toastError('Failed to log study session')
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

  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
        Study Analytics &amp; Focus Timer
      </h2>

      {/* Focus Timer + Manual Entry */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass rounded-2xl p-4 flex flex-col items-center justify-center gap-3">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>Focus Session Timer</p>
          <p className="text-3xl font-bold tabular-nums">
            {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
          </p>
          <div className="flex gap-2">
            {!running ? (
              <GlassButton size="sm" variant="primary" onClick={() => setRunning(true)}>
                <Play size={13} /> Start Focus
              </GlassButton>
            ) : (
              <GlassButton
                size="sm"
                variant="danger"
                onClick={() => {
                  setRunning(false)
                  const mins = Math.max(1, Math.round(seconds / 60))
                  setSeconds(0)
                  void logSession(mins, 'focus')
                }}
              >
                <Square size={13} /> Stop &amp; Save
              </GlassButton>
            )}
          </div>
        </div>

        <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
          <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>Manual Study Entry</p>
          <div className="grid grid-cols-2 gap-2">
            <GlassSelect
              label="Subject"
              value={subjectId}
              onChange={setSubjectId}
              options={[{ value: '', label: 'General Study' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]}
            />
            <GlassInput label="Minutes" type="number" value={manualMinutes} onChange={(e) => setManualMinutes(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <GlassInput label="Break (min)" type="number" value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} />
            <GlassInput label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Topic covered..." />
          </div>
          <GlassButton size="sm" variant="primary" loading={saving} onClick={() => void logSession(Number(manualMinutes) || 0, 'manual')}>
            Log Study Session
          </GlassButton>
        </div>
      </div>

      {/* Analytics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="glass rounded-2xl p-4 text-center">
          <p className="text-xl font-bold tabular-nums">{analytics.todayMinutes}m</p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Today (Goal {dailyGoalMinutes}m)</p>
          <div className="h-1.5 rounded-full bg-black/[0.08] overflow-hidden mt-1.5">
            <div
              className="h-full bg-indigo-500 rounded-full"
              style={{ width: `${Math.min(100, Math.round((analytics.todayMinutes / Math.max(1, Number(dailyGoalMinutes) || 120)) * 100))}%` }}
            />
          </div>
        </div>
        <div className="glass rounded-2xl p-4 text-center">
          <p className="text-xl font-bold tabular-nums">{Math.round((analytics.weekMinutes / 60) * 10) / 10}h</p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Last 7 Days</p>
        </div>
        <div className="glass rounded-2xl p-4 text-center">
          <p className="text-xl font-bold tabular-nums">
            {consistencyDays}/7d
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Consistency</p>
        </div>
        <div className="glass rounded-2xl p-4 text-center flex flex-col justify-center">
          <input
            type="number"
            min={15}
            max={720}
            value={dailyGoalMinutes}
            onChange={(e) => setDailyGoalMinutes(e.target.value)}
            aria-label="Daily study goal in minutes"
            className="w-20 mx-auto text-center text-sm font-bold rounded border border-black/15 bg-transparent py-0.5"
          />
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Daily Goal (min)</p>
        </div>
      </div>

      {analytics.lowAttentionSubjects.length > 0 && (
        <div className="glass rounded-2xl p-4">
          <p className="text-xs font-semibold mb-1">Workload Insight — Subjects Receiving Least Study Time</p>
          <p className="text-[11px] mb-2" style={{ color: 'var(--text-muted)' }}>
            Consider scheduling a 30–45m focus block on your lowest-studied subject below to keep preparation balanced.
          </p>
          <div className="flex flex-wrap gap-2">
            {analytics.lowAttentionSubjects.map((s) => (
              <span key={s.subjectId} className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700">
                {s.name}: {s.minutes}m
              </span>
            ))}
          </div>
        </div>
      )}

      {analytics.subjectDistribution.some((s) => s.minutes > 0) && (
        <div className="glass rounded-2xl p-4">
          <p className="text-xs font-semibold mb-2">Study Time by Subject</p>
          <div className="flex flex-wrap gap-2">
            {analytics.subjectDistribution
              .filter((s) => s.minutes > 0)
              .map((s) => (
                <span key={s.subjectId} className="text-xs px-2.5 py-1 rounded-lg bg-black/[0.04]" style={{ color: 'var(--text-primary)' }}>
                  {s.name}: <span className="font-semibold tabular-nums">{s.minutes}m</span> ({s.sessions})
                </span>
              ))}
          </div>
        </div>
      )}

      {/* Study Session History */}
      {orderedSessions.length === 0 ? (
        <EmptyState
          icon="⏱️"
          title="No study sessions yet"
          description="Start the focus timer or log a manual study session to build your study history."
        />
      ) : (
        <div className="glass rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
              Study Session History
            </p>
            <span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {orderedSessions.length} {orderedSessions.length === 1 ? 'session' : 'sessions'} · {Math.round((analytics.totalMinutes / 60) * 10) / 10}h total
            </span>
          </div>
          <div className="flex flex-col gap-2 max-h-96 overflow-y-auto pr-1">
            {orderedSessions.map((s) => (
              <div
                key={s._id}
                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-black/[0.03] text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {s.subjectName || 'General Study'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 text-[10px] capitalize">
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
