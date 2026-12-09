'use client'

import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, ChevronUp, Info, Lightbulb } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'

interface ScoreData {
  score: number
  maxScore: number
  enabledCategories?: Array<'tasks' | 'habits' | 'finance' | 'deadlines'>
  breakdown: {
    tasks:     { points: number; maxPoints: number; total: number; completed: number; overdue: number; rate: number; enabled?: boolean }
    habits:    { points: number; maxPoints: number; total: number; consistency: number; enabled?: boolean }
    finance:   { points: number; maxPoints: number; budgetsOnTrack: number | null; totalBudgets: number; overduePayments: number; enabled?: boolean }
    deadlines: { points: number; maxPoints: number; activeGoals: number; missedGoals: number; overdueProjects: number; enabled?: boolean }
  }
  suggestions?: string[]
  note: string
}

function BreakdownRow({ label, points, max }: { label: string; points: number; max: number }) {
  const pct = max > 0 ? Math.round((points / max) * 100) : 0
  const color = pct >= 80 ? '#16a34a' : pct >= 60 ? '#f59e0b' : '#ef4444'
  return (
    <div className="min-w-0">
      <div className="flex justify-between items-center mb-1 gap-2 min-w-0">
        <span className="text-xs font-medium truncate min-w-0" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span className="text-xs font-bold flex-shrink-0 tabular-nums" style={{ color }}>
          {points}/{max}
        </span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
    </div>
  )
}

export function LifeFlowScore({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<ScoreData | null>(null)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const [showInfo, setShowInfo] = useState(false)

  const loadScore = useCallback(() => {
    fetch('/api/score', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json && typeof json.score === 'number') setData(json)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    loadScore()
  }, [loadScore, refreshKey])

  if (loading) {
    return (
      <GlassCard padding="sm" className="h-20 animate-pulse">
        <div />
      </GlassCard>
    )
  }

  if (!data) return null

  const enabledCount = data.enabledCategories?.length ?? 4
  if (enabledCount === 0) return null

  const pct = Math.max(0, Math.min(100, Math.round((data.score / data.maxScore) * 100)))
  const barColor = data.score >= 80 ? '#16a34a' : data.score >= 60 ? '#f59e0b' : '#ef4444'
  const statusLabel =
    data.score >= 80
      ? 'Excellent — keep it up'
      : data.score >= 60
      ? 'Good — steady progress'
      : 'Room to improve'

  const compactPills = [
    data.breakdown.tasks.enabled !== false && {
      label: 'Tasks',
      points: data.breakdown.tasks.points,
      max: data.breakdown.tasks.maxPoints,
    },
    data.breakdown.habits.enabled !== false && {
      label: 'Habits',
      points: data.breakdown.habits.points,
      max: data.breakdown.habits.maxPoints,
    },
    data.breakdown.finance.enabled !== false && {
      label: 'Finance',
      points: data.breakdown.finance.points,
      max: data.breakdown.finance.maxPoints,
    },
    data.breakdown.deadlines.enabled !== false && {
      label: 'Deadlines',
      points: data.breakdown.deadlines.points,
      max: data.breakdown.deadlines.maxPoints,
    },
  ].filter(Boolean) as Array<{ label: string; points: number; max: number }>

  const suggestions = data.suggestions ?? []

  return (
    <GlassCard padding="md" level="regular">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Left: Score + Status + Progress bar */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                LifeFlow Score
              </h2>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                style={{ background: `${barColor}18`, color: barColor }}
              >
                {statusLabel}
              </span>
              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                className="p-0.5 rounded-md hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors shrink-0"
                style={{ color: 'var(--text-faint)' }}
                aria-label={showInfo ? 'Hide score info' : 'Show score info'}
              >
                <Info size={12} />
              </button>
            </div>

            <div className="flex items-baseline gap-0.5 shrink-0">
              <span className="text-xl font-bold tabular-nums" style={{ color: barColor }}>
                {data.score}
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--text-faint)' }}>
                /{data.maxScore}
              </span>
            </div>
          </div>

          <div className="h-2 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${pct}%`, background: barColor }}
            />
          </div>
        </div>

        {/* Right: Compact category pills + expand toggle */}
        <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
          {compactPills.map((pill) => (
            <div
              key={pill.label}
              className="glass-subtle rounded-xl px-2.5 py-1.5 text-[11px] flex items-center gap-1.5"
            >
              <span style={{ color: 'var(--text-muted)' }}>{pill.label}</span>
              <span className="font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {pill.points}/{pill.max}
              </span>
            </div>
          ))}

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 transition-colors"
          >
            How is this calculated?
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {/* Actionable suggestions (compact inline strip) */}
      {suggestions.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-black/[0.05] dark:border-white/[0.07] flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
            <Lightbulb size={12} /> To improve:
          </span>
          {suggestions.map((s, idx) => (
            <span key={idx} className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              • {s}
            </span>
          ))}
        </div>
      )}

      <AnimatePresence>
        {showInfo && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <p
              className="text-[11.5px] mt-3 leading-relaxed p-3 rounded-xl"
              style={{ background: 'rgba(0,0,0,0.03)', color: 'var(--text-muted)' }}
            >
              {data.note}
            </p>
          </motion.div>
        )}

        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="mt-3 pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3">
              <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                {data.note} Enabled categories are weighted proportionally to 100.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {data.breakdown.tasks.enabled !== false && (
                  <BreakdownRow
                    label={`Tasks (${data.breakdown.tasks.rate}% done, ${data.breakdown.tasks.overdue} overdue)`}
                    points={data.breakdown.tasks.points}
                    max={data.breakdown.tasks.maxPoints}
                  />
                )}
                {data.breakdown.habits.enabled !== false && (
                  <BreakdownRow
                    label={`Habits (7-day consistency: ${data.breakdown.habits.consistency}%)`}
                    points={data.breakdown.habits.points}
                    max={data.breakdown.habits.maxPoints}
                  />
                )}
                {data.breakdown.finance.enabled !== false && (
                  <BreakdownRow
                    label={`Finance (${data.breakdown.finance.overduePayments} overdue payments)`}
                    points={data.breakdown.finance.points}
                    max={data.breakdown.finance.maxPoints}
                  />
                )}
                {data.breakdown.deadlines.enabled !== false && (
                  <BreakdownRow
                    label={`Deadlines (${data.breakdown.deadlines.missedGoals} missed goals, ${data.breakdown.deadlines.overdueProjects} late projects)`}
                    points={data.breakdown.deadlines.points}
                    max={data.breakdown.deadlines.maxPoints}
                  />
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </GlassCard>
  )
}
