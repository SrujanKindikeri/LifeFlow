'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Sparkles,
  Send,
  Plus,
  Search,
  MoreHorizontal,
  Pencil,
  Trash2,
  Copy,
  Check,
  RotateCcw,
  PanelLeftClose,
  PanelLeftOpen,
  MessageSquare,
  AlertTriangle,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Paperclip,
  Camera,
  X,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import type { AssistantPeriod } from '@/lib/ai/context'
import type { AiProviderStatus } from '@/lib/ai/provider'

interface VaultPermissionReq {
  documents: Array<{ id: string; title: string; extension: string }>
  operation: string
  purpose: string
  scope: 'request' | 'conversation'
}

interface ConversationSummary {
  _id: string
  title: string
  createdAt: string
  updatedAt: string
  expiresAt: string
}

interface ChatAttachmentItem {
  id: string
  name: string
  extension: string
  mimeType: string
  sizeBytes: number
  previewUrl?: string
}

interface ChatMessageItem {
  _id: string
  role: 'user' | 'assistant'
  content: string
  period: AssistantPeriod
  mode?: 'ai_provider' | 'summary' | 'unconfigured' | 'provider_error' | 'scoped_refusal'
  editedAt?: string | null
  attachments?: ChatAttachmentItem[]
  createdAt: string
}

const ACCEPTED_ATTACHMENT_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'pdf',
  'doc',
  'docx',
  'txt',
  'xls',
  'xlsx',
  'csv',
  'ppt',
  'pptx',
])
const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isImageMime(mime: string, ext: string): boolean {
  return mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext.toLowerCase())
}

interface PendingActionReq {
  id: string
  toolName: string
  summary: string
  affectedPreview: string[]
}

interface AssistantApiResponse {
  error?: string
  conversationId?: string
  activeConversationId?: string | null
  conversations?: ConversationSummary[]
  messages?: ChatMessageItem[]
  providerStatus?: AiProviderStatus
  vaultPermissionRequest?: VaultPermissionReq | null
  pendingAction?: PendingActionReq | null
  workUpcomingUpdated?: boolean
}

function notifyWorkUpcomingUpdated() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent('lifeflow:work-upcoming-updated'))
  try {
    localStorage.setItem('lifeflow_work_upcoming_refresh', String(Date.now()))
  } catch {
    // Non-fatal
  }
}

const EXAMPLE_PROMPTS = [
  'Help me understand a difficult academic topic.',
  'Summarize my upcoming assignments and deadlines.',
  'Analyze my tasks and habits.',
  'Help me organize my study schedule.',
  'Summarize my recent notes.',
]

function groupConversationsByDate(convs: ConversationSummary[]): Array<{
  label: string
  items: ConversationSummary[]
}> {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86_400_000
  const sevenDaysAgo = startOfToday - 7 * 86_400_000

  const today: ConversationSummary[] = []
  const yesterday: ConversationSummary[] = []
  const week: ConversationSummary[] = []
  const older: ConversationSummary[] = []

  for (const c of convs) {
    const t = new Date(c.createdAt).getTime()
    if (t >= startOfToday) today.push(c)
    else if (t >= startOfYesterday) yesterday.push(c)
    else if (t >= sevenDaysAgo) week.push(c)
    else older.push(c)
  }

  return [
    { label: 'Today', items: today },
    { label: 'Yesterday', items: yesterday },
    { label: 'Previous 7 Days', items: week },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0)
}

const ACTIVE_CONV_STORAGE_KEY = 'lifeflow:ai:activeConversationId'

function persistActiveConversationId(convId: string | null) {
  if (typeof window === 'undefined') return
  try {
    if (convId) {
      window.localStorage.setItem(ACTIVE_CONV_STORAGE_KEY, convId)
    } else {
      window.localStorage.removeItem(ACTIVE_CONV_STORAGE_KEY)
    }
    const url = new URL(window.location.href)
    if (convId) url.searchParams.set('c', convId)
    else url.searchParams.delete('c')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // ignore storage/history errors
  }
}

export function AssistantClient() {
  const { error: toastError, success: toastSuccess } = useToast()

  const period: AssistantPeriod = 'monthly'
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessageItem[]>([])
  const [loadingInitial, setLoadingInitial] = useState(true)

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const [menuConvId, setMenuConvId] = useState<string | null>(null)
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deletingConvId, setDeletingConvId] = useState<string | null>(null)

  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [preEditDraft, setPreEditDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [streamingText, setStreamingText] = useState<string | null>(null)
  const [failedPromptToRetry, setFailedPromptToRetry] = useState<string | null>(null)
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentItem[]>([])
  const [uploadingFiles, setUploadingFiles] = useState(false)
  const [uploadProgressPct, setUploadProgressPct] = useState(0)
  const [dragActive, setDragActive] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null)

  const [vaultPermissionRequest, setVaultPermissionRequest] = useState<VaultPermissionReq | null>(null)
  const [lastVaultQuestion, setLastVaultQuestion] = useState('')
  const [pendingAction, setPendingAction] = useState<PendingActionReq | null>(null)

  const chatScrollEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const dragDepthRef = useRef(0)
  const tempMsgIdRef = useRef(0)

  // Prevent browser/Electron default file-opening navigation when dropping files anywhere
  useEffect(() => {
    const preventNav = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
      }
    }
    const resetDrag = () => {
      dragDepthRef.current = 0
      setDragActive(false)
    }
    window.addEventListener('dragover', preventNav)
    window.addEventListener('drop', preventNav)
    window.addEventListener('drop', resetDrag)
    window.addEventListener('dragend', resetDrag)
    window.addEventListener('blur', resetDrag)
    return () => {
      window.removeEventListener('dragover', preventNav)
      window.removeEventListener('drop', preventNav)
      window.removeEventListener('drop', resetDrag)
      window.removeEventListener('dragend', resetDrag)
      window.removeEventListener('blur', resetDrag)
    }
  }, [])

  const loadWorkspace = useCallback(
    async (conversationId?: string | null, isNewChat = false) => {
      setLoadingInitial(true)
      setErrorBanner(null)
      try {
        const qs = new URLSearchParams({ period })
        if (isNewChat) qs.set('newChat', '1')
        else if (conversationId) qs.set('conversationId', conversationId)

        const res = await fetch(`/api/ai-assistant?${qs.toString()}`, { cache: 'no-store' })
        if (res.status === 404 && conversationId) {
          persistActiveConversationId(null)
          const fallbackRes = await fetch(`/api/ai-assistant?period=${period}`, { cache: 'no-store' })
          if (fallbackRes.ok) {
            const fallbackData = (await fallbackRes.json()) as AssistantApiResponse
            if (fallbackData.providerStatus) setProviderStatus(fallbackData.providerStatus)
            if (Array.isArray(fallbackData.conversations)) setConversations(fallbackData.conversations)
            const nextId = fallbackData.activeConversationId ?? null
            setActiveConversationId(nextId)
            persistActiveConversationId(nextId)
            if (Array.isArray(fallbackData.messages)) setMessages(fallbackData.messages)
            return
          }
        }
        if (!res.ok) {
          setErrorBanner('Unable to load LifeFlow AI conversations.')
          return
        }
        const data = (await res.json()) as AssistantApiResponse
        if (data.providerStatus) setProviderStatus(data.providerStatus)
        if (Array.isArray(data.conversations)) setConversations(data.conversations)
        const resolvedId = isNewChat ? null : (data.activeConversationId ?? null)
        setActiveConversationId(resolvedId)
        persistActiveConversationId(resolvedId)
        if (Array.isArray(data.messages)) setMessages(data.messages)
      } catch {
        setErrorBanner('Connection error while loading LifeFlow AI.')
      } finally {
        setLoadingInitial(false)
      }
    },
    [],
  )

  useEffect(() => {
    let savedId: string | null = null
    if (typeof window !== 'undefined') {
      try {
        const fromUrl = new URLSearchParams(window.location.search).get('c')
        savedId = fromUrl || window.localStorage.getItem(ACTIVE_CONV_STORAGE_KEY)
      } catch {
        savedId = null
      }
    }
    void loadWorkspace(savedId, false)
  }, [loadWorkspace])

  useEffect(() => {
    chatScrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, asking])

  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [question])

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter((c) => c.title.toLowerCase().includes(q))
  }, [conversations, searchQuery])

  const groupedConversations = useMemo(
    () => groupConversationsByDate(filteredConversations),
    [filteredConversations],
  )

  const handleNewChat = () => {
    if (asking) return
    setActiveConversationId(null)
    persistActiveConversationId(null)
    setMessages([])
    setVaultPermissionRequest(null)
    setErrorBanner(null)
    setMenuConvId(null)
    setMobileDrawerOpen(false)
    composerRef.current?.focus()
  }

  const handleSelectConversation = async (convId: string) => {
    if (asking || renamingConvId === convId) return
    setMenuConvId(null)
    setConfirmDeleteId(null)
    setMobileDrawerOpen(false)
    await loadWorkspace(convId, false)
  }

  const handleRenameSubmit = async (convId: string) => {
    const trimmed = renameDraft.trim()
    if (!trimmed) {
      setRenamingConvId(null)
      return
    }
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: convId, title: trimmed }),
      })
      if (!res.ok) {
        toastError('Unable to rename conversation.')
        return
      }
      const data = (await res.json()) as { conversations?: ConversationSummary[] }
      if (Array.isArray(data.conversations)) setConversations(data.conversations)
      setRenamingConvId(null)
      toastSuccess('Conversation renamed.')
    } catch {
      toastError('Failed to rename conversation.')
    }
  }

  const handleDeleteConversation = async (convId: string) => {
    if (deletingConvId) return
    setDeletingConvId(convId)
    try {
      const res = await fetch(`/api/ai-assistant?conversationId=${encodeURIComponent(convId)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        toastError('Unable to delete conversation.')
        return
      }
      const data = (await res.json()) as { conversations?: ConversationSummary[] }
      setConversations(Array.isArray(data.conversations) ? data.conversations : [])
      setConfirmDeleteId(null)
      setMenuConvId(null)
      if (activeConversationId === convId) {
        setActiveConversationId(null)
        persistActiveConversationId(null)
        setMessages([])
      }
      toastSuccess('Conversation deleted.')
    } catch {
      toastError('Failed to delete conversation.')
    } finally {
      setDeletingConvId(null)
    }
  }

  const handleCopyMessage = async (msgId: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedMsgId(msgId)
      setTimeout(() => setCopiedMsgId((cur) => (cur === msgId ? null : cur)), 1800)
    } catch {
      toastError('Unable to copy message.')
    }
  }

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const rawFiles = Array.from(fileList)
    if (rawFiles.length === 0 || uploadingFiles || asking) return

    const existingKeys = new Set(pendingAttachments.map((a) => `${a.name}:${a.sizeBytes}`))
    const files: File[] = []
    for (const f of rawFiles) {
      const key = `${f.name}:${f.size}`
      if (!existingKeys.has(key)) {
        existingKeys.add(key)
        files.push(f)
      }
    }
    if (files.length === 0) {
      toastError('File(s) already attached.')
      return
    }
    if (pendingAttachments.length + files.length > 5) {
      toastError('You can attach up to 5 files per message.')
      return
    }

    for (const f of files) {
      const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : ''
      if (!ACCEPTED_ATTACHMENT_EXTS.has(ext)) {
        toastError(`Unsupported file type ".${ext || 'unknown'}".`)
        return
      }
      if (f.size <= 0) {
        toastError(`File "${f.name}" is empty.`)
        return
      }
      if (f.size > MAX_ATTACHMENT_SIZE_BYTES) {
        toastError(`File "${f.name}" exceeds the 10 MB limit.`)
        return
      }
    }

    setUploadingFiles(true)
    setUploadProgressPct(15)
    setErrorBanner(null)
    try {
      const formData = new FormData()
      for (const f of files) {
        formData.append('files', f)
      }
      if (activeConversationId) {
        formData.append('conversationId', activeConversationId)
      }
      setUploadProgressPct(55)
      const res = await fetch('/api/ai-assistant/attachments', {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })
      setUploadProgressPct(90)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = data.error || 'Could not upload attachment(s).'
        setErrorBanner(msg)
        toastError(msg)
        return
      }
      const uploaded = (data.attachments ?? []) as ChatAttachmentItem[]
      const withPreview = uploaded.map((att, idx) => {
        const orig = files[idx]
        const previewUrl =
          orig && isImageMime(att.mimeType, att.extension) ? URL.createObjectURL(orig) : undefined
        return { ...att, previewUrl }
      })
      setPendingAttachments((prev) => [...prev, ...withPreview])
      setUploadProgressPct(100)
    } catch {
      toastError('Network error while uploading file(s).')
    } finally {
      setUploadingFiles(false)
      setTimeout(() => setUploadProgressPct(0), 300)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((a) => a.id === id)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((a) => a.id !== id)
    })
  }

  const startEditingMessage = (msg: ChatMessageItem) => {
    if (asking || savingEdit || uploadingFiles) return
    setPreEditDraft(question)
    setEditingMessageId(msg._id)
    setQuestion(msg.content)
    setTimeout(() => composerRef.current?.focus(), 0)
  }

  const cancelEditingMessage = () => {
    setEditingMessageId(null)
    setQuestion(preEditDraft)
    setPreEditDraft('')
  }

  const handleSaveEdit = async () => {
    if (!editingMessageId || savingEdit || asking) return
    const nextContent = question.trim()
    if (!nextContent) {
      toastError('Message cannot be empty.')
      return
    }
    const targetMessageId = editingMessageId
    const restoredDraft = preEditDraft
    setSavingEdit(true)
    setErrorBanner(null)
    setFailedPromptToRetry(null)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          messageId: targetMessageId,
          content: nextContent,
          regenerate: false,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as AssistantApiResponse & {
        message?: ChatMessageItem
      }
      if (!res.ok) {
        const msg = data.error || 'Could not update message.'
        setErrorBanner(msg)
        toastError(msg)
        return
      }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages)
      } else if (data.message) {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m._id === targetMessageId)
          if (idx === -1) return prev
          return [...prev.slice(0, idx), data.message!]
        })
      }
      setEditingMessageId(null)
      setQuestion(restoredDraft)
      setPreEditDraft('')
      setSavingEdit(false)
      await handleSend(nextContent, true, true)
    } catch {
      toastError('Network error while saving edit.')
    } finally {
      setSavingEdit(false)
    }
  }

  const handleSend = async (
    promptText?: string,
    regenerate = false,
    bypassEditCheck = false,
  ) => {
    if (editingMessageId && !bypassEditCheck) {
      await handleSaveEdit()
      return
    }
    const rawQ = (promptText ?? question).trim()
    const attached = !promptText && !regenerate ? pendingAttachments : []
    const q = rawQ || (attached.length > 0 ? 'Attached file(s).' : '')
    if (!q || asking || uploadingFiles) return

    setErrorBanner(null)
    setFailedPromptToRetry(null)
    tempMsgIdRef.current += 1
    const optimisticId = `local-${tempMsgIdRef.current}`

    if (!regenerate) {
      setMessages((prev) => [
        ...prev,
        {
          _id: optimisticId,
          role: 'user',
          content: q,
          period,
          attachments: attached,
          createdAt: '',
        },
      ])
      if (!promptText) {
        setQuestion('')
        setPendingAttachments([])
      }
    }

    setAsking(true)
    setStreamingText('')
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          question: q,
          period,
          stream: true,
          ...(activeConversationId ? { conversationId: activeConversationId } : {}),
          ...(regenerate ? { regenerate: true } : {}),
          ...(attached.length > 0 ? { attachmentIds: attached.map((a) => a.id) } : {}),
        }),
      })

      const contentType = res.headers.get('content-type') || ''
      let data: AssistantApiResponse = {}

      if (res.ok && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let accumulated = ''

        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const events = buffer.split('\n\n')
          buffer = events.pop() ?? ''
          for (const evt of events) {
            const dataLine = evt
              .split('\n')
              .find((l) => l.startsWith('data: '))
            if (!dataLine) continue
            try {
              const parsed = JSON.parse(dataLine.slice(6)) as {
                type?: string
                delta?: string
                data?: AssistantApiResponse
              }
              if (parsed.type === 'delta' && typeof parsed.delta === 'string') {
                accumulated += parsed.delta
                setStreamingText(accumulated)
              } else if (parsed.type === 'done' && parsed.data) {
                data = parsed.data
              }
            } catch {
              // Ignore malformed SSE chunk
            }
          }
        }
      } else {
        data = (await res.json().catch(() => ({}))) as AssistantApiResponse
      }

      if (!res.ok) {
        if (!regenerate) {
          setMessages((prev) => prev.filter((m) => m._id !== optimisticId))
          if (!promptText) {
            setQuestion(rawQ)
            setPendingAttachments(attached)
          }
        } else {
          setFailedPromptToRetry(q)
        }
        const msg = data.error || 'LifeFlow AI could not process that request.'
        setErrorBanner(msg)
        toastError(msg)
        return
      }
      const resolvedId = data.activeConversationId ?? data.conversationId
      if (resolvedId) {
        setActiveConversationId(resolvedId)
        persistActiveConversationId(resolvedId)
      }
      if (Array.isArray(data.conversations)) setConversations(data.conversations)
      if (Array.isArray(data.messages)) {
        for (const a of attached) {
          if (a.previewUrl) URL.revokeObjectURL(a.previewUrl)
        }
        setMessages(data.messages)
      }
      if (data.vaultPermissionRequest) {
        setVaultPermissionRequest(data.vaultPermissionRequest)
        setLastVaultQuestion(q)
      } else {
        setVaultPermissionRequest(null)
      }
      if (data.pendingAction) {
        setPendingAction(data.pendingAction)
      } else {
        setPendingAction(null)
      }
      if (data.workUpcomingUpdated) {
        notifyWorkUpcomingUpdated()
      }
    } catch {
      if (!regenerate) {
        setMessages((prev) => prev.filter((m) => m._id !== optimisticId))
        if (!promptText) {
          setQuestion(rawQ)
          setPendingAttachments(attached)
        }
      } else {
        setFailedPromptToRetry(q)
      }
      setErrorBanner('Network error while reaching LifeFlow AI. Please try again.')
    } finally {
      setStreamingText(null)
      setAsking(false)
    }
  }

  const handlePendingActionDecision = async (decision: 'confirm' | 'cancel') => {
    if (!pendingAction || asking) return
    setAsking(true)
    setErrorBanner(null)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          period,
          ...(activeConversationId ? { conversationId: activeConversationId } : {}),
          confirmPendingActionId: pendingAction.id,
          decision,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as AssistantApiResponse
      if (!res.ok) {
        const msg = data.error || 'Could not confirm action.'
        setErrorBanner(msg)
        toastError(msg)
        return
      }
      setPendingAction(null)
      if (Array.isArray(data.conversations)) setConversations(data.conversations)
      if (Array.isArray(data.messages)) setMessages(data.messages)
      if (data.workUpcomingUpdated) {
        notifyWorkUpcomingUpdated()
      }
    } catch {
      setErrorBanner('Network error while confirming action. Please retry.')
    } finally {
      setAsking(false)
    }
  }

  const handleVaultDecision = async (
    decision: 'allow' | 'deny',
    scopeOverride?: 'request' | 'conversation',
  ) => {
    if (!vaultPermissionRequest || asking) return
    setAsking(true)
    try {
      const res = await fetch('/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period,
          ...(activeConversationId ? { conversationId: activeConversationId } : {}),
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
      const data = (await res.json().catch(() => ({}))) as AssistantApiResponse
      if (!res.ok) {
        toastError(data.error || 'Vault permission action failed.')
        return
      }
      if (Array.isArray(data.messages)) setMessages(data.messages)
      if (Array.isArray(data.conversations)) setConversations(data.conversations)
      setVaultPermissionRequest(data.vaultPermissionRequest ?? null)
    } catch {
      toastError('Failed to process Vault permission.')
    } finally {
      setAsking(false)
    }
  }

  const sidebarContent = (
    <div className="flex flex-col h-full gap-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleNewChat}
          className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-95"
          style={{ background: '#3478F6' }}
        >
          <Plus size={14} />
          <span>New Chat</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSidebarCollapsed(true)
            setMobileDrawerOpen(false)
          }}
          className="p-2 rounded-xl border border-[#E9EBF0] bg-white hover:bg-[#F7F8FC] text-[#858B98]"
          title="Collapse sidebar"
          aria-label="Collapse conversation sidebar"
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      <div className="relative">
        <Search
          size={13}
          className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[#858B98]"
        />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search conversations..."
          className="w-full pl-8 pr-7 py-1.5 rounded-xl text-xs bg-white border border-[#E9EBF0] text-[#171717] placeholder:text-[#858B98] outline-none focus:border-[#3478F6]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Clear search"
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5">
        {loadingInitial ? (
          <p className="text-xs px-2 py-4 text-center" style={{ color: 'var(--text-muted)' }}>
            Loading conversations...
          </p>
        ) : groupedConversations.length === 0 ? (
          <p className="text-xs px-2 py-6 text-center" style={{ color: 'var(--text-muted)' }}>
            {searchQuery ? 'No matching conversations.' : 'No recent conversations yet.'}
          </p>
        ) : (
          groupedConversations.map((group) => (
            <div key={group.label} className="space-y-1">
              <p
                className="text-[10px] font-semibold uppercase tracking-wider px-2"
                style={{ color: 'var(--text-muted)' }}
              >
                {group.label}
              </p>
              {group.items.map((conv) => {
                const isActive = conv._id === activeConversationId
                const createdLabel = new Date(conv.createdAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })
                return (
                  <div
                    key={conv._id}
                    className={`relative group flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs transition-colors ${
                      isActive
                        ? 'bg-[#3478F6]/10'
                        : 'hover:bg-white/80'
                    }`}
                  >
                    {renamingConvId === conv._id ? (
                      <form
                        className="flex-1 flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleRenameSubmit(conv._id)
                        }}
                      >
                        <input
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => void handleRenameSubmit(conv._id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setRenamingConvId(null)
                          }}
                          className="glass-input w-full px-2 py-1 rounded-lg text-xs"
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleSelectConversation(conv._id)}
                          className="flex-1 min-w-0 text-left flex items-start gap-2"
                        >
                          <MessageSquare
                            size={13}
                            className="shrink-0 mt-0.5"
                            style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                              {conv.title}
                            </p>
                            <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {createdLabel}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setMenuConvId((cur) => (cur === conv._id ? null : conv._id))
                            setConfirmDeleteId(null)
                          }}
                          className="opacity-70 md:opacity-0 md:group-hover:opacity-100 p-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.08] shrink-0"
                          aria-label={`Conversation options for ${conv.title}`}
                        >
                          <MoreHorizontal size={13} />
                        </button>
                      </>
                    )}

                    {menuConvId === conv._id && (
                      <div
                        className="absolute right-1 top-9 z-30 w-36 rounded-xl p-1 shadow-lg border"
                        style={{
                          background: 'var(--glass-panel-bg)',
                          borderColor: 'var(--glass-panel-border)',
                          backdropFilter: 'blur(16px)',
                        }}
                      >
                        {confirmDeleteId === conv._id ? (
                          <div className="p-1.5 space-y-1.5">
                            <p className="text-[10.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                              Delete this chat?
                            </p>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingConvId === conv._id}
                                onClick={() => void handleDeleteConversation(conv._id)}
                                className="flex-1 px-2 py-1 rounded-lg bg-rose-500 text-white text-[10.5px] font-semibold"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 rounded-lg text-[10.5px]"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingConvId(conv._id)
                                setRenameDraft(conv.title)
                                setMenuConvId(null)
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              <Pencil size={12} />
                              <span>Rename</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(conv._id)}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 size={12} />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ))
        )}
      </div>

      <div
        className="pt-2.5 border-t border-[#E9EBF0] flex items-center gap-2 px-1 text-[11px] text-[#858B98]"
      >
        <Clock size={12} className="shrink-0" />
        <span>Chats auto-delete 30 days after creation.</span>
      </div>
    </div>
  )

  return (
    <div className="relative h-full w-full flex min-h-0">
      {/* Desktop Collapsible Left Sidebar — seamless on main background, no outer box */}
      {!sidebarCollapsed && (
        <aside className="hidden md:flex w-[264px] shrink-0 p-3 flex-col min-h-0 bg-transparent border-0 outline-none shadow-none">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/25"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] h-full p-3 flex flex-col bg-white border-0 outline-none shadow-none">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Open, Flat Main Conversation Workspace */}
      <div
        className="relative flex-1 min-w-0 flex flex-col min-h-0"
        onDragEnter={(e) => {
          if (editingMessageId) return
          if (!e.dataTransfer?.types?.includes('Files')) return
          e.preventDefault()
          dragDepthRef.current += 1
          setDragActive(true)
        }}
        onDragOver={(e) => {
          if (editingMessageId) return
          if (!e.dataTransfer?.types?.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return
          e.preventDefault()
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
          if (dragDepthRef.current === 0) {
            setDragActive(false)
          }
        }}
        onDrop={(e) => {
          e.preventDefault()
          dragDepthRef.current = 0
          setDragActive(false)
          if (!editingMessageId && e.dataTransfer?.files?.length) {
            void handleUploadFiles(e.dataTransfer.files)
          }
        }}
      >
        {/* Full Chat-Area Liquid Glass Drop Overlay */}
        {dragActive && !editingMessageId && (
          <div className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-blue-500 bg-white/80 backdrop-blur-md shadow-lg">
            <div className="flex flex-col items-center gap-2 px-6 py-5 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 shadow-xs">
                <Paperclip size={22} />
              </div>
              <p className="text-sm font-semibold text-slate-900">Drop files here to attach</p>
              <p className="text-xs text-slate-500">
                Images, PDF, Word, Excel, PowerPoint, or Text (up to 5 files, 10 MB each)
              </p>
            </div>
          </div>
        )}
        {/* Minimal Header — no enclosing box or divider */}
        <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="md:hidden p-1.5 rounded-lg hover:bg-black/[0.04] text-[#858B98]"
              aria-label="Open conversations"
            >
              <PanelLeftOpen size={16} />
            </button>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="hidden md:inline-flex p-1.5 rounded-lg hover:bg-black/[0.04] text-[#858B98]"
                title="Expand sidebar"
                aria-label="Expand conversation sidebar"
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <Sparkles size={17} className="text-[#3478F6] shrink-0" />
            <h1 className="text-sm sm:text-base font-semibold tracking-tight truncate text-[#171717]">
              LifeFlow AI
            </h1>
          </div>

          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#3478F6] hover:bg-[#3478F6]/10"
          >
            <Plus size={13} />
            <span>New Chat</span>
          </button>
        </header>

        {/* Provider Unconfigured Notice */}
        {providerStatus && !providerStatus.configured && (
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 pt-3">
            <div className="px-3.5 py-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] flex items-center gap-2 text-xs">
              <AlertTriangle size={14} className="text-amber-500 shrink-0" />
              <span className="text-[#171717]">{providerStatus.configurationMessage}</span>
            </div>
          </div>
        )}

        {/* Messages Scroll Region */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6" aria-live="polite">
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto w-full pt-8 sm:pt-16 pb-6 flex flex-col items-center text-center space-y-5">
              <div className="w-11 h-11 rounded-2xl flex items-center justify-center bg-[#3478F6]/10 text-[#3478F6]">
                <Sparkles size={20} />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#171717]">
                  LifeFlow AI
                </h2>
                <p className="text-sm max-w-md mx-auto leading-relaxed text-[#858B98]">
                  Your personal assistant for learning, planning, productivity, and everyday decisions.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {EXAMPLE_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    className="px-3.5 py-1.5 rounded-full text-xs bg-white border border-[#E9EBF0] text-[#171717] hover:border-[#3478F6]/40 transition-colors text-left"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto w-full pt-3 pb-6 space-y-6">
              {messages.map((m, idx) => {
                const isLastAssistant = m.role === 'assistant' && idx === messages.length - 1
                const lastUserBefore = isLastAssistant
                  ? [...messages].slice(0, idx).reverse().find((u) => u.role === 'user')
                  : undefined
                return (
                  <div
                    key={m._id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {m.role === 'user' ? (
                      <div className="max-w-[85%] flex flex-col items-end gap-1 group">
                        <div className="rounded-2xl px-4 py-2.5 text-sm bg-blue-600 text-white space-y-2">
                          {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {m.attachments.map((att) => {
                                const img = isImageMime(att.mimeType, att.extension)
                                const url = att.previewUrl || `/api/ai-assistant/attachments/${att.id}`
                                return img ? (
                                  <a
                                    key={att.id}
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block overflow-hidden rounded-xl border border-white/25 bg-white/10"
                                    title={`Open ${att.name}`}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={url}
                                      alt={att.name}
                                      className="h-24 w-28 object-cover"
                                    />
                                  </a>
                                ) : (
                                  <div
                                    key={att.id}
                                    className="flex items-center gap-2 rounded-xl border border-white/25 bg-white/15 px-2.5 py-1.5 text-xs text-white"
                                  >
                                    <FileText size={14} className="shrink-0" />
                                    <div className="min-w-0">
                                      <p className="truncate max-w-[160px] font-semibold">{att.name}</p>
                                      <p className="text-[10px] text-white/80">
                                        {att.extension.toUpperCase()} · {formatFileSize(att.sizeBytes)}
                                      </p>
                                    </div>
                                    <a
                                      href={url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded-lg p-1 hover:bg-white/20"
                                      title="Open attachment"
                                    >
                                      <ExternalLink size={12} />
                                    </a>
                                    <a
                                      href={`${url}?download=1`}
                                      className="rounded-lg p-1 hover:bg-white/20"
                                      title="Download attachment"
                                    >
                                      <Download size={12} />
                                    </a>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                          <p className="whitespace-pre-wrap break-words leading-relaxed">{m.content}</p>
                        </div>

                        <div className="flex items-center gap-2 px-1">
                          {m.editedAt && (
                            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              Edited
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(m._id, m.content)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[11px] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {copiedMsgId === m._id ? <Check size={11} /> : <Copy size={11} />}
                            <span>{copiedMsgId === m._id ? 'Copied' : 'Copy'}</span>
                          </button>
                          {!m._id.startsWith('local-') && (
                            <button
                              type="button"
                              disabled={asking || savingEdit || uploadingFiles}
                              onClick={() => startEditingMessage(m)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[11px] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] disabled:opacity-40"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <Pencil size={11} />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="w-full space-y-2 text-sm">
                        <AiMarkdownMessage content={m.content} />
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(m._id, m.content)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {copiedMsgId === m._id ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedMsgId === m._id ? 'Copied' : 'Copy'}</span>
                          </button>
                          {isLastAssistant && lastUserBefore && (
                            <button
                              type="button"
                              disabled={asking}
                              onClick={() => void handleSend(lastUserBefore.content, true)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] disabled:opacity-40"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <RotateCcw size={12} />
                              <span>Regenerate</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}

              {asking && (
                <div className="w-full space-y-2 text-sm">
                  {streamingText ? (
                    <AiMarkdownMessage content={streamingText} />
                  ) : (
                    <div className="text-xs py-1" style={{ color: 'var(--text-muted)' }}>
                      LifeFlow AI is thinking…
                    </div>
                  )}
                </div>
              )}
              {!asking &&
                messages.length > 0 &&
                messages[messages.length - 1]?.role === 'user' &&
                !editingMessageId && (
                  <div className="flex items-center gap-2 pt-1">
                    <GlassButton
                      size="xs"
                      variant="secondary"
                      onClick={() =>
                        void handleSend(
                          failedPromptToRetry ?? messages[messages.length - 1]!.content,
                          true,
                        )
                      }
                      icon={<RotateCcw size={12} />}
                    >
                      Retry Response
                    </GlassButton>
                  </div>
                )}
              <div ref={chatScrollEndRef} />
            </div>
          )}
        </div>

        {/* Pending Timetable / Action Confirmation Prompt */}
        {pendingAction && (
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 mb-2 shrink-0">
            <div className="p-3.5 rounded-xl border border-blue-500/35 bg-blue-500/[0.08] space-y-2 text-xs">
              <div className="font-semibold text-blue-700 dark:text-blue-300">
                {pendingAction.summary}
              </div>
              {pendingAction.affectedPreview.length > 0 && (
                <ul className="list-disc pl-4 text-[11px] space-y-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {pendingAction.affectedPreview.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <GlassButton
                  size="sm"
                  variant="primary"
                  disabled={asking}
                  onClick={() => void handlePendingActionDecision('confirm')}
                >
                  Confirm &amp; Save All
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="danger"
                  disabled={asking}
                  onClick={() => void handlePendingActionDecision('cancel')}
                >
                  Cancel
                </GlassButton>
              </div>
            </div>
          </div>
        )}

        {/* Vault Permission Prompt */}
        {vaultPermissionRequest && (
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 mb-2 shrink-0">
            <div className="p-3 rounded-xl border border-indigo-500/35 bg-indigo-500/[0.08] space-y-2 text-xs">
              <div className="font-semibold text-indigo-700 dark:text-indigo-300">
                Document Vault Permission Required ({vaultPermissionRequest.operation})
              </div>
              <p style={{ color: 'var(--text-secondary)' }}>{vaultPermissionRequest.purpose}</p>
              <ul className="list-disc pl-4 text-[11px]">
                {vaultPermissionRequest.documents.map((doc) => (
                  <li key={doc.id}>
                    {doc.title}.{doc.extension}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2 pt-1">
                <GlassButton size="sm" variant="primary" onClick={() => void handleVaultDecision('allow', 'request')}>
                  Allow
                </GlassButton>
                <GlassButton size="sm" variant="secondary" onClick={() => void handleVaultDecision('allow', 'conversation')}>
                  Allow for Conversation
                </GlassButton>
                <GlassButton size="sm" variant="danger" onClick={() => void handleVaultDecision('deny')}>
                  Deny
                </GlassButton>
              </div>
            </div>
          </div>
        )}

        {/* Error Banner */}
        {errorBanner && (
          <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 mb-2 shrink-0">
            <div className="px-3.5 py-2 rounded-xl border border-rose-500/25 bg-rose-500/10 flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-400">
              <span>{errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} aria-label="Dismiss error">
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {/* Simple Bottom Message Composer */}
        <div className="px-4 sm:px-6 pb-3 pt-2 shrink-0">
          <div className="max-w-3xl mx-auto w-full space-y-2">
            {/* Edit Mode Banner */}
            {editingMessageId && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs" style={{ color: 'var(--text-primary)' }}>
                <span className="flex items-center gap-1.5 font-semibold">
                  <Pencil size={12} />
                  Editing sent message (saving will regenerate response)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingEdit || asking || !question.trim()}
                    onClick={() => void handleSaveEdit()}
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                  >
                    {savingEdit ? 'Saving…' : 'Save & Regenerate'}
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit || asking}
                    onClick={cancelEditingMessage}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                    style={{ border: '1px solid var(--border-subtle)', background: 'var(--bg-primary)', color: 'var(--text-primary)' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Upload Progress */}
            {uploadingFiles && (
              <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600 space-y-1">
                <div className="flex items-center justify-between">
                  <span>Uploading attachment(s)…</span>
                  <span>{uploadProgressPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${uploadProgressPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Pending Attachment Previews */}
            {pendingAttachments.length > 0 && !editingMessageId && (
              <div className="flex flex-wrap gap-2">
                {pendingAttachments.map((att) => {
                  const img = isImageMime(att.mimeType, att.extension)
                  return (
                    <div
                      key={att.id}
                      className="relative flex items-center gap-2 rounded-xl border border-[#E9EBF0] bg-white p-1.5 pr-7 shadow-xs"
                    >
                      {img && att.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={att.previewUrl}
                          alt={att.name}
                          className="h-10 w-10 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                          <FileText size={16} />
                        </div>
                      )}
                      <div className="min-w-0 text-[11px]">
                        <p className="truncate max-w-[140px] font-semibold text-slate-900">{att.name}</p>
                        <p className="text-slate-500">
                          {att.extension.toUpperCase()} · {formatFileSize(att.sizeBytes)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removePendingAttachment(att.id)}
                        aria-label={`Remove ${att.name}`}
                        className="absolute right-1.5 top-1.5 rounded-md p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

            <div
              className={`rounded-2xl border bg-white px-3 py-2 flex items-end gap-2 transition-colors ${
                dragActive
                  ? 'border-blue-500 bg-blue-50/40'
                  : editingMessageId
                    ? 'border-blue-400 ring-2 ring-blue-100'
                    : 'border-[#E9EBF0]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.pdf,.doc,.docx,.txt,.xls,.xlsx,.csv,.ppt,.pptx"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleUploadFiles(e.target.files)
                  }
                }}
              />
              {!editingMessageId && (
                <>
                  <button
                    type="button"
                    disabled={asking || uploadingFiles}
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach files"
                    title="Attach images, PDFs, documents, spreadsheets, or presentations"
                    className="w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
                  >
                    <Paperclip size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={asking || uploadingFiles}
                    onClick={() => {
                      setCameraError(null)
                      setCapturedDataUrl(null)
                      setCameraOpen(true)
                      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
                        void navigator.mediaDevices
                          .getUserMedia({ video: { facingMode: 'environment' } })
                          .then((stream) => {
                            streamRef.current = stream
                            if (videoRef.current) {
                              videoRef.current.srcObject = stream
                            }
                          })
                          .catch((err) => {
                            const name = err instanceof Error ? err.name : ''
                            setCameraError(
                              name === 'NotAllowedError'
                                ? 'Camera permission was denied. Please allow camera access in your browser/OS settings.'
                                : 'Could not access camera. Ensure a camera is connected and permissions are granted.',
                            )
                          })
                      } else {
                        setCameraError('Camera capture is not supported in this browser or context.')
                      }
                    }}
                    aria-label="Capture photo with camera"
                    title="Take a photo with camera"
                    className="w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
                  >
                    <Camera size={16} />
                  </button>
                </>
              )}

              <textarea
                ref={composerRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items ?? [])
                  const imageFiles = items
                    .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
                    .map((it) => it.getAsFile())
                    .filter((f): f is File => Boolean(f))
                  if (imageFiles.length > 0 && !editingMessageId) {
                    e.preventDefault()
                    void handleUploadFiles(imageFiles)
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                placeholder={editingMessageId ? 'Edit your message…' : 'Message LifeFlow AI…'}
                className="flex-1 bg-transparent border-0 outline-none px-1.5 py-1.5 text-sm resize-none min-h-[38px] max-h-[220px] leading-relaxed text-[#171717] placeholder:text-[#858B98]"
              />
              <button
                type="button"
                disabled={
                  asking ||
                  uploadingFiles ||
                  savingEdit ||
                  (!question.trim() && (editingMessageId ? true : pendingAttachments.length === 0))
                }
                onClick={() => void handleSend()}
                aria-label={editingMessageId ? 'Save changes' : 'Send message'}
                className="w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 text-white transition-opacity disabled:opacity-40"
                style={{ background: '#3478F6' }}
              >
                {editingMessageId ? <Check size={15} /> : <Send size={15} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Explicit Camera Capture Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Camera size={16} className="text-blue-600" />
                Camera Capture
              </h3>
              <button
                type="button"
                onClick={() => {
                  streamRef.current?.getTracks().forEach((t) => t.stop())
                  streamRef.current = null
                  setCameraOpen(false)
                  setCapturedDataUrl(null)
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close camera"
              >
                <X size={16} />
              </button>
            </div>

            {cameraError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                {cameraError}
              </div>
            ) : capturedDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={capturedDataUrl} alt="Captured preview" className="w-full rounded-xl object-contain max-h-72 bg-slate-950" />
            ) : (
              <video ref={videoRef} autoPlay playsInline muted className="w-full rounded-xl max-h-72 bg-slate-950 object-cover" />
            )}

            <div className="flex flex-wrap justify-end gap-2">
              {!cameraError && !capturedDataUrl && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const video = videoRef.current
                    if (!video || !video.videoWidth) return
                    const canvas = document.createElement('canvas')
                    canvas.width = video.videoWidth
                    canvas.height = video.videoHeight
                    const ctx = canvas.getContext('2d')
                    if (!ctx) return
                    ctx.drawImage(video, 0, 0)
                    setCapturedDataUrl(canvas.toDataURL('image/png'))
                  }}
                >
                  Capture Photo
                </GlassButton>
              )}
              {capturedDataUrl && (
                <>
                  <GlassButton variant="secondary" size="sm" onClick={() => setCapturedDataUrl(null)}>
                    Retake
                  </GlassButton>
                  <GlassButton
                    variant="primary"
                    size="sm"
                    onClick={async () => {
                      const res = await fetch(capturedDataUrl)
                      const blob = await res.blob()
                      const file = new File([blob], `camera-capture-${Date.now()}.png`, { type: 'image/png' })
                      streamRef.current?.getTracks().forEach((t) => t.stop())
                      streamRef.current = null
                      setCameraOpen(false)
                      setCapturedDataUrl(null)
                      await handleUploadFiles([file])
                    }}
                  >
                    Attach Photo
                  </GlassButton>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
