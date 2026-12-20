'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Sparkles,
  X,
  Send,
  Trash2,
  AlertTriangle,
  Maximize2,
  Minimize2,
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

export function FloatingAssistant({ defaultOpen = false }: { defaultOpen?: boolean } = {}) {
  const pathname = usePathname()
  const { error: toastError } = useToast()

  const [open, setOpen] = useState(defaultOpen)
  const [expanded, setExpanded] = useState(false)
  const period: AssistantPeriod = 'monthly'

  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [authKnownLoggedOut, setAuthKnownLoggedOut] = useState(false)
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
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
  const [vaultPermissionRequest, setVaultPermissionRequest] = useState<{
    documents: Array<{ id: string; title: string; extension: string }>
    operation: string
    purpose: string
    scope: 'request' | 'conversation'
  } | null>(null)
  const [lastVaultQuestion, setLastVaultQuestion] = useState<string>('')
  const [featurePermissionRequest, setFeaturePermissionRequest] = useState<{
    featureKey: string
    featureLabel: string
    operation: string
    purpose: string
    dataDescription: string
  } | null>(null)
  const [lastFeatureQuestion, setLastFeatureQuestion] = useState<string>('')

  const scrollEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const tempCounterRef = useRef(0)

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
        activeConversationId?: string | null
        messages?: ChatMessageItem[]
        pendingActions?: Array<{ id: string; toolName: string; summary: string; affectedPreview: string[] }>
      }
      setAuthKnownLoggedOut(false)
      if (expectedUserId && data.userId !== expectedUserId) {
        setMessages([])
        setActiveConversationId(null)
      }
      setCurrentUserId(data.userId)
      setContext(data.context)
      setProviderStatus(data.providerStatus)
      setActiveConversationId(data.activeConversationId ?? null)
      setMessages(Array.isArray(data.messages) ? data.messages : [])
      setPendingAction(data.pendingActions?.[0] ?? null)
    } catch {
      setErrorText('Connection error while reaching LifeFlow AI.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Re-verify active user and load AI context only when the assistant is opened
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

  const sendMessage = async (opts: { question?: string; summaryOnly?: boolean; targetPeriod?: AssistantPeriod }) => {
    const targetPeriod = opts.targetPeriod ?? period
    const text = opts.summaryOnly
      ? `Generate my ${targetPeriod} LifeFlow summary`
      : (opts.question ?? inputValue).trim()
    if (!text || sending) return

    tempCounterRef.current += 1
    const optimisticUserMsg: ChatMessageItem = {
      _id: `temp-user-${tempCounterRef.current}`,
      role: 'user',
      content: text,
      period: targetPeriod,
      createdAt: new Date().toISOString(),
    }

    setMessages((prev) => [...prev, optimisticUserMsg])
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
          ...(activeConversationId ? { conversationId: activeConversationId } : {}),
        }),
      })
      const data = (await res.json()) as {
        error?: string
        userId?: string
        conversationId?: string
        activeConversationId?: string
        context?: PersonalAiContext
        providerStatus?: AiProviderStatus
        messages?: ChatMessageItem[]
        pendingAction?: { id: string; toolName: string; summary: string; affectedPreview: string[] } | null
        vaultPermissionRequest?: {
          documents: Array<{ id: string; title: string; extension: string }>
          operation: string
          purpose: string
          scope: 'request' | 'conversation'
        } | null
        featurePermissionRequest?: {
          featureKey: string
          featureLabel: string
          operation: string
          purpose: string
          dataDescription: string
        } | null
      }

      if (!res.ok) {
        setErrorText(data.error || 'Request denied by LifeFlow AI.')
        return
      }

      if (data.userId) setCurrentUserId(data.userId)
      if (data.activeConversationId ?? data.conversationId) {
        setActiveConversationId(data.activeConversationId ?? data.conversationId ?? null)
      }
      if (data.context) setContext(data.context)
      if (data.providerStatus) setProviderStatus(data.providerStatus)
      if (Array.isArray(data.messages)) setMessages(data.messages)
      setPendingAction(data.pendingAction ?? null)
      if (data.vaultPermissionRequest) {
        setVaultPermissionRequest(data.vaultPermissionRequest)
        setLastVaultQuestion(text)
      } else {
        setVaultPermissionRequest(null)
      }
      if (data.featurePermissionRequest) {
        setFeaturePermissionRequest(data.featurePermissionRequest)
        setLastFeatureQuestion(text)
      } else {
        setFeaturePermissionRequest(null)
      }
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

  const handleFeaturePermissionDecision = async (
    decision: 'allow' | 'deny',
    scopeOverride?: 'request' | 'conversation',
  ) => {
    if (!featurePermissionRequest || sending) return
    setSending(true)
    setErrorText(null)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          featurePermissionDecision: {
            decision,
            featureKey: featurePermissionRequest.featureKey,
            operation: featurePermissionRequest.operation,
            purpose: featurePermissionRequest.purpose,
            scope: scopeOverride ?? 'request',
            originalQuestion: decision === 'allow' ? lastFeatureQuestion : undefined,
          },
        }),
      })
      const data = (await res.json()) as {
        error?: string
        messages?: ChatMessageItem[]
        featurePermissionRequest?: typeof featurePermissionRequest
      }
      if (!res.ok) {
        setErrorText(data.error || 'Failed to process feature AI permission.')
        return
      }
      if (Array.isArray(data.messages)) setMessages(data.messages)
      setFeaturePermissionRequest(data.featurePermissionRequest ?? null)
    } catch {
      setErrorText('Failed to update feature AI permission.')
    } finally {
      setSending(false)
    }
  }

  const handleVaultPermissionDecision = async (
    decision: 'allow' | 'deny',
    scopeOverride?: 'request' | 'conversation',
  ) => {
    if (!vaultPermissionRequest || sending) return
    setSending(true)
    setErrorText(null)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          vaultPermissionDecision: {
            decision,
            documentIds: vaultPermissionRequest.documents.map((d) => d.id),
            operation: vaultPermissionRequest.operation,
            purpose: vaultPermissionRequest.purpose,
            scope: scopeOverride ?? vaultPermissionRequest.scope,
            originalQuestion: decision === 'allow' ? lastVaultQuestion : undefined,
          },
        }),
      })
      const data = (await res.json()) as {
        error?: string
        messages?: ChatMessageItem[]
        vaultPermissionRequest?: typeof vaultPermissionRequest
      }
      if (!res.ok) {
        setErrorText(data.error || 'Failed to process Document Vault permission.')
        return
      }
      if (Array.isArray(data.messages)) setMessages(data.messages)
      setVaultPermissionRequest(data.vaultPermissionRequest ?? null)
    } catch {
      setErrorText('Failed to update Document Vault permission.')
    } finally {
      setSending(false)
    }
  }

  const handleApproveBatch = async () => {
    if (!uploadedBatch || uploadingDocs) return
    setUploadingDocs(true)
    setErrorText(null)
    try {
      tempCounterRef.current += 1
      const res = await fetch(`/api/academic/document-intelligence/${uploadedBatch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: `ai_batch_${uploadedBatch._id}_${tempCounterRef.current}`,
        }),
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

  const handleClearHistory = async () => {
    try {
      const url = activeConversationId
        ? `/api/ai-assistant?conversationId=${encodeURIComponent(activeConversationId)}`
        : '/api/ai-assistant'
      const res = await fetch(url, { method: 'DELETE' })
      if (res.ok) {
        setActiveConversationId(null)
        setMessages([])
        setErrorText(null)
      }
    } catch {
      toastError('Unable to clear conversation history.')
    }
  }

  const firstName = context?.userFirstName || 'there'

  if (!pathname?.startsWith('/app') || pathname === '/app/assistant' || authKnownLoggedOut) {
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
            aria-label="Open LifeFlow AI"
            title="LifeFlow AI"
            className="more-sheet-hide-fab lf-ai-launcher w-[58px] h-[58px] justify-center lg:w-auto lg:h-auto lg:px-3.5 lg:py-2 lg:gap-2 rounded-full border border-white/30 dark:border-white/15 transition-all duration-150 hover:scale-[1.04] active:scale-[0.94]"
            style={{
              position: 'fixed',
              zIndex: 45,
              display: 'inline-flex',
              alignItems: 'center',
              background: 'var(--glass-panel-bg)',
              borderColor: 'var(--glass-floating-border)',
              color: 'var(--text-primary)',
              backdropFilter: 'blur(var(--glass-floating-blur)) saturate(var(--glass-floating-saturate))',
              WebkitBackdropFilter: 'blur(var(--glass-floating-blur)) saturate(var(--glass-floating-saturate))',
              boxShadow: 'var(--glass-floating-shadow)',
            }}
          >
            <span
              className="w-10 h-10 lg:w-7 lg:h-7 rounded-full flex items-center justify-center shrink-0 shadow-sm"
              style={{
                background: 'linear-gradient(135deg, #2563EB 0%, #6366F1 60%, #8B5CF6 100%)',
                color: '#FFFFFF',
              }}
            >
              <Sparkles size={20} className="lg:w-[15px] lg:h-[15px]" />
            </span>
            <span className="hidden lg:inline text-xs font-semibold tracking-tight pr-0.5">
              LifeFlow AI
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Instagram DM-Style Floating Chat Panel (bottom-right, unobtrusive) */}
      <AnimatePresence>
        {open && (
          <motion.aside
            role="dialog"
            data-testid="floating-assistant-panel"
            aria-label="LifeFlow AI Assistant"
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 20 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            className={`fixed z-[80] flex flex-col rounded-2xl border overflow-hidden transition-[width,height] duration-200 ${
              expanded
                ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 left-3 sm:left-auto sm:bottom-4 sm:right-4 sm:w-[460px] h-[85dvh] sm:h-[640px]'
                : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 left-3 sm:left-auto sm:bottom-4 sm:right-4 sm:w-[380px] h-[78dvh] max-h-[560px] sm:h-[520px]'
            }`}
            style={{
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 'calc(100dvh - 24px)',
              background: 'var(--glass-panel-bg)',
              borderColor: 'var(--glass-panel-border)',
              backdropFilter: 'blur(var(--glass-panel-blur)) saturate(var(--glass-panel-saturate))',
              WebkitBackdropFilter: 'blur(var(--glass-panel-blur)) saturate(var(--glass-panel-saturate))',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.22), 0 0 0 1px rgba(255,255,255,0.08)',
            }}
          >
            {/* Compact DM Header */}
            <div
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b shrink-0"
              style={{ borderColor: 'var(--border)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative shrink-0">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center shadow-xs"
                    style={{
                      background: 'linear-gradient(135deg, #2563EB, #4F46E5)',
                      color: '#FFFFFF',
                    }}
                  >
                    <Sparkles size={15} />
                  </div>
                  <span
                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-zinc-900"
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[13px] font-semibold tracking-tight truncate" style={{ color: 'var(--text-primary)' }}>
                    LifeFlow AI
                  </h2>
                  <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    Personal Intelligence · Active
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearHistory()}
                    title="Clear conversation history"
                    aria-label="Clear conversation history"
                    className="p-1.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  title={expanded ? 'Compact view' : 'Expand chat'}
                  aria-label={expanded ? 'Compact LifeFlow AI chat' : 'Expand LifeFlow AI chat'}
                  className="hidden sm:inline-flex p-1.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Close chat (Esc)"
                  aria-label="Close LifeFlow AI panel"
                  className="p-1.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {providerStatus && !providerStatus.configured && (
              <div
                className="mx-3 mt-2.5 flex items-start gap-2 rounded-xl px-2.5 py-2 glass-subtle text-[11px] shrink-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                <AlertTriangle size={14} className="text-amber-500 shrink-0 mt-0.5" />
                <span className="leading-snug">{providerStatus.configurationMessage}</span>
              </div>
            )}

            {/* DM Conversation Stream */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-2.5">
              {loading && messages.length === 0 ? (
                <div className="py-12 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  Loading your LifeFlow context...
                </div>
              ) : messages.length === 0 ? (
                <div className="py-4 space-y-3.5">
                  <div className="text-center space-y-1.5 px-2">
                    <div
                      className="w-12 h-12 mx-auto rounded-full flex items-center justify-center shadow-sm"
                      style={{
                        background: 'linear-gradient(135deg, #2563EB, #4F46E5)',
                        color: '#FFFFFF',
                      }}
                    >
                      <Sparkles size={22} />
                    </div>
                    <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      Hi {firstName}, how can I help?
                    </p>
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                      Ask about spending, budgets, tasks, habits, notes, academics, or permitted Vault docs.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    {SUGGESTED_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={sending}
                        onClick={() => void sendMessage({ question: q })}
                        className="w-full text-left px-3 py-2 rounded-2xl text-xs bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] transition-colors"
                        style={{ color: 'var(--text-primary)' }}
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
                      <div key={msg._id} className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}>
                        {!isUser && (
                          <div
                            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mb-0.5"
                            style={{
                              background: 'linear-gradient(135deg, #2563EB, #4F46E5)',
                              color: '#FFFFFF',
                            }}
                          >
                            <Sparkles size={11} />
                          </div>
                        )}
                        <div
                          className={`max-w-[82%] px-3.5 py-2 text-xs leading-relaxed ${
                            isUser
                              ? 'text-white whitespace-pre-wrap rounded-2xl rounded-br-sm'
                              : 'rounded-2xl rounded-bl-sm bg-black/[0.05] dark:bg-white/[0.08]'
                          }`}
                          style={
                            isUser
                              ? { background: 'var(--accent)' }
                              : { color: 'var(--text-primary)' }
                          }
                        >
                          {isUser ? msg.content : <AiMarkdownMessage content={msg.content} compact />}
                        </div>
                      </div>
                    )
                  })}
                  {sending && (
                    <div className="flex items-end gap-2 justify-start">
                      <div
                        className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 mb-0.5"
                        style={{
                          background: 'linear-gradient(135deg, #2563EB, #4F46E5)',
                          color: '#FFFFFF',
                        }}
                      >
                        <Sparkles size={11} />
                      </div>
                      <div
                        className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 bg-black/[0.05] dark:bg-white/[0.08] flex items-center gap-1"
                        aria-label="LifeFlow AI is typing"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60 animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60 animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60 animate-bounce" style={{ animationDelay: '300ms' }} />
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

              {featurePermissionRequest && (
                <div className="rounded-2xl p-3 border border-indigo-500/35 bg-indigo-500/[0.08] space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                    <Sparkles size={14} />
                    <span>AI Permission Required: {featurePermissionRequest.featureLabel}</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <strong>Data:</strong> {featurePermissionRequest.dataDescription}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <strong>Purpose:</strong> {featurePermissionRequest.purpose}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleFeaturePermissionDecision('allow', 'request')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-white bg-indigo-600 hover:opacity-90"
                    >
                      Allow Once
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleFeaturePermissionDecision('allow', 'conversation')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-indigo-600 glass-subtle hover:opacity-90"
                    >
                      Allow for Conversation
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleFeaturePermissionDecision('deny')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-rose-500 glass-subtle hover:opacity-90"
                    >
                      Deny
                    </button>
                  </div>
                </div>
              )}

              {vaultPermissionRequest && (
                <div className="rounded-2xl p-3 border border-indigo-500/35 bg-indigo-500/[0.08] space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
                    <FolderLock size={14} />
                    <span>Document Vault Permission Required</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <strong>Operation:</strong> {vaultPermissionRequest.operation}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <strong>Purpose:</strong> {vaultPermissionRequest.purpose}
                  </p>
                  <ul className="list-disc pl-4 text-[11px] opacity-90">
                    {vaultPermissionRequest.documents.map((doc) => (
                      <li key={doc.id}>
                        {doc.title}.{doc.extension}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleVaultPermissionDecision('allow', 'request')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-white bg-indigo-600 hover:opacity-90"
                    >
                      Allow
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleVaultPermissionDecision('allow', 'conversation')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-indigo-600 glass-subtle hover:opacity-90"
                    >
                      Allow for Conversation
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleVaultPermissionDecision('deny')}
                      className="px-3 py-1 rounded-xl text-[11px] font-semibold text-rose-500 glass-subtle hover:opacity-90"
                    >
                      Deny
                    </button>
                  </div>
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

            {/* Instagram DM-Style Pill Input Composer */}
            <div className="p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:pb-2.5 shrink-0">
              <div
                className="flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 bg-black/[0.03] dark:bg-white/[0.05]"
                style={{ borderColor: 'var(--border)' }}
              >
                <label
                  title="Upload academic PDFs or images"
                  className="h-7 w-7 rounded-full flex items-center justify-center cursor-pointer shrink-0 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                  style={{ color: 'var(--text-muted)' }}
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
                  rows={1}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void sendMessage({})
                    }
                  }}
                  placeholder="Message LifeFlow AI..."
                  className="flex-1 bg-transparent text-xs outline-none resize-none py-1 max-h-24"
                  style={{ color: 'var(--text-primary)' }}
                />
                <button
                  type="button"
                  disabled={sending || !inputValue.trim()}
                  onClick={() => void sendMessage({})}
                  aria-label="Send message"
                  className="h-7 w-7 rounded-full flex items-center justify-center text-white shrink-0 transition-all disabled:opacity-35"
                  style={{ background: 'var(--accent)' }}
                >
                  <Send size={13} />
                </button>
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  )
}
