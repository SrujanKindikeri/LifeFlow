'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  BookOpen,
  Brain,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  ListChecks,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  StickyNote,
  Target,
  Trash2,
  X,
  Bell,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import {
  LEARNING_MODES,
  WORD_LIMIT_OPTIONS,
  getLearningMode,
  type LearningDifficulty,
  type LearningModeId,
  type WordLimitOption,
} from '@/lib/ai/learning'

interface LearningMessageItem {
  role: 'user' | 'assistant'
  content: string
  wordCount: number
  truncated: boolean
  groundedInUpload: boolean
  createdAt: string
}

interface ActiveQuestionItem {
  id: string
  question: string
  topicTag: string
  difficulty: LearningDifficulty
}

interface LearningSessionItem {
  _id: string
  title: string
  mode: LearningModeId
  topic: string
  subject: string
  difficulty: LearningDifficulty
  studyGoal: string
  availableHoursPerDay: number | null
  examDate: string | null
  wordLimit: WordLimitOption
  sourceLabel: string | null
  hasUploadedMaterial: boolean
  messageCount?: number
  messages?: LearningMessageItem[]
  quizState: {
    activeQuestion: ActiveQuestionItem | null
    questionsAsked: number
    correctCount: number
    weakTopics: Array<{ topic: string; misses: number }>
    strongTopics: string[]
  }
  lastActiveAt: string
}

interface LearningOverviewResponse {
  wordLimitPreference: WordLimitOption
  subjects: Array<{ _id: string; name: string; code: string }>
  sessions: LearningSessionItem[]
  activeSession: LearningSessionItem | null
  progress: {
    totalSessions: number
    totalQuestions: number
    totalCorrect: number
    accuracyPct: number | null
    weakTopics: Array<{ topic: string; misses: number }>
  }
}

type IntegrationKind = 'save_note' | 'create_task' | 'create_habit' | 'schedule_revision' | 'create_reminder'

const MODE_ICON_MAP: Record<LearningModeId, typeof BookOpen> = {
  learn_from_scratch: GraduationCap,
  study_notes: StickyNote,
  explain_concepts: HelpCircle,
  study_timetable: Calendar,
  memory_techniques: Brain,
  practice_questions: ListChecks,
  exam_prep: Target,
  find_weak_areas: Layers,
  active_recall: Sparkles,
  quick_revision: Clock,
}

export function LearningAssistantSection() {
  const { success: toastSuccess, error: toastError } = useToast()

  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [wordLimit, setWordLimit] = useState<WordLimitOption>(1000)
  const [subjects, setSubjects] = useState<Array<{ _id: string; name: string; code: string }>>([])
  const [sessions, setSessions] = useState<LearningSessionItem[]>([])
  const [activeSession, setActiveSession] = useState<LearningSessionItem | null>(null)
  const [progress, setProgress] = useState<LearningOverviewResponse['progress']>({
    totalSessions: 0,
    totalQuestions: 0,
    totalCorrect: 0,
    accuracyPct: null,
    weakTopics: [],
  })

  // Form inputs (only mode-relevant optional fields are shown)
  const [mode, setMode] = useState<LearningModeId>('learn_from_scratch')
  const [topic, setTopic] = useState('')
  const [subject, setSubject] = useState('')
  const [difficulty, setDifficulty] = useState<LearningDifficulty>('intermediate')
  const [studyGoal, setStudyGoal] = useState('')
  const [availableHours, setAvailableHours] = useState('')
  const [examDate, setExamDate] = useState('')
  const [prompt, setPrompt] = useState('')
  const [quizAnswer, setQuizAnswer] = useState('')
  const [studyFile, setStudyFile] = useState<File | null>(null)
  const [pastedMaterial, setPastedMaterial] = useState('')
  const [showMaterialBox, setShowMaterialBox] = useState(false)

  // User-confirmed LifeFlow integration modal/inline prompt
  const [pendingIntegration, setPendingIntegration] = useState<{
    action: IntegrationKind
    title: string
    content: string
    dueDate: string
  } | null>(null)
  const [integrating, setIntegrating] = useState(false)

  const activeMode = getLearningMode(activeSession?.mode ?? mode)

  const loadLearningState = useCallback(
    async (sessionId?: string) => {
      try {
        const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''
        const res = await fetch(`/api/ai-assistant/learning${qs}`, { cache: 'no-store' })
        if (!res.ok) return
        const data = (await res.json()) as LearningOverviewResponse
        setWordLimit(data.wordLimitPreference)
        setSubjects(data.subjects ?? [])
        setSessions(data.sessions ?? [])
        setProgress(data.progress)
        if (data.activeSession) {
          setActiveSession(data.activeSession)
        }
      } catch {
        toastError('Unable to load Learning Assistant.')
      } finally {
        setLoading(false)
      }
    },
    [toastError],
  )

  useEffect(() => {
    void loadLearningState()
  }, [loadLearningState])

  async function handleWordLimitChange(nextLimit: WordLimitOption) {
    setWordLimit(nextLimit)
    try {
      const res = await fetch('/api/ai-assistant/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_settings',
          wordLimit: nextLimit,
          sessionId: activeSession?._id,
        }),
      })
      if (res.ok) {
        toastSuccess(
          nextLimit === 'unlimited'
            ? 'Response word limit set to Unlimited.'
            : `Maximum response length set to ${nextLimit} words.`,
        )
      }
    } catch {
      toastError('Failed to save word limit preference.')
    }
  }

  function startNewSession(presetMode?: LearningModeId, presetTopic?: string) {
    setActiveSession(null)
    if (presetMode) setMode(presetMode)
    if (presetTopic) setTopic(presetTopic)
    setPrompt('')
    setQuizAnswer('')
  }

  async function handleStartOrAsk(actionType: 'start' | 'ask' | 'continue' | 'next_question' = 'ask') {
    if (!activeSession && !topic.trim() && !prompt.trim() && !studyFile && !pastedMaterial.trim()) {
      toastError('Enter a topic, study question, or attach study material.')
      return
    }
    setSubmitting(true)
    try {
      const form = new FormData()
      form.append('action', actionType)
      if (activeSession?._id) form.append('sessionId', activeSession._id)
      form.append('mode', activeSession?.mode ?? mode)
      form.append('topic', topic.trim() || activeSession?.topic || '')
      form.append('subject', subject.trim() || activeSession?.subject || '')
      form.append('difficulty', difficulty)
      form.append('studyGoal', studyGoal.trim())
      if (availableHours.trim()) form.append('availableHoursPerDay', availableHours.trim())
      if (examDate.trim()) form.append('examDate', examDate.trim())
      form.append('wordLimit', String(wordLimit))
      if (prompt.trim()) form.append('prompt', prompt.trim())
      if (pastedMaterial.trim()) form.append('sourceText', pastedMaterial.trim())
      if (studyFile) form.append('file', studyFile)

      const res = await fetch('/api/ai-assistant/learning', {
        method: 'POST',
        body: form,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toastError(json?.error || 'Unable to generate learning response.')
        return
      }
      setActiveSession(json.session)
      setPrompt('')
      setStudyFile(null)
      setPastedMaterial('')
      void loadLearningState(json.session._id)
    } catch {
      toastError('Network error while contacting LifeFlow AI.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSubmitQuizAnswer() {
    if (!activeSession?._id || !quizAnswer.trim()) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/ai-assistant/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'answer_quiz',
          sessionId: activeSession._id,
          answer: quizAnswer.trim(),
          wordLimit,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toastError(json?.error || 'Unable to evaluate answer.')
        return
      }
      setActiveSession(json.session)
      setQuizAnswer('')
      if (json.evaluation?.isCorrect) {
        toastSuccess(`Great job! ${json.evaluation.topicTag}`)
      }
      void loadLearningState(json.session._id)
    } catch {
      toastError('Network error while evaluating your answer.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDeleteSession(id: string) {
    try {
      const res = await fetch(`/api/ai-assistant/learning?sessionId=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        if (activeSession?._id === id) setActiveSession(null)
        setSessions((prev) => prev.filter((s) => s._id !== id))
        toastSuccess('Learning session deleted.')
      }
    } catch {
      toastError('Failed to delete session.')
    }
  }

  async function confirmIntegration() {
    if (!pendingIntegration) return
    setIntegrating(true)
    try {
      const res = await fetch('/api/ai-assistant/learning/integrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: pendingIntegration.action,
          confirmed: true,
          title: pendingIntegration.title,
          content: pendingIntegration.content,
          topic: activeSession?.topic || topic,
          subject: activeSession?.subject || subject,
          dueDate: pendingIntegration.dueDate || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toastError(json?.error || 'Unable to save to LifeFlow.')
        return
      }
      toastSuccess(json.message || 'Saved to LifeFlow.')
      setPendingIntegration(null)
    } catch {
      toastError('Failed to save item.')
    } finally {
      setIntegrating(false)
    }
  }

  const latestAssistantMsg = [...(activeSession?.messages ?? [])]
    .reverse()
    .find((m) => m.role === 'assistant')

  return (
    <div className="space-y-4">
      {/* Top Progress & Word Limit Settings Bar */}
      <GlassCard className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="px-3 py-1.5 rounded-xl glass-subtle font-medium">
            Sessions: <strong>{progress.totalSessions}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-xl glass-subtle font-medium">
            Quiz Accuracy:{' '}
            <strong>
              {progress.accuracyPct !== null
                ? `${progress.accuracyPct}% (${progress.totalCorrect}/${progress.totalQuestions})`
                : 'No quizzes yet'}
            </strong>
          </div>
          {progress.weakTopics.slice(0, 3).map((w) => (
            <button
              key={w.topic}
              type="button"
              onClick={() => startNewSession('find_weak_areas', w.topic)}
              className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:opacity-80"
              title="Click to practice this weak area"
            >
              Weak: {w.topic} ({w.misses})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
            Max Response Length:
          </span>
          <div className="flex rounded-xl p-0.5 border" style={{ borderColor: 'var(--border)' }}>
            {WORD_LIMIT_OPTIONS.map((opt) => {
              const active = wordLimit === opt
              return (
                <button
                  key={String(opt)}
                  type="button"
                  onClick={() => void handleWordLimitChange(opt)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors"
                  style={{
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? '#fff' : 'var(--text-secondary)',
                  }}
                >
                  {opt === 'unlimited' ? 'Unlimited' : `${opt}w`}
                </button>
              )
            })}
          </div>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Sidebar: Saved Sessions */}
        <GlassCard className="lg:col-span-4 p-4 space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Saved Learning Sessions
            </h3>
            <GlassButton size="sm" variant="secondary" icon={<Plus size={13} />} onClick={() => startNewSession()}>
              New
            </GlassButton>
          </div>

          {loading ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Loading sessions…</p>
          ) : sessions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No saved sessions yet. Choose a learning mode and start studying!
            </p>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {sessions.map((s) => {
                const isSelected = activeSession?._id === s._id
                const modeInfo = getLearningMode(s.mode)
                return (
                  <div
                    key={s._id}
                    className="p-2.5 rounded-xl border flex items-start justify-between gap-2 cursor-pointer transition-colors"
                    style={{
                      borderColor: isSelected ? 'var(--accent)' : 'var(--border)',
                      background: isSelected ? 'rgba(var(--accent-rgb, 99, 102, 241), 0.08)' : 'transparent',
                    }}
                    onClick={() => void loadLearningState(s._id)}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {s.title}
                      </p>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {modeInfo.shortLabel}
                        {s.subject ? ` · ${s.subject}` : ''}
                        {s.quizState?.questionsAsked
                          ? ` · ${s.quizState.correctCount}/${s.quizState.questionsAsked} Qs`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Delete session"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleDeleteSession(s._id)
                      }}
                      className="text-rose-500/70 hover:text-rose-500 p-1"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </GlassCard>

        {/* Main Learning Workspace */}
        <GlassCard className="lg:col-span-8 p-5 space-y-4">
          {/* 10 Learning Modes Selector */}
          {!activeSession && (
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                  <GraduationCap size={16} style={{ color: 'var(--accent)' }} /> Choose Learning Mode
                </h2>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {activeMode.description}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {LEARNING_MODES.map((m) => {
                  const Icon = MODE_ICON_MAP[m.id]
                  const selected = mode === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMode(m.id)}
                      className="p-2.5 rounded-xl border text-left transition-all flex flex-col gap-1"
                      style={{
                        borderColor: selected ? 'var(--accent)' : 'var(--border)',
                        background: selected ? 'rgba(var(--accent-rgb, 99, 102, 241), 0.12)' : 'transparent',
                      }}
                    >
                      <Icon size={14} style={{ color: selected ? 'var(--accent)' : 'var(--text-muted)' }} />
                      <span
                        className="text-[11px] font-semibold leading-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {m.shortLabel}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Contextual Inputs (only relevant fields shown) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Topic (e.g. Recursion, Thermodynamics, Indian Contract Act)"
                  className="glass-input rounded-xl px-3 py-2 text-xs sm:col-span-2"
                />

                <div>
                  <input
                    type="text"
                    list="lifeflow-learning-subjects"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Subject (optional)"
                    className="glass-input rounded-xl px-3 py-2 text-xs w-full"
                  />
                  <datalist id="lifeflow-learning-subjects">
                    {subjects.map((s) => (
                      <option key={s._id} value={s.name} />
                    ))}
                  </datalist>
                </div>

                {activeMode.needsDifficulty && (
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as LearningDifficulty)}
                    className="glass-input rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="beginner">Difficulty: Beginner</option>
                    <option value="intermediate">Difficulty: Intermediate</option>
                    <option value="advanced">Difficulty: Advanced</option>
                  </select>
                )}

                {activeMode.needsGoal && (
                  <input
                    type="text"
                    value={studyGoal}
                    onChange={(e) => setStudyGoal(e.target.value)}
                    placeholder="Study goal (e.g. Score 85%+, Build intuition)"
                    className="glass-input rounded-xl px-3 py-2 text-xs"
                  />
                )}

                {activeMode.needsAvailableTime && (
                  <input
                    type="number"
                    min={0.5}
                    max={16}
                    step={0.5}
                    value={availableHours}
                    onChange={(e) => setAvailableHours(e.target.value)}
                    placeholder="Available study hours/day (e.g. 2.5)"
                    className="glass-input rounded-xl px-3 py-2 text-xs"
                  />
                )}

                {activeMode.needsExamDate && (
                  <input
                    type="date"
                    value={examDate}
                    onChange={(e) => setExamDate(e.target.value)}
                    className="glass-input rounded-xl px-3 py-2 text-xs"
                    title="Exam date"
                  />
                )}
              </div>
            </div>
          )}

          {/* Active Session Header */}
          {activeSession && (
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b" style={{ borderColor: 'var(--border)' }}>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                  {activeMode.label}
                </p>
                <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {activeSession.title}
                </h3>
                {activeSession.sourceLabel && (
                  <p className="text-[11px] flex items-center gap-1 mt-0.5 text-blue-500">
                    <FileText size={12} /> Grounded in: {activeSession.sourceLabel}
                  </p>
                )}
              </div>
              <GlassButton size="sm" variant="secondary" onClick={() => startNewSession()}>
                Switch Mode / Topic
              </GlassButton>
            </div>
          )}

          {/* Upload / Paste Study Material */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="glass-button cursor-pointer px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border" style={{ borderColor: 'var(--border)' }}>
              <Paperclip size={13} />
              <span>{studyFile ? studyFile.name : 'Upload Notes / PDF / Syllabus'}</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                className="hidden"
                onChange={(e) => setStudyFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {studyFile && (
              <button type="button" onClick={() => setStudyFile(null)} className="text-rose-500 p-1">
                <X size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowMaterialBox((v) => !v)}
              className="text-xs font-semibold underline"
              style={{ color: 'var(--accent)' }}
            >
              {showMaterialBox ? 'Hide pasted notes' : 'Paste syllabus or notes'}
            </button>
          </div>

          {showMaterialBox && (
            <textarea
              rows={3}
              value={pastedMaterial}
              onChange={(e) => setPastedMaterial(e.target.value)}
              placeholder="Paste lecture notes, syllabus topics, or textbook excerpts here..."
              className="w-full glass-input rounded-xl px-3 py-2 text-xs resize-y"
            />
          )}

          {/* Conversation / Learning Output */}
          {activeSession?.messages && activeSession.messages.length > 0 && (
            <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {activeSession.messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl p-3.5 text-xs ${
                    m.role === 'user' ? 'glass-subtle ml-6' : 'border'
                  }`}
                  style={m.role === 'assistant' ? { borderColor: 'var(--border)' } : undefined}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-bold text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {m.role === 'user' ? 'You' : 'LifeFlow AI'}
                    </span>
                    <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {m.groundedInUpload && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-500 font-semibold">
                          Material + AI
                        </span>
                      )}
                      {m.wordCount > 0 && <span>{m.wordCount} words</span>}
                    </div>
                  </div>
                  <AiMarkdownMessage content={m.content} />
                </div>
              ))}
            </div>
          )}

          {/* Interactive One-Question-at-a-Time Quiz Box */}
          {activeSession?.quizState?.activeQuestion && (
            <div
              className="p-3.5 rounded-2xl border space-y-2.5"
              style={{ borderColor: 'var(--accent)', background: 'rgba(var(--accent-rgb, 99, 102, 241), 0.06)' }}
            >
              <div className="flex items-center justify-between text-[11px] font-bold" style={{ color: 'var(--accent)' }}>
                <span>
                  Active Question · {activeSession.quizState.activeQuestion.topicTag} (
                  {activeSession.quizState.activeQuestion.difficulty})
                </span>
                <span>
                  Score: {activeSession.quizState.correctCount}/{activeSession.quizState.questionsAsked}
                </span>
              </div>
              <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                {activeSession.quizState.activeQuestion.question}
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quizAnswer}
                  onChange={(e) => setQuizAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !submitting) void handleSubmitQuizAnswer()
                  }}
                  placeholder="Type your answer (answer is revealed only after you submit)..."
                  className="flex-1 glass-input rounded-xl px-3 py-2 text-xs"
                />
                <GlassButton
                  size="sm"
                  variant="primary"
                  loading={submitting}
                  disabled={!quizAnswer.trim()}
                  onClick={() => void handleSubmitQuizAnswer()}
                >
                  Check Answer
                </GlassButton>
              </div>
            </div>
          )}

          {/* Follow-up / Start Prompt */}
          <div className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !submitting) {
                  void handleStartOrAsk(activeSession ? 'ask' : 'start')
                }
              }}
              placeholder={
                activeSession
                  ? 'Ask a follow-up question or request another example...'
                  : 'Optional instruction (or click Start Learning)...'
              }
              className="flex-1 glass-input rounded-xl px-3 py-2.5 text-xs"
            />
            {latestAssistantMsg?.truncated && (
              <GlassButton
                size="sm"
                variant="secondary"
                loading={submitting}
                onClick={() => void handleStartOrAsk('continue')}
              >
                Continue
              </GlassButton>
            )}
            <GlassButton
              size="sm"
              variant="primary"
              icon={<Send size={13} />}
              loading={submitting}
              onClick={() => void handleStartOrAsk(activeSession ? 'ask' : 'start')}
            >
              {activeSession ? 'Send' : 'Start Learning'}
            </GlassButton>
          </div>

          {/* User-Confirmed LifeFlow Integration Actions */}
          {latestAssistantMsg && (
            <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--border)' }}>
              <p className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Save or schedule in LifeFlow (requires your confirmation):
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { action: 'save_note', label: 'Save to Notes', icon: StickyNote },
                    { action: 'create_task', label: 'Create Study Task', icon: CheckCircle2 },
                    { action: 'create_habit', label: 'Add Study Habit', icon: Brain },
                    { action: 'schedule_revision', label: 'Schedule Revision', icon: Calendar },
                    { action: 'create_reminder', label: 'Set Reminder', icon: Bell },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.action}
                      type="button"
                      onClick={() =>
                        setPendingIntegration({
                          action: item.action,
                          title: `${activeSession?.topic || 'Study'}: ${activeMode.shortLabel}`,
                          content: latestAssistantMsg.content.slice(0, 4000),
                          dueDate: activeSession?.examDate || new Date().toISOString().slice(0, 10),
                        })
                      }
                      className="px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 hover:opacity-80"
                      style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                    >
                      <Icon size={12} style={{ color: 'var(--accent)' }} />
                      {item.label}
                    </button>
                  )
                })}
              </div>

              {pendingIntegration && (
                <div className="p-3 rounded-2xl border space-y-2" style={{ borderColor: 'var(--accent)' }}>
                  <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    Confirm {pendingIntegration.action.replace('_', ' ')}
                  </p>
                  <input
                    type="text"
                    value={pendingIntegration.title}
                    onChange={(e) =>
                      setPendingIntegration((prev) => (prev ? { ...prev, title: e.target.value } : null))
                    }
                    className="w-full glass-input rounded-xl px-3 py-1.5 text-xs"
                  />
                  {(pendingIntegration.action === 'create_task' ||
                    pendingIntegration.action === 'schedule_revision') && (
                    <input
                      type="date"
                      value={pendingIntegration.dueDate}
                      onChange={(e) =>
                        setPendingIntegration((prev) => (prev ? { ...prev, dueDate: e.target.value } : null))
                      }
                      className="glass-input rounded-xl px-3 py-1.5 text-xs"
                    />
                  )}
                  <div className="flex justify-end gap-2">
                    <GlassButton size="sm" variant="secondary" onClick={() => setPendingIntegration(null)}>
                      Cancel
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      variant="primary"
                      loading={integrating}
                      onClick={() => void confirmIntegration()}
                    >
                      Confirm &amp; Save
                    </GlassButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  )
}
