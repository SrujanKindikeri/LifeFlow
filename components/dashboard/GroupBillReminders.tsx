'use client'

import { useState } from 'react'
import { Users, ArrowRight, Check, ArrowUpRight, ArrowDownLeft } from 'lucide-react'
import Link from 'next/link'
import { GlassCard } from '@/components/ui/GlassCard'
import { useToast } from '@/components/ui/Toast'
import { formatCurrency } from '@/lib/utils'
import type { DashboardGroupBillSummary, GroupBillReminder } from '@/lib/dashboard'

interface Props {
  summary: DashboardGroupBillSummary
}

export function GroupBillReminders({ summary }: Props) {
  const { success, error: toastError } = useToast()
  const [bills, setBills] = useState<GroupBillReminder[]>(summary.recentPendingBills)
  const [settling, setSettling] = useState<string | null>(null)

  const totalOwedToMe = bills.reduce((s, b) => s + b.owedToMe, 0)
  const totalIOwe = bills.reduce((s, b) => s + b.iOwe, 0)
  const pendingCount =
    bills.length === summary.recentPendingBills.length
      ? summary.pendingBillsCount
      : bills.length

  if (summary.pendingBillsCount === 0 && bills.length === 0) return null
  if (bills.length === 0) return null

  async function markBillSettled(bill: GroupBillReminder) {
    const first = bill.reminders[0]
    if (!first || settling) return
    const key = `${bill._id}:${first.fromPerson}:${first.toPerson}`
    setSettling(key)
    try {
      const res = await fetch(`/api/group-bills/${bill._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'settle',
          fromPerson: first.fromPerson,
          toPerson: first.toPerson,
        }),
      })
      if (!res.ok) throw new Error()

      setBills((prev) =>
        prev
          .map((b) => {
            if (b._id !== bill._id) return b
            const remaining = b.reminders.filter(
              (r) => !(r.fromPerson === first.fromPerson && r.toPerson === first.toPerson)
            )
            const nextOwed = remaining
              .filter((r) => r.direction === 'owed_to_me')
              .reduce((sum, r) => sum + r.amount, 0)
            const nextIOwe = remaining
              .filter((r) => r.direction === 'i_owe')
              .reduce((sum, r) => sum + r.amount, 0)
            return {
              ...b,
              owedToMe: Math.round(nextOwed * 100) / 100,
              iOwe: Math.round(nextIOwe * 100) / 100,
              reminders: remaining,
            }
          })
          .filter((b) => b.reminders.length > 0)
      )
      success('Settlement marked')
    } catch {
      toastError('Failed to mark settlement')
    } finally {
      setSettling(null)
    }
  }

  const displayOwedToMe =
    bills.length === summary.recentPendingBills.length ? summary.totalOwedToMe : totalOwedToMe
  const displayIOwe =
    bills.length === summary.recentPendingBills.length ? summary.totalIOwe : totalIOwe

  return (
    <GlassCard padding="md" level="regular">
      <div className="flex items-center justify-between mb-3.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-violet-500/12 border border-violet-500/20 flex items-center justify-center">
            <Users size={13} className="text-violet-500" />
          </div>
          <div>
            <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Group Bills
            </h2>
          </div>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-500 font-medium">
            {pendingCount} pending
          </span>
        </div>
        <Link
          href="/app/money"
          className="flex items-center gap-1 text-[11px] hover:text-indigo-500 transition-colors"
          style={{ color: 'var(--text-faint)' }}
        >
          View all <ArrowRight size={10} />
        </Link>
      </div>

      {/* Compact Totals */}
      <div className="grid grid-cols-2 gap-2.5 mb-3">
        <div className="glass-subtle rounded-xl px-3 py-2.5">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            <ArrowUpRight size={11} className="text-emerald-500" />
            Owed to you
          </div>
          <p className="text-[15px] font-bold tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
            {formatCurrency(displayOwedToMe, summary.currency)}
          </p>
        </div>
        <div className="glass-subtle rounded-xl px-3 py-2.5">
          <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            <ArrowDownLeft size={11} className="text-orange-500" />
            You owe
          </div>
          <p className="text-[15px] font-bold tabular-nums mt-0.5 text-orange-600 dark:text-orange-400">
            {formatCurrency(displayIOwe, summary.currency)}
          </p>
        </div>
      </div>

      {/* Limited to 2-3 most recent pending bills */}
      <div className="space-y-1.5">
        {bills.slice(0, 3).map((bill) => {
          const first = bill.reminders[0]
          const key = first ? `${bill._id}:${first.fromPerson}:${first.toPerson}` : bill._id
          const isOwedToMe = bill.owedToMe >= bill.iOwe
          const primaryAmount = isOwedToMe ? bill.owedToMe : bill.iOwe
          return (
            <div
              key={bill._id}
              className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 glass-subtle"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                  {bill.name}
                </p>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {isOwedToMe ? 'Owed to you' : 'You owe'}{' '}
                  <span className="font-semibold">
                    {formatCurrency(primaryAmount, bill.currency || summary.currency)}
                  </span>
                  {bill.reminders.length > 1 ? ` · ${bill.reminders.length} splits` : ''}
                </p>
              </div>
              {first && (
                <button
                  type="button"
                  onClick={() => void markBillSettled(bill)}
                  disabled={settling === key}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium bg-black/[0.05] dark:bg-white/[0.08] hover:bg-emerald-500/15 hover:text-emerald-600 transition-colors shrink-0 disabled:opacity-50"
                  style={{ color: 'var(--text-secondary)' }}
                  title={
                    first.direction === 'owed_to_me'
                      ? `Mark ${first.fromName} settled`
                      : `Mark paid to ${first.toName}`
                  }
                >
                  <Check size={11} />
                  Settle
                </button>
              )}
            </div>
          )
        })}
      </div>
    </GlassCard>
  )
}
