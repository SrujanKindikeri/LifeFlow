'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Sparkles, Send, ShieldCheck, Wallet, BarChart2,
  Activity, StickyNote, FolderLock, TrendingUp, AlertTriangle, RefreshCw,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { AssistantPeriod, PersonalAiContext } from '@/lib/ai/context'
import type { AiProviderStatus } from '@/lib/ai/provider'

interface QaResponse {
  question: string
  answer: string | null
  providerConfigured: boolean
  providerError?: string
  configurationMessage: string
  mode: 'ai_provider' | 'unconfigured' | 'provider_error'
  context: PersonalAiContext
}

const SAMPLE_PROMPTS = [
  'Summarize my spending this month.',
  'How is my budget utilization right now?',
  'Summarize my recent tasks, habits, and activities.',
  'What are my key notes and accessible vault documents?',
]

export function AssistantClient() {
  const { error: toastError } = useToast()

  const [period, setPeriod] = useState<AssistantPeriod>('monthly')
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [loading, setLoading] = useState(true)

  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [lastAnswer, setLastAnswer] = useState<QaResponse | null>(null)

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
      if (!promptText) setQuestion('')
    } catch {
      toastError('Failed to query AI Assistant.')
    } finally {
      setAsking(false)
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
            Personal read-only data intelligence strictly scoped to your account records.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(['daily', 'weekly', 'monthly'] as AssistantPeriod[]).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition-all ${
                period === p ? 'nav-active-pill text-blue-600' : 'glass-subtle'
              }`}
            >
              {p}
            </button>
          ))}
          <GlassButton variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={() => void loadContext(period)}>
            Refresh
          </GlassButton>
        </div>
      </div>

      {/* Provider Configuration / Privacy Status */}
      {providerStatus && (
        <GlassCard className="p-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {providerStatus.configured ? (
                <ShieldCheck size={18} className="text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={18} className="text-amber-500 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {providerStatus.configured
                    ? providerStatus.configurationMessage
                    : 'AI Natural-Language Provider Not Configured'}
                </p>
                {!providerStatus.configured && (
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {providerStatus.configurationMessage}
                  </p>
                )}
              </div>
            </div>
            {context && (
              <span className="text-[11px] px-2.5 py-1 rounded-full glass-subtle shrink-0" style={{ color: 'var(--text-secondary)' }}>
                Period: {context.periodLabel} • Read-Only
              </span>
            )}
          </div>
        </GlassCard>
      )}

      {/* Ask Personal Data Question */}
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
              <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {lastAnswer.answer}
              </p>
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
          </div>
        )}
      </GlassCard>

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
