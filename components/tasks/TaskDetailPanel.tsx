'use client'

import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  X, Check, RotateCcw, Edit3, Trash2, Copy, Calendar, Clock,
  FolderOpen, RefreshCw, History, Flag,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { cn, formatRelativeTime } from '@/lib/utils'
import type { Task } from '@/types'
import { PRIORITY_META, formatDueLabel, formatTime12h, localTodayString } from './shared'

export interface ProjectOption { _id: string; title: string }

interface TaskDetailPanelProps {
  task: Task | null
  projects: ProjectOption[]
  saving?: boolean
  onClose: () => void
  onToggle: (t: Task) => void
  onEdit: (t: Task) => void
  onDuplicate: (t: Task) => void
  onDelete: (t: Task) => void
  onQuickUpdate: (task: Task, patch: Partial<Task>) => void
}

function DetailRow({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span className="mt-0.5" style={{ color: 'var(--text-faint)' }}>{icon}</span>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>{label}</p>
        <div className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>{children}</div>
      </div>
    </div>
  )
}

export function TaskDetailPanel({
  task, projects, saving, onClose, onToggle, onEdit, onDuplicate, onDelete, onQuickUpdate,
}: TaskDetailPanelProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<{ description: string; dueDate: string; dueTime: string }>({
    description: '', dueDate: '', dueTime: '',
  })

  useEffect(() => { setEditing(false) }, [task?._id])

  const today = localTodayString()

  return (
    <AnimatePresence mode="wait">
      {task && (
        <motion.div
          key={task._id}
          initial={{ opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 12 }}
          transition={{ duration: 0.18 }}
          className="glass rounded-2xl p-5 flex flex-col gap-4 h-fit lg:sticky lg:top-6"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-semibold leading-snug break-words" style={{ color: task.completed ? 'var(--text-faint)' : 'var(--text-primary)' }}>
              {task.title}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors flex-shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={14} />
            </button>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2">
            <GlassButton
              size="sm"
              variant={task.completed ? 'secondary' : 'primary'}
              icon={task.completed ? <RotateCcw size={12} /> : <Check size={12} />}
              onClick={() => onToggle(task)}
              disabled={saving}
            >
              {task.completed ? 'Reopen' : 'Complete'}
            </GlassButton>
            <GlassButton size="sm" variant="secondary" icon={<Edit3 size={12} />} onClick={() => onEdit(task)}>
              Edit
            </GlassButton>
            <GlassButton size="sm" variant="secondary" icon={<Copy size={12} />} onClick={() => onDuplicate(task)}>
              Duplicate
            </GlassButton>
            <GlassButton size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => onDelete(task)}>
              Delete
            </GlassButton>
          </div>

          {/* Status */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn('text-[10px] font-semibold px-2 py-1 rounded-md', PRIORITY_META[task.priority].badge)}>
              <Flag size={9} className="inline mr-1" />{PRIORITY_META[task.priority].label} priority
            </span>
            <span
              className={cn(
                'text-[10px] font-semibold px-2 py-1 rounded-md',
                task.completed
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-black/[0.05] dark:bg-white/[0.08]'
              )}
              style={!task.completed ? { color: 'var(--text-muted)' } : {}}
            >
              {task.completed ? 'Completed' : 'Open'}
            </span>
          </div>

          {/* Description — inline editable, cancel restores without losing data */}
          <div className="flex flex-col gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>Description</p>
            {editing ? (
              <div className="flex flex-col gap-2">
                <GlassTextarea
                  rows={3}
                  value={draft.description}
                  onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                  placeholder="Add details…"
                />
                <div className="grid grid-cols-2 gap-2">
                  <GlassInput label="Due date" type="date" value={draft.dueDate} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} />
                  <GlassInput label="Due time" type="time" value={draft.dueTime} onChange={(e) => setDraft((d) => ({ ...d, dueTime: e.target.value }))} />
                </div>
                <div className="flex gap-2 justify-end">
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setDraft({ description: task.description ?? '', dueDate: task.dueDate ?? '', dueTime: task.dueTime ?? '' })
                      setEditing(false)
                    }}
                  >
                    Cancel
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      onQuickUpdate(task, {
                        description: draft.description,
                        dueDate: draft.dueDate || undefined,
                        dueTime: draft.dueTime || undefined,
                      })
                      setEditing(false)
                    }}
                  >
                    Save
                  </GlassButton>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => { setDraft({ description: task.description ?? '', dueDate: task.dueDate ?? '', dueTime: task.dueTime ?? '' }); setEditing(true) }}
                className="text-left text-[13px] leading-relaxed rounded-xl p-2.5 -m-2.5 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                style={{ color: task.description ? 'var(--text-secondary)' : 'var(--text-faint)' }}
              >
                {task.description || 'Click to add a description…'}
              </button>
            )}
          </div>

          {/* Properties */}
          <div className="border-t pt-2" style={{ borderColor: 'var(--border)' }}>
            {task.dueDate ? (
              <DetailRow icon={<Calendar size={13} />} label="Due date">
                {formatDueLabel(task.dueDate, today)}
                {task.dueDate < today && !task.completed && <span className="text-red-500 font-medium"> (overdue)</span>}
              </DetailRow>
            ) : (
              <DetailRow icon={<Calendar size={13} />} label="Due date">
                <span style={{ color: 'var(--text-faint)' }}>Someday — no due date</span>
              </DetailRow>
            )}
            {task.dueTime && (
              <DetailRow icon={<Clock size={13} />} label="Due time">{formatTime12h(task.dueTime)}</DetailRow>
            )}
            {task.projectId && (
              <DetailRow icon={<FolderOpen size={13} />} label="Project">
                {projects.find((p) => p._id === task.projectId)?.title ?? 'Unknown project'}
              </DetailRow>
            )}
            {task.recurring && task.recurring !== 'none' && (
              <DetailRow icon={<RefreshCw size={13} />} label="Repeats">
                <span className="capitalize">{task.recurring}</span>
              </DetailRow>
            )}
          </div>

          {/* Priority quick change */}
          <div className="flex items-center gap-1.5 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
            <span className="text-[10px] font-semibold uppercase tracking-wide mr-1" style={{ color: 'var(--text-faint)' }}>Priority</span>
            {(['high', 'medium', 'low'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onQuickUpdate(task, { priority: p })}
                className={cn(
                  'flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg transition-colors',
                  task.priority === p ? PRIORITY_META[p].badge : 'hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                )}
                style={task.priority !== p ? { color: 'var(--text-muted)' } : {}}
              >
                <span className={cn('w-1.5 h-1.5 rounded-full', PRIORITY_META[p].dot)} />
                {PRIORITY_META[p].label}
              </button>
            ))}
          </div>

          {/* Activity */}
          <div className="border-t pt-3" style={{ borderColor: 'var(--border)' }}>
            <DetailRow icon={<History size={13} />} label="Activity">
              <p>Created {formatRelativeTime(task.createdAt)}</p>
              <p>Last updated {formatRelativeTime(task.updatedAt)}</p>
            </DetailRow>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
