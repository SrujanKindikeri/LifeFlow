'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, History, Mail, Send, ShieldCheck } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { useToast } from '@/components/ui/Toast'
import type { MoneyRecordData } from './types'

interface Props {
  isOpen: boolean
  onClose: () => void
  record: MoneyRecordData
}

interface ResolvedRecipientInfo {
  name: string
  lifeFlowId: string
  maskedEmail: string
}

interface PreviewDetails {
  transactionRef: string
  senderName: string
  recipientName: string
  originalAmount: string
  additionalAmount: string
  totalAmount: string
  paidAmount: string
  remainingBalance: string
  givenDate: string
  dueDate: string | null
  paymentDate: string | null
  direction: string
}

interface EmailHistoryEntry {
  id: string
  recipientName: string
  recipientLifeFlowId: string
  recipientEmailMasked: string
  subject: string
  status: 'sent' | 'failed'
  errorMessage: string | null
  sentAt: string | null
}

export function SendMoneyEmailModal({ isOpen, onClose, record }: Props) {
  const { success, error } = useToast()
  const [loadingRecipient, setLoadingRecipient] = useState(false)
  const [recipient, setRecipient] = useState<ResolvedRecipientInfo | null>(null)
  const [details, setDetails] = useState<PreviewDetails | null>(null)
  const [history, setHistory] = useState<EmailHistoryEntry[]>([])
  const [resolveError, setResolveError] = useState<string | null>(null)

  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [includeNotes, setIncludeNotes] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [sentSuccessMsg, setSentSuccessMsg] = useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')

  const loadRecipientAndHistory = useCallback(async () => {
    setLoadingRecipient(true)
    setResolveError(null)
    try {
      const res = await fetch(`/api/money-records/${record._id}/send-email`, {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (Array.isArray(data.history)) {
        setHistory(data.history)
      }
      if (!res.ok || !data?.ok) {
        setRecipient(null)
        setDetails(null)
        setResolveError(
          data?.error || 'Could not verify the recipient LifeFlow ID for this transaction.',
        )
        return
      }
      setRecipient(data.recipient)
      setDetails(data.preview?.details ?? null)
      setSubject((prev) => prev || data.preview?.subject || '')
      setMessage((prev) => prev || data.preview?.message || '')
    } catch {
      setResolveError('Network error while verifying recipient LifeFlow ID.')
    } finally {
      setLoadingRecipient(false)
    }
  }, [record._id])

  useEffect(() => {
    if (!isOpen) return
    setRecipient(null)
    setDetails(null)
    setSubject('')
    setMessage('')
    setIncludeNotes(false)
    setConfirmed(false)
    setSubmitError(null)
    setSentSuccessMsg(null)
    setIdempotencyKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    )
    void loadRecipientAndHistory()
  }, [isOpen, loadRecipientAndHistory])

  async function handleSend(e: React.FormEvent) {
    e.preventDefault()
    if (sending || !recipient || !confirmed) return
    setSubmitError(null)
    setSentSuccessMsg(null)

    if (!subject.trim()) {
      setSubmitError('Subject is required.')
      return
    }
    if (!message.trim()) {
      setSubmitError('Message is required.')
      return
    }

    setSending(true)
    try {
      const res = await fetch(`/api/money-records/${record._id}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed: true,
          subject: subject.trim(),
          message: message.trim(),
          includeNotes,
          idempotencyKey,
        }),
      })
      const data = await res.json().catch(() => ({}))
      await loadRecipientAndHistory()
      if (!res.ok || !data?.sent) {
        const msg = data?.error || 'Failed to send email.'
        setSubmitError(msg)
        error(msg)
        return
      }
      const okMsg = `Email sent to ${data.recipientName || recipient.name} (${data.recipientMaskedEmail || recipient.maskedEmail})`
      setSentSuccessMsg(okMsg)
      success(okMsg)
      setConfirmed(false)
    } catch {
      const msg = 'Network error while sending email. Please try again.'
      setSubmitError(msg)
      error(msg)
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!sending) onClose()
      }}
      title="Send Payment Details Email"
      size="md"
    >
      <form onSubmit={handleSend} className="space-y-4">
        {/* Step 1 & 2: Server-Verified Recipient */}
        <div
          className="rounded-xl p-3.5 text-xs space-y-2"
          style={{
            background: 'var(--glass-subtle)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <ShieldCheck size={14} style={{ color: 'var(--accent)' }} />
              Verified Recipient (via Linked LifeFlow ID)
            </span>
            {recipient && (
              <span className="font-mono text-[11px] font-semibold" style={{ color: 'var(--accent)' }}>
                {recipient.lifeFlowId}
              </span>
            )}
          </div>

          {loadingRecipient ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Verifying LifeFlow ID and registered email address...
            </p>
          ) : resolveError ? (
            <div
              className="flex items-start gap-2 rounded-lg p-2.5 text-xs"
              style={{
                background: 'rgba(239,68,68,0.08)',
                border: '1px solid rgba(239,68,68,0.25)',
                color: '#dc2626',
              }}
            >
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{resolveError}</span>
            </div>
          ) : recipient ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-0.5">
              <span>
                <strong>Name:</strong> {recipient.name}
              </span>
              <span>
                <strong>Registered Email:</strong>{' '}
                <span className="font-mono">{recipient.maskedEmail}</span>
              </span>
            </div>
          ) : null}
        </div>

        {/* Transaction Payment Breakdown */}
        {details && (
          <div
            className="rounded-xl p-3.5 text-xs space-y-1.5"
            style={{
              background: 'var(--glass-subtle)',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Mail size={14} className="shrink-0" style={{ color: 'var(--accent)' }} />
              <span>Transaction Summary ({details.transactionRef})</span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1">
              <span><strong>Original:</strong> {details.originalAmount}</span>
              <span><strong>Additional:</strong> {details.additionalAmount}</span>
              <span><strong>Total:</strong> {details.totalAmount}</span>
              <span><strong>Paid:</strong> {details.paidAmount}</span>
              <span><strong>Remaining:</strong> {details.remainingBalance}</span>
              <span><strong>Date:</strong> {details.givenDate}</span>
              {details.paymentDate && (
                <span><strong>Latest Payment:</strong> {details.paymentDate}</span>
              )}
              {details.dueDate && (
                <span><strong>Due Date:</strong> {details.dueDate}</span>
              )}
            </div>
            {record.note?.trim() && (
              <label className="flex items-center gap-2 pt-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeNotes}
                  disabled={sending}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="rounded border-gray-300"
                />
                <span>Include notes ({record.note.trim()})</span>
              </label>
            )}
          </div>
        )}

        {recipient && (
          <>
            <GlassInput
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              disabled={sending}
            />

            <GlassTextarea
              label="Message"
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              required
              disabled={sending}
            />

            <label
              className="flex items-start gap-2 rounded-xl p-3 text-xs cursor-pointer select-none"
              style={{
                background: 'var(--glass-subtle)',
                border: '1px solid var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <input
                type="checkbox"
                checked={confirmed}
                disabled={sending}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-gray-300"
              />
              <span>
                I confirm sending these payment details to{' '}
                <strong>{recipient.name}</strong> ({recipient.maskedEmail}).
              </span>
            </label>
          </>
        )}

        {submitError && (
          <div
            className="flex items-start gap-2 px-3 py-2.5 rounded-xl text-xs"
            style={{
              background: 'rgba(239,68,68,0.08)',
              border: '1px solid rgba(239,68,68,0.25)',
              color: '#dc2626',
            }}
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        {sentSuccessMsg && (
          <div
            className="flex items-start gap-2 px-3 py-2.5 rounded-xl text-xs"
            style={{
              background: 'rgba(16,185,129,0.1)',
              border: '1px solid rgba(16,185,129,0.3)',
              color: '#059669',
            }}
          >
            <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
            <span>{sentSuccessMsg}</span>
          </div>
        )}

        {/* Email Delivery History */}
        {history.length > 0 && (
          <div
            className="rounded-xl p-3 text-xs space-y-2"
            style={{
              background: 'var(--glass-subtle)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <History size={13} />
              <span>Delivery History ({history.length})</span>
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
              {history.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between gap-2 text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span className="truncate">
                    {h.recipientName} ({h.recipientEmailMasked}) ·{' '}
                    <span className={h.status === 'sent' ? 'text-emerald-600 font-semibold' : 'text-rose-600 font-semibold'}>
                      {h.status === 'sent' ? 'Sent' : 'Failed'}
                    </span>
                  </span>
                  <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {h.sentAt ? new Date(h.sentAt).toLocaleString() : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <GlassButton
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={sending}
          >
            Close
          </GlassButton>
          <GlassButton
            type="submit"
            variant="primary"
            loading={sending}
            disabled={sending || loadingRecipient || !recipient || !confirmed}
          >
            <Send size={14} />
            {sending ? 'Sending...' : 'Confirm & Send Email'}
          </GlassButton>
        </div>
      </form>
    </Modal>
  )
}
