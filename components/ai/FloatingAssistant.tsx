'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Sparkles,
  X,
  Send,
  Trash2,
  ShieldCheck,
  AlertTriangle,
  Calendar,
  CalendarDays,
  CalendarRange,
  GripVertical,
  Paperclip,
  CheckCircle2,
  FolderLock,
} from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { subscribeTabAuthEvents } from '@/lib/auth/session-sync'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import type { AssistantPeriod, PersonalAiContext } from '@/lib/ai/context'
import type { AiProviderStatus } from '@/lib/ai/provider'

interface ChatMessageItem {
  _id: string
  role: 'user' | 'assistant'
  content: string
  period: AssistantPeriod
  mode?: 'ai_provider' | 'summary' | 'unconfigured' | 'provider_error' | 'scoped_refusal'
  createdAt: string
}

const SUGGESTED_QUESTIONS = [
  'Summarize my spending this month',
  'Which budget categories are closest to their limit?',
  'What overdue tasks or active habits need attention?',
  'Summarize my recent notes and accessible vault documents',
]

const MIN_PANEL_WIDTH = 340
const MAX_PANEL_WIDTH = 680
const DEFAULT_PANEL_WIDTH = 420

export function FloatingAssistant() {
  const pathname = usePathname()
  const { error: toastError } = useToast()

  const [open, setOpen] = useState(false)
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH)
  const [period, setPeriod] = useState<AssistantPeriod>('monthly')

  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [authKnownLoggedOut, setAuthKnownLoggedOut] = useState(false)
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [messages, setMessages] = useState<ChatMessageItem[]>([])

  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [pendingAction, setPendingAction] = useState<{
    id: string
    toolName: string
    summary: string
    affectedPreview: string[]
  } | null>(null)
  const [uploadedBatch, setUploadedBatch] = useState<{
    _id: string
    documents: Array<{ filename: string; classifications: string[]; status: string }>
    fields: Array<{ fieldId: string; targetModule: string; fieldName: string; originalValue: unknown; validationStatus: string }>
    conflicts: Array<{ id: string; message: string }>
  } | null>(null)
  const [uploadingDocs, setUploadingDocs] = useState(false)
  const [vaultOpen, setVaultOpen] = useState(false)
  const [vaultDocs, setVaultDocs] = useState<Array<{ _id: string; title: string; extension: string; pinProtected: boolean }>>([])
  const [activeVaultPerms, setActiveVaultPerms] = useState<Array<{ _id: string; documentIds: string[]; scope: string }>>([])
  const [selectedVaultIds, setSelectedVaultIds] = useState<string[]>([])
  const [vaultScope, setVaultScope] = useState<'request' | 'conversation'>('request')

  const scrollEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const resizingRef = useRef(false)

  const syncStateForUser = useCallback(async (targetPeriod: AssistantPeriod, expectedUserId?: string | null) => {
    setLoading(true)
    setErrorText(null)
    try {
      const res = await fetch(`/api/ai-assistant?period=${targetPeriod}`, { cache: 'no-store' })
      if (res.status === 401) {
        setCurrentUserId(null)
        setAuthKnownLoggedOut(true)
        setContext(null)
        setMessages([])
        setOpen(false)
        return
      }
      if (!res.ok) {
        setErrorText('Unable to load your LifeFlow AI context.')
        return
      }
      const data = (await res.json()) as {
        userId: string
        context: PersonalAiContext
        providerStatus: AiProviderStatus
        messages?: ChatMessageItem[]
        pendingActions?: Array<{ id: string; toolName: string; summary: string; affectedPreview: string[] }>
      }
      setAuthKnownLoggedOut(false)
      if (expectedUserId && data.userId !== expectedUserId) {
        setMessages([])
      }
      setCurrentUserId(data.userId)
      setContext(data.context)
      setProviderStatus(data.providerStatus)
      setMessages(Array.isArray(data.messages) ? data.messages : [])
      setPendingAction(data.pendingActions?.[0] ?? null)
    } catch {
      setErrorText('Connection error while reaching LifeFlow AI.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Initialize user identity & load saved panel width per user
  useEffect(() => {
    void syncStateForUser('monthly')
  }, [syncStateForUser])

  useEffect(() => {
    if (!currentUserId || typeof window === 'undefined') return
    try {
      const saved = window.sessionStorage.getItem(`lifeflow:ai-panel-width:${currentUserId}`)
      if (saved) {
        const parsed = Number(saved)
        if (Number.isFinite(parsed) && parsed >= MIN_PANEL_WIDTH && parsed <= MAX_PANEL_WIDTH) {
          setPanelWidth(parsed)
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, [currentUserId])

  // Global custom event & Escape shortcut
  useEffect(() => {
    function handleOpenEvent() {
      setOpen(true)
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && open) {
        setOpen(false)
      }
    }
    window.addEventListener('lifeflow:open-assistant', handleOpenEvent)
    window.addEventListener('keydown', handleKeyDown)
    const unsubAuth = subscribeTabAuthEvents('floating_assistant', (ev) => {
      if (ev.type === 'logout') {
        setAuthKnownLoggedOut(true)
        setOpen(false)
        setCurrentUserId(null)
        setContext(null)
        setMessages([])
      }
    })
    return () => {
      window.removeEventListener('lifeflow:open-assistant', handleOpenEvent)
      window.removeEventListener('keydown', handleKeyDown)
      unsubAuth()
    }
  }, [open])

  // Re-verify active user when opening so conversations never mix between accounts
  useEffect(() => {
    if (!open) return
    void syncStateForUser(period, currentUserId)
    const timer = setTimeout(() => inputRef.current?.focus(), 180)
    return () => clearTimeout(timer)
  }, [open, period, currentUserId, syncStateForUser])

  // Auto-scroll conversation to newest message
  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages.length, sending, open])

  // Panel horizontal drag resize handler (left edge handle)
  useEffect(() => {
    function onPointerMove(e: PointerEvent) {
      if (!resizingRef.current) return
      const maxAllowed = Math.min(MAX_PANEL_WIDTH, window.innerWidth - 48)
      const next = Math.max(MIN_PANEL_WIDTH, Math.min(maxAllowed, window.innerWidth - e.clientX))
      setPanelWidth(next)
      if (currentUserId) {
        try {
          window.sessionStorage.setItem(`lifeflow:ai-panel-width:${currentUserId}`, String(Math.round(next)))
        } catch {
          // Ignore storage access errors
        }
      }
    }
    function onPointerUp() {
      resizingRef.current = false
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [currentUserId])

  const sendMessage = async (opts: { question?: string; summaryOnly?: boolean; targetPeriod?: AssistantPeriod }) => {
    const targetPeriod = opts.targetPeriod ?? period
    const text = opts.summaryOnly
      ? `Generate my ${targetPeriod} LifeFlow summary`
      : (opts.question ?? inputValue).trim()
    if (!text || sending) return

    setSending(true)
    setErrorText(null)
    if (!opts.summaryOnly && !opts.question) {
      setInputValue('')
    }

    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: text,
          period: targetPeriod,
          summaryOnly: opts.summaryOnly === true,
        }),
      })
      const data = (await res.json()) as {
        error?: string
        userId?: string
        context?: PersonalAiContext
        providerStatus?: AiProviderStatus
        messages?: ChatMessageItem[]
        pendingAction?: { id: string; toolName: string; summary: string; affectedPreview: string[] } | null
      }

      if (!res.ok) {
        setErrorText(data.error || 'Request denied by LifeFlow AI.')
        return
      }

      if (data.userId) setCurrentUserId(data.userId)
      if (data.context) setContext(data.context)
      if (data.providerStatus) setProviderStatus(data.providerStatus)
      if (Array.isArray(data.messages)) setMessages(data.messages)
      setPendingAction(data.pendingAction ?? null)
    } catch {
      setErrorText('Failed to communicate with LifeFlow AI.')
    } finally {
      setSending(false)
    }
  }

  const handleConfirmPendingAction = async (decision: 'confirm' | 'cancel') => {
    if (!pendingAction || sending) return
    setSending(true)
    setErrorText(null)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmPendingActionId: pendingAction.id,
          decision,
          idempotencyKey: `confirm_${pendingAction.id}_${decision}`,
          period,
        }),
      })
      const data = (await res.json()) as { error?: string; messages?: ChatMessageItem[] }
      if (!res.ok) {
        setErrorText(data.error || 'Confirmation failed.')
        return
      }
      setPendingAction(null)
      if (Array.isArray(data.messages)) setMessages(data.messages)
    } catch {
      setErrorText('Failed to execute confirmed action.')
    } finally {
      setSending(false)
    }
  }

  const handleDocumentUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || uploadingDocs) return
    setUploadingDocs(true)
    setErrorText(null)
    try {
      const form = new FormData()
      Array.from(fileList).forEach((f) => form.append('files', f))
      const res = await fetch('/api/academic/document-intelligence', { method: 'POST', body: form })
      const data = await res.json()
      if (!res.ok) {
        setErrorText(data.error || 'Document processing failed.')
        return
      }
      setUploadedBatch(data.batch)
    } catch {
      setErrorText('Failed to process uploaded documents.')
    } finally {
      setUploadingDocs(false)
    }
  }

  const loadVaultPermissions = useCallback(async () => {
    try {
      const res = await fetch('/api/vault/ai-permission', { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setVaultDocs(d.vaultDocuments ?? [])
      setActiveVaultPerms(d.activePermissions ?? [])
    } catch {
      // ignore
    }
  }, [])

  const grantVaultAccess = async () => {
    if (selectedVaultIds.length === 0) return
    try {
      const res = await fetch('/api/vault/ai-permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentIds: selectedVaultIds,
          scope: vaultScope,
          purpose: 'Analyze selected Document Vault files in LifeFlow AI',
        }),
      })
      if (!res.ok) {
        const d = await res.json()
        setErrorText(d.error || 'Failed to grant Vault access.')
        return
      }
      setSelectedVaultIds([])
      setVaultOpen(false)
      await loadVaultPermissions()
    } catch {
      setErrorText('Failed to grant Vault access.')
    }
  }

  const revokeVaultAccess = async (permissionId?: string) => {
    try {
      const qs = permissionId ? `?permissionId=${encodeURIComponent(permissionId)}` : ''
      await fetch(`/api/vault/ai-permission${qs}`, { method: 'DELETE' })
      await loadVaultPermissions()
    } catch {
      setErrorText('Failed to revoke Vault access.')
    }
  }

  const handleApproveBatch = async () => {
    if (!uploadedBatch || uploadingDocs) return
    setUploadingDocs(true)
    setErrorText(null)
    try {
      const res = await fetch(`/api/academic/document-intelligence/${uploadedBatch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: `ai_batch_${uploadedBatch._id}_${Date.now()}` }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrorText(data.error || 'Approval commit failed.')
        return
      }
      setUploadedBatch(null)
      await sendMessage({ question: 'Summarize what was just saved from my uploaded academic documents.' })
    } catch {
      setErrorText('Failed to save approved records.')
    } finally {
      setUploadingDocs(false)
    }
  }

  const handleSummaryShortcut = async (targetPeriod: AssistantPeriod) => {
    setPeriod(targetPeriod)
    await sendMessage({ summaryOnly: true, targetPeriod })
  }

  const handleClearHistory = async () => {
    try {
      const res = await fetch('/api/ai-assistant', { method: 'DELETE' })
      if (res.ok) {
        setMessages([])
        setErrorText(null)
      }
    } catch {
      toastError('Unable to clear conversation history.')
    }
  }

  const firstName = context?.userFirstName || 'there'

  if (!pathname?.startsWith('/app') || authKnownLoggedOut) {
    return null
  }

  return (
    <>
      {/* Floating Launcher Icon — bottom-right, unobtrusive across Web & Windows Desktop */}
      <AnimatePresence initial={false}>
        {!open && (
          <motion.button
            type="button"
            data-testid="floating-assistant-launcher"
            initial={{ opacity: 0, scale: 0.9, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={() => setOpen(true)}
            aria-label="Open LifeFlow AI Assistant"
            title="LifeFlow AI Assistant"
            className="more-sheet-hide-fab lf-ai-launcher transition-transform hover:scale-[1.03] active:scale-[0.97]"
            style={{
              position: 'fixed',
              zIndex: 45,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              background: 'var(--glass-panel-bg)',
              borderColor: 'var(--glass-floating-border)',
              color: 'var(--text-primary)',
              backdropFilter: 'blur(var(--glass-floating-blur)) saturate(var(--glass-floating-saturate))',
              WebkitBackdropFilter: 'blur(var(--glass-floating-blur)) saturate(var(--glass-floating-saturate))',
              boxShadow: 'var(--glass-floating-shadow)',
            }}
          >
            <span
              className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 shadow-sm"
              style={{
                background: 'linear-gradient(135deg, #2563EB, #4F46E5)',
                color: '#FFFFFF',
              }}
            >
              <Sparkles size={15} />
            </span>
            <span className="hidden sm:inline text-xs font-semibold tracking-tight pr-0.5">
              LifeFlow AI
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Right-Side Slide-Out Chat Panel (page behind remains visible) */}
      <AnimatePresence>
        {open && (
          <motion.aside
            role="dialog"
            data-testid="floating-assistant-panel"
            aria-label="LifeFlow AI Assistant"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="lf-ai-panel"
            style={{
              '--lf-ai-panel-width': `${panelWidth}px`,
              position: 'fixed',
              top: 0,
              right: 0,
              bottom: 0,
              zIndex: 80,
              width: `min(${panelWidth}px, 100vw)`,
              maxWidth: '100vw',
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--glass-panel-bg)',
              borderColor: 'var(--glass-panel-border)',
              backdropFilter: 'blur(var(--glass-panel-blur)) saturate(var(--glass-panel-saturate))',
              WebkitBackdropFilter: 'blur(var(--glass-panel-blur)) saturate(var(--glass-panel-saturate))',
              boxShadow: 'var(--glass-shadow-xl)',
            } as React.CSSProperties}
          >
            {/* Left-edge Resize Handle (Desktop / Tablet) */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize LifeFlow AI panel"
              onPointerDown={(e) => {
                e.preventDefault()
                resizingRef.current = true
              }}
              className="hidden sm:flex items-center justify-center absolute left-0 top-0 bottom-0 w-2.5 -translate-x-1 cursor-ew-resize group z-10"
              title="Drag to resize panel"
            >
              <div
                className="w-1 h-10 rounded-full opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                style={{ background: 'var(--accent)' }}
              >
                <GripVertical size={10} className="text-white" />
              </div>
            </div>

            {/* Header: Identity + Actions */}
            <div
              className="flex items-center justify-between gap-2 px-4 py-3.5 border-b shrink-0"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    background: 'linear-gradient(135deg, rgba(37,99,235,0.18), rgba(79,70,229,0.22))',
                    color: 'var(--accent)',
                  }}
                >
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-sm font-bold tracking-tight truncate" style={{ color: 'var(--text-primary)' }}>
                      LifeFlow AI
                    </h2>
                    <span
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full glass-subtle shrink-0"
                      style={{ color: 'var(--accent)' }}
                    >
                      Central Agent
                    </span>
                  </div>
                  <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    Personal Data Intelligence
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearHistory()}
                    title="Clear conversation history"
                    aria-label="Clear conversation history"
                    className="p-1.5 rounded-lg hover:opacity-80 transition-opacity"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Close panel (Esc)"
                  aria-label="Close LifeFlow AI panel"
                  className="p-1.5 rounded-lg hover:opacity-80 transition-opacity"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {/* Greeting + Summary Shortcuts */}
            <div className="px-4 py-3 border-b space-y-2.5 shrink-0" style={{ borderColor: 'var(--border)' }}>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Hi <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{firstName}</span> — ask read-only questions about your spending, budgets, tasks, habits, notes, or unlocked documents.
              </p>

              {/* Daily / Weekly / Monthly Summary Shortcuts */}
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'daily' as const, label: 'Daily Summary', Icon: Calendar },
                  { id: 'weekly' as const, label: 'Weekly Summary', Icon: CalendarDays },
                  { id: 'monthly' as const, label: 'Monthly Summary', Icon: CalendarRange },
                ].map(({ id, label, Icon }) => {
                  const active = period === id
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSummaryShortcut(id)}
                      className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl text-[11px] font-semibold transition-all ${
                        active ? 'nav-active-pill text-blue-600' : 'glass-subtle hover:opacity-85'
                      }`}
                    >
                      <Icon size={12} />
                      <span className="truncate">{label.replace(' Summary', '')}</span>
                    </button>
                  )
                })}
              </div>

              {/* External Provider Status Banner */}
              {providerStatus && (
                <div
                  className="flex items-start gap-2 rounded-xl px-2.5 py-2 glass-subtle text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {providerStatus.configured ? (
                    <ShieldCheck size={14} className="text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle size={14} className="text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <span className="leading-snug">
                    {providerStatus.configured
                      ? `Scoped to your account (${providerStatus.model}).`
                      : providerStatus.configurationMessage}
                  </span>
                </div>
              )}

              {/* Explicit Document Vault Privacy Control */}
              <div className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 glass-subtle text-[11px]">
                <span className="flex items-center gap-1.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                  <FolderLock size={13} className={activeVaultPerms.length > 0 ? 'text-amber-500' : 'text-emerald-500'} />
                  {activeVaultPerms.length > 0
                    ? `Vault AI Access: ${activeVaultPerms.reduce((s, p) => s + p.documentIds.length, 0)} doc(s) permitted`
                    : 'Document Vault: Private (AI Denied)'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeVaultPerms.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void revokeVaultAccess()}
                      className="text-[10px] font-semibold text-rose-500 hover:underline"
                    >
                      Revoke
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !vaultOpen
                      setVaultOpen(next)
                      if (next) void loadVaultPermissions()
                    }}
                    className="text-[10px] font-semibold text-indigo-600 hover:underline"
                  >
                    {vaultOpen ? 'Close' : 'Grant Access'}
                  </button>
                </div>
              </div>

              {vaultOpen && (
                <div className="rounded-xl p-2.5 glass-subtle border border-indigo-500/20 space-y-2 text-[11px]">
                  <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Select Vault documents to share with LifeFlow AI:
                  </p>
                  <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    LifeFlow AI will ONLY read the exact files you select below for analysis in this session.
                  </p>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {vaultDocs.length === 0 ? (
                      <p style={{ color: 'var(--text-muted)' }}>No Vault documents found.</p>
                    ) : (
                      vaultDocs.map((d) => (
                        <label key={d._id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedVaultIds.includes(d._id)}
                            onChange={(e) =>
                              setSelectedVaultIds((prev) =>
                                e.target.checked ? [...prev, d._id] : prev.filter((id) => id !== d._id),
                              )
                            }
                          />
                          <span className="truncate">{d.title}.{d.extension}</span>
                        </label>
                      ))
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <select
                      value={vaultScope}
                      onChange={(e) => setVaultScope(e.target.value as 'request' | 'conversation')}
                      className="glass-input px-2 py-1 rounded-lg text-[10px]"
                    >
                      <option value="request">This request (10 min)</option>
                      <option value="conversation">Current conversation (2 hr)</option>
                    </select>
                    <button
                      type="button"
                      disabled={selectedVaultIds.length === 0}
                      onClick={() => void grantVaultAccess()}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-semibold text-white bg-indigo-600 disabled:opacity-45"
                    >
                      Approve Selected
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Conversation Stream */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
              {loading && messages.length === 0 ? (
                <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  Loading your LifeFlow context...
                </div>
              ) : messages.length === 0 ? (
                <div className="py-6 space-y-4">
                  <div className="p-3.5 rounded-2xl glass-subtle text-center space-y-1.5">
                    <Sparkles size={20} className="mx-auto text-blue-500" />
                    <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      Your personal LifeFlow conversation is empty
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Tap a Daily/Weekly/Monthly shortcut above or pick a question below.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                      Suggested Questions
                    </p>
                    {SUGGESTED_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={sending}
                        onClick={() => void sendMessage({ question: q })}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs glass-subtle hover:opacity-85 transition-opacity"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user'
                    return (
                      <div key={msg._id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                            isUser ? 'text-white whitespace-pre-wrap' : 'glass-subtle'
                          }`}
                          style={
                            isUser
                              ? { background: 'var(--accent)' }
                              : { color: 'var(--text-primary)' }
                          }
                        >
                          {!isUser && msg.mode && (
                            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold opacity-75">
                              <span>
                                {msg.mode === 'summary'
                                  ? `${msg.period} Summary`
                                  : msg.mode === 'ai_provider'
                                    ? 'LifeFlow AI'
                                    : msg.mode === 'scoped_refusal'
                                      ? 'Scope Notice'
                                      : msg.mode === 'provider_error'
                                        ? 'Provider Error'
                                        : 'Configuration Notice'}
                              </span>
                            </div>
                          )}
                          {isUser ? msg.content : <AiMarkdownMessage content={msg.content} compact />}
                        </div>
                      </div>
                    )
                  })}
                  {sending && (
                    <div className="flex justify-start">
                      <div className="rounded-2xl px-3.5 py-2.5 glass-subtle text-xs" style={{ color: 'var(--text-muted)' }}>
                        Analyzing your LifeFlow records...
                      </div>
                    </div>
                  )}
                </>
              )}

              {errorText && (
                <div
                  className="rounded-xl px-3 py-2 text-xs border border-red-500/30 bg-red-500/10"
                  style={{ color: 'var(--danger, #ef4444)' }}
                >
                  {errorText}
                </div>
              )}

              {pendingAction && (
                <div className="rounded-2xl p-3 border border-amber-500/35 bg-amber-500/[0.08] space-y-2 text-xs">
                  <p className="font-semibold text-amber-700 dark:text-amber-300">{pendingAction.summary}</p>
                  {pendingAction.affectedPreview.length > 0 && (
                    <ul className="list-disc pl-4 text-[11px] opacity-85">
                      {pendingAction.affectedPreview.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleConfirmPendingAction('confirm')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-white bg-indigo-600 hover:opacity-90"
                    >
                      Confirm &amp; Execute
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleConfirmPendingAction('cancel')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold glass-subtle"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {uploadedBatch && (
                <div className="rounded-2xl p-3 border border-indigo-500/30 bg-indigo-500/[0.07] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1">
                      <CheckCircle2 size={13} className="text-indigo-500" />
                      Extracted {uploadedBatch.fields.length} field(s) from {uploadedBatch.documents.length} file(s)
                    </span>
                    <button
                      type="button"
                      onClick={() => setUploadedBatch(null)}
                      className="text-[10px] opacity-70 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Modules: {Array.from(new Set(uploadedBatch.fields.map((f) => f.targetModule))).join(', ') || 'none'}
                    {uploadedBatch.conflicts.length > 0 ? ` · ${uploadedBatch.conflicts.length} conflict(s) require attention` : ''}
                  </p>
                  <button
                    type="button"
                    disabled={uploadingDocs || uploadedBatch.conflicts.length > 0}
                    onClick={() => void handleApproveBatch()}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-semibold text-white bg-indigo-600 disabled:opacity-50"
                  >
                    {uploadingDocs ? 'Saving...' : 'Approve & Save to Academic Modules'}
                  </button>
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>

            {/* Suggested Quick Prompts Strip when conversation already has messages */}
            {messages.length > 0 && (
              <div className="px-4 py-1.5 flex gap-1.5 overflow-x-auto border-t shrink-0" style={{ borderColor: 'var(--border)' }}>
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sending}
                    onClick={() => void sendMessage({ question: q })}
                    className="px-2.5 py-1 rounded-full text-[11px] glass-subtle whitespace-nowrap hover:opacity-80 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {/* Input Composer */}
            <div className="p-3 border-t shrink-0 space-y-1.5" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-end gap-2">
                <label
                  title="Upload academic PDFs or images"
                  className="h-9 w-9 rounded-xl glass-subtle flex items-center justify-center cursor-pointer shrink-0 hover:opacity-85"
                >
                  <Paperclip size={15} />
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    className="hidden"
                    disabled={uploadingDocs}
                    onChange={(e) => void handleDocumentUpload(e.target.files)}
                  />
                </label>
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void sendMessage({})
                    }
                  }}
                  placeholder="Ask or command LifeFlow AI (tasks, finances, timetable, flashcards, docs)..."
                  className="glass-input flex-1 px-3 py-2 rounded-xl text-xs resize-none"
                />
                <button
                  type="button"
                  disabled={sending || !inputValue.trim()}
                  onClick={() => void sendMessage({})}
                  aria-label="Send message"
                  className="h-9 w-9 rounded-xl flex items-center justify-center text-white shrink-0 transition-opacity disabled:opacity-45"
                  style={{ background: 'var(--accent)' }}
                >
                  <Send size={15} />
                </button>
              </div>
              <p className="text-[10px] text-center" style={{ color: 'var(--text-muted)' }}>
                Strictly scoped to your account • Never modifies records
              </p>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  )
}
