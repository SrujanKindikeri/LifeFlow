'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus, Search, List, Columns3, SlidersHorizontal,
  CheckCircle2, Clock3, AlertTriangle, X,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal, ConfirmDialog } from '@/components/ui/Modal'
import { SkeletonList } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getCachedEntry, setCachedEntry } from '@/lib/cache/clientDataCache'
import { useDraft } from '@/hooks/useDraft'
import { UnsavedChangesDialog } from '@/components/drafts/UnsavedChangesDialog'
import type { Task } from '@/types'
import { TaskCard } from './TaskCard'
import { TaskModal, emptyTaskForm, taskToForm, type TaskFormData } from './TaskModal'
import { TaskDetailPanel } from './TaskDetailPanel'
import { KanbanView } from './KanbanView'
import {
  SECTION_DEFS, computeCounts, computeTodayProgress, sortTasks,
  localTodayString, sectionOf, SORT_OPTIONS,
  type SectionKey, type SortKey, type Priority,
} from './shared'

type ViewMode = 'list' | 'kanban'

interface ProjectOption { _id: string; title: string }

export function TasksClient() {
  const searchParams = useSearchParams()
  const { success, error: toastError } = useToast()

  /* ── Data ── */
  const [tasks, setTasks]       = useState<Task[]>([])
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [loading, setLoading]  = useState(true)

  /* ── UI state ── */
  const [section, setSection]   = useState<SectionKey>('today')
  const [view, setView]         = useState<ViewMode>('list')
  const [sortKey, setSortKey]   = useState<SortKey>('due')
  const [search, setSearch]     = useState('')
  const [fPriority, setFPriority] = useState<'all' | Priority>('all')
  const [fProject, setFProject] = useState('all')
  const [fStatus, setFStatus]   = useState<'all' | 'open' | 'completed'>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  /* ── Modal state ── */
  const [isModalOpen, setIsModalOpen]     = useState(false)
  const [editingTask, setEditingTask]     = useState<Task | null>(null)
  const [deleteTarget, setDeleteTarget]   = useState<Task | null>(null)
  const [deleting, setDeleting]           = useState(false)
  const [saving, setSaving]               = useState(false)
  const [toggling, setToggling]           = useState<string | null>(null)
  const [form, setForm]                  = useState<TaskFormData>(emptyTaskForm())
  const [showUnsaved, setShowUnsaved]     = useState(false)
  const formRef = useRef(form)
  useEffect(() => { formRef.current = form }, [form])

  /* ── Draft integration (new tasks only) ── */
  const draftIdParam = searchParams.get('draftId') ?? undefined
  const openNew       = searchParams.get('new') === '1'

  const draft = useDraft({
    type: 'task',
    initialDraftId: draftIdParam,
    getTitle: () => formRef.current.title || 'Task Draft',
    getData: () => ({ ...formRef.current }),
    hasMeaningfulData: () => Boolean(formRef.current.title.trim() || formRef.current.description.trim()),
  })

  const fetchTasks = useCallback(async (signal?: AbortSignal) => {
    const knownUid = typeof window !== 'undefined' ? localStorage.getItem('lifeflow_last_uid') ?? '' : ''
    if (knownUid) {
      const cached = getCachedEntry<{ tasks: Task[]; projects: ProjectOption[] }>(knownUid, 'tasks:core')
      if (cached) {
        setTasks(cached.data.tasks)
        setProjects(cached.data.projects)
        setLoading(false)
      }
    }
    try {
      const [tasksRes, projectsRes] = await Promise.all([
        fetch('/api/tasks', { signal }),
        fetch('/api/projects', { signal }).catch(() => null),
      ])
      if (signal?.aborted) return
      if (tasksRes.status === 403) {
        setLoading(false)
        return
      }
      if (!tasksRes.ok) throw new Error()
      const data = await tasksRes.json()
      if (signal?.aborted) return
      const nextTasks: Task[] = data.tasks ?? []
      setTasks(nextTasks)
      let nextProjects: ProjectOption[] = []
      if (projectsRes?.ok) {
        const pdata = await projectsRes.json()
        if (!signal?.aborted) {
          nextProjects = (pdata.projects ?? []).map((p: { _id: string; title: string; status?: string }) => ({
            _id: p._id, title: p.title,
          }))
          setProjects(nextProjects)
        }
      }
      if (knownUid) {
        setCachedEntry(knownUid, 'tasks:core', { tasks: nextTasks, projects: nextProjects })
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      toastError('Failed to load tasks')
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    const controller = new AbortController()
    void fetchTasks(controller.signal)
    return () => controller.abort()
  }, [fetchTasks])

  const today = localTodayString()

  /* ── Derived data ── */
  const counts = useMemo(() => computeCounts(tasks, today), [tasks, today])
  const progress = useMemo(() => computeTodayProgress(tasks, today), [tasks, today])
  const projectName = useCallback(
    (id?: string | null) => projects.find((p) => p._id === id)?.title,
    [projects]
  )

  const visibleTasks = useMemo(() => {
    let list: Task[]
    if (section === 'all') {
      // All Tasks: everything, open first (due sort handles ordering)
      list = tasks
      if (fStatus === 'open') list = list.filter((t) => !t.completed)
      else if (fStatus === 'completed') list = list.filter((t) => t.completed)
    } else {
      list = tasks.filter((t) => sectionOf(t, today) === section)
    }
    if (fPriority !== 'all') list = list.filter((t) => t.priority === fPriority)
    if (fProject !== 'all') {
      list = fProject === 'none'
        ? list.filter((t) => !t.projectId)
        : list.filter((t) => t.projectId === fProject)
    }
    const q = search.trim().toLowerCase()
    if (q) list = list.filter((t) =>
      t.title.toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q)
    )
    return sortTasks(list, sortKey, today)
  }, [tasks, section, today, fPriority, fProject, fStatus, search, sortKey])

  const selectedTask = useMemo(
    () => tasks.find((t) => t._id === selectedId) ?? null,
    [tasks, selectedId]
  )

  const hasActiveFilters = fPriority !== 'all' || fProject !== 'all' || search.trim() !== '' || (section === 'all' && fStatus !== 'all')

  /* ── URL param: open create modal (?new=1, ?draftId=) ── */
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    if (!openNew) return
    if (draftIdParam) {
      fetch(`/api/drafts/${draftIdParam}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.draft?.data) {
            const data = d.draft.data as Partial<TaskFormData>
            setForm({
              title: data.title ?? '',
              description: data.description ?? '',
              priority: (data.priority ?? 'medium') as TaskFormData['priority'],
              dueDate: data.dueDate ?? today,
              dueTime: data.dueTime ?? '',
              recurring: (data.recurring ?? 'none') as TaskFormData['recurring'],
              projectId: data.projectId ?? '',
            })
          }
          setEditingTask(null)
          setIsModalOpen(true)
        })
        .catch(() => { setEditingTask(null); setForm(emptyTaskForm()); setIsModalOpen(true) })
    } else {
      setEditingTask(null)
      setForm(emptyTaskForm())
      setIsModalOpen(true)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNew])

  /* ── Actions ── */
  function openCreate() {
    setEditingTask(null)
    setForm(emptyTaskForm())
    setIsModalOpen(true)
  }

  function openEdit(task: Task) {
    setEditingTask(task)
    setForm(taskToForm(task))
    setIsModalOpen(true)
  }

  function openDetails(task: Task) {
    setSelectedId(task._id)
  }

  function handleModalClose() {
    if (!editingTask && draft.hasMeaningfulData()) {
      setShowUnsaved(true)
    } else {
      setIsModalOpen(false)
    }
  }

  async function patchTask(task: Task, patch: Record<string, unknown>): Promise<Task | null> {
    try {
      const res = await fetch(`/api/tasks/${task._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      const updated: Task = data.task
      setTasks((p) => p.map((t) => (t._id === updated._id ? updated : t)))
      return updated
    } catch {
      toastError('Failed to update task')
      return null
    }
  }

  async function handleSave() {
    if (!form.title.trim()) { toastError('Title is required'); return }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        priority: form.priority,
        dueDate: form.dueDate || undefined,
        dueTime: form.dueTime || undefined,
        recurring: form.recurring,
        projectId: form.projectId || null,
      }
      if (editingTask) {
        const updated = await patchTask(editingTask, payload)
        if (updated) {
          success('Task updated')
          setIsModalOpen(false)
        }
      } else {
        const res = await fetch('/api/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (!res.ok) throw new Error()
        const data = await res.json()
        setTasks((p) => [data.task, ...p])
        await draft.deleteDraft()
        success('Task created')
        setIsModalOpen(false)
        setSelectedId(data.task._id)
      }
    } catch {
      toastError('Failed to save task')
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(task: Task) {
    setToggling(task._id)
    // Optimistic update for instant feel
    setTasks((p) => p.map((t) => (t._id === task._id ? { ...t, completed: !t.completed } : t)))
    const updated = await patchTask(task, { completed: !task.completed })
    if (!updated) {
      // Revert on failure
      setTasks((p) => p.map((t) => (t._id === task._id ? { ...t, completed: task.completed } : t)))
    } else {
      if (updated.completed) success('Task completed')
    }
    setToggling(null)
  }

  async function handleQuickUpdate(task: Task, patch: Partial<Task> & Record<string, unknown>) {
    const updated = await patchTask(task, patch)
    if (updated) success('Task updated')
  }

  async function handleDuplicate(task: Task) {
    try {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `${task.title} (copy)`,
          description: task.description,
          priority: task.priority,
          dueDate: task.dueDate,
          dueTime: task.dueTime,
          recurring: task.recurring,
          projectId: task.projectId ?? null,
        }),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      setTasks((p) => [data.task, ...p])
      success('Task duplicated')
    } catch {
      toastError('Failed to duplicate task')
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/tasks/${deleteTarget._id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      setTasks((p) => p.filter((t) => t._id !== deleteTarget._id))
      if (selectedId === deleteTarget._id) setSelectedId(null)
      success('Task deleted')
      setDeleteTarget(null)
    } catch {
      toastError('Failed to delete task')
    } finally {
      setDeleting(false)
    }
  }

  function clearFilters() {
    setFPriority('all')
    setFProject('all')
    setFStatus('all')
    setSearch('')
  }

  const statChips = [
    { icon: <Clock3 size={12} />, label: `${counts.all} remaining`, tone: 'neutral' },
    { icon: <CheckCircle2 size={12} />, label: `${progress.completedToday} done today`, tone: 'good' },
    { icon: <AlertTriangle size={12} />, label: `${counts.overdue} overdue`, tone: 'bad' },
  ] as const

  const sectionDef = SECTION_DEFS.find((s) => s.key === section)

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-5">
      {/* ── Header ── */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Tasks</h1>
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            {statChips.map((chip) => (
              <span
                key={chip.label}
                className={cn(
                  'inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-full',
                  chip.tone === 'bad' && 'bg-red-500/10 text-red-600 dark:text-red-400',
                  chip.tone === 'good' && 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                  chip.tone === 'neutral' && 'bg-black/[0.05] dark:bg-white/[0.08]'
                )}
                style={chip.tone === 'neutral' ? { color: 'var(--text-muted)' } : {}}
              >
                {chip.icon}{chip.label}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 lg:ml-auto flex-wrap">
          <div className="relative flex-1 lg:flex-none min-w-[180px]">
            <GlassInput
              placeholder="Search tasks…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leftIcon={<Search size={14} />}
              rightIcon={search ? (
                <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="pointer-events-auto">
                  <X size={13} />
                </button>
              ) : undefined}
              className="pr-9"
            />
          </div>
          <GlassButton variant="primary" onClick={openCreate} icon={<Plus size={14} />}>
            <span className="hidden sm:inline">Add Task</span>
            <span className="sm:hidden">Add</span>
          </GlassButton>
        </div>
      </div>

      {/* ── Today's progress ── */}
      <div className="glass rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-muted)' }}>Today&apos;s progress</span>
          <span className="text-[12px] font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {progress.completedToday} completed · {progress.scheduledToday} scheduled · {progress.pct}%
          </span>
        </div>
        <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(0,0,0,0.07)' }}>
          <motion.div
            className="h-full bg-gradient-to-r from-indigo-500 to-violet-400 rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${progress.pct}%` }}
            transition={{ duration: 0.6, ease: 'easeOut' }}
          />
        </div>
      </div>

      {/* ── Section nav ── */}
      <div className="flex gap-1 p-1 glass rounded-xl w-fit max-w-full overflow-x-auto">
        {SECTION_DEFS.map((s) => {
          const count = counts[s.key]
          return (
            <button
              key={s.key}
              onClick={() => { setSection(s.key); setSelectedId(null) }}
              className={cn(
                'px-3 sm:px-4 py-1.5 rounded-lg text-[13px] font-medium transition-all whitespace-nowrap flex items-center gap-1.5',
                section === s.key ? 'text-white' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              )}
              style={section === s.key
                ? { background: 'var(--accent)', boxShadow: '0 2px 10px rgba(37,99,235,0.25)' }
                : { color: 'var(--text-muted)' }}
            >
              {s.label}
              <span
                className={cn('text-[10px] px-1.5 py-0.5 rounded-full font-semibold tabular-nums',
                  section === s.key ? 'bg-white/25 text-white' : 'bg-black/[0.06] dark:bg-white/[0.10]'
                )}
                style={section !== s.key ? { color: 'var(--text-muted)' } : {}}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* ── Toolbar: view switcher, sort, filters ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1 p-1 glass rounded-xl">
          {([['list', List, 'List view', 'List'], ['kanban', Columns3, 'Kanban view', 'Kanban']] as const).map(([v, Icon, title, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              title={title}
              aria-label={title}
              className={cn(
                'p-1.5 px-2.5 rounded-lg transition-all flex items-center gap-1.5',
                view === v ? 'text-white' : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              )}
              style={view === v
                ? { background: 'var(--accent)', boxShadow: '0 2px 10px rgba(37,99,235,0.25)' }
                : { color: 'var(--text-muted)' }}
            >
              <Icon size={14} />
              <span className="text-[12px] hidden md:inline">{label}</span>
            </button>
          ))}
        </div>

        <div className="w-[150px]">
          <GlassSelect
            value={sortKey}
            onChange={(v) => setSortKey(v as SortKey)}
            options={SORT_OPTIONS}
          />
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-[200px] flex-wrap">
          <SlidersHorizontal size={13} className="flex-shrink-0" style={{ color: 'var(--text-faint)' }} />
          <div className="w-[130px]">
            <GlassSelect
              value={fPriority}
              onChange={(v) => setFPriority(v as 'all' | Priority)}
              options={[
                { value: 'all', label: 'All priorities' },
                { value: 'high', label: 'High' },
                { value: 'medium', label: 'Medium' },
                { value: 'low', label: 'Low' },
              ]}
            />
          </div>
          <div className="w-[150px]">
            <GlassSelect
              value={fProject}
              onChange={setFProject}
              placeholder="All projects"
              options={[
                { value: 'all', label: 'All projects' },
                ...projects.map((p) => ({ value: p._id, label: p.title })),
                { value: 'none', label: 'No project' },
              ]}
            />
          </div>
          {section === 'all' && (
            <div className="w-[130px]">
              <GlassSelect
                value={fStatus}
                onChange={(v) => setFStatus(v as 'all' | 'open' | 'completed')}
                options={[
                  { value: 'all', label: 'Any status' },
                  { value: 'open', label: 'Open' },
                  { value: 'completed', label: 'Completed' },
                ]}
              />
            </div>
          )}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-[12px] font-medium px-2 py-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              style={{ color: 'var(--accent)' }}
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* ── Workspace: task area + detail panel ── */}
      <div className={cn('grid gap-5 items-start', selectedTask && 'xl:grid-cols-[minmax(0,1fr)_360px]')}>

        <div className="min-w-0 flex flex-col gap-2">
          {loading ? (
            <SkeletonList lines={5} />
          ) : view === 'kanban' ? (
            <KanbanView
              tasks={visibleTasks.filter((t) => !t.completed)}
              projectName={projectName}
              onOpenTask={openDetails}
              onToggle={handleToggle}
              onPriorityChange={(t, p) => void handleQuickUpdate(t, { priority: p })}
            />
          ) : visibleTasks.length === 0 ? (
            <CompactEmpty
              title={search.trim() || hasActiveFilters ? 'No tasks match your filters' : sectionDef?.emptyTitle ?? 'Nothing here'}
              description={search.trim() || hasActiveFilters
                ? 'Try clearing filters or changing your search.'
                : sectionDef?.emptyDesc}
              action={(section !== 'completed' && !hasActiveFilters) ? (
                <GlassButton variant="primary" size="sm" onClick={openCreate} icon={<Plus size={13} />}>Add Task</GlassButton>
              ) : undefined}
            />
          ) : (
            <motion.div layout className="flex flex-col gap-2">
              <AnimatePresence mode="popLayout">
                {visibleTasks.map((task) => (
                  <TaskCard
                    key={task._id}
                    task={task}
                    projectName={projectName(task.projectId)}
                    toggling={toggling === task._id}
                    onToggle={handleToggle}
                    onOpen={openDetails}
                    onEdit={openEdit}
                    onDuplicate={handleDuplicate}
                    onDelete={(t) => setDeleteTarget(t)}
                  />
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </div>

        {/* Detail panel — desktop side panel */}
        {selectedTask && (
          <div className="hidden xl:block">
            <TaskDetailPanel
              task={selectedTask}
              projects={projects}
              saving={toggling === selectedTask._id}
              onClose={() => setSelectedId(null)}
              onToggle={handleToggle}
              onEdit={openEdit}
              onDuplicate={handleDuplicate}
              onDelete={(t) => setDeleteTarget(t)}
              onQuickUpdate={(t, patch) => void handleQuickUpdate(t, patch)}
            />
          </div>
        )}
      </div>

      {/* Detail panel — mobile / tablet modal (hidden on xl where the side panel shows) */}
      {selectedTask && (
        <div className="xl:hidden">
          <Modal
            isOpen
            onClose={() => setSelectedId(null)}
            title="Task Details"
            size="md"
          >
            <TaskDetailPanel
              task={selectedTask}
              projects={projects}
              saving={toggling === selectedTask._id}
              onClose={() => setSelectedId(null)}
              onToggle={handleToggle}
              onEdit={openEdit}
              onDuplicate={handleDuplicate}
              onDelete={(t) => setDeleteTarget(t)}
              onQuickUpdate={(t, patch) => void handleQuickUpdate(t, patch)}
            />
          </Modal>
        </div>
      )}

      {/* Create / edit modal */}
      <TaskModal
        isOpen={isModalOpen}
        editing={editingTask}
        form={form}
        setForm={setForm}
        projects={projects}
        saving={saving}
        draftStatus={editingTask ? undefined : draft.saveStatus}
        onDraftAction={() => { if (!editingTask) draft.triggerAutosave() }}
        onSaveDraft={() => { void draft.saveDraft() }}
        onSave={() => void handleSave()}
        onClose={handleModalClose}
      />

      <UnsavedChangesDialog
        isOpen={showUnsaved}
        onContinueEditing={() => setShowUnsaved(false)}
        onSaveAsDraft={async () => { await draft.saveDraft(); setShowUnsaved(false); setIsModalOpen(false) }}
        onDiscard={() => { draft.deleteDraft(); setShowUnsaved(false); setIsModalOpen(false) }}
      />

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Task"
        message={`"${deleteTarget?.title}" will be permanently deleted.`}
        confirmLabel="Delete"
        danger
        loading={deleting}
      />
    </div>
  )
}

/* ── Compact empty state ────────────────────────────────────────────────── */
function CompactEmpty({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="glass rounded-2xl px-6 py-12 flex flex-col items-center justify-center text-center gap-1.5">
      <div className="w-10 h-10 rounded-2xl glass-subtle flex items-center justify-center mb-2">
        <CheckCircle2 size={18} style={{ color: 'var(--text-faint)' }} />
      </div>
      <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-secondary)' }}>{title}</h3>
      {description && <p className="text-[12px] max-w-[280px]" style={{ color: 'var(--text-muted)' }}>{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
