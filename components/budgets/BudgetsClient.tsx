'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  BarChart2,
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  ExternalLink,
  Calendar,
  TrendingUp,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { SmartAmountInput } from '@/components/ui/SmartAmountInput'
import { parseAmountExpression } from '@/lib/amountParser'
import { Modal, ConfirmDialog } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { EXPENSE_CATEGORIES } from '@/lib/utils'
import { formatPaise } from '@/lib/moneyCalculator'
import { BudgetSummaryBar } from '@/components/budgets/BudgetSummaryBar'

type BudgetStatusIndicator =
  | 'normal'
  | 'approaching'
  | 'nearly_exhausted'
  | 'limit_reached'
  | 'exceeded'

interface Budget {
  _id: string
  name?: string
  category: string
  amountMinor: number
  amount: number
  currency: string
  month: string
  periodType?: 'monthly' | 'weekly' | 'custom'
  startDate?: string
  endDate?: string
  daysRemaining?: number
  alertThresholds?: number[]
  notifyInApp?: boolean
  notifyEmail?: boolean
  status: 'active' | 'paused'
  statusIndicator?: BudgetStatusIndicator
  spentMinor: number
  spent: number
  remainingMinor: number
  remaining: number
  pct: number
  rawPct?: number
  overBudget: boolean
  overAmount: number
}

interface BudgetDetailExpense {
  _id: string
  amount: number
  eligibleAmount: number
  category: string
  description: string
  date: string
  refunded?: boolean
}

interface BudgetTrendPoint {
  date: string
  amount: number
}

const CAT_OPTIONS = [
  { value: 'all', label: '🌐 Total Budget (All Categories)' },
  ...EXPENSE_CATEGORIES.map((c) => ({ value: c.value, label: `${c.emoji} ${c.label}` })),
]

const PERIOD_OPTIONS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom Date Range' },
]

function getStatusBadge(b: Budget): { label: string; bg: string; color: string } {
  const s = b.statusIndicator ?? (b.overBudget ? 'exceeded' : b.pct >= 100 ? 'limit_reached' : b.pct >= 90 ? 'nearly_exhausted' : b.pct >= 75 ? 'approaching' : 'normal')
  switch (s) {
    case 'exceeded':
      return { label: 'Exceeded', bg: 'rgba(220,38,38,0.12)', color: '#dc2626' }
    case 'limit_reached':
      return { label: 'Limit reached', bg: 'rgba(220,38,38,0.10)', color: '#dc2626' }
    case 'nearly_exhausted':
      return { label: 'Nearly exhausted', bg: 'rgba(245,158,11,0.14)', color: '#d97706' }
    case 'approaching':
      return { label: 'Approaching limit', bg: 'rgba(234,179,8,0.14)', color: '#b45309' }
    default:
      return { label: 'Normal', bg: 'rgba(16,185,129,0.12)', color: '#059669' }
  }
}

function buildExpensesHref(b: Budget): string {
  const qs = new URLSearchParams()
  if (b.category && b.category !== 'all') qs.set('category', b.category)
  if (b.startDate) qs.set('from', b.startDate)
  if (b.endDate) qs.set('to', b.endDate)
  const suffix = qs.toString()
  return suffix ? `/app/expenses?${suffix}` : '/app/expenses'
}

function BudgetForm({
  initial,
  onSave,
  onClose,
  loading,
}: {
  initial?: Partial<Budget>
  onSave: (d: Record<string, unknown>) => void
  onClose: () => void
  loading: boolean
}) {
  const currentMonth = new Date().toISOString().slice(0, 7)
  const today = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({
    name: initial?.name ?? '',
    category: initial?.category ?? 'food',
    amountExpr: initial?.amount != null ? String(initial.amount) : '',
    periodType: initial?.periodType ?? 'monthly',
    month: initial?.month && /^\d{4}-\d{2}$/.test(initial.month) ? initial.month : currentMonth,
    startDate: initial?.startDate ?? today,
    endDate: initial?.endDate ?? today,
    currency: initial?.currency ?? 'INR',
    notifyInApp: initial?.notifyInApp ?? true,
    notifyEmail: initial?.notifyEmail ?? true,
  })
  const set = (k: string, v: unknown) => setForm((p) => ({ ...p, [k]: v }))

  function handleSave() {
    const parsed = parseAmountExpression(form.amountExpr)
    const numericAmount = parsed.value
    onSave({
      ...(form.name.trim() ? { name: form.name.trim() } : {}),
      category: form.category,
      amount: numericAmount,
      currency: form.currency,
      periodType: form.periodType,
      ...(form.periodType === 'monthly'
        ? { month: form.month }
        : { startDate: form.startDate, endDate: form.endDate }),
      alertThresholds: [75, 90, 100],
      notifyInApp: form.notifyInApp,
      notifyEmail: form.notifyEmail,
    })
  }

  return (
    <div className="flex flex-col gap-3.5">
      <GlassInput
        label="Budget Name (optional)"
        placeholder="e.g. Monthly Food Budget"
        value={form.name}
        onChange={(e) => set('name', e.target.value)}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <GlassSelect
          label="Category"
          value={form.category}
          onChange={(v) => set('category', v)}
          options={CAT_OPTIONS}
        />
        <GlassSelect
          label="Period"
          value={form.periodType}
          onChange={(v) => set('periodType', v)}
          options={PERIOD_OPTIONS}
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <SmartAmountInput
          label="Budget Limit"
          value={form.amountExpr}
          onChange={(raw) => set('amountExpr', raw)}
          currency={form.currency}
        />
        {form.periodType === 'monthly' ? (
          <GlassInput
            label="Month"
            type="month"
            value={form.month}
            onChange={(e) => set('month', e.target.value)}
          />
        ) : (
          <GlassInput
            label={form.periodType === 'weekly' ? 'Week Start' : 'Start Date'}
            type="date"
            value={form.startDate}
            onChange={(e) => set('startDate', e.target.value)}
          />
        )}
      </div>
      {form.periodType === 'custom' && (
        <GlassInput
          label="End Date"
          type="date"
          value={form.endDate}
          onChange={(e) => set('endDate', e.target.value)}
        />
      )}
      <div className="flex flex-wrap gap-4 pt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.notifyInApp}
            onChange={(e) => set('notifyInApp', e.target.checked)}
          />
          In-app alerts (75%, 90%, 100%, Exceeded)
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.notifyEmail}
            onChange={(e) => set('notifyEmail', e.target.checked)}
          />
          Email alerts
        </label>
      </div>
      <div className="flex gap-2.5 justify-end pt-1">
        <GlassButton variant="ghost" size="sm" onClick={onClose}>Cancel</GlassButton>
        <GlassButton variant="primary" size="sm" loading={loading} onClick={handleSave}>
          {initial?._id ? 'Update Budget' : 'Set Budget'}
        </GlassButton>
      </div>
    </div>
  )
}

export function BudgetsClient() {
  const { success, error: showError } = useToast()
  const searchParams = useSearchParams()
  const deepLinkedBudgetId = searchParams.get('budgetId')

  const [budgets, setBudgets] = useState<Budget[]>([])
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Budget | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Budget | null>(null)

  const [detailBudget, setDetailBudget] = useState<Budget | null>(null)
  const [detailExpenses, setDetailExpenses] = useState<BudgetDetailExpense[]>([])
  const [detailTrend, setDetailTrend] = useState<BudgetTrendPoint[]>([])
  const [detailLoading, setDetailLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/budgets?month=${month}`)
      const data = await res.json()
      setBudgets(data.budgets ?? [])
    } catch {
      showError('Failed to load budgets')
    } finally {
      setLoading(false)
    }
  }, [month, showError])

  useEffect(() => {
    void load()
  }, [load])

  const openBudgetDetail = useCallback(async (b: Budget) => {
    setDetailBudget(b)
    setDetailLoading(true)
    setDetailExpenses([])
    setDetailTrend([])
    try {
      const res = await fetch(`/api/budgets/${b._id}`)
      if (res.ok) {
        const data = await res.json()
        if (data.budget) setDetailBudget(data.budget)
        setDetailExpenses(data.expenses ?? [])
        setDetailTrend(data.trend ?? [])
      }
    } catch {
      // Keep summary view even if detail expenses fail
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!deepLinkedBudgetId || budgets.length === 0) return
    const match = budgets.find((b) => b._id === deepLinkedBudgetId)
    if (match) {
      void openBudgetDetail(match)
    }
  }, [deepLinkedBudgetId, budgets, openBudgetDetail])

  async function save(form: Record<string, unknown>) {
    if (!form.amount || Number(form.amount) <= 0) {
      showError('Amount required')
      return
    }
    setSaving(true)
    try {
      const url = editing ? `/api/budgets/${editing._id}` : '/api/budgets'
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      if (!res.ok) {
        const d = await res.json()
        throw new Error(d.error)
      }
      success(editing ? 'Budget updated' : 'Budget set')
      setModalOpen(false)
      setEditing(null)
      await load()
    } catch (e) {
      showError(e instanceof Error ? e.message : 'Failed')
    } finally {
      setSaving(false)
    }
  }

  async function togglePause(b: Budget) {
    await fetch(`/api/budgets/${b._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: b.status === 'active' ? 'paused' : 'active' }),
    })
    void load()
  }

  async function del() {
    if (!deleteTarget) return
    await fetch(`/api/budgets/${deleteTarget._id}`, { method: 'DELETE' })
    success('Budget deleted')
    setDeleteTarget(null)
    void load()
  }

  const overCount = budgets.filter((b) => b.overBudget).length
  const totalBudgetMinor = budgets.reduce((sum, b) => sum + b.amountMinor, 0)
  const totalSpentMinor = budgets.reduce((sum, b) => sum + b.spentMinor, 0)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Budgets
          </h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Automatic expense tracking with smart threshold alerts
          </p>
        </div>
        <GlassButton
          variant="primary"
          icon={<Plus size={15} />}
          onClick={() => {
            setEditing(null)
            setModalOpen(true)
          }}
        >
          Set Budget
        </GlassButton>
      </div>

      {/* Month selector */}
      <GlassCard padding="sm" className="flex items-center gap-3 w-fit">
        <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          Month
        </label>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="glass-input rounded-xl text-sm px-3 py-1.5 min-w-0"
        />
      </GlassCard>

      <BudgetSummaryBar
        totalBudgetMinor={totalBudgetMinor}
        totalSpentMinor={totalSpentMinor}
        loading={loading}
      />

      {overCount > 0 && (
        <GlassCard
          padding="sm"
          className="flex items-center gap-3"
          style={{ background: 'rgba(220,38,38,0.06)', border: '1px solid rgba(220,38,38,0.15)' }}
        >
          <AlertTriangle size={16} style={{ color: 'var(--danger)', flexShrink: 0 }} />
          <p className="text-sm" style={{ color: 'var(--danger-text)' }}>
            {overCount} budget{overCount === 1 ? '' : 's'} exceeded in this period.
          </p>
        </GlassCard>
      )}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="glass rounded-2xl h-32 animate-pulse"
              style={{ background: 'rgba(0,0,0,0.04)' }}
            />
          ))}
        </div>
      ) : budgets.length === 0 ? (
        <GlassCard className="flex flex-col items-center gap-3 py-16 text-center">
          <BarChart2 size={40} style={{ color: 'var(--text-faint)' }} />
          <p className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
            No budgets set for {month}
          </p>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Set monthly, weekly, or custom spending limits per category or total.
          </p>
          <GlassButton
            variant="primary"
            size="sm"
            icon={<Plus size={13} />}
            onClick={() => {
              setEditing(null)
              setModalOpen(true)
            }}
          >
            Set Budget
          </GlassButton>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <AnimatePresence>
            {budgets.map((b) => {
              const catInfo = EXPENSE_CATEGORIES.find((c) => c.value === b.category)
              const badge = getStatusBadge(b)
              const expensesHref = buildExpensesHref(b)
              const displayPct = b.rawPct ?? b.pct

              return (
                <motion.div
                  key={b._id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex"
                >
                  <GlassCard
                    padding="md"
                    className={`w-full flex flex-col${b.overBudget ? ' ring-1 ring-red-400/30' : ''}`}
                  >
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xl shrink-0">
                          {b.category === 'all' ? '🌐' : (catInfo?.emoji ?? '📦')}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              href={expensesHref}
                              className="font-semibold text-sm truncate hover:underline"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {b.name ?? (b.category === 'all' ? 'Total Budget' : catInfo?.label ?? b.category)}
                            </Link>
                            <span
                              className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                              style={{ background: badge.bg, color: badge.color }}
                            >
                              {badge.label}
                            </span>
                            {b.status === 'paused' && (
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded-full"
                                style={{ background: 'rgba(0,0,0,0.06)', color: 'var(--text-muted)' }}
                              >
                                Paused
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
                            <span className="capitalize">{b.periodType ?? 'monthly'}</span>
                            {typeof b.daysRemaining === 'number' && (
                              <span className="inline-flex items-center gap-1">
                                <Calendar size={10} /> {b.daysRemaining}d left
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 ml-2">
                        <button
                          onClick={() => {
                            setEditing(b)
                            setModalOpen(true)
                          }}
                          className="p-1.5 rounded-lg hover:bg-black/[0.05]"
                          style={{ color: 'var(--text-muted)' }}
                          aria-label="Edit budget"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          onClick={() => togglePause(b)}
                          className="p-1.5 rounded-lg hover:bg-black/[0.05]"
                          style={{ color: 'var(--text-faint)' }}
                          aria-label={b.status === 'active' ? 'Pause budget' : 'Resume budget'}
                        >
                          {b.status === 'active' ? '⏸' : '▶'}
                        </button>
                        <button
                          onClick={() => setDeleteTarget(b)}
                          className="p-1.5 rounded-lg hover:bg-red-50"
                          style={{ color: 'var(--danger)' }}
                          aria-label="Delete budget"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div className="mt-auto">
                      <div className="flex justify-between text-xs mb-1.5" style={{ color: 'var(--text-muted)' }}>
                        <Link href={expensesHref} className="hover:underline">
                          Spent: {formatPaise(b.spentMinor)}
                        </Link>
                        {b.overBudget ? (
                          <span className="font-semibold" style={{ color: 'var(--danger-text)' }}>
                            Over by {formatPaise(b.overAmount * 100)} ({displayPct}%)
                          </span>
                        ) : (
                          <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>
                            {displayPct}%
                          </span>
                        )}
                      </div>
                      <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, b.pct)}%`,
                            background: b.overBudget ? '#dc2626' : b.pct >= 90 ? '#f59e0b' : b.pct >= 75 ? '#eab308' : '#3b82f6',
                          }}
                        />
                      </div>
                      <div className="flex justify-between items-center text-xs mt-2" style={{ color: 'var(--text-faint)' }}>
                        <button
                          type="button"
                          onClick={() => void openBudgetDetail(b)}
                          className="hover:underline text-left"
                        >
                          Remaining: {b.overBudget ? '—' : formatPaise(b.remainingMinor)}
                        </button>
                        <div className="flex items-center gap-2">
                          <span>Limit: {formatPaise(b.amountMinor)}</span>
                          <button
                            type="button"
                            onClick={() => void openBudgetDetail(b)}
                            className="text-[11px] font-medium px-2 py-0.5 rounded-lg hover:bg-black/[0.05]"
                            style={{ color: 'var(--accent-text)' }}
                          >
                            Details
                          </button>
                        </div>
                      </div>
                    </div>
                  </GlassCard>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Budget Detail Modal (recent expenses, trends & direct Expenses link) */}
      <Modal
        isOpen={!!detailBudget}
        onClose={() => setDetailBudget(null)}
        title={detailBudget?.name ?? 'Budget Details'}
        size="md"
      >
        {detailBudget && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="glass rounded-xl p-2.5">
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Limit</p>
                <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {formatPaise(detailBudget.amountMinor)}
                </p>
              </div>
              <div className="glass rounded-xl p-2.5">
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Spent</p>
                <p className="text-sm font-bold" style={{ color: detailBudget.overBudget ? 'var(--danger-text)' : 'var(--text-primary)' }}>
                  {formatPaise(detailBudget.spentMinor)}
                </p>
              </div>
              <div className="glass rounded-xl p-2.5">
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Remaining</p>
                <p className="text-sm font-bold" style={{ color: 'var(--accent-text)' }}>
                  {detailBudget.overBudget ? `-${formatPaise(detailBudget.overAmount * 100)}` : formatPaise(detailBudget.remainingMinor)}
                </p>
              </div>
            </div>

            {detailTrend.length > 0 && (
              <div className="glass rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>
                  <TrendingUp size={13} /> Daily Spending Trend ({detailBudget.startDate} – {detailBudget.endDate})
                </div>
                <div className="flex items-end gap-1 h-14">
                  {detailTrend.slice(-14).map((pt) => {
                    const max = Math.max(...detailTrend.map((d) => d.amount), 1)
                    const h = Math.max(8, Math.round((pt.amount / max) * 100))
                    return (
                      <div
                        key={pt.date}
                        title={`${pt.date}: ₹${pt.amount}`}
                        className="flex-1 rounded-t bg-indigo-500/70"
                        style={{ height: `${h}%` }}
                      />
                    )
                  })}
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                  Matching Expenses
                </h3>
                <Link
                  href={buildExpensesHref(detailBudget)}
                  className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                  style={{ color: 'var(--accent-text)' }}
                >
                  Open in Expenses <ExternalLink size={11} />
                </Link>
              </div>
              {detailLoading ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-9 rounded-xl animate-pulse" style={{ background: 'rgba(0,0,0,0.04)' }} />
                  ))}
                </div>
              ) : detailExpenses.length === 0 ? (
                <p className="text-xs py-4 text-center" style={{ color: 'var(--text-faint)' }}>
                  No matching expenses recorded in this period yet.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {detailExpenses.map((e) => (
                    <div
                      key={e._id}
                      className="flex items-center justify-between text-xs px-3 py-2 rounded-xl"
                      style={{ background: 'rgba(0,0,0,0.03)' }}
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                          {e.description || e.category}
                          {e.refunded ? ' (Refunded)' : ''}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                          {e.date} · {e.category}
                        </p>
                      </div>
                      <span className="font-semibold shrink-0 ml-2" style={{ color: 'var(--text-primary)' }}>
                        ₹{e.eligibleAmount}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false)
          setEditing(null)
        }}
        title={editing ? 'Edit Budget' : 'Set Budget'}
        size="sm"
      >
        <BudgetForm
          initial={editing ?? undefined}
          onSave={save}
          onClose={() => {
            setModalOpen(false)
            setEditing(null)
          }}
          loading={saving}
        />
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={del}
        title="Delete Budget"
        message={`Remove the ${deleteTarget?.name ?? deleteTarget?.category} budget?`}
        confirmLabel="Delete"
        danger
      />
    </div>
  )
}
