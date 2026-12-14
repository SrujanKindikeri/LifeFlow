'use client'

import { useEffect, useState } from 'react'
import { Mail, Send, AlertCircle } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { useToast } from '@/components/ui/Toast'
import { formatPaiseDisplay, shortDate } from './types'
import type { MoneyRecordData } from './types'

interface Props {
  isOpen: boolean
  onClose: () => void
  record: MoneyRecordData
}

function buildDefaultSubject(record: MoneyRecordData): string {
  const totalMinor = record.totalAmountMinor ?? record.originalAmountMinor
  const formattedTotal = formatPaiseDisplay(totalMinor, record.currency)
  return `Transaction Details: ${record.reason} (${formattedTotal})`
}

function buildDefaultMessage(record: MoneyRecordData): string {
  return `Hi ${record.person.name},\n\nSharing the details for "${record.reason}".\n\nThank you!`
}

export function SendMoneyEmailModal({ isOpen, onClose, record }: Props) {
  const { success, error } = useToast()
  const [recipientEmail, setRecipientEmail] = useState(record.person.email ?? '')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [includeNotes, setIncludeNotes] = useState(false)
  const [sending, setSending] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')

  const totalMinor = record.totalAmountMinor ?? record.originalAmountMinor
  const categoryLabel =
    (record as MoneyRecordData & { category?: string }).category ||
    (record.direction === 'given' ? 'Money Lent' : 'Money Borrowed')

  useEffect(() => {
    if (!isOpen) return
    setRecipientEmail(record.person.email ?? '')
    setSubject(buildDefaultSubject(record))
    setMessage(buildDefaultMessage(record))
    setIncludeNotes(false)
    setSubmitError(null)
    setIdempotencyKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    )
  }, [isOpen, record])

  async function handleSend(e: React.FormEvent) {
    e.preventDefault()
    if (sending) return
    setSubmitError(null)

    const cleanEmail = recipientEmail.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setSubmitError('Please enter a valid recipient email address.')
      return
    }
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
          recipientEmail: cleanEmail,
          subject: subject.trim(),
          message: message.trim(),
          includeNotes,
          idempotencyKey,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.sent) {
        const msg = data?.error || 'Failed to send email.'
        setSubmitError(msg)
        error(msg)
        return
      }
      success(`Email sent to ${cleanEmail}`)
      onClose()
    } catch {
      const msg = 'Network error while sending email. Please try again.'
      setSubmitError(msg)
      error(msg)
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!sending) onClose() }} title="Email Preview — Selected Transaction" size="md">
      <form onSubmit={handleSend} className="space-y-4">
        <div
          className="rounded-xl p-3.5 text-xs space-y-1.5"
          style={{ background: 'var(--glass-subtle)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Mail size={14} className="shrink-0" style={{ color: 'var(--accent)' }} />
            <span>Only this transaction&apos;s details will be sent</span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1">
            <span><strong>Title:</strong> {record.reason}</span>
            <span><strong>Amount:</strong> {formatPaiseDisplay(totalMinor, record.currency)} ({record.currency})</span>
            <span><strong>Date:</strong> {shortDate(record.givenDate)}</span>
            <span><strong>Category:</strong> {categoryLabel}</span>
            {record.paidMinor > 0 && (
              <span><strong>Remaining:</strong> {formatPaiseDisplay(record.remainingMinor, record.currency)}</span>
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

        <GlassInput
          label="Recipient Email"
          type="email"
          placeholder="name@example.com"
          value={recipientEmail}
          onChange={(e) => setRecipientEmail(e.target.value)}
          required
          disabled={sending}
        />

        <GlassInput
          label="Subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
          disabled={sending}
        />

        <GlassTextarea
          label="Message"
          rows={5}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          disabled={sending}
        />

        {submitError && (
          <div
            className="flex items-start gap-2 px-3 py-2.5 rounded-xl text-xs"
            style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', color: '#dc2626' }}
          >
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <GlassButton
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={sending}
          >
            Cancel
          </GlassButton>
          <GlassButton
            type="submit"
            variant="primary"
            loading={sending}
            disabled={sending}
          >
            <Send size={14} />
            {sending ? 'Sending...' : 'Send Email'}
          </GlassButton>
        </div>
      </form>
    </Modal>
  )
}
