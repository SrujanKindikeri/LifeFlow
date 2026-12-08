'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassTextarea, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { cn } from '@/lib/utils'
import { SaveDraftStatus } from '@/components/drafts/SaveDraftStatus'
import type { SaveStatus } from '@/hooks/useDraft'
import type { Task } from '@/types'
import { localTodayString } from './shared'

export interface TaskFormData {
  title: string
  description: string
  priority: 'low' | 'medium' | 'high'
  dueDate: string
  dueTime: string
  recurring: 'none' | 'daily' | 'weekly' | 'monthly'
  projectId: string
}

export const emptyTaskForm = (dueToday = true): TaskFormData => ({
  title: '',
  description: '',
  priority: 'medium',
  dueDate: dueToday ? localTodayString() : '',
  dueTime: '',
  recurring: 'none',
  projectId: '',
})

export function taskToForm(task: Task): TaskFormData {
  return {
    title: task.title,
    description: task.description ?? '',
    priority: task.priority,
    dueDate: task.dueDate ?? '',
    dueTime: task.dueTime ?? '',
    recurring: task.recurring ?? 'none',
    projectId: task.projectId ?? '',
  }
}

interface ProjectOption { _id: string; title: string }

interface TaskModalProps {
  isOpen: boolean
  editing: Task | null
  form: TaskFormData
  setForm: React.Dispatch<React.SetStateAction<TaskFormData>>
  projects: ProjectOption[]
  saving: boolean
  draftStatus?: SaveStatus
  onDraftAction?: () => void
  onSaveDraft?: () => void
  onSave: () => void
  onClose: () => void
}

export function TaskModal({
  isOpen, editing, form, setForm, projects, saving,
  draftStatus, onDraftAction, onSaveDraft, onSave, onClose,
}: TaskModalProps) {
  const [showMore, setShowMore] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  // Focus the title field each time the modal opens
  useEffect(() => {
    if (isOpen) {
      setShowMore(Boolean(editing && (form.description || form.dueTime || form.recurring !== 'none' || form.projectId)))
      const t = setTimeout(() => titleRef.current?.focus(), 80)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  function update<K extends keyof TaskFormData>(key: K, value: TaskFormData[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    onDraftAction?.()
  }

  function handleTitleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      onSave()
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editing ? 'Edit Task' : 'New Task'}
      size="md"
    >
      <div className="flex flex-col gap-4">
        <GlassInput
          ref={titleRef}
          label="Task"
          placeholder="What needs to be done?"
          value={form.title}
          onChange={(e) => update('title', e.target.value)}
          onKeyDown={handleTitleKeyDown}
          hint={editing ? undefined : 'Press Enter to create'}
        />

        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          className="flex items-center gap-1 text-[12px] font-medium self-start rounded-lg px-2 py-1 -mx-2 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
          style={{ color: 'var(--text-muted)' }}
        >
          <ChevronDown size={13} className={cn('transition-transform', showMore && 'rotate-180')} />
          {showMore ? 'Fewer options' : 'More options (optional)'}
        </button>

        {showMore && (
          <div className="flex flex-col gap-3">
            <GlassTextarea
              label="Description"
              placeholder="Add details… (optional)"
              rows={3}
              value={form.description}
              onChange={(e) => update('description', e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GlassInput label="Due Date" type="date" value={form.dueDate} onChange={(e) => update('dueDate', e.target.value)} />
              <GlassInput label="Due Time" type="time" value={form.dueTime} onChange={(e) => update('dueTime', e.target.value)} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <GlassSelect
                label="Priority"
                value={form.priority}
                onChange={(v) => update('priority', v as TaskFormData['priority'])}
                options={[
                  { value: 'low', label: '🟢 Low' },
                  { value: 'medium', label: '🟡 Medium' },
                  { value: 'high', label: '🔴 High' },
                ]}
              />
              <GlassSelect
                label="Project"
                value={form.projectId}
                onChange={(v) => update('projectId', v)}
                placeholder="No project"
                options={projects.map((p) => ({ value: p._id, label: p.title }))}
              />
            </div>
            <GlassSelect
              label="Recurring"
              value={form.recurring}
              onChange={(v) => update('recurring', v as TaskFormData['recurring'])}
              options={[
                { value: 'none', label: 'One-time' },
                { value: 'daily', label: '🔁 Daily' },
                { value: 'weekly', label: '📅 Weekly' },
                { value: 'monthly', label: '🗓️ Monthly' },
              ]}
            />
          </div>
        )}

        {!editing && !showMore && form.dueDate && (
          <p className="text-[11px] -mt-1" style={{ color: 'var(--text-faint)' }}>
            Saving with due date <strong>{form.dueDate}</strong> — open &ldquo;More options&rdquo; to change it.
          </p>
        )}

        <div className="flex items-center justify-between pt-1">
          {!editing && draftStatus && <SaveDraftStatus status={draftStatus} />}
          <div className="flex gap-2 ml-auto">
            {!editing && (
              <GlassButton variant="secondary" size="sm" onClick={() => onSaveDraft?.()}>
                Save Draft
              </GlassButton>
            )}
            <GlassButton variant="secondary" onClick={onClose}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={onSave} loading={saving}>
              {editing ? 'Save Changes' : 'Create Task'}
            </GlassButton>
          </div>
        </div>
      </div>
    </Modal>
  )
}
