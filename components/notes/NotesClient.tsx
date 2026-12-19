'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus, Search, Pin, Archive, Trash2, Copy, Tag, Clock, Bell,
  ArchiveRestore, PinOff, CheckSquare, LayoutGrid, List, Folder,
  Sparkles, RotateCcw, WifiOff, RefreshCw, ChevronDown, StickyNote,
  GripVertical, AlertTriangle,
} from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/Modal'
import { EmptyState, SkeletonCard } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn, formatRelativeTime } from '@/lib/utils'
import type { Note, NoteColor, NoteType } from '@/types'
import {
  NOTE_COLOR_MAP,
  NOTE_TEMPLATES,
  formatReminderLabel,
} from '@/components/notes/noteThemes'
import dynamic from 'next/dynamic'
import type { NoteSavePayload } from '@/components/notes/NoteComposerModal'

const LazyNoteComposerModal = dynamic(
  () => import('@/components/notes/NoteComposerModal').then((m) => m.NoteComposerModal),
  { ssr: false },
)

type QuickView = 'all' | 'pinned' | 'recent' | 'reminders' | 'archived' | 'trash'
type ViewMode = 'grid' | 'list'
type SortMode = 'board' | 'updated' | 'newest' | 'title'

interface OfflineNoteOp {
  id: string
  kind: 'create' | 'update' | 'delete' | 'restore'
  targetId: string
  payload?: Record<string, unknown>
  permanent?: boolean
  createdAt: string
}

const OFFLINE_QUEUE_KEY = 'lifeflow:notes:offline-queue'

function readOfflineQueue(): OfflineNoteOp[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeOfflineQueue(ops: OfflineNoteOp[]) {
  if (typeof window === 'undefined') return
  try {
    if (ops.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_KEY)
    } else {
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(ops))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function NotesClient() {
  const searchParams = useSearchParams()
  const openNewParam = searchParams.get('new') === '1'
  const noteIdParam = searchParams.get('noteId')

  const [notes, setNotes] = useState<Note[]>([])
  const [loading, setLoading] = useState(true)
  const [quickView, setQuickView] = useState<QuickView>('all')
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [sortMode, setSortMode] = useState<SortMode>('board')
  const [searchQuery, setSearchQuery] = useState('')

  const [composerOpen, setComposerOpen] = useState(false)
  const [editingNote, setEditingNote] = useState<Note | null>(null)
  const [initialTemplate, setInitialTemplate] = useState<NoteType>('plain')
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false)

  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<Note | null>(null)
  const [deletingPermanent, setDeletingPermanent] = useState(false)

  const [isOnline, setIsOnline] = useState(true)
  const [pendingOpsCount, setPendingOpsCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  const { toast } = useToast()
  const toastRef = useRef(toast)
  useEffect(() => {
    toastRef.current = toast
  }, [toast])

  const localIdCounterRef = useRef(1)
  const nextLocalId = useCallback((prefix: string) => {
    localIdCounterRef.current += 1
    return `${prefix}-${localIdCounterRef.current}`
  }, [])

  const fetchNotes = useCallback(async () => {
    try {
      const res = await fetch('/api/notes?all=true&includeDeleted=true', {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? 'Failed to load notes')
      const list = Array.isArray(json.notes) ? (json.notes as Note[]) : []
      setNotes(list)
    } catch (err) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false)
      } else {
        toastRef.current(
          err instanceof Error ? err.message : 'Failed to load notes',
          'error'
        )
      }
    } finally {
      setLoading(false)
    }
  }, [])

  const flushOfflineQueue = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    const queue = readOfflineQueue()
    if (queue.length === 0) {
      setPendingOpsCount(0)
      return
    }
    setSyncing(true)
    const remaining: OfflineNoteOp[] = []
    const tempIdMap = new Map<string, string>()

    for (const op of queue) {
      const resolvedId = tempIdMap.get(op.targetId) ?? op.targetId
      try {
        if (op.kind === 'create') {
          const res = await fetch('/api/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...(op.payload ?? {}), clientMutationId: op.id }),
          })
          if (!res.ok) throw new Error('Sync create failed')
          const data = await res.json().catch(() => ({}))
          if (data.note?._id) {
            tempIdMap.set(op.targetId, data.note._id)
          }
        } else if (op.kind === 'update') {
          if (resolvedId.startsWith('offline-')) continue
          const res = await fetch(`/api/notes/${resolvedId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(op.payload ?? {}),
          })
          if (!res.ok && res.status !== 404) throw new Error('Sync update failed')
        } else if (op.kind === 'delete') {
          if (resolvedId.startsWith('offline-')) continue
          const qs = op.permanent ? '?permanent=true' : ''
          const res = await fetch(`/api/notes/${resolvedId}${qs}`, {
            method: 'DELETE',
          })
          if (!res.ok && res.status !== 404) throw new Error('Sync delete failed')
        } else if (op.kind === 'restore') {
          if (resolvedId.startsWith('offline-')) continue
          const res = await fetch(`/api/notes/${resolvedId}/restore`, {
            method: 'POST',
          })
          if (!res.ok && res.status !== 404) throw new Error('Sync restore failed')
        }
      } catch {
        remaining.push(op)
      }
    }

    writeOfflineQueue(remaining)
    setPendingOpsCount(remaining.length)
    setSyncing(false)
    if (remaining.length < queue.length) {
      await fetchNotes()
      toastRef.current('Offline note changes synced', 'success')
    }
  }, [fetchNotes])

  useEffect(() => {
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true)
    setPendingOpsCount(readOfflineQueue().length)
    fetchNotes()

    const handleOnline = () => {
      setIsOnline(true)
      flushOfflineQueue()
    }
    const handleOffline = () => {
      setIsOnline(false)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [fetchNotes, flushOfflineQueue])

  useEffect(() => {
    if (openNewParam) {
      setEditingNote(null)
      setInitialTemplate('plain')
      setComposerOpen(true)
    }
  }, [openNewParam])

  useEffect(() => {
    if (!noteIdParam || notes.length === 0) return
    const target = notes.find((n) => n._id === noteIdParam)
    if (target) {
      setEditingNote(target)
      setComposerOpen(true)
    }
  }, [noteIdParam, notes])

  const enqueueOfflineOp = useCallback(
    (op: Omit<OfflineNoteOp, 'id' | 'createdAt'>) => {
      const queue = readOfflineQueue()
      const nextOp: OfflineNoteOp = {
        ...op,
        id: nextLocalId('op'),
        createdAt: new Date().toISOString(),
      }
      const next = [...queue, nextOp]
      writeOfflineQueue(next)
      setPendingOpsCount(next.length)
    },
    [nextLocalId]
  )

  const openNewNote = (template: NoteType = 'plain') => {
    setEditingNote(null)
    setInitialTemplate(template)
    setTemplateMenuOpen(false)
    setComposerOpen(true)
  }

  const openEditNote = (note: Note) => {
    if (note.deleted) return
    setEditingNote(note)
    setInitialTemplate(note.noteType ?? 'plain')
    setComposerOpen(true)
  }

  const saveNoteOffline = useCallback(
    (payload: NoteSavePayload, existingId?: string): Note | null => {
      const nowIso = new Date().toISOString()
      const derivedTitle =
        payload.title.trim() ||
        payload.content.trim().split(/\r?\n/)[0]?.trim().slice(0, 80) ||
        payload.checklist[0]?.text?.trim().slice(0, 80) ||
        'Untitled Note'
      const normalizedPayload = { ...payload, title: derivedTitle }

      if (existingId) {
        let updatedNote: Note | null = null
        setNotes((prev) =>
          prev.map((n) => {
            if (n._id !== existingId) return n
            updatedNote = { ...n, ...normalizedPayload, updatedAt: nowIso }
            return updatedNote
          })
        )
        enqueueOfflineOp({
          kind: 'update',
          targetId: existingId,
          payload: { ...normalizedPayload },
        })
        return updatedNote
      }
      const tempId = nextLocalId('offline')
      const created: Note = {
        _id: tempId,
        userId: 'offline',
        title: normalizedPayload.title,
        content: normalizedPayload.content,
        tags: normalizedPayload.tags,
        color: normalizedPayload.color,
        folder: normalizedPayload.folder,
        noteType: normalizedPayload.noteType,
        checklist: normalizedPayload.checklist,
        pinned: normalizedPayload.pinned,
        archived: false,
        deleted: false,
        deletedAt: null,
        reminderAt: normalizedPayload.reminderAt,
        reminderSent: false,
        boardOrder: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      setNotes((prev) => [created, ...prev])
      enqueueOfflineOp({
        kind: 'create',
        targetId: tempId,
        payload: { ...normalizedPayload },
      })
      return created
    },
    [enqueueOfflineOp, nextLocalId]
  )

  const handleSaveNote = useCallback(
    async (payload: NoteSavePayload, existingId?: string): Promise<Note | null> => {
      if (!isOnline || existingId?.startsWith('offline-')) {
        const offlineSaved = saveNoteOffline(payload, existingId)
        if (isOnline && offlineSaved) {
          void flushOfflineQueue()
        }
        return offlineSaved
      }

      try {
        if (existingId) {
          const res = await fetch(`/api/notes/${existingId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(data.error ?? 'Failed to save note')
          const saved = data.note as Note
          setNotes((prev) => prev.map((n) => (n._id === existingId ? saved : n)))
          setEditingNote((prev) => (prev?._id === existingId ? saved : prev))
          return saved
        }
        const res = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error ?? 'Failed to create note')
        const created = data.note as Note
        setNotes((prev) => [created, ...prev.filter((n) => n._id !== created._id)])
        setEditingNote(created)
        return created
      } catch (err) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOnline(false)
          return saveNoteOffline(payload, existingId)
        }
        toastRef.current(
          err instanceof Error ? err.message : 'Failed to save note',
          'error'
        )
        return null
      }
    },
    [flushOfflineQueue, isOnline, saveNoteOffline]
  )

  const handleTogglePin = async (note: Note) => {
    const nextPinned = !note.pinned
    setNotes((prev) =>
      prev.map((n) => (n._id === note._id ? { ...n, pinned: nextPinned } : n))
    )
    if (!isOnline || note._id.startsWith('offline-')) {
      enqueueOfflineOp({
        kind: 'update',
        targetId: note._id,
        payload: { pinned: nextPinned },
      })
      return
    }
    try {
      const res = await fetch(`/api/notes/${note._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: nextPinned }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed to update pin')
      setNotes((prev) => prev.map((n) => (n._id === note._id ? data.note : n)))
      toastRef.current(nextPinned ? 'Note pinned' : 'Note unpinned', 'info')
    } catch {
      fetchNotes()
    }
  }

  const handleToggleArchive = async (note: Note) => {
    const nextArchived = !note.archived
    setNotes((prev) =>
      prev.map((n) =>
        n._id === note._id
          ? { ...n, archived: nextArchived, pinned: nextArchived ? false : n.pinned }
          : n
      )
    )
    if (!isOnline || note._id.startsWith('offline-')) {
      enqueueOfflineOp({
        kind: 'update',
        targetId: note._id,
        payload: { archived: nextArchived },
      })
      return
    }
    try {
      const res = await fetch(`/api/notes/${note._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          archived: nextArchived,
          ...(nextArchived ? { pinned: false } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed to update archive')
      setNotes((prev) => prev.map((n) => (n._id === note._id ? data.note : n)))
      toastRef.current(
        nextArchived ? 'Moved to Archive' : 'Restored from Archive',
        'success'
      )
    } catch {
      fetchNotes()
    }
  }

  const handleDuplicateNote = async (note: Note) => {
    const payload: NoteSavePayload = {
      title: note.title ? `${note.title} (Copy)` : 'Copy',
      content: note.content,
      tags: note.tags ?? [],
      color: (note.color ?? 'default') as NoteColor,
      folder: note.folder ?? '',
      noteType: (note.noteType ?? 'plain') as NoteType,
      checklist: (note.checklist ?? []).map((item, idx) => ({
        id: nextLocalId(`dup-${idx}`),
        text: item.text,
        checked: item.checked,
      })),
      pinned: false,
      reminderAt: null,
    }
    const created = await handleSaveNote(payload)
    if (created) {
      toastRef.current('Note duplicated', 'success')
    }
  }

  const handleSoftDelete = async (note: Note) => {
    const nowIso = new Date().toISOString()
    setNotes((prev) =>
      prev.map((n) =>
        n._id === note._id
          ? { ...n, deleted: true, deletedAt: nowIso, pinned: false }
          : n
      )
    )
    if (!isOnline || note._id.startsWith('offline-')) {
      enqueueOfflineOp({ kind: 'delete', targetId: note._id, permanent: false })
      toastRef.current('Moved to Recently Deleted', 'info')
      return
    }
    try {
      const res = await fetch(`/api/notes/${note._id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete note')
      toastRef.current('Moved to Recently Deleted', 'info')
    } catch {
      fetchNotes()
    }
  }

  const handleRestore = async (note: Note) => {
    setNotes((prev) =>
      prev.map((n) =>
        n._id === note._id ? { ...n, deleted: false, deletedAt: null } : n
      )
    )
    if (!isOnline || note._id.startsWith('offline-')) {
      enqueueOfflineOp({ kind: 'restore', targetId: note._id })
      toastRef.current('Note restored', 'success')
      return
    }
    try {
      const res = await fetch(`/api/notes/${note._id}/restore`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Failed to restore note')
      setNotes((prev) => prev.map((n) => (n._id === note._id ? data.note : n)))
      toastRef.current('Note restored', 'success')
    } catch {
      fetchNotes()
    }
  }

  const handlePermanentDelete = async () => {
    if (!permanentDeleteTarget) return
    const target = permanentDeleteTarget
    setDeletingPermanent(true)
    try {
      if (!isOnline || target._id.startsWith('offline-')) {
        setNotes((prev) => prev.filter((n) => n._id !== target._id))
        enqueueOfflineOp({ kind: 'delete', targetId: target._id, permanent: true })
        setPermanentDeleteTarget(null)
        return
      }
      const res = await fetch(`/api/notes/${target._id}?permanent=true`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Failed to permanently delete note')
      setNotes((prev) => prev.filter((n) => n._id !== target._id))
      setPermanentDeleteTarget(null)
      toastRef.current('Note permanently deleted', 'success')
    } catch (err) {
      toastRef.current(
        err instanceof Error ? err.message : 'Failed to delete',
        'error'
      )
    } finally {
      setDeletingPermanent(false)
    }
  }

  const handleDropReorder = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }

    const active = notes.filter((n) => !n.deleted && !n.archived)
    const draggedNote = active.find((n) => n._id === draggedId)
    const targetNote = active.find((n) => n._id === targetId)
    if (!draggedNote || !targetNote || draggedNote.pinned !== targetNote.pinned) {
      setDraggedId(null)
      setDragOverId(null)
      return
    }

    const group = active
      .filter((n) => n.pinned === draggedNote.pinned)
      .sort((a, b) => (a.boardOrder ?? 0) - (b.boardOrder ?? 0))

    const fromIdx = group.findIndex((n) => n._id === draggedId)
    const toIdx = group.findIndex((n) => n._id === targetId)
    if (fromIdx === -1 || toIdx === -1) return

    const reordered = [...group]
    const [moved] = reordered.splice(fromIdx, 1)
    reordered.splice(toIdx, 0, moved)

    const orderMap = new Map<string, number>()
    reordered.forEach((n, index) => orderMap.set(n._id, index + 1))

    setNotes((prev) =>
      prev.map((n) =>
        orderMap.has(n._id) ? { ...n, boardOrder: orderMap.get(n._id)! } : n
      )
    )
    setDraggedId(null)
    setDragOverId(null)

    if (!isOnline) return
    await Promise.all(
      reordered.map((n, index) =>
        fetch(`/api/notes/${n._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ boardOrder: index + 1 }),
        }).catch(() => null)
      )
    )
  }

  const folders = useMemo(() => {
    const map = new Map<string, number>()
    for (const n of notes) {
      if (n.deleted || n.archived) continue
      const folder = n.folder?.trim()
      if (folder) map.set(folder, (map.get(folder) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [notes])

  const allTags = useMemo(() => {
    const map = new Map<string, number>()
    for (const n of notes) {
      if (n.deleted || n.archived) continue
      for (const tag of n.tags ?? []) {
        map.set(tag, (map.get(tag) ?? 0) + 1)
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [notes])

  const counts = useMemo(() => {
    const active = notes.filter((n) => !n.deleted && !n.archived)
    return {
      all: active.length,
      pinned: active.filter((n) => n.pinned).length,
      recent: Math.min(active.length, 12),
      reminders: active.filter((n) => Boolean(n.reminderAt)).length,
      archived: notes.filter((n) => !n.deleted && n.archived).length,
      trash: notes.filter((n) => Boolean(n.deleted)).length,
    }
  }, [notes])

  const filteredNotes = useMemo(() => {
    let list = [...notes]

    if (quickView === 'trash') {
      list = list.filter((n) => Boolean(n.deleted))
    } else if (quickView === 'archived') {
      list = list.filter((n) => !n.deleted && n.archived)
    } else {
      list = list.filter((n) => !n.deleted && !n.archived)
      if (quickView === 'pinned') {
        list = list.filter((n) => n.pinned)
      } else if (quickView === 'reminders') {
        list = list
          .filter((n) => Boolean(n.reminderAt))
          .sort(
            (a, b) =>
              new Date(a.reminderAt ?? 0).getTime() -
              new Date(b.reminderAt ?? 0).getTime()
          )
      } else if (quickView === 'recent') {
        list = list
          .sort(
            (a, b) =>
              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          )
          .slice(0, 12)
      }
    }

    if (selectedFolder) {
      list = list.filter((n) => (n.folder ?? '').trim() === selectedFolder)
    }
    if (selectedTag) {
      list = list.filter((n) => (n.tags ?? []).includes(selectedTag))
    }

    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter((n) => {
        const checklistText = (n.checklist ?? []).map((i) => i.text).join(' ')
        return (
          (n.title ?? '').toLowerCase().includes(q) ||
          (n.content ?? '').toLowerCase().includes(q) ||
          (n.folder ?? '').toLowerCase().includes(q) ||
          checklistText.toLowerCase().includes(q) ||
          (n.tags ?? []).some((t) => t.toLowerCase().includes(q))
        )
      })
    }

    if (quickView !== 'reminders' && quickView !== 'recent') {
      list.sort((a, b) => {
        if (sortMode === 'title') {
          return (a.title || a.content).localeCompare(b.title || b.content)
        }
        if (sortMode === 'newest') {
          return (
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
        }
        if (sortMode === 'updated') {
          return (
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
          )
        }
        const orderDiff = (a.boardOrder ?? 0) - (b.boardOrder ?? 0)
        if (orderDiff !== 0) return orderDiff
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      })
    }

    return list
  }, [notes, quickView, selectedFolder, selectedTag, searchQuery, sortMode])

  const pinnedNotes = useMemo(
    () =>
      quickView === 'all'
        ? filteredNotes.filter((n) => n.pinned)
        : [],
    [filteredNotes, quickView]
  )

  const regularNotes = useMemo(
    () =>
      quickView === 'all'
        ? filteredNotes.filter((n) => !n.pinned)
        : filteredNotes,
    [filteredNotes, quickView]
  )

  const quickNavItems: Array<{
    key: QuickView
    label: string
    count: number
    icon: typeof StickyNote
  }> = [
    { key: 'all', label: 'All Notes', count: counts.all, icon: StickyNote },
    { key: 'pinned', label: 'Pinned', count: counts.pinned, icon: Pin },
    { key: 'recent', label: 'Recent', count: counts.recent, icon: Clock },
    { key: 'reminders', label: 'Reminders', count: counts.reminders, icon: Bell },
    { key: 'archived', label: 'Archived', count: counts.archived, icon: Archive },
    { key: 'trash', label: 'Recently Deleted', count: counts.trash, icon: Trash2 },
  ]

  return (
    <div className="space-y-5">
      {/* Header + Primary Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-white">
              Notes
            </h1>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <WifiOff className="h-3 w-3" />
                Offline mode
              </span>
            )}
            {pendingOpsCount > 0 && (
              <button
                type="button"
                onClick={flushOfflineQueue}
                disabled={syncing || !isOnline}
                className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2.5 py-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 disabled:opacity-50"
              >
                <RefreshCw className={cn('h-3 w-3', syncing && 'animate-spin')} />
                {syncing ? 'Syncing…' : `${pendingOpsCount} pending sync`}
              </button>
            )}
          </div>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">
            Quick sticky notes, checklists, reminders, and organized reminders.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <div className="flex items-center rounded-full bg-blue-600 shadow-sm shadow-blue-600/25">
              <button
                type="button"
                onClick={() => openNewNote('plain')}
                className="inline-flex items-center gap-1.5 rounded-l-full px-4 py-2 text-[13px] font-semibold text-white hover:bg-blue-700 transition-colors"
              >
                <Plus className="h-4 w-4" />
                New Note
              </button>
              <button
                type="button"
                aria-label="New note from template"
                onClick={() => setTemplateMenuOpen((v) => !v)}
                className="rounded-r-full border-l border-white/20 px-2.5 py-2 text-white hover:bg-blue-700 transition-colors"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>
            {templateMenuOpen && (
              <div className="absolute right-0 z-30 mt-2 w-56 rounded-2xl border border-black/10 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 p-1.5 shadow-xl backdrop-blur-xl">
                <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Templates
                </p>
                {NOTE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.type}
                    type="button"
                    onClick={() => openNewNote(tpl.type)}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <span>{tpl.label}</span>
                    {tpl.defaultFolder && (
                      <span className="text-[11px] text-slate-400">
                        {tpl.defaultFolder}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Workspace Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[230px_1fr]">
        {/* Quick Access & Organization Sidebar */}
        <aside className="space-y-4">
          <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/75 dark:bg-zinc-900/60 p-2 backdrop-blur-xl">
            <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Quick Access
            </p>
            <nav className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
              {quickNavItems.map((item) => {
                const Icon = item.icon
                const active =
                  quickView === item.key && !selectedFolder && !selectedTag
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setQuickView(item.key)
                      setSelectedFolder(null)
                      setSelectedTag(null)
                    }}
                    className={cn(
                      'flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors',
                      active
                        ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </span>
                    <span className="text-[11px] tabular-nums opacity-70">
                      {item.count}
                    </span>
                  </button>
                )
              })}
            </nav>
          </div>

          {folders.length > 0 && (
            <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/75 dark:bg-zinc-900/60 p-2 backdrop-blur-xl">
              <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Folders
              </p>
              <div className="flex flex-wrap gap-1 lg:flex-col">
                {folders.map(([folder, count]) => {
                  const active = selectedFolder === folder
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => {
                        setQuickView('all')
                        setSelectedTag(null)
                        setSelectedFolder(active ? null : folder)
                      }}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[12.5px] font-medium transition-colors',
                        active
                          ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      )}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Folder className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{folder}</span>
                      </span>
                      <span className="text-[11px] tabular-nums opacity-65">
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {allTags.length > 0 && (
            <div className="rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white/75 dark:bg-zinc-900/60 p-3 backdrop-blur-xl">
              <p className="pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Tags
              </p>
              <div className="flex flex-wrap gap-1.5">
                {allTags.slice(0, 14).map(([tag]) => {
                  const active = selectedTag === tag
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setQuickView('all')
                        setSelectedFolder(null)
                        setSelectedTag(active ? null : tag)
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-black/[0.05] dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 hover:bg-black/[0.09]'
                      )}
                    >
                      <Tag className="h-2.5 w-2.5" />
                      {tag}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </aside>

        {/* Main Board / List Surface */}
        <section className="min-w-0 space-y-4">
          {/* Search + View Toggle + Sort */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search sticky notes, checklists, tags, or folders…"
                aria-label="Search notes"
                className="w-full rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-white/80 dark:bg-zinc-900/70 py-2 pl-10 pr-3 text-[13.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="Sort notes"
                className="rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-white/80 dark:bg-zinc-900/70 px-3 py-2 text-[12.5px] font-medium text-slate-700 dark:text-slate-200 focus:outline-none"
              >
                <option value="board">Board order</option>
                <option value="updated">Recently edited</option>
                <option value="newest">Newest created</option>
                <option value="title">Title (A-Z)</option>
              </select>

              <div
                role="group"
                aria-label="View mode"
                className="inline-flex rounded-xl border border-black/[0.07] dark:border-white/[0.09] bg-white/80 dark:bg-zinc-900/70 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Board grid view"
                  aria-pressed={viewMode === 'grid'}
                  className={cn(
                    'rounded-lg p-1.5 transition-colors',
                    viewMode === 'grid'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  )}
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                  className={cn(
                    'rounded-lg p-1.5 transition-colors',
                    viewMode === 'list'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  )}
                >
                  <List className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {quickView === 'trash' && filteredNotes.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Notes in Recently Deleted can be restored anytime or erased permanently.
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : filteredNotes.length === 0 ? (
            <EmptyState
              icon="📝"
              title={
                quickView === 'trash'
                  ? 'Recently Deleted is empty'
                  : quickView === 'reminders'
                  ? 'No upcoming note reminders'
                  : 'No sticky notes here yet'
              }
              description={
                quickView === 'trash'
                  ? 'Deleted notes appear here so you can restore them.'
                  : 'Capture a quick thought, checklist, or reminder in seconds.'
              }
              action={
                quickView !== 'trash' ? (
                  <button
                    type="button"
                    onClick={() => openNewNote('plain')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-blue-700"
                  >
                    <Plus className="h-4 w-4" />
                    Create Sticky Note
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-6">
              {pinnedNotes.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Pin className="h-3.5 w-3.5 text-amber-500" />
                    Pinned ({pinnedNotes.length})
                  </div>
                  <NotesCollection
                    notes={pinnedNotes}
                    viewMode={viewMode}
                    draggedId={draggedId}
                    dragOverId={dragOverId}
                    onDragStart={setDraggedId}
                    onDragOver={setDragOverId}
                    onDrop={handleDropReorder}
                    onOpen={openEditNote}
                    onPin={handleTogglePin}
                    onDuplicate={handleDuplicateNote}
                    onArchive={handleToggleArchive}
                    onSoftDelete={handleSoftDelete}
                    onRestore={handleRestore}
                    onPermanentDelete={setPermanentDeleteTarget}
                  />
                </div>
              )}

              {regularNotes.length > 0 && (
                <div className="space-y-2.5">
                  {pinnedNotes.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      Notes ({regularNotes.length})
                    </div>
                  )}
                  <NotesCollection
                    notes={regularNotes}
                    viewMode={viewMode}
                    draggedId={draggedId}
                    dragOverId={dragOverId}
                    onDragStart={setDraggedId}
                    onDragOver={setDragOverId}
                    onDrop={handleDropReorder}
                    onOpen={openEditNote}
                    onPin={handleTogglePin}
                    onDuplicate={handleDuplicateNote}
                    onArchive={handleToggleArchive}
                    onSoftDelete={handleSoftDelete}
                    onRestore={handleRestore}
                    onPermanentDelete={setPermanentDeleteTarget}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {composerOpen && (
        <LazyNoteComposerModal
          isOpen={composerOpen}
          note={editingNote}
          initialTemplate={initialTemplate}
          existingFolders={folders.map(([name]) => name)}
          onClose={() => {
            setComposerOpen(false)
            setEditingNote(null)
          }}
          onSaveNote={handleSaveNote}
        />
      )}

      <ConfirmDialog
        isOpen={Boolean(permanentDeleteTarget)}
        onClose={() => setPermanentDeleteTarget(null)}
        onConfirm={handlePermanentDelete}
        title="Delete Note Permanently"
        message={`Permanently delete "${
          permanentDeleteTarget?.title || 'this note'
        }"? This action cannot be undone.`}
        confirmLabel="Delete Forever"
        loading={deletingPermanent}
        danger
      />
    </div>
  )
}

function NotesCollection({
  notes,
  viewMode,
  draggedId,
  dragOverId,
  onDragStart,
  onDragOver,
  onDrop,
  onOpen,
  onPin,
  onDuplicate,
  onArchive,
  onSoftDelete,
  onRestore,
  onPermanentDelete,
}: {
  notes: Note[]
  viewMode: ViewMode
  draggedId: string | null
  dragOverId: string | null
  onDragStart: (id: string | null) => void
  onDragOver: (id: string | null) => void
  onDrop: (id: string) => void
  onOpen: (note: Note) => void
  onPin: (note: Note) => void
  onDuplicate: (note: Note) => void
  onArchive: (note: Note) => void
  onSoftDelete: (note: Note) => void
  onRestore: (note: Note) => void
  onPermanentDelete: (note: Note) => void
}) {
  return (
    <div
      className={cn(
        viewMode === 'grid'
          ? 'grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3'
          : 'flex flex-col gap-2.5'
      )}
    >
      <AnimatePresence initial={false}>
        {notes.map((note) => {
          const theme = NOTE_COLOR_MAP.get(note.color ?? 'default') ?? NOTE_COLOR_MAP.get('default')!
          const checklist = note.checklist ?? []
          const doneCount = checklist.filter((c) => c.checked).length
          const reminderLabel = formatReminderLabel(note.reminderAt)
          const isTrash = Boolean(note.deleted)

          return (
            <motion.article
              key={note._id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              draggable={!isTrash}
              onDragStart={() => onDragStart(note._id)}
              onDragOver={(e) => {
                if (isTrash) return
                e.preventDefault()
                onDragOver(note._id)
              }}
              onDragEnd={() => {
                onDragStart(null)
                onDragOver(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                onDrop(note._id)
              }}
              onClick={() => onOpen(note)}
              className={cn(
                'group relative rounded-2xl border p-4 transition-all cursor-pointer shadow-xs hover:shadow-md',
                theme.cardClass,
                viewMode === 'list' && 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3',
                draggedId === note._id && 'opacity-50',
                dragOverId === note._id && 'ring-2 ring-blue-500'
              )}
            >
              <div className={cn('min-w-0 flex-1 space-y-2', viewMode === 'list' && 'space-y-1')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {!isTrash && (
                      <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400/60 opacity-0 group-hover:opacity-100 transition-opacity" />
                    )}
                    <h3 className="truncate text-[14.5px] font-semibold text-slate-900 dark:text-white">
                      {note.title || 'Untitled note'}
                    </h3>
                  </div>
                  {note.pinned && !isTrash && (
                    <Pin className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  )}
                </div>

                {note.content && (
                  <p
                    className={cn(
                      'text-[13px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-wrap',
                      viewMode === 'grid' ? 'line-clamp-4' : 'line-clamp-1'
                    )}
                  >
                    {note.content}
                  </p>
                )}

                {checklist.length > 0 && (
                  <div className="space-y-1 pt-0.5">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      <CheckSquare className="h-3 w-3 text-blue-500" />
                      {doneCount}/{checklist.length} done
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {note.folder && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] dark:bg-white/[0.08] px-2 py-0.5 font-medium">
                      <Folder className="h-2.5 w-2.5" />
                      {note.folder}
                    </span>
                  )}
                  {reminderLabel && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 font-medium text-blue-700 dark:text-blue-300">
                      <Bell className="h-2.5 w-2.5" />
                      {reminderLabel}
                    </span>
                  )}
                  {(note.tags ?? []).slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-black/[0.04] dark:bg-white/[0.07] px-2 py-0.5"
                    >
                      #{tag}
                    </span>
                  ))}
                  <span className="ml-auto text-[10.5px] opacity-75">
                    {formatRelativeTime(note.updatedAt)}
                  </span>
                </div>
              </div>

              {/* Card Quick Actions */}
              <div
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  'flex items-center gap-1',
                  viewMode === 'grid'
                    ? 'mt-3 border-t border-black/[0.05] dark:border-white/[0.06] pt-2.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity'
                    : 'shrink-0'
                )}
              >
                {isTrash ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onRestore(note)}
                      aria-label="Restore note"
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => onPermanentDelete(note)}
                      aria-label="Delete permanently"
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Erase
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onPin(note)}
                      aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-amber-600"
                    >
                      {note.pinned ? (
                        <PinOff className="h-3.5 w-3.5" />
                      ) : (
                        <Pin className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicate(note)}
                      aria-label="Duplicate note"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onArchive(note)}
                      aria-label={note.archived ? 'Unarchive note' : 'Archive note'}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-900 dark:hover:text-white"
                    >
                      {note.archived ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSoftDelete(note)}
                      aria-label="Move to recently deleted"
                      className="ml-auto rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </motion.article>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
