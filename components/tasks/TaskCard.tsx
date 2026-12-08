'use client'

import { motion, AnimatePresence } from 'framer-motion'
import {
  Check, Calendar, Clock, AlertCircle, RefreshCw, Edit3, Trash2, Copy,
  ChevronDown, ChevronUp, FolderOpen,
} from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { Task } from '@/types'
import { PRIORITY_META, formatDueLabel, formatTime12h, localTodayString } from './shared'

interface TaskCardProps {
  task: Task
  projectName?: string
  toggling?: boolean
  onToggle: (t: Task) => void
  onOpen: (t: Task) => void
  onEdit: (t: Task) => void
  onDuplicate: (t: Task) => void
  onDelete: (t: Task) => void
}

export function TaskCard({
  task, projectName, toggling, onToggle, onOpen, onEdit, onDuplicate, onDelete,
}: TaskCardProps) {
  const [expanded, setExpanded] = useState(false)
  const today = localTodayString()
  const priority = PRIORITY_META[task.priority]
  const isOverdue = !task.completed && !!task.dueDate && task.dueDate < today

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -16, height: 0 }}
      transition={{ duration: 0.18 }}
      className={cn(
        'glass rounded-xl overflow-hidden group transition-shadow hover:shadow-[var(--glass-hover-shadow)]',
        task.completed && 'opacity-60',
        isOverdue && 'ring-1 ring-red-400/30'
      )}
    >
      <div className="flex items-start gap-3 p-3.5">
        {/* Completion checkbox */}
        <motion.button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggle(task) }}
          disabled={toggling}
          whileTap={{ scale: 0.88 }}
          aria-label={task.completed ? 'Reopen task' : 'Complete task'}
          className={cn(
            'mt-0.5 w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center transition-all duration-200',
            task.completed
              ? 'bg-indigo-500 border-indigo-500'
              : 'border-black/20 dark:border-white/25 hover:border-indigo-400'
          )}
        >
          <AnimatePresence mode="wait" initial={false}>
            {task.completed && (
              <motion.span key="check" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}>
                <Check size={11} className="text-white" strokeWidth={3} />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>

        {/* Body — click opens details */}
        <button type="button" onClick={() => onOpen(task)} className="flex-1 min-w-0 text-left">
          <div className="flex items-start gap-2">
            <span
              className={cn('text-sm font-medium leading-snug', task.completed && 'line-through')}
              style={{ color: task.completed ? 'var(--text-faint)' : 'var(--text-primary)' }}
            >
              {task.title}
            </span>
          </div>

          {/* Description preview */}
          {task.description && !expanded && (
            <p className="text-[12px] mt-1 truncate" style={{ color: 'var(--text-muted)' }}>
              {task.description}
            </p>
          )}

          {/* Meta row */}
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <span className={cn('flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md', priority.badge)}>
              <span className={cn('w-1.5 h-1.5 rounded-full', priority.dot)} />
              {priority.label}
            </span>
            {task.dueDate && (
              <span className={cn('flex items-center gap-1 text-[11px] font-medium', isOverdue ? 'text-red-500' : '')} style={!isOverdue ? { color: 'var(--text-faint)' } : {}}>
                <Calendar size={10} />
                {isOverdue ? 'Overdue · ' : ''}{formatDueLabel(task.dueDate, today)}
              </span>
            )}
            {task.dueTime && (
              <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-faint)' }}>
                <Clock size={10} />{formatTime12h(task.dueTime)}
              </span>
            )}
            {projectName && (
              <span className="flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md bg-black/[0.04] dark:bg-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                <FolderOpen size={10} />{projectName}
              </span>
            )}
            {task.recurring && task.recurring !== 'none' && (
              <span className="flex items-center gap-1 text-[11px] text-indigo-500 capitalize">
                <RefreshCw size={10} />{task.recurring}
              </span>
            )}
            {isOverdue && <AlertCircle size={11} className="text-red-500" />}
          </div>
        </button>

        {/* Actions */}
        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex-shrink-0 max-lg:opacity-100">
          {task.description && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label="Toggle description"
              className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              style={{ color: 'var(--text-faint)' }}
            >
              {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => onEdit(task)}
            aria-label="Edit task"
            className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
            style={{ color: 'var(--text-faint)' }}
          >
            <Edit3 size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDuplicate(task)}
            aria-label="Duplicate task"
            className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
            style={{ color: 'var(--text-faint)' }}
          >
            <Copy size={12} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(task)}
            aria-label="Delete task"
            className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500 transition-colors"
            style={{ color: 'var(--text-faint)' }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {/* Full description */}
      <AnimatePresence>
        {expanded && task.description && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <p className="px-3.5 pb-3.5 ml-8 text-[12px] leading-relaxed pt-2.5" style={{ color: 'var(--text-secondary)', borderTop: '1px solid var(--border)' }}>
              {task.description}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
