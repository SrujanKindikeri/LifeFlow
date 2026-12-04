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
} from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { subscribeTabAuthEvents } from '@/lib/auth/session-sync'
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
      }
      setAuthKnownLoggedOut(false)
      if (expectedUserId && data.userId !== expectedUserId) {
        setMessages([])
      }
      setCurrentUserId(data.userId)
      setContext(data.context)
      setProviderStatus(data.providerStatus)
      setMessages(Array.isArray(data.messages) ? data.messages : [])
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
      }

      if (!res.ok) {
        setErrorText(data.error || 'Request denied by LifeFlow AI.')
        return
      }

      if (data.userId) setCurrentUserId(data.userId)
      if (data.context) setContext(data.context)
      if (data.providerStatus) setProviderStatus(data.providerStatus)
      if (Array.isArray(data.messages)) setMessages(data.messages)
    } catch {
      setErrorText('Failed to communicate with LifeFlow AI.')
    } finally {
      setSending(false)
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
                      Read-Only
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
                      : 'Summary shortcuts are live. Configure AI_ASSISTANT_* env vars for open-ended Q&A.'}
                  </span>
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
                          className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                            isUser ? 'text-white' : 'glass-subtle'
                          }`}
                          style={
                            isUser
                              ? { background: 'var(--accent)' }
                              : { color: 'var(--text-primary)' }
                          }
                        >
                          {!isUser && msg.mode && (
                            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold opacity-75">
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
                          {msg.content}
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
                  placeholder="Ask about your finances, tasks, habits, or docs..."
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
