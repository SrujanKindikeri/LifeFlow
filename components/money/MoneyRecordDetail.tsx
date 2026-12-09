'use client'

import { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowLeft, Plus, Pencil, Trash2, CheckCircle2,
  Calendar, FileText, User, TrendingUp, History, Mail, AlertTriangle, X, Check,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { ConfirmDialog } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { RecordPaymentModal } from './RecordPaymentModal'
import { AddAmountModal } from './AddAmountModal'
import { EditPersonModal } from '@/components/people/EditPersonModal'
import {
  formatPaiseDisplay, statusLabel, statusColor, statusBg,
  paymentDirectionText, shortDate,
} from './types'
import type { DirectoryPersonOption, MoneyRecordData, MoneyPaymentData } from './types'
import { cn } from '@/lib/utils'

interface Props {
  record: MoneyRecordData
  onBack: () => void
  onRecordUpdated: (updated: MoneyRecordData) => void
  onRecordDeleted: (id: string) => void
}

export function MoneyRecordDetail({ record: initialRecord, onBack, onRecordUpdated, onRecordDeleted }: Props) {
  const { success, error, warning } = useToast()
  const [record, setRecord] = useState<MoneyRecordData>(initialRecord)
  useEffect(() => {
    setRecord(initialRecord)
  }, [initialRecord])

  const [paymentModalOpen, setPaymentModalOpen]   = useState(false)
  const [addAmountModalOpen, setAddAmountModalOpen] = useState(false)
  const [sendingEmail, setSendingEmail]             = useState(false)
  const [editRecordOpen, setEditRecordOpen]       = useState(false)

  const handleSendEmail = async () => {
    if (sendingEmail) return
    setSendingEmail(true)
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `money-record-${record._id}-${Date.now()}`
    try {
      const res = await fetch(`/api/money-records/${record._id}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.sent === false) {
        error(data.error || 'Failed to send email')
        return
      }
      success('Money Tracker report sent to your verified email')
    } catch {
      error('Network error while sending email')
    } finally {
      setSendingEmail(false)
    }
  }
  const [editPersonOpen, setEditPersonOpen]       = useState(false)
  const [editPersonId, setEditPersonId]           = useState<string>(initialRecord.personId ?? '')
  const [editReason, setEditReason]               = useState(initialRecord.reason)
  const [editDueDate, setEditDueDate]             = useState(initialRecord.dueDate ?? '')
  const [editNote, setEditNote]                   = useState(initialRecord.note ?? '')
  const [savingEdit, setSavingEdit]               = useState(false)
  const [dirPeople, setDirPeople]                 = useState<DirectoryPersonOption[]>([])
  const [editPayment, setEditPayment]             = useState<MoneyPaymentData | null>(null)
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<MoneyPaymentData | null>(null)
  const [deleteRecordConfirm, setDeleteRecordConfirm] = useState(false)
  const [deletingPayment, setDeletingPayment]     = useState(false)
  const [deletingRecord, setDeletingRecord]       = useState(false)

  useEffect(() => {
    if (!editRecordOpen) return
    setEditPersonId(record.personId ?? '')
    setEditReason(record.reason)
    setEditDueDate(record.dueDate ?? '')
    setEditNote(record.note ?? '')
    fetch('/api/people?financials=false')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.people)) setDirPeople(d.people as DirectoryPersonOption[])
      })
      .catch(() => {})
  }, [editRecordOpen, record])

  // totalAmountMinor is the displayed "total" — falls back to originalAmountMinor
  // for records that predate this feature (additionalAmounts will be empty array).
  const totalMinor = record.totalAmountMinor ?? record.originalAmountMinor

  const pct = totalMinor > 0
    ? Math.round((record.paidMinor / totalMinor) * 100)
    : 0

  const isPaid = record.status === 'paid'

  // ── Handlers ──────────────────────────────────────────────────────────────

  function handlePaymentRecorded(updatedRecord: MoneyRecordData) {
    setRecord(updatedRecord)
    onRecordUpdated(updatedRecord)
  }

  function handlePaymentUpdated(updatedRecord: MoneyRecordData) {
    setRecord(updatedRecord)
    onRecordUpdated(updatedRecord)
    setEditPayment(null)
  }

  function handleAmountAdded(updatedRecord: MoneyRecordData) {
    setRecord(updatedRecord)
    onRecordUpdated(updatedRecord)
  }

  async function handleDeletePayment() {
    if (!deletePaymentTarget) return
    setDeletingPayment(true)
    try {
      const res = await fetch(
        `/api/money-records/${record._id}/payments/${deletePaymentTarget._id}`,
        { method: 'DELETE' }
      )
      if (!res.ok) { error('Failed to delete payment'); return }
      const data = await res.json()
      setRecord(data.record)
      onRecordUpdated(data.record)
      success('Payment deleted')
      if (data.notification?.status === 'failed') {
        warning(`Updated, but email notification failed: ${data.notification.error ?? 'SMTP error'}`)
      }
      setDeletePaymentTarget(null)
    } catch {
      error('Failed to delete payment')
    } finally {
      setDeletingPayment(false)
    }
  }

  async function handleSaveRecordEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editReason.trim()) return
    setSavingEdit(true)
    try {
      const res = await fetch(`/api/money-records/${record._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personId: editPersonId ? editPersonId : null,
          reason: editReason.trim(),
          dueDate: editDueDate || undefined,
          note: editNote.trim() || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(data.error ?? 'Failed to update record')
        return
      }
      setRecord(data.record)
      onRecordUpdated(data.record)
      success('Record updated')
      if (data.notification?.status === 'failed') {
        warning(`Saved, but email notification failed: ${data.notification.error ?? 'SMTP error'}`)
      }
      setEditRecordOpen(false)
    } catch {
      error('Failed to update record')
    } finally {
      setSavingEdit(false)
    }
  }

  async function handleDeleteRecord() {
    setDeletingRecord(true)
    try {
      const res = await fetch(`/api/money-records/${record._id}`, { method: 'DELETE' })
      if (!res.ok) { error('Failed to delete record'); return }
      success('Record deleted')
      onRecordDeleted(record._id)
      setDeleteRecordConfirm(false)
    } catch {
      error('Failed to delete record')
    } finally {
      setDeletingRecord(false)
    }
  }

  // ── Combined amount history: original + additionals, sorted newest-first ──
  const additionals = record.additionalAmounts ?? []
  type HistoryEntry = {
    key: string
    amountMinor: number
    label: string
    date: string
    note?: string
    isOriginal: boolean
  }
  const amountHistory: HistoryEntry[] = [
    // Original entry always at the bottom (oldest)
    {
      key:         'original',
      amountMinor: record.originalAmountMinor,
      label:       record.reason,
      date:        record.givenDate,
      note:        record.note,
      isOriginal:  true,
    },
    // Additional entries
    ...additionals.map((a) => ({
      key:         a._id,
      amountMinor: a.amountMinor,
      label:       a.reason,
      date:        a.date,
      note:        a.note,
      isOriginal:  false,
    })),
  ]
    // Sort newest-first
    .sort((a, b) => {
      if (a.date > b.date) return -1
      if (a.date < b.date) return  1
      // original always last when dates are equal
      if (a.isOriginal) return 1
      if (b.isOriginal) return -1
      return 0
    })

  return (
    <div className="space-y-4">
      {/* ── Back bar ── */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm hover:text-indigo-500 transition-colors"
          style={{ color: 'var(--text-muted)' }}
        >
          <ArrowLeft size={15} />
          Back
        </button>
        <div className="flex-1" />
        <button
          onClick={() => setEditRecordOpen(true)}
          className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg hover:bg-indigo-500/10 transition-colors"
          style={{ color: 'var(--text-muted)' }}
        >
          <Pencil size={13} />
          Edit
        </button>
        <button
          onClick={() => setDeleteRecordConfirm(true)}
          className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg hover:bg-red-50 transition-colors"
          style={{ color: 'var(--danger)' }}
        >
          <Trash2 size={13} />
          Delete
        </button>
      </div>

      {/* ── Hero card ── */}
      <GlassCard level="elevated" padding="md">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-3">
            <div
              className="w-11 h-11 rounded-2xl flex items-center justify-center text-lg font-bold shrink-0"
              style={{
                background: record.direction === 'given'
                  ? 'rgba(99,102,241,0.12)'
                  : 'rgba(249,115,22,0.12)',
                border: record.direction === 'given'
                  ? '1px solid rgba(99,102,241,0.25)'
                  : '1px solid rgba(249,115,22,0.25)',
                color: record.direction === 'given' ? '#6366f1' : '#f97316',
              }}
            >
              <User size={18} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {record.person.name}
                </p>
                {record.person.linkedLifeFlowId && (
                  <span
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                    style={{ background: 'rgba(99,102,241,0.1)', color: 'var(--accent)' }}
                  >
                    {record.person.linkedLifeFlowId}
                  </span>
                )}
                {record.personId && (
                  <button
                    type="button"
                    onClick={() => setEditPersonOpen(true)}
                    className="p-1 rounded-lg hover:bg-black/[0.05] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Edit person details"
                    title="Edit person details"
                  >
                    <Pencil size={12} />
                  </button>
                )}
              </div>
              <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {record.direction === 'given' ? 'owes you' : 'you owe them'}
              </p>
            </div>
          </div>

          <span
            className={cn(
              'text-[11px] font-semibold px-2.5 py-1 rounded-full border',
              statusBg(record.status),
              statusColor(record.status)
            )}
          >
            {statusLabel(record.status)}
          </span>
        </div>

        {/* Total amount — always shows the running total */}
        <div className="mb-4">
          <p className="text-[28px] font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {formatPaiseDisplay(totalMinor, record.currency)}
          </p>
          <p className="text-[13px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {record.direction === 'given'
              ? `Total given to ${record.person.name}`
              : `Total borrowed from ${record.person.name}`}
            {' · '}{shortDate(record.givenDate)}
          </p>
          {/* Show breakdown only when there are additional amounts */}
          {additionals.length > 0 && (
            <p className="text-[12px] mt-0.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {formatPaiseDisplay(record.originalAmountMinor, record.currency)} original
              {' + '}
              {formatPaiseDisplay(totalMinor - record.originalAmountMinor, record.currency)} added
            </p>
          )}
        </div>

        {/* Progress bar */}
        {!isPaid && (
          <div className="mb-4">
            <div className="flex items-center justify-between text-[11px] mb-1.5">
              <span style={{ color: 'var(--text-muted)' }}>
                {formatPaiseDisplay(record.paidMinor, record.currency)} paid
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                {formatPaiseDisplay(record.remainingMinor, record.currency)} remaining
              </span>
            </div>
            <div
              className="h-2.5 rounded-full overflow-hidden"
              style={{ background: 'rgba(0,0,0,0.07)' }}
            >
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500"
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.7, ease: 'easeOut' }}
              />
            </div>
            <p className="text-[11px] mt-1" style={{ color: 'var(--text-faint)' }}>
              {pct}% repaid
            </p>
          </div>
        )}

        {/* Fully paid banner */}
        {isPaid && (
          <div
            className="flex items-center gap-2 px-4 py-3 rounded-xl mb-4"
            style={{
              background: 'rgba(22,163,74,0.08)',
              border: '1px solid rgba(22,163,74,0.2)',
            }}
          >
            <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
            <p className="text-sm font-semibold text-emerald-600">
              {record.direction === 'given'
                ? `${record.person.name} has fully repaid ${formatPaiseDisplay(totalMinor, record.currency)}.`
                : `You have fully repaid ${formatPaiseDisplay(totalMinor, record.currency)}.`}
            </p>
          </div>
        )}

        {/* Meta row */}
        <div className="flex flex-wrap gap-3">
          <div className="flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--text-muted)' }}>
            <Calendar size={12} />
            {shortDate(record.givenDate)}
          </div>
          {record.dueDate && (
            <div
              className={cn(
                'flex items-center gap-1.5 text-[12px]',
                record.status === 'overdue' ? 'text-red-500' : ''
              )}
              style={record.status !== 'overdue' ? { color: 'var(--text-muted)' } : {}}
            >
              <Calendar size={12} />
              Due {shortDate(record.dueDate)}
              {record.status === 'overdue' && ' · Overdue'}
            </div>
          )}
          {record.note && (
            <div className="flex items-start gap-1.5 text-[12px] w-full" style={{ color: 'var(--text-muted)' }}>
              <FileText size={12} className="mt-0.5 shrink-0" />
              <span className="italic">&ldquo;{record.note}&rdquo;</span>
            </div>
          )}
        </div>

        {/* Notification delivery status */}
        {record.notificationStatus && (
          <div
            className="mt-4 flex items-center gap-2 px-3 py-2 rounded-xl text-[11px]"
            style={
              record.notificationStatus.status === 'sent_to_smtp'
                ? { background: 'rgba(22,163,74,0.08)', border: '1px solid rgba(22,163,74,0.2)', color: '#15803d' }
                : record.notificationStatus.status === 'failed'
                  ? { background: 'rgba(234,88,12,0.09)', border: '1px solid rgba(234,88,12,0.25)', color: '#c2410c' }
                  : { background: 'rgba(0,0,0,0.03)', border: '1px solid var(--border)', color: 'var(--text-muted)' }
            }
          >
            {record.notificationStatus.status === 'failed' ? (
              <AlertTriangle size={13} className="shrink-0" />
            ) : (
              <Mail size={13} className="shrink-0" />
            )}
            <span className="truncate">
              {record.notificationStatus.status === 'sent_to_smtp'
                ? `Email notification delivered (${record.notificationStatus.type.replace('MONEY_', '').toLowerCase().replace(/_/g, ' ')})`
                : record.notificationStatus.status === 'failed'
                  ? `Email notification failed: ${record.notificationStatus.errorMessage ?? 'SMTP error'}`
                  : `Notification skipped: ${record.notificationStatus.skipReason ?? 'not linked to verified user'}`}
            </span>
          </div>
        )}

        {/* Action buttons */}
        <div className="mt-5 flex flex-wrap gap-2">
          {/* Add Amount — always available (even on paid records to reopen them) */}
          <GlassButton
            variant="ghost"
            onClick={() => setAddAmountModalOpen(true)}
          >
            <TrendingUp size={14} />
            Add Amount
          </GlassButton>

          {/* Record Payment — only when there is still something to pay */}
          {!isPaid && (
            <GlassButton
              variant="primary"
              onClick={() => setPaymentModalOpen(true)}
            >
              <Plus size={14} />
              Record Payment
            </GlassButton>
          )}

          {/* Send Email — automatically send Money Tracker report to verified account email */}
          <GlassButton
            variant="secondary"
            loading={sendingEmail}
            disabled={sendingEmail}
            onClick={() => void handleSendEmail()}
          >
            <Mail size={14} />
            Send Email
          </GlassButton>
        </div>
      </GlassCard>

      {/* ── Amount History ── */}
      <GlassCard padding="md">
        <div className="flex items-center gap-2 mb-4">
          <History size={14} style={{ color: 'var(--accent)' }} />
          <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Amount History
          </h3>
          <span
            className="text-[11px] px-2 py-0.5 rounded-full font-medium ml-auto tabular-nums"
            style={{
              background: 'rgba(99,102,241,0.1)',
              color: 'var(--accent)',
            }}
          >
            {amountHistory.length} {amountHistory.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        <div className="relative">
          {/* Timeline line */}
          <div
            className="absolute left-4 top-2 bottom-2 w-px"
            style={{ background: 'rgba(99,102,241,0.15)' }}
          />
          <div className="space-y-3">
            {amountHistory.map((entry, idx) => (
              <motion.div
                key={entry.key}
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: idx * 0.05 }}
                className="flex items-start gap-4"
              >
                {/* Timeline dot */}
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 relative"
                  style={{
                    background: entry.isOriginal
                      ? 'rgba(99,102,241,0.08)'
                      : 'rgba(22,163,74,0.1)',
                    border: entry.isOriginal
                      ? '2px solid rgba(99,102,241,0.2)'
                      : '2px solid rgba(22,163,74,0.3)',
                  }}
                >
                  <TrendingUp
                    size={12}
                    style={{ color: entry.isOriginal ? 'var(--accent)' : '#16a34a' }}
                  />
                </div>

                {/* Entry card */}
                <div
                  className="flex-1 rounded-xl px-3.5 py-3"
                  style={{
                    background: entry.isOriginal
                      ? 'rgba(0,0,0,0.025)'
                      : 'rgba(22,163,74,0.04)',
                    border: entry.isOriginal
                      ? '1px solid rgba(0,0,0,0.06)'
                      : '1px solid rgba(22,163,74,0.12)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[13px] font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        + {formatPaiseDisplay(entry.amountMinor, record.currency)}
                      </p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {entry.label}
                        {entry.isOriginal && (
                          <span
                            className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded-full"
                            style={{
                              background: 'rgba(99,102,241,0.1)',
                              color: 'var(--accent)',
                            }}
                          >
                            Original
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="text-[11px] shrink-0" style={{ color: 'var(--text-faint)' }}>
                      {shortDate(entry.date)}
                    </span>
                  </div>
                  {entry.note && (
                    <p className="text-[11px] italic mt-1.5" style={{ color: 'var(--text-muted)' }}>
                      &ldquo;{entry.note}&rdquo;
                    </p>
                  )}
                </div>
              </motion.div>
            ))}
          </div>

          {/* Summary footer */}
          <div
            className="mt-4 flex items-center justify-between px-4 py-3 rounded-xl"
            style={{
              background: 'rgba(99,102,241,0.05)',
              border: '1px solid rgba(99,102,241,0.1)',
            }}
          >
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Total:</span>{' '}
              {formatPaiseDisplay(totalMinor, record.currency)}
            </div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>Paid:</span>{' '}
              {formatPaiseDisplay(record.paidMinor, record.currency)}
            </div>
            <div className="text-[12px]" style={{ color: isPaid ? 'var(--success-text, #16a34a)' : 'var(--text-secondary)' }}>
              <span className="font-semibold">Remaining:</span>{' '}
              {isPaid ? formatPaiseDisplay(0, record.currency) : formatPaiseDisplay(record.remainingMinor, record.currency)}
            </div>
          </div>
        </div>
      </GlassCard>

      {/* ── Payment History ── */}
      <GlassCard padding="md">
        <div className="flex items-center gap-2 mb-4">
          <FileText size={14} style={{ color: 'var(--accent)' }} />
          <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Payment History
          </h3>
          {record.payments.length > 0 && (
            <span
              className="text-[11px] px-2 py-0.5 rounded-full font-medium ml-auto"
              style={{
                background: 'rgba(99,102,241,0.1)',
                color: 'var(--accent)',
              }}
            >
              {record.payments.length} payment{record.payments.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>

        {record.payments.length === 0 ? (
          <div className="py-8 text-center">
            <div
              className="w-10 h-10 rounded-2xl mx-auto mb-3 flex items-center justify-center"
              style={{ background: 'rgba(0,0,0,0.05)' }}
            >
              💸
            </div>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No payments yet</p>
            {!isPaid && (
              <button
                onClick={() => setPaymentModalOpen(true)}
                className="text-xs mt-2 text-indigo-500 hover:text-indigo-600 transition-colors"
              >
                Record the first payment
              </button>
            )}
          </div>
        ) : (
          <div className="relative">
            {/* Timeline line */}
            <div
              className="absolute left-4 top-2 bottom-2 w-px"
              style={{ background: 'rgba(99,102,241,0.15)' }}
            />
            <div className="space-y-3">
              {record.payments.map((payment, idx) => {
                const amountStr = formatPaiseDisplay(payment.amountMinor, record.currency)
                const dirText   = paymentDirectionText(record.direction, record.person.name, amountStr)
                return (
                  <motion.div
                    key={payment._id}
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: idx * 0.06 }}
                    className="flex items-start gap-4 pl-0"
                  >
                    {/* Timeline dot */}
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 z-10 relative"
                      style={{
                        background: 'rgba(99,102,241,0.1)',
                        border: '2px solid rgba(99,102,241,0.25)',
                      }}
                    >
                      <span className="text-[10px] font-bold" style={{ color: 'var(--accent)' }}>
                        {idx + 1}
                      </span>
                    </div>

                    {/* Payment card */}
                    <div
                      className="flex-1 rounded-xl px-3.5 py-3"
                      style={{
                        background: 'rgba(0,0,0,0.025)',
                        border: '1px solid rgba(0,0,0,0.06)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <div>
                          <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {amountStr}
                          </p>
                          <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {dirText}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                            {shortDate(payment.paymentDate)}
                          </span>
                          <button
                            onClick={() => setEditPayment(payment)}
                            className="p-1 rounded-lg hover:bg-indigo-500/10 transition-colors"
                            style={{ color: 'var(--text-muted)' }}
                            aria-label="Edit payment"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            onClick={() => setDeletePaymentTarget(payment)}
                            className="p-1 rounded-lg hover:bg-red-500/10 transition-colors"
                            style={{ color: 'var(--text-muted)' }}
                            aria-label="Delete payment"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                      {payment.note && (
                        <p className="text-[11px] italic" style={{ color: 'var(--text-muted)' }}>
                          &ldquo;{payment.note}&rdquo;
                        </p>
                      )}
                    </div>
                  </motion.div>
                )
              })}
            </div>

            {/* Summary footer */}
            <div
              className="mt-4 flex items-center justify-between px-4 py-3 rounded-xl"
              style={{
                background: 'rgba(99,102,241,0.05)',
                border: '1px solid rgba(99,102,241,0.1)',
              }}
            >
              <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Total:
                </span>{' '}
                {formatPaiseDisplay(totalMinor, record.currency)}
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Paid:
                </span>{' '}
                {formatPaiseDisplay(record.paidMinor, record.currency)}
              </div>
              <div className="text-[12px]" style={{ color: isPaid ? 'var(--success-text, #16a34a)' : 'var(--text-secondary)' }}>
                <span className="font-semibold">Remaining:</span>{' '}
                {isPaid ? formatPaiseDisplay(0, record.currency) : formatPaiseDisplay(record.remainingMinor, record.currency)}
              </div>
            </div>
          </div>
        )}
      </GlassCard>

      {/* ── Modals ── */}

      {/* Add Amount */}
      <AddAmountModal
        record={record}
        isOpen={addAmountModalOpen}
        onClose={() => setAddAmountModalOpen(false)}
        onAmountAdded={handleAmountAdded}
      />

      {/* Record new payment */}
      <RecordPaymentModal
        record={record}
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        onPaymentRecorded={handlePaymentRecorded}
      />

      {/* Edit existing payment */}
      <AnimatePresence>
        {editPayment && (
          <RecordPaymentModal
            key={editPayment._id}
            record={record}
            isOpen={!!editPayment}
            onClose={() => setEditPayment(null)}
            onPaymentRecorded={handlePaymentRecorded}
            editPayment={editPayment}
            onPaymentUpdated={handlePaymentUpdated}
          />
        )}
      </AnimatePresence>

      {/* Delete payment confirm */}
      <ConfirmDialog
        isOpen={!!deletePaymentTarget}
        onClose={() => setDeletePaymentTarget(null)}
        onConfirm={handleDeletePayment}
        title="Delete this payment?"
        message={
          deletePaymentTarget
            ? `${formatPaiseDisplay(deletePaymentTarget.amountMinor, record.currency)}${deletePaymentTarget.note ? ` · "${deletePaymentTarget.note}"` : ''} — This cannot be undone.`
            : ''
        }
        confirmLabel="Delete"
        danger
        loading={deletingPayment}
      />

      {/* Edit record modal */}
      <AnimatePresence>
        {editRecordOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
            <motion.div
              className="absolute inset-0"
              style={{ background: 'rgba(0,0,0,0.28)', backdropFilter: 'blur(5px)' }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEditRecordOpen(false)}
            />
            <motion.div
              className="glass-floating relative w-full sm:max-w-md rounded-t-[28px] sm:rounded-2xl max-h-[90dvh] overflow-y-auto"
              style={{ boxShadow: 'var(--glass-shadow-xl)' }}
              initial={{ opacity: 0, y: 32 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
            >
              <div
                className="flex items-center justify-between px-5 py-4"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <h3 className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Edit Money Record
                </h3>
                <button
                  onClick={() => setEditRecordOpen(false)}
                  className="p-1.5 rounded-xl nav-hover"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleSaveRecordEdit} className="p-5 space-y-4">
                {dirPeople.length > 0 && (
                  <div>
                    <label className="text-xs font-semibold uppercase tracking-wide block mb-2" style={{ color: 'var(--text-muted)' }}>
                      Linked Person
                    </label>
                    <select
                      value={editPersonId}
                      onChange={(e) => setEditPersonId(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-sm border outline-none"
                      style={{
                        background: 'var(--surface-elevated, rgba(255,255,255,0.6))',
                        borderColor: 'var(--border)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="">Unlinked / Manual ({record.person.name})</option>
                      {dirPeople.map((dp) => (
                        <option key={dp._id} value={dp._id}>
                          {dp.name}{dp.linkedLifeFlowId ? ` (${dp.linkedLifeFlowId})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <GlassInput
                  label="Reason"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  required
                />
                <GlassInput
                  label="Due Date"
                  type="date"
                  value={editDueDate}
                  onChange={(e) => setEditDueDate(e.target.value)}
                />
                <GlassTextarea
                  label="Note"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  rows={2}
                />
                <div className="flex gap-2 justify-end">
                  <GlassButton type="button" variant="ghost" size="sm" onClick={() => setEditRecordOpen(false)}>
                    Cancel
                  </GlassButton>
                  <GlassButton type="submit" variant="primary" size="sm" loading={savingEdit}>
                    <Check size={13} /> Save Changes
                  </GlassButton>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Person Modal */}
      {record.personId && (
        <EditPersonModal
          isOpen={editPersonOpen}
          personId={record.personId}
          initialPerson={{
            _id: record.personId,
            name: record.person.name,
            phone: record.person.phone,
            linkedLifeFlowId: record.person.linkedLifeFlowId,
            source: record.person.linkedLifeFlowId ? 'lifeflow' : 'manual',
          }}
          onClose={() => setEditPersonOpen(false)}
          onSaved={(updatedPerson) => {
            const updatedRecord: MoneyRecordData = {
              ...record,
              person: {
                ...record.person,
                name: updatedPerson.name,
                phone: updatedPerson.phone,
                linkedLifeFlowId: updatedPerson.linkedLifeFlowId ?? record.person.linkedLifeFlowId,
              },
            }
            setRecord(updatedRecord)
            onRecordUpdated(updatedRecord)
          }}
        />
      )}

      {/* Delete record confirm */}
      <ConfirmDialog
        isOpen={deleteRecordConfirm}
        onClose={() => setDeleteRecordConfirm(false)}
        onConfirm={handleDeleteRecord}
        title="Delete this record?"
        message={`This will delete the ${record.direction === 'given' ? 'money given' : 'money borrowed'} record for ${record.person.name} and all its payment history. This cannot be undone.`}
        confirmLabel="Delete Record"
        danger
        loading={deletingRecord}
      />
    </div>
  )
}
