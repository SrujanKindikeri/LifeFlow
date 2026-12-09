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
  const formattedRemaining = formatPaiseDisplay(record.remainingMinor, record.currency)
  const formattedTotal = formatPaiseDisplay(totalMinor, record.currency)
  if (record.status === 'paid') {
    return `Money Tracker Summary: ${record.reason} (${formattedTotal} Settled)`
  }
  return record.direction === 'given'
    ? `Friendly Reminder: ${formattedRemaining} remaining for ${record.reason}`
    : `Payment Update: ${formattedRemaining} remaining for ${record.reason}`
}

function buildDefaultMessage(record: MoneyRecordData): string {
  const totalMinor = record.totalAmountMinor ?? record.originalAmountMinor
  const formattedTotal = formatPaiseDisplay(totalMinor, record.currency)
  const formattedPaid = formatPaiseDisplay(record.paidMinor, record.currency)
  const formattedRemaining = formatPaiseDisplay(record.remainingMinor, record.currency)
  const dueLine = record.dueDate ? `\nDue Date: ${shortDate(record.dueDate)}` : ''

  if (record.direction === 'given') {
    return `Hi ${record.person.name},\n\nSharing a quick update on "${record.reason}" (${shortDate(record.givenDate)}).\nTotal: ${formattedTotal} · Paid: ${formattedPaid} · Remaining: ${formattedRemaining}${dueLine}\n\nThank you!`
  }
  return `Hi ${record.person.name},\n\nSharing a quick update regarding "${record.reason}" (${shortDate(record.givenDate)}).\nTotal: ${formattedTotal} · Paid: ${formattedPaid} · Remaining: ${formattedRemaining}${dueLine}\n\nThank you!`
}

export function SendMoneyEmailModal({ isOpen, onClose, record }: Props) {
  const { success, error } = useToast()
  const [recipientEmail, setRecipientEmail] = useState(record.person.email ?? '')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')

  useEffect(() => {
    if (!isOpen) return
    setRecipientEmail(record.person.email ?? '')
    setSubject(buildDefaultSubject(record))
    setMessage(buildDefaultMessage(record))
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
    <Modal isOpen={isOpen} onClose={() => { if (!sending) onClose() }} title="Send Money Tracker Email" size="md">
      <form onSubmit={handleSend} className="space-y-4">
        <div
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs"
          style={{ background: 'var(--glass-subtle)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <Mail size={14} className="shrink-0" style={{ color: 'var(--accent)' }} />
          <span>
            Review the details below before sending to <strong>{record.person.name}</strong>.
          </span>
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
