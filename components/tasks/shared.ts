'use client'

import type { Task } from '@/types'

/* ── Sections ────────────────────────────────────────────────────────────── */

export type SectionKey = 'today' | 'upcoming' | 'all' | 'overdue' | 'completed' | 'someday'

export const SECTION_DEFS: { key: SectionKey; label: string; emptyTitle: string; emptyDesc: string }[] = [
  { key: 'today',     label: 'Today',     emptyTitle: 'Your day is clear.',            emptyDesc: 'Add a task when you\u2019re ready.' },
  { key: 'upcoming',  label: 'Upcoming',  emptyTitle: 'No upcoming tasks.',           emptyDesc: 'Schedule a task with a future due date.' },
  { key: 'all',       label: 'All Tasks', emptyTitle: 'Nothing on your plate.',        emptyDesc: 'Add a task to get started.' },
  { key: 'overdue',   label: 'Overdue',   emptyTitle: 'You\u2019re all caught up.',   emptyDesc: 'No overdue tasks \u2014 nice work.' },
  { key: 'completed', label: 'Completed',  emptyTitle: 'Completed tasks will appear here.', emptyDesc: 'Check something off to see it listed.' },
  { key: 'someday',   label: 'Someday',   emptyTitle: 'No someday tasks.',            emptyDesc: 'Tasks without a due date live here.' },
]

/* ── Dates ───────────────────────────────────────────────────────────────── */

/** Today's date in the user's local timezone (YYYY-MM-DD), not UTC. */
export function localTodayString(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** Whether an ISO timestamp falls on the local calendar day of `todayStr`. */
export function isLocalDay(iso: string, todayStr: string): boolean {
  if (!iso) return false
  const d = new Date(iso)
  if (isNaN(d.getTime())) return false
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}` === todayStr
}

/** "12:30" → "12:30 PM"; "09:15" → "9:15 AM" */
export function formatTime12h(hhmm?: string): string {
  if (!hhmm) return ''
  const [h, m] = hhmm.split(':').map(Number)
  if (isNaN(h)) return hhmm
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m ?? 0).padStart(2, '0')} ${ampm}`
}

/** Friendly due-date label: Today / Tomorrow / Mon, 12 Jan */
export function formatDueLabel(dueDate: string, today: string): string {
  if (dueDate === today) return 'Today'
  const t = new Date(today + 'T00:00:00')
  const d = new Date(dueDate + 'T00:00:00')
  if (!isNaN(t.getTime()) && !isNaN(d.getTime())) {
    const diffDays = Math.round((d.getTime() - t.getTime()) / 86400000)
    if (diffDays === 1) return 'Tomorrow'
    if (diffDays === -1) return 'Yesterday'
  }
  return new Date(dueDate + 'T00:00:00').toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
  })
}

/* ── Priorities ───────────────────────────────────────────────────────────── */

export type Priority = 'low' | 'medium' | 'high'

export const PRIORITY_META: Record<Priority, {
  label: string; dot: string; badge: string; order: number
}> = {
  high:   { label: 'High',   dot: 'bg-red-500',    badge: 'bg-red-500/10 text-red-600 dark:text-red-400',    order: 0 },
  medium: { label: 'Medium', dot: 'bg-amber-500', badge: 'bg-amber-500/10 text-amber-600 dark:text-amber-400', order: 1 },
  low:    { label: 'Low',    dot: 'bg-emerald-500', badge: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', order: 2 },
}

/* ── Section membership + counts ──────────────────────────────────────────── */

export interface TaskSectionCounts {
  today: number
  upcoming: number
  all: number
  overdue: number
  completed: number
  someday: number
}

/** Assign a task to a nav section. `today` is the local YYYY-MM-DD string. */
export function sectionOf(task: Task, today: string): SectionKey {
  if (task.completed) return 'completed'
  if (!task.dueDate) return 'someday'
  if (task.dueDate === today) return 'today'
  if (task.dueDate < today) return 'overdue'
  return 'upcoming'
}

export function computeCounts(tasks: Task[], today: string): TaskSectionCounts {
  const counts: TaskSectionCounts = { today: 0, upcoming: 0, all: 0, overdue: 0, completed: 0, someday: 0 }
  for (const t of tasks) {
    counts[sectionOf(t, today)]++
    if (!t.completed) counts.all++
  }
  return counts
}

/**
 * Today's progress, derived from real records:
 * - scheduledToday: tasks whose due date is today (open or already done),
 *   plus tasks completed today that were scheduled for another day.
 * - completedToday: completed tasks due today OR completed today (updatedAt).
 */
export function computeTodayProgress(tasks: Task[], today: string) {
  const completedToday = tasks.filter(
    (t) => t.completed && (t.dueDate === today || isLocalDay(t.updatedAt, today))
  ).length
  const dueTodayOpen = tasks.filter((t) => !t.completed && t.dueDate === today).length
  const scheduledToday = dueTodayOpen + completedToday
  const pct = scheduledToday > 0 ? Math.round((completedToday / scheduledToday) * 100) : 0
  return { completedToday, scheduledToday, pct }
}

/* ── Sorting ──────────────────────────────────────────────────────────────── */

export type SortKey = 'due' | 'priority' | 'created' | 'alpha'

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'due',      label: 'Due date' },
  { value: 'priority', label: 'Priority' },
  { value: 'created',  label: 'Recently created' },
  { value: 'alpha',    label: 'Alphabetical' },
]

export function sortTasks(list: Task[], key: SortKey, today: string): Task[] {
  const arr = [...list]
  switch (key) {
    case 'due':
      arr.sort((a, b) => {
        // Overdue first, then today, then future; no due date last.
        const av = !a.dueDate ? 2 : a.dueDate < today ? 0 : a.dueDate === today ? 1 : 3
        const bv = !b.dueDate ? 2 : b.dueDate < today ? 0 : b.dueDate === today ? 1 : 3
        if (av !== bv) return av - bv
        return (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || (a.dueTime ?? '').localeCompare(b.dueTime ?? '')
      })
      break
    case 'priority':
      arr.sort((a, b) =>
        PRIORITY_META[a.priority].order - PRIORITY_META[b.priority].order ||
        (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')
      )
      break
    case 'created':
      arr.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      break
    case 'alpha':
      arr.sort((a, b) => a.title.localeCompare(b.title))
      break
  }
  return arr
}
