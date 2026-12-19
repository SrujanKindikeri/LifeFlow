'use client'

import { useState, useCallback, useEffect, useMemo } from 'react'
import { motion, type Variants } from 'framer-motion'
import Link from 'next/link'
import {
  CheckCircle2, Circle, Bell, Search, Flame, Wallet,
  StickyNote, ArrowRight, Plus, Sparkles, Clock,
  Settings2, AlertCircle, Pin, CalendarClock, CreditCard,
  ChevronDown, ChevronUp,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { useToast } from '@/components/ui/Toast'
import { cn, formatCurrency, formatRelativeTime } from '@/lib/utils'
import type { DashboardData, DashboardSectionPref } from '@/lib/dashboard'
import type { LifeFlowFeatureKey } from '@/lib/features/catalog'
import dynamic from 'next/dynamic'
import { FocusForToday } from '@/components/dashboard/FocusForToday'
import { TodayTimeline } from '@/components/dashboard/TodayTimeline'
import { WeeklyReview } from '@/components/dashboard/WeeklyReview'
import { GroupBillReminders } from '@/components/dashboard/GroupBillReminders'
import { LifeFlowScore } from '@/components/score/LifeFlowScore'

const LazyQuickAddModal = dynamic(
  () => import('@/components/dashboard/QuickAddModal').then((m) => m.QuickAddModal),
  { ssr: false },
)
const LazyGlobalSearch = dynamic(
  () => import('@/components/dashboard/GlobalSearch').then((m) => m.GlobalSearch),
  { ssr: false },
)
const LazyDashboardCustomize = dynamic(
  () => import('@/components/dashboard/DashboardCustomize').then((m) => m.DashboardCustomize),
  { ssr: false },
)

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.25, ease: [0.22, 1, 0.36, 1] } },
}

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

type QuickAddType =
  | 'task'
  | 'habit'
  | 'expense'
  | 'note'
  | 'splitbill'
  | 'money_given'
  | 'money_borrowed'
  | null

interface Props {
  data: DashboardData
}

function getDateLabel(timeZone?: string): string {
  try {
    return new Date().toLocaleDateString('en-US', {
      timeZone: timeZone || 'Asia/Kolkata',
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  } catch {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  }
}

function getTimeGreeting(timeZone?: string): string {
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'Asia/Kolkata',
      hour: 'numeric',
      hour12: false,
    }).format(new Date())
    const h = Number(hourStr) % 24
    return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
  } catch {
    const h = new Date().getHours()
    return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
  }
}

export function DashboardClient({ data }: Props) {
  const { error: toastError } = useToast()

  const currency = data.currency || 'INR'
  const timezone = data.timezone || 'Asia/Kolkata'
  const todayDate = data.todayDate || new Date().toISOString().split('T')[0]

  const enabledSet = useMemo(
    () => new Set<LifeFlowFeatureKey>(data.enabledFeatures ?? []),
    [data.enabledFeatures]
  )
  const hasFeature = useCallback(
    (key: LifeFlowFeatureKey) =>
      data.enabledFeatures === undefined ? true : enabledSet.has(key),
    [data.enabledFeatures, enabledSet]
  )

  const tasksEnabled = hasFeature('tasks')
  const habitsEnabled = hasFeature('habits')
  const expensesEnabled = hasFeature('expenses')
  const notesEnabled = hasFeature('notes')
  const calendarEnabled = hasFeature('calendar')
  const moneyRecordsEnabled = hasFeature('money_records')
  const notificationsEnabled = hasFeature('notifications')

  const [tasks, setTasks] = useState(data.today.tasks)
  const [habits, setHabits] = useState(data.today.habits)
  const [quickAdd, setQuickAdd] = useState<QuickAddType>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [insightsExpanded, setInsightsExpanded] = useState(false)
  const [scoreRefreshKey, setScoreRefreshKey] = useState(0)
  const [sectionPrefs, setSectionPrefs] = useState<DashboardSectionPref[]>(data.sectionPrefs)

  const sectionVisible = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const s of sectionPrefs) map[s.id] = s.visible
    return map
  }, [sectionPrefs])

  const completedTasks = tasks.filter((t) => t.completed).length
  const completedHabits = habits.filter((h) => h.completedToday).length
  const taskPct = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0
  const habitPct = habits.length > 0 ? Math.round((completedHabits / habits.length) * 100) : 0

  const toggleTask = useCallback(
    async (id: string, cur: boolean) => {
      setTasks((p) => p.map((t) => (t._id === id ? { ...t, completed: !cur } : t)))
      try {
        const r = await fetch(`/api/tasks/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ completed: !cur }),
        })
        if (!r.ok) {
          setTasks((p) => p.map((t) => (t._id === id ? { ...t, completed: cur } : t)))
          toastError('Failed to update task')
        } else {
          setScoreRefreshKey((k) => k + 1)
        }
      } catch {
        setTasks((p) => p.map((t) => (t._id === id ? { ...t, completed: cur } : t)))
        toastError('Failed to update task')
      }
    },
    [toastError]
  )

  const toggleHabit = useCallback(
    async (id: string) => {
      const cur = habits.find((h) => h._id === id)?.completedToday ?? false
      setHabits((p) => p.map((h) => (h._id === id ? { ...h, completedToday: !cur } : h)))
      try {
        const r = await fetch('/api/habits/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ habitId: id, completed: !cur }),
        })
        if (!r.ok) {
          setHabits((p) => p.map((h) => (h._id === id ? { ...h, completedToday: cur } : h)))
          toastError('Failed to update habit')
        } else {
          setScoreRefreshKey((k) => k + 1)
        }
      } catch {
        setHabits((p) => p.map((h) => (h._id === id ? { ...h, completedToday: cur } : h)))
        toastError('Failed to update habit')
      }
    },
    [habits, toastError]
  )

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(true)
        return
      }
      if (e.key === '/' && !searchOpen) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [searchOpen])

  const quickAddActions = useMemo(
    () =>
      [
        { type: 'note' as QuickAddType, icon: '📝', label: 'Note', enabled: notesEnabled },
        { type: 'task' as QuickAddType, icon: '✅', label: 'Task', enabled: tasksEnabled },
        { type: 'habit' as QuickAddType, icon: '🔥', label: 'Habit', enabled: habitsEnabled },
        { type: 'expense' as QuickAddType, icon: '💰', label: 'Expense', enabled: expensesEnabled },
        { type: 'splitbill' as QuickAddType, icon: '🍕', label: 'Split Bill', enabled: moneyRecordsEnabled },
        { type: 'money_given' as QuickAddType, icon: '💸', label: 'Money Given', enabled: moneyRecordsEnabled },
        { type: 'money_borrowed' as QuickAddType, icon: '🤝', label: 'Borrowed', enabled: moneyRecordsEnabled },
      ].filter((a) => a.enabled),
    [notesEnabled, tasksEnabled, habitsEnabled, expensesEnabled, moneyRecordsEnabled]
  )

  const attention = data.attention
  const hasAttention = Boolean(attention && attention.totalCount > 0)
  const groupBillSummary = data.groupBillSummary
  const showGroupBills =
    moneyRecordsEnabled &&
    sectionVisible['groupBills'] !== false &&
    Boolean(groupBillSummary && groupBillSummary.pendingBillsCount > 0)

  const showOverview = tasksEnabled || habitsEnabled || expensesEnabled
  const hasAnySpending =
    data.spending.today > 0 || data.spending.week > 0 || data.spending.month > 0

  const greetingName = data.user.name ? `, ${data.user.name.split(' ')[0]}` : ''

  const showLeftColumn =
    sectionVisible['focus'] !== false ||
    ((calendarEnabled || tasksEnabled) && sectionVisible['timeline'] !== false) ||
    (tasksEnabled && sectionVisible['tasks'] !== false) ||
    (habitsEnabled && sectionVisible['habits'] !== false)

  const showRightColumn =
    (expensesEnabled && sectionVisible['spending'] !== false) ||
    showGroupBills ||
    (notesEnabled && sectionVisible['notes'] !== false) ||
    sectionVisible['weeklyReview'] !== false ||
    data.insights.length > 0

  // Balance columns naturally: when the right column has Money/GroupBills/Notes,
  // place compact Weekly Review & Insights at the bottom-left so neither column
  // leaves a large empty vertical area.
  const rightCoreCardsCount =
    (expensesEnabled && sectionVisible['spending'] !== false ? 1 : 0) +
    (showGroupBills ? 1 : 0) +
    (notesEnabled && sectionVisible['notes'] !== false ? 1 : 0)
  const placeInsightsLeft = rightCoreCardsCount >= 2

  const hasReviewOrInsights =
    sectionVisible['weeklyReview'] !== false || data.insights.length > 0

  const reviewAndInsightsSection = hasReviewOrInsights ? (
    <>
      {sectionVisible['weeklyReview'] !== false && (
        <WeeklyReview data={data.weeklyReview} currency={currency} />
      )}

      {data.insights.length > 0 && (
        <GlassCard padding="md">
          <button
            type="button"
            onClick={() => setInsightsExpanded((v) => !v)}
            aria-expanded={insightsExpanded}
            className="w-full flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-violet-500/12 border border-violet-500/20 flex items-center justify-center">
                <Sparkles size={13} className="text-violet-500" />
              </div>
              <div className="text-left">
                <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Insights
                </h2>
                <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                  {data.insights.length} observation{data.insights.length === 1 ? '' : 's'}
                </p>
              </div>
            </div>
            <div style={{ color: 'var(--text-faint)' }}>
              {insightsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </div>
          </button>

          {insightsExpanded && (
            <div className="mt-3 space-y-2">
              {data.insights.slice(0, 4).map((insight, i) => (
                <div key={i} className="flex items-start gap-2.5 glass-subtle rounded-xl px-3 py-2">
                  <span className="text-sm shrink-0">{insight.icon}</span>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {insight.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}
    </>
  ) : null

  return (
    <>
      <div
        className="w-full min-w-0 max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 pb-24 lg:pb-16 space-y-4"
        style={{ overflowX: 'hidden' }}
      >
        {/* 1. COMPACT HEADER */}
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1
              className="text-[19px] sm:text-[22px] font-bold tracking-tight truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              Good {getTimeGreeting(timezone)}
              {greetingName} 👋
            </h1>
            <p className="text-xs sm:text-[13px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
              {getDateLabel(timezone)} · Here&apos;s your day at a glance.
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 glass-elevated px-3 py-2 rounded-xl text-xs sm:text-sm hover:shadow-[var(--glass-hover-shadow)] transition-all"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Open global search (Ctrl+K)"
            >
              <Search size={14} />
              <span className="hidden md:inline" style={{ color: 'var(--text-faint)' }}>
                Search…
              </span>
              <kbd
                className="hidden lg:inline text-[10px] px-1.5 py-0.5 rounded-md font-mono"
                style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--text-faint)' }}
              >
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="p-2 glass rounded-xl nav-hover transition-colors"
              aria-label="Customize dashboard"
            >
              <Settings2 size={15} style={{ color: 'var(--text-muted)' }} />
            </button>

            {notificationsEnabled && (
              <Link
                href="/app/notifications"
                className="relative p-2 glass rounded-xl nav-hover transition-colors"
                aria-label="Notifications"
              >
                <Bell size={15} style={{ color: 'var(--text-muted)' }} />
                {data.unreadNotifications > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-indigo-500 rounded-full" />
                )}
              </Link>
            )}

            <Link href="/app/profile" className="hidden sm:block p-0.5 glass rounded-xl nav-hover transition-colors" aria-label="Profile">
              <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center text-[13px] font-bold text-indigo-500">
                {data.user.name?.[0]?.toUpperCase() ?? 'U'}
              </div>
            </Link>
          </div>
        </header>

        {/* 2. DAILY OVERVIEW (three compact horizontal summary cards) */}
        {showOverview && (
          <section aria-label="Daily Overview" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {tasksEnabled && (
              <GlassCard padding="sm" level="regular">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
                    Tasks Today
                  </span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {completedTasks}/{tasks.length}
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                    style={{ width: `${taskPct}%` }}
                  />
                </div>
              </GlassCard>
            )}

            {habitsEnabled && (
              <GlassCard padding="sm" level="regular">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
                    Habits Today
                  </span>
                  <span className="font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                    {completedHabits}/{habits.length}
                  </span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-orange-500 transition-all duration-300"
                    style={{ width: `${habitPct}%` }}
                  />
                </div>
              </GlassCard>
            )}

            {expensesEnabled && (
              <GlassCard padding="sm" level="regular">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
                    Today&apos;s Spending
                  </span>
                  <Link href="/app/expenses" className="text-[11px] text-indigo-500 hover:underline">
                    Expenses
                  </Link>
                </div>
                <p className="text-base font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {formatCurrency(data.spending.today, currency)}
                </p>
              </GlassCard>
            )}
          </section>
        )}

        {/* 2b. LIFEFLOW SCORE (permanent section below Daily Overview) */}
        <section aria-label="LifeFlow Score">
          <LifeFlowScore refreshKey={scoreRefreshKey} />
        </section>

        {/* 3. NEEDS YOUR ATTENTION (hidden when empty) */}
        {hasAttention && attention && (
          <motion.section variants={fadeUp} initial="hidden" animate="show" aria-label="Needs Your Attention">
            <GlassCard padding="md" level="elevated">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-xl bg-amber-500/12 border border-amber-500/20 flex items-center justify-center">
                    <AlertCircle size={13} className="text-amber-500" />
                  </div>
                  <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Needs Your Attention
                  </h2>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 font-medium">
                    {attention.totalCount}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {attention.overdueTasks.length > 0 && (
                  <div className="glass-subtle rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-red-500 flex items-center gap-1">
                        <Clock size={11} /> Overdue Tasks ({attention.overdueTasks.length})
                      </span>
                      <Link href="/app/tasks" className="text-[11px] text-indigo-500 hover:underline">
                        View all
                      </Link>
                    </div>
                    {attention.overdueTasks.slice(0, 3).map((item) => (
                      <Link
                        key={item._id}
                        href={item.href}
                        className="flex items-center justify-between gap-2 text-xs py-0.5 hover:underline"
                      >
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {item.title}
                        </span>
                        <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                          {item.subtitle}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}

                {attention.overdueSubscriptions.length > 0 && (
                  <div className="glass-subtle rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400 flex items-center gap-1">
                        <CreditCard size={11} /> Subscriptions Due ({attention.overdueSubscriptions.length})
                      </span>
                      <Link href="/app/subscriptions" className="text-[11px] text-indigo-500 hover:underline">
                        View all
                      </Link>
                    </div>
                    {attention.overdueSubscriptions.slice(0, 3).map((item) => (
                      <Link
                        key={item._id}
                        href={item.href}
                        className="flex items-center justify-between gap-2 text-xs py-0.5 hover:underline"
                      >
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {item.title}
                        </span>
                        <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                          {item.subtitle}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}

                {attention.pendingReminders.length > 0 && (
                  <div className="glass-subtle rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-500 flex items-center gap-1">
                        <CalendarClock size={11} /> Pending Reminders ({attention.pendingReminders.length})
                      </span>
                      <Link href="/app/notes" className="text-[11px] text-indigo-500 hover:underline">
                        View all
                      </Link>
                    </div>
                    {attention.pendingReminders.slice(0, 3).map((item) => (
                      <Link
                        key={item._id}
                        href={item.href}
                        className="flex items-center justify-between gap-2 text-xs py-0.5 hover:underline"
                      >
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {item.title}
                        </span>
                        <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                          {item.subtitle}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}

                {attention.importantNotifications.length > 0 && (
                  <div className="glass-subtle rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-violet-500 flex items-center gap-1">
                        <Bell size={11} /> Notifications ({data.unreadNotifications})
                      </span>
                      <Link href="/app/notifications" className="text-[11px] text-indigo-500 hover:underline">
                        View all
                      </Link>
                    </div>
                    {attention.importantNotifications.slice(0, 3).map((item) => (
                      <Link
                        key={item._id}
                        href={item.href}
                        className="block text-xs truncate py-0.5 font-medium hover:underline"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {item.title}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </GlassCard>
          </motion.section>
        )}

        {/* 4. MAIN TWO-COLUMN CONTENT GRID (content-driven heights, align-items: start) */}
        <div
          className={cn(
            'grid grid-cols-1 gap-4 items-start min-w-0',
            showLeftColumn && showRightColumn && 'lg:grid-cols-2'
          )}
        >
          {/* LEFT COLUMN — DAILY ACTIVITY */}
          {showLeftColumn && (
            <div className="space-y-4 min-w-0">
              {/* 1. Focus for Today */}
              {sectionVisible['focus'] !== false && (
                <FocusForToday todayDate={todayDate} initialFocus={data.dailyFocus ?? null} />
              )}

              {/* 2. Today's Schedule */}
              {(calendarEnabled || tasksEnabled) && sectionVisible['timeline'] !== false && (
                <TodayTimeline
                  schedule={data.schedule}
                  items={data.timeline}
                  calendarEnabled={calendarEnabled}
                  tasksEnabled={tasksEnabled}
                  onAddTask={() => setQuickAdd('task')}
                  onTaskToggled={(id, done) => {
                    setTasks((prev) => prev.map((t) => (t._id === id ? { ...t, completed: done } : t)))
                    setScoreRefreshKey((k) => k + 1)
                  }}
                />
              )}

              {/* 3. Today's Tasks */}
              {tasksEnabled && sectionVisible['tasks'] !== false && (
                <GlassCard padding="md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 size={14} className="text-indigo-500" />
                      <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Today&apos;s Tasks
                      </h2>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setQuickAdd('task')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-500 hover:text-indigo-400 transition-colors"
                      >
                        <Plus size={11} /> Add Task
                      </button>
                      <Link
                        href="/app/tasks"
                        className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
                        style={{ color: 'var(--text-faint)' }}
                      >
                        View all <ArrowRight size={10} />
                      </Link>
                    </div>
                  </div>

                  {tasks.length === 0 ? (
                    <div className="py-3 flex items-center justify-between gap-3">
                      <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                        Nothing planned for today.
                      </p>
                      <button
                        type="button"
                        onClick={() => setQuickAdd('task')}
                        className="inline-flex items-center gap-1 rounded-xl bg-indigo-500/12 px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/20 transition-colors shrink-0"
                      >
                        <Plus size={12} /> Add Task
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {tasks.slice(0, 5).map((task) => (
                        <div
                          key={task._id}
                          className="flex items-center gap-3 py-1.5 px-2 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => void toggleTask(task._id, task.completed)}
                            className="shrink-0"
                            aria-label={task.completed ? 'Mark incomplete' : 'Mark complete'}
                          >
                            {task.completed ? (
                              <CheckCircle2 size={18} className="text-indigo-500" />
                            ) : (
                              <Circle size={18} style={{ color: 'var(--text-faint)' }} />
                            )}
                          </button>
                          <div className="flex-1 min-w-0">
                            <span
                              className={cn(
                                'text-[13.5px] block truncate',
                                task.completed && 'line-through opacity-60'
                              )}
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {task.title}
                            </span>
                            {task.dueTime && (
                              <span
                                className="text-[11px] flex items-center gap-1 mt-0.5"
                                style={{ color: 'var(--text-faint)' }}
                              >
                                <Clock size={10} />
                                {task.dueTime}
                              </span>
                            )}
                          </div>
                          {task.priority !== 'low' && (
                            <span
                              className={cn(
                                'text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0',
                                task.priority === 'high' && 'bg-red-500/10 text-red-500',
                                task.priority === 'medium' && 'bg-amber-500/10 text-amber-500'
                              )}
                            >
                              {task.priority}
                            </span>
                          )}
                        </div>
                      ))}
                      {tasks.length > 5 && (
                        <Link
                          href="/app/tasks"
                          className="block text-center text-[11px] pt-1 text-indigo-500 hover:underline"
                        >
                          +{tasks.length - 5} more tasks
                        </Link>
                      )}
                    </div>
                  )}
                </GlassCard>
              )}

              {/* 4. Today's Habits */}
              {habitsEnabled && sectionVisible['habits'] !== false && (
                <GlassCard padding="md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Flame size={14} className="text-orange-500" />
                      <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Today&apos;s Habits
                      </h2>
                      {habits.length > 0 && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-500 font-medium">
                          {habitPct}%
                        </span>
                      )}
                    </div>
                    <Link
                      href="/app/habits"
                      className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
                      style={{ color: 'var(--text-faint)' }}
                    >
                      View all <ArrowRight size={10} />
                    </Link>
                  </div>

                  {habits.length === 0 ? (
                    <div className="py-3 flex items-center justify-between gap-3">
                      <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                        No habits configured yet.
                      </p>
                      <button
                        type="button"
                        onClick={() => setQuickAdd('habit')}
                        className="inline-flex items-center gap-1 rounded-xl bg-orange-500/12 px-3 py-1.5 text-xs font-semibold text-orange-600 dark:text-orange-400 hover:bg-orange-500/20 transition-colors shrink-0"
                      >
                        <Plus size={12} /> Build a habit
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {habits.slice(0, 6).map((habit) => (
                        <div
                          key={habit._id}
                          className="flex items-center gap-3 py-1.5 px-2 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                        >
                          <span className="text-base w-6 text-center shrink-0">{habit.icon}</span>
                          <span
                            className={cn(
                              'text-[13.5px] flex-1 truncate',
                              habit.completedToday && 'opacity-70'
                            )}
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {habit.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => void toggleHabit(habit._id)}
                            aria-label={habit.completedToday ? 'Mark incomplete' : 'Mark complete'}
                            className={cn(
                              'w-7 h-7 rounded-full border-2 flex items-center justify-center shrink-0 transition-all',
                              habit.completedToday
                                ? 'bg-orange-500/15 border-orange-500 text-orange-500'
                                : 'border-black/15 dark:border-white/20'
                            )}
                          >
                            {habit.completedToday && <span className="text-[11px] font-bold">✓</span>}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </GlassCard>
              )}

              {/* 5. Weekly Review & Insights (desktop left-column balance when right column is fuller) */}
              {placeInsightsLeft && reviewAndInsightsSection && (
                <div className="hidden lg:block space-y-4">
                  {reviewAndInsightsSection}
                </div>
              )}
            </div>
          )}

          {/* RIGHT COLUMN — PERSONAL OVERVIEW */}
          {showRightColumn && (
            <div className="space-y-4 min-w-0">
              {/* 1. Money at a Glance */}
              {expensesEnabled && sectionVisible['spending'] !== false && (
                <GlassCard padding="md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Wallet size={14} className="text-emerald-500" />
                      <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Money at a Glance
                      </h2>
                    </div>
                    <Link
                      href="/app/expenses"
                      className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
                      style={{ color: 'var(--text-faint)' }}
                    >
                      View all <ArrowRight size={10} />
                    </Link>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Today', value: data.spending.today },
                      { label: 'Week', value: data.spending.week },
                      { label: 'Month', value: data.spending.month },
                    ].map(({ label, value }) => (
                      <div key={label} className="glass-subtle rounded-xl p-2.5 text-center">
                        <p className="text-[10.5px] mb-0.5" style={{ color: 'var(--text-muted)' }}>
                          {label}
                        </p>
                        <p className="text-[13px] sm:text-[14px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                          {formatCurrency(value, currency)}
                        </p>
                      </div>
                    ))}
                  </div>

                  {hasAnySpending ? (
                    <div className="mt-3.5 space-y-3">
                      <div>
                        <p className="text-[10px] mb-1.5 uppercase tracking-wider font-medium" style={{ color: 'var(--text-faint)' }}>
                          This week
                        </p>
                        <div className="flex items-end gap-1.5 h-11">
                          {data.spending.weeklyChart.map((val, i) => {
                            const max = Math.max(...data.spending.weeklyChart, 1)
                            const pct = (val / max) * 100
                            const isToday = i === (new Date().getDay() === 0 ? 6 : new Date().getDay() - 1)
                            return (
                              <div key={i} className="flex-1 flex flex-col items-center gap-1">
                                <div className="w-full rounded-t-sm flex items-end" style={{ height: 30 }}>
                                  <div
                                    className={cn(
                                      'w-full rounded-t-sm transition-all',
                                      isToday ? 'bg-indigo-500' : 'bg-black/[0.10] dark:bg-white/[0.14]'
                                    )}
                                    style={{ height: `${Math.max(pct, val > 0 ? 10 : 4)}%` }}
                                  />
                                </div>
                                <span
                                  className={cn('text-[9px]', isToday ? 'text-indigo-500 font-semibold' : '')}
                                  style={!isToday ? { color: 'var(--text-faint)' } : undefined}
                                >
                                  {DAY_LABELS[i]}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>

                      {data.spending.topCategory && (
                        <div className="flex items-center justify-between glass-subtle rounded-xl px-3 py-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base">{data.spending.topCategory.emoji}</span>
                            <div className="min-w-0">
                              <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                Top category
                              </p>
                              <p className="text-xs font-semibold capitalize truncate" style={{ color: 'var(--text-primary)' }}>
                                {data.spending.topCategory.name}
                              </p>
                            </div>
                          </div>
                          <span className="text-xs font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                            {formatCurrency(data.spending.topCategory.amount, currency)}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        No spending recorded yet.
                      </p>
                      <button
                        type="button"
                        onClick={() => setQuickAdd('expense')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline shrink-0"
                      >
                        <Plus size={11} /> Add Expense
                      </button>
                    </div>
                  )}
                </GlassCard>
              )}

              {/* 2. Group Bill Summary */}
              {showGroupBills && groupBillSummary && (
                <GroupBillReminders summary={groupBillSummary} />
              )}

              {/* 3. Recent Notes */}
              {notesEnabled && sectionVisible['notes'] !== false && (
                <GlassCard padding="md">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <StickyNote size={14} className="text-amber-500" />
                      <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Recent Notes
                      </h2>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setQuickAdd('note')}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-500 hover:text-indigo-400"
                      >
                        <Plus size={11} /> New Note
                      </button>
                      <Link
                        href="/app/notes"
                        className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
                        style={{ color: 'var(--text-faint)' }}
                      >
                        View all <ArrowRight size={10} />
                      </Link>
                    </div>
                  </div>

                  {data.recentNotes.length === 0 ? (
                    <div className="py-3 flex items-center justify-between gap-3">
                      <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                        Save something important.
                      </p>
                      <button
                        type="button"
                        onClick={() => setQuickAdd('note')}
                        className="inline-flex items-center gap-1 rounded-xl bg-amber-500/12 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition-colors shrink-0"
                      >
                        <Plus size={12} /> New Note
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {data.recentNotes.slice(0, 3).map((note) => (
                        <Link key={note._id} href={`/app/notes?noteId=${note._id}`} className="block">
                          <div className="glass-subtle rounded-xl p-2.5 hover:shadow-[var(--glass-hover-shadow)] transition-all">
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                              <p className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                                {note.title || 'Untitled note'}
                              </p>
                              {note.pinned && <Pin size={12} className="text-amber-500 shrink-0" />}
                            </div>
                            <p className="text-[11.5px] line-clamp-1" style={{ color: 'var(--text-muted)' }}>
                              {note.content || 'Tap to open note'}
                            </p>
                            <p className="text-[10px] mt-1" style={{ color: 'var(--text-faint)' }}>
                              {formatRelativeTime(note.updatedAt)}
                            </p>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </GlassCard>
              )}

              {/* 4. Weekly Review & Insights (mobile/tablet, or desktop right column when lighter) */}
              {reviewAndInsightsSection && (
                <div className={cn('space-y-4', placeInsightsLeft && 'lg:hidden')}>
                  {reviewAndInsightsSection}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 5. QUICK ADD BAR (inline across desktop, tablet & mobile; never overlaps Floating LifeFlow AI) */}
        {quickAddActions.length > 0 && (
          <section aria-label="Quick Add" className="pt-1">
            <div className="glass rounded-2xl px-4 sm:px-5 py-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] uppercase tracking-wider font-semibold mr-1" style={{ color: 'var(--text-faint)' }}>
                  Quick Add
                </span>
                {quickAddActions.map(({ type, icon, label }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setQuickAdd(type)}
                    className="flex items-center gap-1.5 px-3 py-1.5 glass-subtle rounded-xl text-[12px] sm:text-[12.5px] font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <span>{icon}</span>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>

      {/* EXISTING MODALS & SEARCH — loaded on demand when opened */}
      {quickAdd !== null && (
        <LazyQuickAddModal
          type={quickAdd}
          onClose={() => setQuickAdd(null)}
          onTaskAdded={(task) => {
            setTasks((p) => [...p, task])
            setScoreRefreshKey((k) => k + 1)
          }}
        />
      )}

      {searchOpen && (
        <LazyGlobalSearch
          isOpen={searchOpen}
          onClose={() => setSearchOpen(false)}
          onQuickAdd={(type) => setQuickAdd(type)}
        />
      )}

      {customizeOpen && (
        <LazyDashboardCustomize
          isOpen={customizeOpen}
          onClose={() => setCustomizeOpen(false)}
          initialSections={sectionPrefs}
          onSaved={(updated) => setSectionPrefs(updated)}
        />
      )}
    </>
  )
}

export default DashboardClient
