'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CalendarDays, CheckCircle2, Circle, Clock, MapPin, Plus, ArrowRight } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import type { DashboardScheduleItem, TimelineItem } from '@/lib/dashboard'

interface Props {
  schedule?: DashboardScheduleItem[]
  items?: TimelineItem[]
  calendarEnabled?: boolean
  tasksEnabled?: boolean
  onAddTask?: () => void
  onTaskToggled?: (id: string, completed: boolean) => void
}

export function TodayTimeline({
  schedule,
  items = [],
  calendarEnabled = true,
  tasksEnabled = true,
  onAddTask,
  onTaskToggled,
}: Props) {
  const { error: toastError } = useToast()
  const initialSchedule: DashboardScheduleItem[] =
    schedule ??
    items.map((t) => ({
      _id: t._id,
      kind: 'task',
      title: t.title,
      timeLabel: t.dueTime,
      completed: t.completed,
      href: '/app/tasks',
    }))

  const [localSchedule, setLocalSchedule] = useState<DashboardScheduleItem[]>(initialSchedule)
  const [loadingId, setLoadingId] = useState<string | null>(null)

  async function toggleTask(item: DashboardScheduleItem) {
    if (item.kind !== 'task' || loadingId) return
    const nextCompleted = !item.completed
    setLoadingId(item._id)
    setLocalSchedule((prev) =>
      prev.map((s) => (s._id === item._id && s.kind === 'task' ? { ...s, completed: nextCompleted } : s))
    )
    try {
      const res = await fetch(`/api/tasks/${item._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: nextCompleted }),
      })
      if (!res.ok) throw new Error()
      onTaskToggled?.(item._id, nextCompleted)
    } catch {
      setLocalSchedule((prev) =>
        prev.map((s) => (s._id === item._id && s.kind === 'task' ? { ...s, completed: !nextCompleted } : s))
      )
      toastError('Failed to update task')
    } finally {
      setLoadingId(null)
    }
  }

  return (
    <GlassCard padding="md" level="regular">
      <div className="flex items-center justify-between mb-3.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-sky-500/12 border border-sky-500/20 flex items-center justify-center">
            <CalendarDays size={13} className="text-sky-500" />
          </div>
          <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Today&apos;s Schedule
          </h2>
        </div>
        {calendarEnabled && (
          <Link
            href="/app/calendar"
            className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
            style={{ color: 'var(--text-faint)' }}
          >
            Calendar <ArrowRight size={10} />
          </Link>
        )}
      </div>

      {localSchedule.length === 0 ? (
        <div className="py-4 flex items-center justify-between gap-3">
          <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Your day is open.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            {calendarEnabled && (
              <Link
                href="/app/calendar"
                className="inline-flex items-center gap-1 rounded-xl bg-sky-500/12 px-3 py-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 transition-colors"
              >
                Open Calendar
              </Link>
            )}
            {tasksEnabled && onAddTask && (
              <button
                type="button"
                onClick={onAddTask}
                className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Plus size={12} />
                Add Task
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {localSchedule.slice(0, 6).map((item) => (
            <div
              key={`${item.kind}-${item._id}`}
              className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
            >
              <span
                className="w-16 shrink-0 text-[11.5px] font-medium tabular-nums flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <Clock size={10} />
                {item.timeLabel}
              </span>

              {item.kind === 'task' ? (
                <button
                  type="button"
                  onClick={() => void toggleTask(item)}
                  aria-label={item.completed ? 'Mark incomplete' : 'Mark complete'}
                  className="shrink-0"
                >
                  {item.completed ? (
                    <CheckCircle2 size={16} className="text-indigo-500" />
                  ) : (
                    <Circle size={16} style={{ color: 'var(--text-faint)' }} />
                  )}
                </button>
              ) : (
                <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0 mx-1" />
              )}

              <div className="min-w-0 flex-1">
                <Link
                  href={item.href}
                  className={cn(
                    'text-[13px] font-medium block truncate hover:underline',
                    item.completed && 'line-through opacity-60'
                  )}
                  style={{ color: 'var(--text-primary)' }}
                >
                  {item.title}
                </Link>
                {item.location && (
                  <p className="text-[11px] flex items-center gap-1 truncate" style={{ color: 'var(--text-faint)' }}>
                    <MapPin size={10} />
                    {item.location}
                  </p>
                )}
              </div>

              <span
                className="text-[10px] px-2 py-0.5 rounded-full capitalize shrink-0 bg-black/[0.04] dark:bg-white/[0.07]"
                style={{ color: 'var(--text-muted)' }}
              >
                {item.kind === 'event' ? item.category || 'event' : 'task'}
              </span>
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  )
}
