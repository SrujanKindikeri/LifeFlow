'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Sparkles, Send, Wallet, BarChart2,
  Activity, StickyNote, FolderLock, TrendingUp, AlertTriangle, RefreshCw,
  BookOpen, Paperclip, X, GraduationCap,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import { LearningAssistantSection } from './LearningAssistantSection'
import type { AssistantPeriod, PersonalAiContext } from '@/lib/ai/context'
import type { AiProviderStatus } from '@/lib/ai/provider'

interface VaultPermissionReq {
  documents: Array<{ id: string; title: string; extension: string }>
  operation: string
  purpose: string
  scope: 'request' | 'conversation'
}

interface QaResponse {
  question: string
  answer: string | null
  providerConfigured: boolean
  providerError?: string
  configurationMessage: string
  mode: 'ai_provider' | 'unconfigured' | 'provider_error'
  context: PersonalAiContext
  vaultPermissionRequest?: VaultPermissionReq | null
}

const SAMPLE_PROMPTS = [
  'Summarize my spending this month.',
  'How is my budget utilization right now?',
  'Summarize my recent tasks, habits, and activities.',
  'What are my key notes and accessible vault documents?',
]

export function AssistantClient() {
  const { error: toastError } = useToast()

  const period: AssistantPeriod = 'monthly'
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [loading, setLoading] = useState(true)

  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [lastAnswer, setLastAnswer] = useState<QaResponse | null>(null)
  const [vaultPermissionRequest, setVaultPermissionRequest] = useState<VaultPermissionReq | null>(null)
  const [lastVaultQuestion, setLastVaultQuestion] = useState('')

  // ── Study Guide Mode State ─────────────────────────────────────────────────
  const [assistantMode, setAssistantMode] = useState<'personal' | 'learning' | 'study_guide'>('personal')
  const [studyFile, setStudyFile] = useState<File | null>(null)
  const [studyText, setStudyText] = useState('')
  const [studySourceLabel, setStudySourceLabel] = useState('')
  const [studyCachedSourceText, setStudyCachedSourceText] = useState('')
  const [studyExamDate, setStudyExamDate] = useState('')
  const [studyQuestion, setStudyQuestion] = useState('')
  const [studyAsking, setStudyAsking] = useState(false)
  const [studyMessages, setStudyMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([])

  const loadContext = useCallback(async (selectedPeriod: AssistantPeriod) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/ai-assistant?period=${selectedPeriod}`, { cache: 'no-store' })
      if (!res.ok) {
        toastError('Unable to load personal summary.')
        return
      }
      const data = (await res.json()) as {
        context: PersonalAiContext
        providerStatus: AiProviderStatus
      }
      setContext(data.context)
      setProviderStatus(data.providerStatus)
    } catch {
      toastError('Failed to connect to AI Assistant service.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadContext(period)
  }, [period, loadContext])

  const handleAsk = async (promptText?: string) => {
    const q = (promptText ?? question).trim()
    if (!q) return
    setAsking(true)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, period }),
      })
      const data = (await res.json()) as QaResponse & { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Assistant request blocked.')
        return
      }
      setLastAnswer(data)
      setContext(data.context)
      if (data.vaultPermissionRequest) {
        setVaultPermissionRequest(data.vaultPermissionRequest)
        setLastVaultQuestion(q)
      } else {
        setVaultPermissionRequest(null)
      }
      if (!promptText) setQuestion('')
    } catch {
      toastError('Failed to query AI Assistant.')
    } finally {
      setAsking(false)
    }
  }

  const handleVaultDecision = async (decision: 'allow' | 'deny', scopeOverride?: 'request' | 'conversation') => {
    if (!vaultPermissionRequest || asking) return
    setAsking(true)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          vaultPermissionDecision: {
            decision,
            documentIds: vaultPermissionRequest.documents.map((d) => d.id),
            operation: vaultPermissionRequest.operation,
            purpose: vaultPermissionRequest.purpose,
            scope: scopeOverride ?? vaultPermissionRequest.scope,
            originalQuestion: decision === 'allow' ? lastVaultQuestion : undefined,
          },
        }),
      })
      const data = (await res.json()) as QaResponse & { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Vault permission action failed.')
        return
      }
      setLastAnswer({ ...data, question: lastVaultQuestion })
      if (data.context) setContext(data.context)
      setVaultPermissionRequest(data.vaultPermissionRequest ?? null)
    } catch {
      toastError('Failed to process Vault permission.')
    } finally {
      setAsking(false)
    }
  }

  const handleStudyAsk = async (promptText?: string) => {
    const q = (promptText ?? studyQuestion).trim()
    if (!q) return
    if (!studyFile && !studyCachedSourceText.trim() && !studyText.trim()) {
      toastError('Attach a PDF/TXT file or paste study text first.')
      return
    }
    setStudyAsking(true)
    try {
      let res: Response
      if (studyFile && !studyCachedSourceText) {
        const fd = new FormData()
        fd.append('file', studyFile)
        fd.append('question', q)
        if (studyExamDate) fd.append('examDate', studyExamDate)
        fd.append('history', JSON.stringify(studyMessages.slice(-8)))
        res = await fetch('/api/ai-assistant/study-guide', { method: 'POST', body: fd })
      } else {
        res = await fetch('/api/ai-assistant/study-guide', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: q,
            sourceText: studyCachedSourceText || studyText,
            sourceLabel: studySourceLabel || studyFile?.name || 'Pasted Study Notes',
            examDate: studyExamDate || undefined,
            history: studyMessages.slice(-8),
          }),
        })
      }
      const data = await res.json()
      if (!res.ok) {
        toastError(data.error ?? 'Failed to process study guide request.')
        return
      }
      if (data.sourceText) setStudyCachedSourceText(data.sourceText)
      if (data.sourceLabel) setStudySourceLabel(data.sourceLabel)
      setStudyMessages((prev) => [
        ...prev,
        { role: 'user', content: q },
        { role: 'assistant', content: data.answer },
      ])
      if (!promptText) setStudyQuestion('')
    } catch {
      toastError('Unable to reach LifeFlow AI Study Guide.')
    } finally {
      setStudyAsking(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles size={22} className="text-blue-500" />
            <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              LifeFlow AI Assistant
            </h1>
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            Centralized personal AI assistant across your LifeFlow workspace.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl p-0.5 border" style={{ borderColor: 'var(--border)' }}>
            <button
              type="button"
              onClick={() => setAssistantMode('personal')}
              className="px-3 py-1 rounded-lg text-xs font-semibold transition-colors"
              style={{
                background: assistantMode === 'personal' ? 'var(--accent)' : 'transparent',
                color: assistantMode === 'personal' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              Personal AI
            </button>
            <button
              type="button"
              onClick={() => setAssistantMode('learning')}
              className="px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors"
              style={{
                background: assistantMode === 'learning' ? 'var(--accent)' : 'transparent',
                color: assistantMode === 'learning' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              <GraduationCap size={12} /> Learning
            </button>
            <button
              type="button"
              onClick={() => setAssistantMode('study_guide')}
              className="px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors"
              style={{
                background: assistantMode === 'study_guide' ? 'var(--accent)' : 'transparent',
                color: assistantMode === 'study_guide' ? '#fff' : 'var(--text-secondary)',
              }}
            >
              <BookOpen size={12} /> Study Guide
            </button>
          </div>
          <GlassButton variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={() => void loadContext(period)}>
            Refresh
          </GlassButton>
        </div>
      </div>

      {/* Provider Configuration Warning (only when unconfigured) */}
      {providerStatus && !providerStatus.configured && (
        <GlassCard className="p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                AI Natural-Language Provider Not Configured
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {providerStatus.configurationMessage}
              </p>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Learning Assistant Mode */}
      {assistantMode === 'learning' && <LearningAssistantSection />}

      {/* Study Guide Mode */}
      {assistantMode === 'study_guide' && (
        <GlassCard className="p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <BookOpen size={15} className="text-blue-500" /> AI Study Guide
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Attach a PDF/TXT or paste notes to get grounded summaries, definitions, quizzes, flashcards &amp; study plans.
              </p>
            </div>
            {(studyFile || studyCachedSourceText) && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-500/10 text-blue-600 dark:text-blue-400">
                <Paperclip size={12} />
                <span>{studySourceLabel || studyFile?.name || 'Study Source Attached'}</span>
                <button
                  type="button"
                  onClick={() => {
                    setStudyFile(null)
                    setStudyText('')
                    setStudyCachedSourceText('')
                    setStudySourceLabel('')
                    setStudyMessages([])
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            )}
          </div>

          {!studyCachedSourceText && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Attach PDF / TXT / MD (max 10 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.txt,.md"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null
                    setStudyFile(f)
                    if (f) {
                      setStudySourceLabel(f.name)
                      setStudyCachedSourceText('')
                    }
                  }}
                  className="block w-full text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Optional Target Exam Date
                </label>
                <input
                  type="date"
                  value={studyExamDate}
                  onChange={(e) => setStudyExamDate(e.target.value)}
                  className="glass-input w-full px-3 py-1.5 rounded-xl text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <textarea
                  rows={4}
                  value={studyText}
                  onChange={(e) => setStudyText(e.target.value)}
                  placeholder="Or paste lecture notes, syllabus topics, or chapter text here…"
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                />
              </div>
            </div>
          )}

          <div className="flex gap-2">
            <input
              value={studyQuestion}
              onChange={(e) => setStudyQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleStudyAsk() }}
              placeholder="Ask Study Guide (e.g. Summarize key points, create a quiz, explain concept)…"
              className="glass-input flex-1 px-3.5 py-2.5 rounded-xl text-sm"
            />
            <GlassButton
              variant="primary"
              icon={<Send size={14} />}
              loading={studyAsking}
              onClick={() => void handleStudyAsk()}
            >
              Ask
            </GlassButton>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              'Summarize this material with key takeaways',
              'Explain the hardest concepts step by step',
              'Extract key definitions and terminology',
              'Create a revision checklist & 5 practice quiz questions',
              'Generate flashcards (Question / Answer)',
              'Build a realistic study plan from this material',
            ].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setStudyQuestion(p)
                  void handleStudyAsk(p)
                }}
                className="px-3 py-1 rounded-lg text-xs glass-subtle hover:opacity-80"
                style={{ color: 'var(--text-secondary)' }}
              >
                {p}
              </button>
            ))}
          </div>

          {studyMessages.length > 0 && (
            <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
              {studyMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-xl p-3 text-sm ${
                    m.role === 'user' ? 'bg-blue-500/10 ml-6' : 'glass-subtle'
                  }`}
                >
                  <p className="text-[10.5px] font-semibold uppercase mb-1" style={{ color: 'var(--text-muted)' }}>
                    {m.role === 'user' ? 'You' : 'LifeFlow AI Study Guide'}
                  </p>
                  {m.role === 'assistant' ? (
                    <AiMarkdownMessage content={m.content} />
                  ) : (
                    <p style={{ color: 'var(--text-primary)' }}>{m.content}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Ask Personal Data Question */}
      {assistantMode === 'personal' && (
      <GlassCard className="p-5 space-y-4">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Ask About Your Own Data
        </h2>
        <div className="flex gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleAsk() }}
            placeholder="e.g. Summarize my spending this month..."
            className="glass-input flex-1 px-3.5 py-2.5 rounded-xl text-sm"
          />
          <GlassButton
            variant="primary"
            icon={<Send size={14} />}
            loading={asking}
            onClick={() => void handleAsk()}
          >
            Ask
          </GlassButton>
        </div>

        <div className="flex flex-wrap gap-2">
          {SAMPLE_PROMPTS.map((sample) => (
            <button
              key={sample}
              onClick={() => {
                setQuestion(sample)
                void handleAsk(sample)
              }}
              className="px-3 py-1 rounded-lg text-xs glass-subtle hover:opacity-80 transition-opacity"
              style={{ color: 'var(--text-secondary)' }}
            >
              {sample}
            </button>
          ))}
        </div>

        {lastAnswer && (
          <div className="p-4 rounded-xl glass-subtle space-y-2 border border-blue-500/15">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Query: {lastAnswer.question}
            </div>
            {lastAnswer.mode === 'ai_provider' && lastAnswer.answer ? (
              <AiMarkdownMessage content={lastAnswer.answer} />
            ) : lastAnswer.mode === 'provider_error' ? (
              <p className="text-xs text-rose-500">
                AI provider error: {lastAnswer.providerError}. See the verified computed summaries below.
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-medium text-amber-600">
                  {lastAnswer.configurationMessage}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Verified account calculation ({lastAnswer.context.periodLabel}): Income{' '}
                  <strong>{lastAnswer.context.spending.incomeTotal} {lastAnswer.context.currency}</strong>, Expenses{' '}
                  <strong>{lastAnswer.context.spending.expenseTotal} {lastAnswer.context.currency}</strong>, Budgets at{' '}
                  <strong>{lastAnswer.context.budgets.overallUtilizationPct}%</strong>,{' '}
                  {lastAnswer.context.notes.activeCount} notes, {lastAnswer.context.documents.accessibleCount} accessible vault documents.
                </p>
              </div>
            )}
            {vaultPermissionRequest && (
              <div className="mt-3 p-3 rounded-xl border border-indigo-500/35 bg-indigo-500/[0.08] space-y-2 text-xs">
                <div className="font-semibold text-indigo-700 dark:text-indigo-300">
                  Document Vault Permission Required ({vaultPermissionRequest.operation})
                </div>
                <p style={{ color: 'var(--text-secondary)' }}>{vaultPermissionRequest.purpose}</p>
                <ul className="list-disc pl-4 text-[11px]">
                  {vaultPermissionRequest.documents.map((doc) => (
                    <li key={doc.id}>
                      {doc.title}.{doc.extension}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2 pt-1">
                  <GlassButton size="sm" variant="primary" onClick={() => void handleVaultDecision('allow', 'request')}>
                    Allow
                  </GlassButton>
                  <GlassButton size="sm" variant="secondary" onClick={() => void handleVaultDecision('allow', 'conversation')}>
                    Allow for Conversation
                  </GlassButton>
                  <GlassButton size="sm" variant="danger" onClick={() => void handleVaultDecision('deny')}>
                    Deny
                  </GlassButton>
                </div>
              </div>
            )}
          </div>
        )}
      </GlassCard>
      )}

      {/* Personal Data Intelligence Cards */}
      {loading || !context ? (
        <GlassCard className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          Analyzing your authorized LifeFlow records...
        </GlassCard>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Spending */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-500">
                <Wallet size={15} /> Spending Summary
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {context.spending.expenseTotal.toFixed(2)} {context.currency}
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Income: {context.spending.incomeTotal.toFixed(2)} {context.currency} • Net:{' '}
                {context.spending.netSavings.toFixed(2)} {context.currency}
              </p>
              <div className="space-y-1 pt-1 text-xs">
                {context.spending.topCategories.length === 0 ? (
                  <span style={{ color: 'var(--text-muted)' }}>No expenses in this period.</span>
                ) : (
                  context.spending.topCategories.slice(0, 4).map((c) => (
                    <div key={c.category} className="flex justify-between">
                      <span className="capitalize">{c.category}</span>
                      <span>{c.amount.toFixed(2)} ({c.sharePct}%)</span>
                    </div>
                  ))
                )}
              </div>
            </GlassCard>

            {/* Budgets */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500">
                <BarChart2 size={15} /> Budget Utilization ({context.budgets.month})
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {context.budgets.overallUtilizationPct}% used
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {context.budgets.totalSpent.toFixed(2)} / {context.budgets.totalBudgeted.toFixed(2)} {context.currency}
              </p>
              <div className="space-y-1 pt-1 text-xs">
                {context.budgets.items.length === 0 ? (
                  <span style={{ color: 'var(--text-muted)' }}>No active budgets set this month.</span>
                ) : (
                  context.budgets.items.slice(0, 4).map((b) => (
                    <div key={b.category} className="flex justify-between">
                      <span className="capitalize">{b.category}</span>
                      <span className={b.overBudget ? 'text-rose-500 font-semibold' : ''}>
                        {b.utilizationPct}%
                      </span>
                    </div>
                  ))
                )}
              </div>
            </GlassCard>

            {/* Activity & Tasks */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-violet-500">
                <Activity size={15} /> Activity, Tasks & Habits
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {context.activities.totalInPeriod} activities
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Tasks: {context.tasksAndHabits.pendingTasks} open ({context.tasksAndHabits.overdueTasks} overdue),{' '}
                {context.tasksAndHabits.completedInPeriod} completed
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Habits: {context.tasksAndHabits.habitCheckinsInPeriod} check-ins across{' '}
                {context.tasksAndHabits.activeHabits} habits
              </p>
            </GlassCard>

            {/* Notes Summary */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-500">
                <StickyNote size={15} /> Notes Summary
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {context.notes.activeCount} notes ({context.notes.pinnedCount} pinned)
              </div>
              {context.notes.topTags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {context.notes.topTags.map((t) => (
                    <span key={t} className="px-2 py-0.5 rounded text-[10px] glass-subtle">#{t}</span>
                  ))}
                </div>
              )}
              <div className="space-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {context.notes.recentNotes.slice(0, 3).map((n, i) => (
                  <p key={`${n.title}-${i}`} className="truncate">• {n.title}</p>
                ))}
              </div>
            </GlassCard>

            {/* Authorized Vault Documents */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-500">
                <FolderLock size={15} /> Document Vault Summary
              </div>
              <div className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {context.documents.accessibleCount} accessible / {context.documents.totalCount} total
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {context.documents.lockedExcludedCount > 0
                  ? `${context.documents.lockedExcludedCount} PIN-locked document(s) excluded for privacy.`
                  : 'All vault documents unlocked for summary.'}
              </p>
              <div className="space-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {context.documents.items.slice(0, 3).map((d, i) => (
                  <p key={`${d.title}-${i}`} className="truncate">• {d.title} (.{d.extension})</p>
                ))}
              </div>
            </GlassCard>

            {/* Trends & Observations */}
            <GlassCard className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-pink-500">
                <TrendingUp size={15} /> Personal Trends & Observations
              </div>
              <ul className="space-y-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                {context.trends.length === 0 ? (
                  <li style={{ color: 'var(--text-muted)' }}>Add more transactions or tasks to reveal trends.</li>
                ) : (
                  context.trends.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))
                )}
              </ul>
            </GlassCard>
          </div>

          {/* Data Transparency Footer */}
          <GlassCard className="p-4">
            <div className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
              Data Period & Sources Used ({context.startDate} to {context.endDate})
            </div>
            <div className="flex flex-wrap gap-2 mb-2">
              {context.dataTransparency.sourcesUsed.map((s) => (
                <span key={s.source} className="px-2.5 py-1 rounded-lg text-[11px] glass-subtle">
                  {s.source}: {s.recordCount}
                </span>
              ))}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {context.dataTransparency.note}
            </p>
          </GlassCard>
        </>
      )}
    </div>
  )
}
