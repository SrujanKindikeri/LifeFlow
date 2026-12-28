'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  Flag, X, Send, Paperclip, RotateCcw, MessageCircle,
  Loader2, CheckCircle2, AlertTriangle,
} from 'lucide-react'
import {
  SUPPORT_CATEGORIES_BY_MODULE,
  SUPPORT_CATEGORY_LABELS,
  TICKET_STATUS_LABELS,
  type SupportTicketModule,
} from '@/lib/support/constants'
import { formatRelativeTime } from '@/lib/utils'

interface ReportSupportModalProps {
  open: boolean
  onClose: () => void
  module: SupportTicketModule
  defaultCategory?: string
  targetType?: 'user' | 'player' | 'room' | 'content' | 'message' | 'match' | 'leaderboard'
  targetId?: string
  targetLabel?: string
  contextMetadata?: Record<string, unknown>
}

interface UploadedEvidence {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  storageKey: string
}

interface TicketRow {
  _id: string
  subject: string
  module: string
  category: string
  priority: string
  status: string
  targetLabel?: string | null
  userUnreadCount: number
  messageCount: number
  createdAt: string
}

interface TicketMessage {
  _id: string
  senderName: string
  senderRole: 'user' | 'admin' | 'system'
  content: string
  createdAt: string
}

export function ReportSupportModal({
  open,
  onClose,
  module,
  defaultCategory,
  targetType,
  targetId,
  targetLabel,
  contextMetadata,
}: ReportSupportModalProps) {
  const categories = SUPPORT_CATEGORIES_BY_MODULE[module] ?? SUPPORT_CATEGORIES_BY_MODULE.general
  const [view, setView] = useState<'submit' | 'tickets' | 'detail'>('submit')

  // Submit form state
  const [category, setCategory] = useState(defaultCategory || categories[0]?.value || 'other')
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [evidence, setEvidence] = useState<UploadedEvidence[]>([])
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  // Tickets list & detail state
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [loadingTickets, setLoadingTickets] = useState(false)
  const [selectedTicket, setSelectedTicket] = useState<TicketRow & { description?: string; resolutionDetails?: string | null } | null>(null)
  const [messages, setMessages] = useState<TicketMessage[]>([])
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)

  useEffect(() => {
    if (defaultCategory) setCategory(defaultCategory)
    else setCategory(categories[0]?.value || 'other')
  }, [defaultCategory, module, categories])

  const loadTickets = useCallback(async () => {
    setLoadingTickets(true)
    setError(null)
    try {
      const res = await fetch(`/api/support/tickets?module=${encodeURIComponent(module)}&limit=20`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load tickets')
      setTickets(json.data?.tickets ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load tickets')
    } finally {
      setLoadingTickets(false)
    }
  }, [module])

  useEffect(() => {
    if (open && view === 'tickets') {
      void loadTickets()
    }
  }, [open, view, loadTickets])

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/support/evidence', { method: 'POST', body: formData })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Evidence upload failed')
      setEvidence((prev) => [...prev, json.data.evidence])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    setSuccessMsg(null)
    try {
      const res = await fetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module,
          category,
          priority,
          subject,
          description,
          targetType: targetType ?? null,
          targetId: targetId ?? null,
          targetLabel: targetLabel ?? null,
          contextMetadata: contextMetadata ?? {},
          evidence,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to submit report')
      setSuccessMsg('Submitted! You can track updates and admin replies in My Tickets.')
      setSubject('')
      setDescription('')
      setEvidence([])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed')
    } finally {
      setSubmitting(false)
    }
  }

  async function openTicketDetail(ticketId: string) {
    setError(null)
    try {
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(ticketId)}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to open ticket')
      setSelectedTicket(json.data.ticket)
      setMessages(json.data.messages ?? [])
      setView('detail')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open ticket')
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedTicket || !replyText.trim()) return
    setSendingReply(true)
    setError(null)
    try {
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(selectedTicket._id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: replyText.trim(),
          clientMsgId: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to send reply')
      setMessages((prev) => [...prev, json.data.message])
      setReplyText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply')
    } finally {
      setSendingReply(false)
    }
  }

  async function handleReopenTicket() {
    if (!selectedTicket) return
    setError(null)
    try {
      const res = await fetch(`/api/support/tickets/${encodeURIComponent(selectedTicket._id)}/reopen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Issue persists; reopened by user' }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to reopen ticket')
      await openTicketDetail(selectedTicket._id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen ticket')
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div
        className="glass-panel w-full max-w-xl rounded-2xl p-5 max-h-[88vh] flex flex-col overflow-hidden"
        style={{ border: '1px solid var(--glass-panel-border)', boxShadow: 'var(--glass-panel-shadow)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 pb-3" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center gap-2">
            <Flag size={16} style={{ color: 'var(--accent)' }} />
            <h2 className="text-[15px] font-bold" style={{ color: 'var(--text-primary)' }}>
              {module === 'entertainment' ? 'Entertainment Support & Report' : module === 'playflow' ? 'PlayFlow Support & Report' : 'Support & Reports'}
            </h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1 rounded-lg cursor-pointer" style={{ color: 'var(--text-muted)' }}>
            <X size={16} />
          </button>
        </div>

        {/* Nav tabs */}
        <div className="flex gap-2 py-3">
          <button
            onClick={() => setView('submit')}
            className="px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer"
            style={{
              background: view === 'submit' ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
              color: view === 'submit' ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            Submit Report / Ticket
          </button>
          <button
            onClick={() => setView('tickets')}
            className="px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer"
            style={{
              background: view !== 'submit' ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
              color: view !== 'submit' ? 'var(--accent-text)' : 'var(--text-secondary)',
            }}
          >
            My Tickets
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 space-y-3">
          {error && (
            <div className="rounded-xl px-3 py-2 text-[12px] flex items-center gap-2" style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}>
              <AlertTriangle size={14} /> {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-xl px-3 py-2 text-[12px] flex items-center gap-2" style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}>
              <CheckCircle2 size={14} /> {successMsg}
            </div>
          )}

          {view === 'submit' && (
            <form onSubmit={handleSubmit} className="space-y-3">
              {(targetLabel || targetId || (contextMetadata && Object.keys(contextMetadata).length > 0)) && (
                <div className="p-2.5 rounded-xl text-[11.5px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                  <span className="font-semibold">Auto-attached context:</span>{' '}
                  {targetLabel || targetId || JSON.stringify(contextMetadata)}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl text-[12.5px]"
                    style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    {categories.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'low' | 'normal' | 'high' | 'urgent')}
                    className="w-full px-3 py-2 rounded-xl text-[12.5px]"
                    style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Subject</label>
                <input
                  required
                  minLength={5}
                  maxLength={120}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of the issue or report"
                  className="w-full px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Description</label>
                <textarea
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe what happened..."
                  className="w-full px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] cursor-pointer" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                  <Paperclip size={13} />
                  {uploading ? 'Uploading...' : 'Attach Evidence (PNG/JPG/PDF/TXT)'}
                  <input type="file" accept=".png,.jpg,.jpeg,.webp,.pdf,.txt" className="hidden" onChange={handleFileUpload} disabled={uploading || evidence.length >= 5} />
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent)', color: '#fff' }}
                >
                  {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  Submit
                </button>
              </div>

              {evidence.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {evidence.map((ev) => (
                    <span key={ev.id} className="px-2.5 py-1 rounded-lg text-[11px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                      {ev.fileName}
                    </span>
                  ))}
                </div>
              )}
            </form>
          )}

          {view === 'tickets' && (
            <div className="space-y-2">
              {loadingTickets ? (
                <div className="py-8 flex justify-center"><Loader2 size={18} className="animate-spin" /></div>
              ) : tickets.length === 0 ? (
                <p className="text-[12.5px] text-center py-8" style={{ color: 'var(--text-muted)' }}>No tickets submitted yet in this module.</p>
              ) : (
                tickets.map((t) => (
                  <button
                    key={t._id}
                    onClick={() => void openTicketDetail(t._id)}
                    className="w-full text-left p-3 rounded-xl transition-colors cursor-pointer"
                    style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{t.subject}</span>
                      <span className="text-[10.5px] font-bold uppercase px-2 py-0.5 rounded-full" style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}>
                        {TICKET_STATUS_LABELS[t.status] ?? t.status}
                      </span>
                    </div>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                      {SUPPORT_CATEGORY_LABELS[t.category] ?? t.category} · {formatRelativeTime(t.createdAt)}
                      {t.userUnreadCount > 0 ? ` · ${t.userUnreadCount} new reply` : ''}
                    </p>
                  </button>
                ))
              )}
            </div>
          )}

          {view === 'detail' && selectedTicket && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => setView('tickets')} className="text-[12px] font-medium cursor-pointer" style={{ color: 'var(--accent-text)' }}>
                  ← Back to Tickets
                </button>
                {selectedTicket.status === 'resolved' && (
                  <button
                    onClick={() => void handleReopenTicket()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold cursor-pointer"
                    style={{ background: 'var(--warning-dim)', color: 'var(--warning-text)' }}
                  >
                    <RotateCcw size={12} /> Reopen Ticket
                  </button>
                )}
              </div>

              <div className="p-3 rounded-xl" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                <p className="text-[13.5px] font-bold" style={{ color: 'var(--text-primary)' }}>{selectedTicket.subject}</p>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Status: <strong>{TICKET_STATUS_LABELS[selectedTicket.status] ?? selectedTicket.status}</strong>
                </p>
                {selectedTicket.resolutionDetails && (
                  <p className="text-[12px] mt-2 p-2 rounded-lg" style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}>
                    Resolution: {selectedTicket.resolutionDetails}
                  </p>
                )}
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {messages.map((m) => (
                  <div
                    key={m._id}
                    className="p-2.5 rounded-xl text-[12px]"
                    style={{
                      background: m.senderRole === 'admin' ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-center justify-between text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-semibold">{m.senderName} ({m.senderRole})</span>
                      <span>{formatRelativeTime(m.createdAt)}</span>
                    </div>
                    <p style={{ color: 'var(--text-primary)' }}>{m.content}</p>
                  </div>
                ))}
              </div>

              {selectedTicket.status !== 'closed' && selectedTicket.status !== 'rejected' && (
                <form onSubmit={handleSendReply} className="flex gap-2">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply..."
                    className="flex-1 px-3 py-2 rounded-xl text-[12.5px]"
                    style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || !replyText.trim()}
                    className="px-3.5 py-2 rounded-xl text-[12px] font-semibold cursor-pointer inline-flex items-center gap-1"
                    style={{ background: 'var(--accent)', color: '#fff' }}
                  >
                    <MessageCircle size={13} /> Send
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
