'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Calendar, Clock, Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Task } from '@/types'
import { PRIORITY_META, formatDueLabel, formatTime12h, localTodayString, type Priority } from './shared'

interface KanbanViewProps {
  tasks: Task[]            // open (incomplete) tasks only
  projectName: (id?: string | null) => string | undefined
  onOpenTask: (t: Task) => void
  onToggle: (t: Task) => void
  onPriorityChange: (t: Task, priority: Priority) => void
}

const COLUMNS: Priority[] = ['high', 'medium', 'low']

export function KanbanView({ tasks, projectName, onOpenTask, onToggle, onPriorityChange }: KanbanViewProps) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<Priority | null>(null)
  const today = localTodayString()

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
      {COLUMNS.map((col) => {
        const items = tasks.filter((t) => t.priority === col)
        return (
          <div
            key={col}
            onDragOver={(e) => { e.preventDefault(); setDropTarget(col) }}
            onDragLeave={() => setDropTarget((c) => (c === col ? null : c))}
            onDrop={(e) => {
              e.preventDefault()
              const id = dragging
              setDragging(null)
              setDropTarget(null)
              const task = tasks.find((t) => t._id === id)
              if (task && task.priority !== col) onPriorityChange(task, col)
            }}
            className={cn(
              'glass rounded-2xl p-3 min-h-[220px] transition-colors',
              dropTarget === col && 'ring-1 ring-indigo-400/50'
            )}
          >
            {/* Column header */}
            <div className="flex items-center justify-between mb-3 px-1">
              <div className="flex items-center gap-2">
                <span className={cn('w-2 h-2 rounded-full', PRIORITY_META[col].dot)} />
                <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {PRIORITY_META[col].label}
                </span>
              </div>
              <span className="text-[10px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                {items.length}
              </span>
            </div>

            {/* Cards */}
            <div className="flex flex-col gap-2">
              <AnimatePresence mode="popLayout">
                {items.map((t) => (
                  <motion.div
                    key={t._id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    draggable
                    onDragStart={() => setDragging(t._id)}
                    onDragEnd={() => { setDragging(null); setDropTarget(null) }}
                    className={cn(
                      'glass-subtle rounded-xl p-3 cursor-grab active:cursor-grabbing group',
                      dragging === t._id && 'opacity-40'
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => onToggle(t)}
                        aria-label={t.completed ? 'Reopen task' : 'Complete task'}
                        className="w-[18px] h-[18px] mt-0.5 rounded-full border-2 flex-shrink-0 flex items-center justify-center hover:border-indigo-400 border-black/20 dark:border-white/25 transition-colors"
                      >
                        <Check size={10} className="opacity-0 group-hover:opacity-40 text-indigo-500" />
                      </button>
                      <button type="button" onClick={() => onOpenTask(t)} className="flex-1 min-w-0 text-left">
                        <p className="text-[13px] font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
                          {t.title}
                        </p>
                        {t.description && (
                          <p className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>{t.description}</p>
                        )}
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                          {t.dueDate && (
                            <span className={cn('flex items-center gap-1 text-[10px]', t.dueDate < today && 'text-red-500')} style={t.dueDate >= today ? { color: 'var(--text-faint)' } : {}}>
                              <Calendar size={9} />{formatDueLabel(t.dueDate, today)}
                            </span>
                          )}
                          {t.dueTime && (
                            <span className="flex items-center gap-1 text-[10px]" style={{ color: 'var(--text-faint)' }}>
                              <Clock size={9} />{formatTime12h(t.dueTime)}
                            </span>
                          )}
                          {projectName(t.projectId) && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-black/[0.04] dark:bg-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                              {projectName(t.projectId)}
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
              {items.length === 0 && (
                <p className="text-[11px] text-center py-6 rounded-xl" style={{ color: 'var(--text-faint)' }}>
                  Drag tasks here
                </p>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
