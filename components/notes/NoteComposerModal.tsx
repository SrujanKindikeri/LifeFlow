'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Pin, Bell, Plus, Trash2, CheckSquare, Square, Sparkles, X, Check, Loader2, Folder, Tag,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { Note, NoteChecklistItem, NoteColor, NoteType } from '@/types'
import { NOTE_COLORS, NOTE_TEMPLATES, toLocalDateTimeInput } from './noteThemes'

export interface NoteSavePayload {
  title: string
  content: string
  tags: string[]
  color: NoteColor
  folder: string
  noteType: NoteType
  checklist: NoteChecklistItem[]
  pinned: boolean
  reminderAt: string | null
  clientMutationId?: string
}

export type NoteModalSaveState =
  | 'creating'
  | 'saving_new'
  | 'editing'
  | 'saving_existing'
  | 'saved'
  | 'error'

interface NoteComposerModalProps {
  isOpen: boolean
  note: Note | null
  initialTemplate?: NoteType
  existingFolders: string[]
  onClose: () => void
  onSaveNote: (payload: NoteSavePayload, existingId?: string) => Promise<Note | null>
}

function makeClientMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `note-mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function safeReminderIso(localValue: string): string | null {
  if (!localValue) return null
  const dt = new Date(localValue)
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
}

export function NoteComposerModal({
  isOpen,
  note,
  initialTemplate = 'plain',
  existingFolders,
  onClose,
  onSaveNote,
}: NoteComposerModalProps) {
  const { success, error: toastError } = useToast()

  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [color, setColor] = useState<NoteColor>('default')
  const [folder, setFolder] = useState('')
  const [noteType, setNoteType] = useState<NoteType>('plain')
  const [tagsText, setTagsText] = useState('')
  const [checklist, setChecklist] = useState<NoteChecklistItem[]>([])
  const [newCheckText, setNewCheckText] = useState('')
  const [pinned, setPinned] = useState(false)
  const [reminderLocal, setReminderLocal] = useState('')

  const [currentNoteId, setCurrentNoteId] = useState<string | undefined>(undefined)
  const [saveState, setSaveState] = useState<NoteModalSaveState>('creating')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [showChecklist, setShowChecklist] = useState(false)

  // AI helper state
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [aiOutput, setAiOutput] = useState<{ action: string; result: string } | null>(null)
  const [aiPermPrompt, setAiPermPrompt] = useState<{
    action: 'improve' | 'summarize' | 'extract_tasks' | 'turn_into_reminder' | 'suggest_title'
    purpose: string
    dataDescription: string
  } | null>(null)

  const hydratedRef = useRef(false)
  const wasOpenRef = useRef(false)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const itemCounterRef = useRef(0)

  // Refs for single-flight save & race-condition prevention
  const currentNoteIdRef = useRef<string | undefined>(undefined)
  const createMutationIdRef = useRef<string>(makeClientMutationId())
  const inFlightSaveRef = useRef<Promise<Note | null> | null>(null)
  const editSeqRef = useRef(0)
  const lastSavedSeqRef = useRef(0)
  const latestPayloadRef = useRef<NoteSavePayload | null>(null)
  const hasContentRef = useRef(false)

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false
      hydratedRef.current = false
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
      return
    }

    // Only hydrate when the modal transitions from closed -> open.
    // Prevents background save responses (which update `note` in parent state)
    // from overwriting active user input or resetting modal state mid-edit.
    if (wasOpenRef.current) return
    wasOpenRef.current = true

    if (note) {
      currentNoteIdRef.current = note._id
      setCurrentNoteId(note._id)
      setTitle(note.title ?? '')
      setContent(note.content ?? '')
      setColor(note.color ?? 'default')
      setFolder(note.folder ?? '')
      setNoteType(note.noteType ?? 'plain')
      setTagsText((note.tags ?? []).join(', '))
      setChecklist(Array.isArray(note.checklist) ? note.checklist : [])
      setShowChecklist(Array.isArray(note.checklist) && note.checklist.length > 0)
      setPinned(Boolean(note.pinned))
      setReminderLocal(toLocalDateTimeInput(note.reminderAt))
      setSaveState('editing')
    } else {
      const tpl = NOTE_TEMPLATES.find((t) => t.type === initialTemplate) ?? NOTE_TEMPLATES[0]
      currentNoteIdRef.current = undefined
      createMutationIdRef.current = makeClientMutationId()
      setCurrentNoteId(undefined)
      setTitle(tpl.defaultTitle)
      setContent(tpl.defaultContent)
      setColor(tpl.defaultColor)
      setFolder(tpl.defaultFolder)
      setNoteType(tpl.type)
      setTagsText('')
      setChecklist(tpl.withChecklist ? [{ id: 'c1', text: '', checked: false }] : [])
      setShowChecklist(Boolean(tpl.withChecklist))
      setPinned(tpl.defaultPinned)
      setReminderLocal('')
      setSaveState('creating')
    }
    editSeqRef.current = 0
    lastSavedSeqRef.current = 0
    setSaveError(null)
    setAiOutput(null)
    setAiPermPrompt(null)
    // Allow autosave only after initial state hydration settles
    const hydrateTimer = setTimeout(() => {
      hydratedRef.current = true
    }, 80)
    return () => clearTimeout(hydrateTimer)
  }, [isOpen, note, initialTemplate])

  const buildPayload = (): NoteSavePayload => ({
    title: title.trim(),
    content,
    tags: tagsText
      .split(',')
      .map((t) => t.trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 12),
    color,
    folder: folder.trim(),
    noteType,
    checklist: checklist.filter((c) => c.text.trim().length > 0),
    pinned,
    reminderAt: safeReminderIso(reminderLocal),
  })

  const hasContent = Boolean(
    title.trim() || content.trim() || checklist.some((c) => c.text.trim().length > 0),
  )

  useEffect(() => {
    latestPayloadRef.current = buildPayload()
    hasContentRef.current = hasContent
  })

  const isSaving = saveState === 'saving_new' || saveState === 'saving_existing'

  const runSingleSave = async (): Promise<Note | null> => {
    if (!hasContentRef.current || !latestPayloadRef.current) return null

    // If a save is already in flight, wait for it to finish first so create & update
    // never execute concurrently for the same note.
    if (inFlightSaveRef.current) {
      const prior = await inFlightSaveRef.current
      if (editSeqRef.current === lastSavedSeqRef.current) {
        return prior
      }
    }

    const seqAtStart = editSeqRef.current
    const existingId = currentNoteIdRef.current
    const basePayload = latestPayloadRef.current
    const payload: NoteSavePayload = existingId
      ? basePayload
      : { ...basePayload, clientMutationId: createMutationIdRef.current }

    setSaveError(null)
    setSaveState(existingId ? 'saving_existing' : 'saving_new')

    let promise: Promise<Note | null> | null = null
    promise = (async (): Promise<Note | null> => {
      try {
        const saved = await onSaveNote(payload, existingId)
        if (saved) {
          currentNoteIdRef.current = saved._id
          setCurrentNoteId(saved._id)
          lastSavedSeqRef.current = Math.max(lastSavedSeqRef.current, seqAtStart)
          if (editSeqRef.current === seqAtStart) {
            setSaveState('saved')
          }
          setSaveError(null)
          return saved
        }
        setSaveState('error')
        setSaveError('Failed to save note. Your changes are preserved — please retry.')
        return null
      } catch (err) {
        setSaveState('error')
        setSaveError(
          err instanceof Error && err.message
            ? err.message
            : 'Failed to save note. Your changes are preserved — please retry.',
        )
        return null
      } finally {
        if (inFlightSaveRef.current === promise) {
          inFlightSaveRef.current = null
        }
      }
    })()

    inFlightSaveRef.current = promise
    const result = await promise

    // If the user edited fields while the save was in flight and the save succeeded,
    // immediately flush the newer edits using the confirmed note ID.
    if (result && editSeqRef.current > lastSavedSeqRef.current && hasContentRef.current) {
      return runSingleSave()
    }
    return result
  }

  const persistNow = async (): Promise<Note | null> => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    return runSingleSave()
  }

  // Debounced autosave
  useEffect(() => {
    if (!isOpen || !hydratedRef.current) return
    editSeqRef.current += 1
    setSaveError(null)

    if (!hasContent) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
      setSaveState(currentNoteIdRef.current ? 'editing' : 'creating')
      return
    }

    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null
      void runSingleSave()
    }, 900)

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, content, color, folder, noteType, tagsText, checklist, pinned, reminderLocal])

  const applyTemplate = (tplType: NoteType) => {
    const tpl = NOTE_TEMPLATES.find((t) => t.type === tplType)
    if (!tpl) return
    setNoteType(tpl.type)
    setColor(tpl.defaultColor)
    if (!folder && tpl.defaultFolder) setFolder(tpl.defaultFolder)
    if (!title && tpl.defaultTitle) setTitle(tpl.defaultTitle)
    if (!content && tpl.defaultContent) setContent(tpl.defaultContent)
    if (tpl.withChecklist) setShowChecklist(true)
    setPinned(tpl.defaultPinned)
  }

  const addChecklistItem = () => {
    if (!newCheckText.trim()) return
    itemCounterRef.current += 1
    setChecklist((prev) => [
      ...prev,
      { id: `chk-${itemCounterRef.current}`, text: newCheckText.trim(), checked: false },
    ])
    setNewCheckText('')
  }

  const setQuickReminder = (hoursAhead: number, hourOfDay?: number) => {
    const d = new Date()
    d.setHours(d.getHours() + hoursAhead)
    if (hourOfDay !== undefined) {
      d.setHours(hourOfDay, 0, 0, 0)
    }
    const pad = (n: number) => String(n).padStart(2, '0')
    setReminderLocal(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
    )
  }

  const runNoteAi = async (
    action: 'improve' | 'summarize' | 'extract_tasks' | 'turn_into_reminder' | 'suggest_title',
  ) => {
    if (aiBusy) return
    setAiBusy(action)
    setAiOutput(null)
    try {
      const res = await fetch('/api/notes/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, title, content }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 403 && data.code === 'AI_PERMISSION_REQUIRED' && data.featurePermissionRequest) {
        setAiPermPrompt({
          action,
          purpose: data.featurePermissionRequest.purpose,
          dataDescription: data.featurePermissionRequest.dataDescription,
        })
        return
      }
      if (!res.ok) {
        toastError(data.error || 'Unable to run Notes AI action.')
        return
      }
      setAiPermPrompt(null)
      if (action === 'suggest_title' && data.result) {
        setTitle(String(data.result).slice(0, 100))
        success('Applied suggested title.')
      } else if (action === 'improve' && data.result) {
        setAiOutput({ action: 'Improved Writing', result: String(data.result) })
      } else {
        setAiOutput({ action: action.replace(/_/g, ' '), result: String(data.result) })
      }
    } catch {
      toastError('Network error calling Notes AI.')
    } finally {
      setAiBusy(null)
    }
  }

  const handleGrantAiAndRetry = async (scope: 'request' | 'conversation') => {
    if (!aiPermPrompt) return
    const pendingAction = aiPermPrompt.action
    try {
      const res = await fetch('/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'grant',
          featureKey: 'notes',
          scope,
          purpose: aiPermPrompt.purpose,
        }),
      })
      if (!res.ok) {
        toastError('Failed to grant Notes AI permission.')
        return
      }
      setAiPermPrompt(null)
      await runNoteAi(pendingAction)
    } catch {
      toastError('Network error granting AI permission.')
    }
  }

  const activeColorMeta = NOTE_COLORS.find((c) => c.key === color) ?? NOTE_COLORS[0]

  const handleExplicitCancel = () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    onClose()
  }

  const handleRequestClose = async () => {
    if (isSaving) return
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = null
    }
    const hasUnsavedChanges =
      hasContentRef.current &&
      (editSeqRef.current > lastSavedSeqRef.current || saveState === 'error')
    if (hasUnsavedChanges) {
      const saved = await persistNow()
      if (!saved) return
    }
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        void handleRequestClose()
      }}
      title={currentNoteId ? 'Edit Sticky Note' : 'New Sticky Note'}
      size="lg"
    >
      <div className={`rounded-2xl border p-4 space-y-3.5 transition-colors ${activeColorMeta.cardClass}`}>
        {/* Top Row: Template + Color Swatches + Pin + Autosave status */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex items-center gap-1.5 flex-wrap">
            {!currentNoteId && (
              <select
                aria-label="Note template"
                value={noteType}
                onChange={(e) => applyTemplate(e.target.value as NoteType)}
                className="text-xs px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] outline-none font-medium"
              >
                {NOTE_TEMPLATES.map((t) => (
                  <option key={t.type} value={t.type}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1.5 px-1">
              {NOTE_COLORS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  title={c.label}
                  aria-label={`Color ${c.label}`}
                  onClick={() => setColor(c.key)}
                  className={`w-5 h-5 rounded-full transition-transform ${
                    color === c.key ? 'scale-115 ring-2 ring-offset-1 ring-[#007AFF]' : 'opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c.swatch }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {isSaving && (
                <span className="inline-flex items-center gap-1">
                  <Loader2 size={11} className="animate-spin" /> Saving…
                </span>
              )}
              {saveState === 'saved' && (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <Check size={11} /> Saved
                </span>
              )}
              {saveState === 'error' && <span className="text-rose-500">Save failed</span>}
            </span>

            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                pinned
                  ? 'bg-[#007AFF] text-white'
                  : 'bg-black/[0.05] dark:bg-white/[0.08] hover:opacity-80'
              }`}
            >
              <Pin size={12} />
              {pinned ? 'Pinned' : 'Pin'}
            </button>
          </div>
        </div>

        {/* Title (optional) */}
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (optional — you can save with content alone)"
          className="w-full bg-transparent text-base font-semibold outline-none placeholder:opacity-50"
          style={{ color: 'var(--text-primary)' }}
          autoFocus
        />

        {/* Content */}
        <textarea
          rows={6}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Jot down a thought, reminder, study point, or quick note..."
          className="w-full bg-transparent text-sm leading-relaxed outline-none resize-y placeholder:opacity-50"
          style={{ color: 'var(--text-primary)' }}
        />

        {/* Optional Checklist */}
        {showChecklist ? (
          <div className="space-y-1.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5">
                <CheckSquare size={13} className="text-[#007AFF]" />
                Checklist
              </span>
              <button
                type="button"
                onClick={() => setShowChecklist(false)}
                className="text-[11px] opacity-65 hover:opacity-100"
              >
                Hide
              </button>
            </div>
            {checklist.map((item) => (
              <div key={item.id} className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setChecklist((prev) =>
                      prev.map((c) => (c.id === item.id ? { ...c, checked: !c.checked } : c)),
                    )
                  }
                  aria-label="Toggle checklist item"
                >
                  {item.checked ? (
                    <CheckSquare size={15} className="text-[#007AFF]" />
                  ) : (
                    <Square size={15} className="opacity-50" />
                  )}
                </button>
                <input
                  type="text"
                  value={item.text}
                  onChange={(e) =>
                    setChecklist((prev) =>
                      prev.map((c) => (c.id === item.id ? { ...c, text: e.target.value } : c)),
                    )
                  }
                  placeholder="Checklist item..."
                  className={`flex-1 bg-transparent outline-none py-1 ${item.checked ? 'line-through opacity-55' : ''}`}
                />
                <button
                  type="button"
                  onClick={() => setChecklist((prev) => prev.filter((c) => c.id !== item.id))}
                  className="opacity-50 hover:text-rose-500"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={newCheckText}
                onChange={(e) => setNewCheckText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addChecklistItem()
                  }
                }}
                placeholder="Add checklist item and press Enter..."
                className="flex-1 text-xs px-2.5 py-1.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] outline-none"
              />
              <button
                type="button"
                onClick={addChecklistItem}
                className="p-1.5 rounded-lg bg-[#007AFF]/12 text-[#007AFF]"
              >
                <Plus size={13} />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowChecklist(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#007AFF] hover:underline"
          >
            <CheckSquare size={13} /> Add Checklist
          </button>
        )}

        {/* Tags, Folder & Reminder */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-xs">
          <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06]">
            <Folder size={13} className="opacity-60 shrink-0" />
            <input
              type="text"
              list="note-folders-datalist"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Folder (e.g. Study, Work)"
              className="w-full bg-transparent outline-none"
            />
            <datalist id="note-folders-datalist">
              {existingFolders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </label>

          <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06]">
            <Tag size={13} className="opacity-60 shrink-0" />
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="Tags (comma separated)"
              className="w-full bg-transparent outline-none"
            />
          </label>
        </div>

        {/* Reminder Picker */}
        <div className="space-y-1.5 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-primary)' }}>
              <Bell size={13} className="text-amber-500" />
              Reminder
            </span>
            <input
              type="datetime-local"
              value={reminderLocal}
              onChange={(e) => setReminderLocal(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] outline-none"
            />
            <button
              type="button"
              onClick={() => setQuickReminder(24, 9)}
              className="px-2 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:opacity-80 text-[11px]"
            >
              Tomorrow 9 AM
            </button>
            <button
              type="button"
              onClick={() => setQuickReminder(3)}
              className="px-2 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] hover:opacity-80 text-[11px]"
            >
              In 3h
            </button>
            {reminderLocal && (
              <button
                type="button"
                onClick={() => setReminderLocal('')}
                className="text-[11px] text-rose-500 hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Optional LifeFlow AI Actions */}
        <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 mr-1">
              <Sparkles size={12} /> LifeFlow AI:
            </span>
            {(
              [
                { id: 'improve', label: 'Improve Writing' },
                { id: 'summarize', label: 'Summarize' },
                { id: 'extract_tasks', label: 'Extract Tasks' },
                { id: 'turn_into_reminder', label: 'Suggest Reminder' },
                { id: 'suggest_title', label: 'Suggest Title' },
              ] as const
            ).map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={Boolean(aiBusy)}
                onClick={() => void runNoteAi(act.id)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors disabled:opacity-50"
              >
                {aiBusy === act.id ? 'Thinking…' : act.label}
              </button>
            ))}
          </div>

          {aiPermPrompt && (
            <div className="rounded-xl p-3 border border-indigo-500/30 bg-indigo-500/[0.07] text-xs space-y-2">
              <p className="font-semibold text-indigo-700 dark:text-indigo-300">
                Permission Required: LifeFlow AI → Notes
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                LifeFlow AI needs your approval to read {aiPermPrompt.dataDescription} ({aiPermPrompt.purpose}).
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleGrantAiAndRetry('request')}
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 text-white"
                >
                  Allow Once
                </button>
                <button
                  type="button"
                  onClick={() => void handleGrantAiAndRetry('conversation')}
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
                >
                  Allow for Session
                </button>
                <button
                  type="button"
                  onClick={() => setAiPermPrompt(null)}
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold opacity-75"
                >
                  Deny
                </button>
              </div>
            </div>
          )}

          {aiOutput && (
            <div className="rounded-xl p-3 bg-white/80 dark:bg-zinc-900/80 border border-black/10 dark:border-white/10 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold capitalize">{aiOutput.action}</span>
                <button type="button" onClick={() => setAiOutput(null)} className="opacity-60 hover:opacity-100">
                  <X size={13} />
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed">{aiOutput.result}</pre>
              {aiOutput.action === 'Improved Writing' && (
                <button
                  type="button"
                  onClick={() => {
                    setContent(aiOutput.result)
                    setAiOutput(null)
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#007AFF] text-white"
                >
                  Replace Note Content
                </button>
              )}
            </div>
          )}
        </div>

        {saveState === 'error' && saveError && (
          <div
            role="alert"
            className="rounded-xl px-3 py-2 text-xs font-medium bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400"
          >
            {saveError}
          </div>
        )}

        {/* Footer */}
        <div className="flex justify-end gap-2 pt-2">
          <GlassButton variant="ghost" disabled={isSaving} onClick={handleExplicitCancel}>
            Close
          </GlassButton>
          <GlassButton
            variant="primary"
            disabled={!hasContent || isSaving}
            onClick={async () => {
              const saved = await persistNow()
              if (saved) onClose()
            }}
          >
            {isSaving ? 'Saving…' : 'Save & Done'}
          </GlassButton>
        </div>
      </div>
    </Modal>
  )
}
