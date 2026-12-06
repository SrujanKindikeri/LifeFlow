'use client'

import { useState } from 'react'
import { BrainCircuit, Briefcase, CalendarCheck, FileSearch, Sparkles } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import type { AcademicAssignmentItem, AcademicSubjectItem } from './types'

type AiToolTab = 'understand' | 'study_plan' | 'career'

export function AcademicAiToolsModal({
  subjects,
  assignments,
  onPlanApproved,
}: {
  subjects: AcademicSubjectItem[]
  assignments: AcademicAssignmentItem[]
  onPlanApproved: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<AiToolTab>('understand')
  const [loading, setLoading] = useState(false)

  // Assignment / Syllabus Understanding state
  const [understandMode, setUnderstandMode] = useState<'assignment' | 'syllabus'>('assignment')
  const [selectedAssignmentId, setSelectedAssignmentId] = useState('')
  const [selectedSubjectId, setSelectedSubjectId] = useState('')
  const [sourceText, setSourceText] = useState('')
  const [question, setQuestion] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [analysisResult, setAnalysisResult] = useState<Record<string, any> | null>(null)

  // Study Plan state
  const [horizon, setHorizon] = useState<'daily' | 'weekly' | 'exam_prep'>('weekly')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [proposedPlan, setProposedPlan] = useState<{ rationale: string; sessions: Array<Record<string, any>> } | null>(null)

  // Career state
  const [targetRole, setTargetRole] = useState('')
  const [jobDescription, setJobDescription] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [careerGuidance, setCareerGuidance] = useState<Record<string, any> | null>(null)

  async function runUnderstand() {
    setLoading(true)
    setAnalysisResult(null)
    try {
      const res = await fetch('/api/academic/ai/understand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: understandMode,
          assignmentId: understandMode === 'assignment' ? selectedAssignmentId || null : null,
          subjectId: understandMode === 'syllabus' ? selectedSubjectId || null : null,
          text: sourceText,
          question,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Analysis failed')
      setAnalysisResult(d.analysis)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Analysis failed')
    } finally {
      setLoading(false)
    }
  }

  async function proposeStudyPlan() {
    setLoading(true)
    setProposedPlan(null)
    try {
      const res = await fetch('/api/academic/ai/study-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'propose', horizon }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to propose plan')
      setProposedPlan(d.plan)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Study plan generation failed')
    } finally {
      setLoading(false)
    }
  }

  async function approveStudyPlan() {
    if (!proposedPlan?.sessions?.length) return
    setLoading(true)
    try {
      const validSessions = proposedPlan.sessions.filter((s) => !s.hasCalendarConflict)
      const res = await fetch('/api/academic/ai/study-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', sessions: validSessions }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save plan')
      success(`Added ${d.createdCount} study session(s) to Calendar & Tasks`)
      setProposedPlan(null)
      await onPlanApproved()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Approval failed')
    } finally {
      setLoading(false)
    }
  }

  async function runCareer() {
    setLoading(true)
    setCareerGuidance(null)
    try {
      const res = await fetch('/api/academic/ai/career', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetRole, jobDescription }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Career analysis failed')
      setCareerGuidance(d.guidance)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Career analysis failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <GlassButton size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <BrainCircuit size={13} /> AI Study &amp; Career
      </GlassButton>

      <Modal isOpen={open} onClose={() => setOpen(false)} title="LifeFlow Academic AI (Nemotron 3.5 Super VL 120B A12B)" size="xl">
        <div className="flex flex-col gap-4 max-h-[75vh] overflow-y-auto pr-1">
          <div className="flex flex-wrap gap-1.5">
            {[
              { key: 'understand' as const, label: 'Assignment & Syllabus', icon: FileSearch },
              { key: 'study_plan' as const, label: 'AI Study Planner', icon: CalendarCheck },
              { key: 'career' as const, label: 'Career Advisor', icon: Briefcase },
            ].map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold',
                  tab === key ? 'bg-indigo-500 text-white' : 'bg-black/[0.04]',
                )}
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>

          {tab === 'understand' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <GlassSelect
                  label="Mode"
                  value={understandMode}
                  onChange={(v) => setUnderstandMode(v as 'assignment' | 'syllabus')}
                  options={[
                    { value: 'assignment', label: 'Assignment Breakdown' },
                    { value: 'syllabus', label: 'Syllabus Unit Planner' },
                  ]}
                />
                {understandMode === 'assignment' ? (
                  <GlassSelect
                    label="Assignment"
                    value={selectedAssignmentId}
                    onChange={setSelectedAssignmentId}
                    options={[{ value: '', label: 'Paste instructions below' }, ...assignments.map((a) => ({ value: a._id, label: a.title }))]}
                  />
                ) : (
                  <GlassSelect
                    label="Subject"
                    value={selectedSubjectId}
                    onChange={setSelectedSubjectId}
                    options={[{ value: '', label: 'Paste syllabus below' }, ...subjects.map((s) => ({ value: s._id, label: `${s.code} — ${s.name}` }))]}
                  />
                )}
              </div>
              <GlassTextarea label="Document Text / Instructions" rows={3} value={sourceText} onChange={(e) => setSourceText(e.target.value)} placeholder="Paste assignment brief or syllabus units..." />
              {understandMode === 'assignment' && (
                <GlassInput label="Specific Question (optional)" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. What are the required deliverables?" />
              )}
              <GlassButton variant="primary" loading={loading} onClick={() => void runUnderstand()}>
                <Sparkles size={13} /> Analyze Source
              </GlassButton>

              {analysisResult && (
                <div className="p-3.5 rounded-2xl bg-black/[0.03] text-xs flex flex-col gap-2">
                  <span className="text-[10px] font-bold uppercase text-indigo-600">AI-Generated Breakdown (Verify against official document)</span>
                  <pre className="whitespace-pre-wrap font-sans text-xs">{JSON.stringify(analysisResult, null, 2)}</pre>
                </div>
              )}
            </div>
          )}

          {tab === 'study_plan' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <GlassSelect
                    label="Plan Horizon"
                    value={horizon}
                    onChange={(v) => setHorizon(v as 'daily' | 'weekly' | 'exam_prep')}
                    options={[
                      { value: 'daily', label: 'Daily Focus Plan' },
                      { value: 'weekly', label: 'Weekly Study Schedule' },
                      { value: 'exam_prep', label: 'Exam Preparation Plan' },
                    ]}
                  />
                </div>
                <GlassButton variant="primary" loading={loading} onClick={() => void proposeStudyPlan()}>
                  <Sparkles size={13} /> Propose Study Plan
                </GlassButton>
              </div>

              {proposedPlan && (
                <div className="flex flex-col gap-2">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{proposedPlan.rationale}</p>
                  {proposedPlan.sessions.map((s, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-black/[0.03] text-xs flex justify-between gap-2">
                      <div>
                        <p className="font-semibold">{String(s.title)}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {String(s.date)} · {String(s.startTime)} ({String(s.durationMinutes)}m) — {String(s.priorityReason)}
                        </p>
                      </div>
                      {s.hasCalendarConflict && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 self-center">
                          Overlaps: {String(s.conflictWithTitle)}
                        </span>
                      )}
                    </div>
                  ))}
                  <GlassButton variant="primary" loading={loading} onClick={() => void approveStudyPlan()}>
                    Approve &amp; Add Non-Conflicting Sessions to Calendar &amp; Tasks
                  </GlassButton>
                </div>
              )}
            </div>
          )}

          {tab === 'career' && (
            <div className="flex flex-col gap-3">
              <GlassInput label="Target Role" value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Backend Engineer / Data Analyst" />
              <GlassTextarea label="Job Description (optional)" rows={3} value={jobDescription} onChange={(e) => setJobDescription(e.target.value)} placeholder="Paste JD to compare against your recorded skills & profile..." />
              <GlassButton variant="primary" loading={loading} onClick={() => void runCareer()}>
                <Sparkles size={13} /> Generate Career Guidance
              </GlassButton>

              {careerGuidance && (
                <div className="p-3.5 rounded-2xl bg-black/[0.03] text-xs flex flex-col gap-2">
                  <span className="text-[10px] font-bold uppercase text-indigo-600">AI Career Guidance (Grounded in your profile)</span>
                  <pre className="whitespace-pre-wrap font-sans text-xs">{JSON.stringify(careerGuidance, null, 2)}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}
