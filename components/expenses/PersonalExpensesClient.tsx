'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Plus, Search, X, Edit3, Trash2, Filter, Calendar,
  Wallet, TrendingUp, Users, ImageIcon, ChevronDown, ChevronUp,
  AlertTriangle, CheckCircle2, Info, RefreshCw, ArrowUp, ArrowDown,
  Zap, TrendingDown, BarChart2,
} from 'lucide-react'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from 'recharts'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { SmartAmountInput } from '@/components/ui/SmartAmountInput'
import { parseAmountExpression } from '@/lib/amountParser'
import { Modal, ConfirmDialog } from '@/components/ui/Modal'
import { EmptyState, SkeletonList } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { cn, formatCurrency, formatDate, EXPENSE_CATEGORIES, getTodayString } from '@/lib/utils'
import { useDraft } from '@/hooks/useDraft'
import { SaveDraftStatus } from '@/components/drafts/SaveDraftStatus'
import { UnsavedChangesDialog } from '@/components/drafts/UnsavedChangesDialog'
import { ExpenseCalendar } from './ExpenseCalendar'
import { TransactionCapturePanel, detectProvider } from './TransactionCapturePanel'
import { ProofImageViewer } from './ProofImageViewer'
import type { CapturedImage } from './TransactionCapturePanel'
import type { ParsedTransaction } from '@/lib/transactionParser'
import type { Expense, TransactionCapture, TransactionReference, TransactionProofMeta, PaymentMethod } from '@/types'

// ─── Types ────────────────────────────────────────────────────────────────────

interface ExpenseFormData {
  amount: string
  category: Expense['category']
  description: string
  date: string
  paymentMethod: string
  transactionReference: string
}

const defaultForm: ExpenseFormData = {
  amount: '',
  category: 'food',
  description: '',
  date: getTodayString(),
  paymentMethod: '',
  transactionReference: '',
}

type OcrFilledFields = Partial<Record<keyof ExpenseFormData, boolean>>
type CaptureWarning = 'received' | 'failed' | 'pending' | null
type DateFilterType = 'all' | 'today' | 'week' | 'month' | 'custom' | 'calendar'
type SortType = 'newest' | 'oldest' | 'highest' | 'lowest'
type ChartPeriod = 'daily' | 'weekly' | 'monthly'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatSelectedDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
}

function detectPaymentMethodFromParsed(parsed: ParsedTransaction | null): PaymentMethod | '' {
  if (!parsed) return ''
  const text = [parsed.upiId, parsed.bank, parsed.paidTo, parsed.receivedFrom]
    .filter(Boolean).join(' ').toLowerCase()
  if (parsed.upiId || text.includes('upi') || text.includes('@')) return 'upi'
  if (text.includes('cash')) return 'cash'
  if (text.includes('card') || text.includes('debit') || text.includes('credit')) return 'card'
  if (text.includes('net banking') || text.includes('neft') || text.includes('rtgs')) return 'net_banking'
  if (text.includes('wallet')) return 'wallet'
  return ''
}

function getWeekStartDate(): string {
  const d = new Date(); const day = d.getDay()
  const daysToMon = day === 0 ? 6 : day - 1
  const mon = new Date(d); mon.setDate(d.getDate() - daysToMon)
  return mon.toISOString().split('T')[0]
}

function formatTimeFromISO(isoStr: string): string {
  try {
    const d = new Date(isoStr)
    return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
  } catch { return '' }
}

// ─── Component ────────────────────────────────────────────────────────────────

export function PersonalExpensesClient() {
  const searchParams = useSearchParams()
  const draftIdParam = searchParams.get('draftId') ?? undefined
  const openNew      = searchParams.get('new') === '1'

  const [expenses,       setExpenses]       = useState<Expense[]>([])
  const [loading,        setLoading]        = useState(true)
  const [isModalOpen,    setIsModalOpen]    = useState(false)
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null)
  const [deleteTarget,   setDeleteTarget]   = useState<Expense | null>(null)
  const [deleting,       setDeleting]       = useState(false)
  const [saving,         setSaving]         = useState(false)
  const [form,           setForm]           = useState<ExpenseFormData>(defaultForm)
  const [formErrors,     setFormErrors]     = useState<Partial<Record<keyof ExpenseFormData, string>>>({})
  const [searchQuery,    setSearchQuery]    = useState('')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [paymentFilter,  setPaymentFilter]  = useState<string>('all')
  const [sortOrder,      setSortOrder]      = useState<SortType>('newest')
  const [showUnsaved,    setShowUnsaved]    = useState(false)
  const formRef = useRef<ExpenseFormData>(form)
  useEffect(() => { formRef.current = form }, [form])

  // Date filter
  const [dateFilter,   setDateFilter]   = useState<DateFilterType>('month')
  const [customFrom,   setCustomFrom]   = useState('')
  const [customTo,     setCustomTo]     = useState('')
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const calendarTriggerRef = useRef<HTMLButtonElement | null>(null)

  // Chart period
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>('daily')

  // Expanded transaction detail
  const [expandedId, setExpandedId] = useState<string | null>(null)

  // Transaction Capture state
  const [captureExpanded, setCaptureExpanded] = useState(true)
  const [ocrFilled,       setOcrFilled]       = useState<OcrFilledFields>({})
  const [captureWarning,  setCaptureWarning]  = useState<CaptureWarning>(null)
  const [pendingCapture,  setPendingCapture]  = useState<TransactionCapture | null>(null)
  const [ocrConfidence,   setOcrConfidence]   = useState<'high' | 'partial' | 'low' | null>(null)
  const [dupWarning,      setDupWarning]      = useState<{ ref: string; expenseId: string } | null>(null)
  const [subDupWarning,   setSubDupWarning]   = useState<{ subscriptionName: string; existingExpenseId: string } | null>(null)
  const capturedFilesRef = useRef<CapturedImage[]>([])

  // Proof viewer
  const [viewerFileId,   setViewerFileId]   = useState<string | null>(null)
  const [viewerFilename, setViewerFilename] = useState<string | undefined>()

  const { success, error: toastError } = useToast()
  const today = getTodayString()

  // ── Draft integration ──────────────────────────────────────────────────────
  const draft = useDraft({
    type: 'expense',
    initialDraftId: draftIdParam,
    getTitle:  () => formRef.current.description || `₹${formRef.current.amount} ${formRef.current.category}` || 'Expense Draft',
    getData:   () => ({
      ...formRef.current,
      transactionCapture: pendingCaptureRef.current ?? undefined,
    }),
    hasMeaningfulData: () => Boolean(formRef.current.amount || formRef.current.description),
  })

  const pendingCaptureRef = useRef<TransactionCapture | null>(null)
  useEffect(() => { pendingCaptureRef.current = pendingCapture }, [pendingCapture])

  useEffect(() => {
    if (!openNew) return
    if (draftIdParam) {
      fetch(`/api/drafts/${draftIdParam}`)
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          if (d?.draft?.data) {
            const data = d.draft.data as Partial<ExpenseFormData & { transactionCapture?: TransactionCapture }>
            setForm({
              amount:               data.amount ?? '',
              category:             (data.category ?? 'food') as Expense['category'],
              description:          data.description ?? '',
              date:                 data.date ?? today,
              paymentMethod:        data.paymentMethod ?? '',
              transactionReference: data.transactionReference ?? '',
            })
            if (data.transactionCapture) setPendingCapture(data.transactionCapture)
          }
          setEditingExpense(null); setIsModalOpen(true)
        })
        .catch(() => { setEditingExpense(null); setForm(defaultForm); setIsModalOpen(true) })
    } else {
      setEditingExpense(null); setForm(defaultForm); setIsModalOpen(true)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNew])

  function handleModalClose() {
    if (!editingExpense && draft.hasMeaningfulData()) { setShowUnsaved(true) } else { closeModal() }
  }

  function closeModal() {
    setIsModalOpen(false)
    setCaptureExpanded(false)
    setCaptureWarning(null)
    setOcrFilled({})
    setOcrConfidence(null)
    setPendingCapture(null)
    setDupWarning(null)
    setSubDupWarning(null)
    setFormErrors({})
    capturedFilesRef.current = []
  }

  // ── Date helpers ──────────────────────────────────────────────────────────
  function getDateRange(): { from: string; to: string } | null {
    if (dateFilter === 'all')   return null
    if (dateFilter === 'today') return { from: today, to: today }
    if (dateFilter === 'week') {
      return { from: getWeekStartDate(), to: today }
    }
    if (dateFilter === 'month') return { from: `${today.slice(0, 7)}-01`, to: today }
    if (dateFilter === 'custom' && customFrom && customTo) return { from: customFrom, to: customTo }
    if (dateFilter === 'calendar' && selectedDate) return { from: selectedDate, to: selectedDate }
    return null
  }

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchExpenses = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/expenses?limit=500&source=all')
      if (!res.ok) throw new Error('Failed to fetch')
      const data = await res.json()
      setExpenses(data.expenses ?? [])
    } catch { toastError('Failed to load personal spending') }
    finally { setLoading(false) }
  }, [toastError])

  useEffect(() => { void fetchExpenses() }, [fetchExpenses])

  // ── Derived data ──────────────────────────────────────────────────────────
  const range     = getDateRange()
  const weekStart = getWeekStartDate()

  // Personal expenses only for stat cards
  const personalExpenses = expenses.filter((e) => e.source === 'personal')

  const todayTotal  = personalExpenses.filter((e) => e.date === today).reduce((s, e) => s + e.amount, 0)
  const weekTotal   = personalExpenses.filter((e) => e.date >= weekStart && e.date <= today).reduce((s, e) => s + e.amount, 0)
  const monthTotal  = personalExpenses.filter((e) => e.date.startsWith(today.slice(0, 7))).reduce((s, e) => s + e.amount, 0)
  const monthCount  = personalExpenses.filter((e) => e.date.startsWith(today.slice(0, 7))).length

  // Filtered list (all sources for transaction list)
  const filtered = expenses
    .filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false
      if (paymentFilter !== 'all' && e.paymentMethod !== paymentFilter) return false
      if (range && (e.date < range.from || e.date > range.to)) return false
      if (searchQuery) {
        const q = searchQuery.toLowerCase()
        return (e.description ?? '').toLowerCase().includes(q) || e.category.toLowerCase().includes(q)
      }
      return true
    })
    .sort((a, b) => {
      if (sortOrder === 'newest') return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
      if (sortOrder === 'oldest') return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)
      if (sortOrder === 'highest') return b.amount - a.amount
      if (sortOrder === 'lowest') return a.amount - b.amount
      return 0
    })

  const totalFiltered = filtered.reduce((s, e) => s + e.amount, 0)

  // Active filter count (excluding default state)
  const activeFilterCount = [
    categoryFilter !== 'all',
    paymentFilter !== 'all',
    dateFilter !== 'month',
    sortOrder !== 'newest',
    searchQuery.trim() !== '',
  ].filter(Boolean).length

  // Category breakdown for personal expenses in current range
  const rangePersonal = personalExpenses.filter((e) => {
    if (!range) return true
    return e.date >= range.from && e.date <= range.to
  })
  const rangePersonalTotal = rangePersonal.reduce((s, e) => s + e.amount, 0)
  const catBreakdown = EXPENSE_CATEGORIES
    .map((cat) => {
      const amt = rangePersonal.filter((e) => e.category === cat.value).reduce((s, e) => s + e.amount, 0)
      return { ...cat, amount: amt, pct: rangePersonalTotal > 0 ? Math.round((amt / rangePersonalTotal) * 100) : 0 }
    })
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount)

  // ── Chart data ────────────────────────────────────────────────────────────
  function buildChartData() {
    const src = rangePersonal
    if (chartPeriod === 'daily') {
      // Last 7 days relative to today
      const days: string[] = []
      for (let i = 6; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i)
        days.push(d.toISOString().split('T')[0])
      }
      return days.map((day) => ({
        label: new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' }),
        amount: src.filter((e) => e.date === day).reduce((s, e) => s + e.amount, 0),
        isToday: day === today,
      }))
    }
    if (chartPeriod === 'weekly') {
      // Last 6 weeks
      const weeks: Array<{ from: string; to: string; label: string }> = []
      for (let i = 5; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i * 7)
        const day = d.getDay()
        const daysToMon = day === 0 ? 6 : day - 1
        const mon = new Date(d); mon.setDate(d.getDate() - daysToMon)
        const sun = new Date(mon); sun.setDate(mon.getDate() + 6)
        weeks.push({
          from: mon.toISOString().split('T')[0],
          to: sun.toISOString().split('T')[0],
          label: mon.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        })
      }
      return weeks.map((w) => ({
        label: w.label,
        amount: src.filter((e) => e.date >= w.from && e.date <= w.to).reduce((s, e) => s + e.amount, 0),
        isToday: false,
      }))
    }
    // monthly — last 6 months
    const months: Array<{ prefix: string; label: string }> = []
    for (let i = 5; i >= 0; i--) {
      const d = new Date(); d.setMonth(d.getMonth() - i)
      const prefix = d.toISOString().slice(0, 7)
      const label = d.toLocaleDateString('en-IN', { month: 'short' })
      months.push({ prefix, label })
    }
    return months.map((m) => ({
      label: m.label,
      amount: src.filter((e) => e.date.startsWith(m.prefix)).reduce((s, e) => s + e.amount, 0),
      isToday: m.prefix === today.slice(0, 7),
    }))
  }

  const chartData = buildChartData()

  // ── Insights ──────────────────────────────────────────────────────────────
  function buildInsights() {
    if (rangePersonal.length < 2) return null

    const topCat = catBreakdown[0]
    const biggestExpense = rangePersonal.reduce((max, e) => e.amount > max.amount ? e : max, rangePersonal[0])

    // Previous period comparison
    let prevPct: number | null = null
    if (range) {
      const duration = Math.max(1, Math.ceil((new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400000))
      const prevTo = new Date(range.from); prevTo.setDate(prevTo.getDate() - 1)
      const prevFrom = new Date(prevTo); prevFrom.setDate(prevTo.getDate() - duration + 1)
      const prevFromStr = prevFrom.toISOString().split('T')[0]
      const prevToStr   = prevTo.toISOString().split('T')[0]
      const prevTotal = personalExpenses.filter((e) => e.date >= prevFromStr && e.date <= prevToStr).reduce((s, e) => s + e.amount, 0)
      if (prevTotal > 0) {
        prevPct = Math.round(((rangePersonalTotal - prevTotal) / prevTotal) * 100)
      }
    }

    // Fastest growing category vs previous period
    let fastestGrowing: string | null = null
    if (range) {
      const duration = Math.max(1, Math.ceil((new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400000))
      const prevTo = new Date(range.from); prevTo.setDate(prevTo.getDate() - 1)
      const prevFrom = new Date(prevTo); prevFrom.setDate(prevTo.getDate() - duration + 1)
      const prevFromStr = prevFrom.toISOString().split('T')[0]
      const prevToStr   = prevTo.toISOString().split('T')[0]
      let maxGrowth = -Infinity
      for (const cat of EXPENSE_CATEGORIES) {
        const curr = rangePersonal.filter((e) => e.category === cat.value).reduce((s, e) => s + e.amount, 0)
        const prev = personalExpenses.filter((e) => e.category === cat.value && e.date >= prevFromStr && e.date <= prevToStr).reduce((s, e) => s + e.amount, 0)
        if (prev > 0 && curr > prev) {
          const growth = (curr - prev) / prev
          if (growth > maxGrowth) { maxGrowth = growth; fastestGrowing = cat.label }
        }
      }
    }

    return { topCat, biggestExpense, prevPct, fastestGrowing }
  }

  const insights = buildInsights()

  // ── Calendar ──────────────────────────────────────────────────────────────
  function handleCalendarSelect(date: string) { setSelectedDate(date); setDateFilter('calendar'); setCalendarOpen(false) }
  function clearCalendarDate()                { setSelectedDate(null); setDateFilter('month') }
  function handleDateChipClick(f: DateFilterType) { if (f !== 'calendar') { setDateFilter(f); setSelectedDate(null) } }

  function clearAllFilters() {
    setCategoryFilter('all')
    setPaymentFilter('all')
    setDateFilter('month')
    setSortOrder('newest')
    setSearchQuery('')
    setCustomFrom('')
    setCustomTo('')
    setSelectedDate(null)
  }

  // ── CRUD ──────────────────────────────────────────────────────────────────
  function openCreate() {
    setEditingExpense(null)
    setForm({ ...defaultForm, date: today })
    setCaptureExpanded(true)
    setCaptureWarning(null)
    setOcrFilled({})
    setOcrConfidence(null)
    setPendingCapture(null)
    setDupWarning(null)
    setSubDupWarning(null)
    setFormErrors({})
    capturedFilesRef.current = []
    setIsModalOpen(true)
  }

  function openEdit(expense: Expense) {
    if (expense.source === 'group_bill') { toastError('Edit this expense from the Group Bills tab.'); return }
    setEditingExpense(expense)
    setForm({
      amount:               String(expense.amount),
      category:             expense.category,
      description:          expense.description ?? '',
      date:                 expense.date,
      paymentMethod:        expense.paymentMethod ?? '',
      transactionReference: expense.transactionCapture?.references?.[0]?.value ?? '',
    })
    setCaptureExpanded(false)
    setCaptureWarning(null)
    setOcrFilled({})
    setOcrConfidence(null)
    setPendingCapture(null)
    setDupWarning(null)
    setSubDupWarning(null)
    setFormErrors({})
    capturedFilesRef.current = []
    setIsModalOpen(true)
  }

  function validateForm(): boolean {
    const errors: Partial<Record<keyof ExpenseFormData, string>> = {}
    const parsed = parseAmountExpression(form.amount)
    if (!form.amount || parsed.value === null || parsed.error !== null || (parsed.value ?? 0) <= 0) {
      errors.amount = 'Enter a valid amount'
    }
    if (!form.date) errors.date = 'Date is required'
    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSave(forceAdd = false) {
    if (!validateForm()) return
    const parsed = parseAmountExpression(form.amount)
    const amount = parsed.value!

    if (!editingExpense && !forceAdd && form.transactionReference.trim()) {
      const refVal = form.transactionReference.trim().toLowerCase()
      const duplicate = expenses.find((e) => {
        const refs = e.transactionCapture?.references ?? []
        return refs.some((r) => r.value.toLowerCase() === refVal)
      })
      if (duplicate) {
        setDupWarning({ ref: form.transactionReference.trim(), expenseId: duplicate._id })
        return
      }
    }

    if (!editingExpense && !forceAdd) {
      const amt = parseAmountExpression(form.amount).value ?? 0
      const subDup = expenses.find(
        (e) => e.source === 'subscription' && e.date === form.date && Math.abs(e.amount - amt) < 1
      )
      if (subDup) {
        setSubDupWarning({ subscriptionName: subDup.description ?? 'Subscription', existingExpenseId: subDup._id })
        return
      }
    }

    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        amount,
        category: form.category,
        description: form.description.trim() || undefined,
        date: form.date,
        paymentMethod: form.paymentMethod || undefined,
      }

      if (!editingExpense && pendingCapture && capturedFilesRef.current.length > 0) {
        const uploadedProofs: TransactionProofMeta[] = []
        for (const img of capturedFilesRef.current) {
          try {
            const fd = new FormData()
            fd.append('image', img.file, img.filename)
            const res = await fetch('/api/expenses/scan-upload', { method: 'POST', body: fd })
            if (res.ok) {
              const data = await res.json() as { fileId: string; filename: string; mimeType: string; sizeBytes: number }
              uploadedProofs.push({ fileId: data.fileId, filename: data.filename, mimeType: data.mimeType, sizeBytes: data.sizeBytes, uploadedAt: new Date().toISOString() })
            }
          } catch { /* non-fatal */ }
        }
        payload.transactionCapture = {
          ...pendingCapture,
          proofs: uploadedProofs.length > 0 ? uploadedProofs : (pendingCapture.proofs ?? []),
        }
      } else if (!editingExpense && pendingCapture) {
        payload.transactionCapture = pendingCapture
      }

      if (editingExpense) {
        const res = await fetch(`/api/expenses/${editingExpense._id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string }
          if (res.status === 401) throw new Error('session_expired')
          if (res.status === 403) throw new Error('forbidden')
          throw new Error(data.error ?? 'Failed to update expense')
        }
        const data = await res.json()
        setExpenses((prev) => prev.map((e) => e._id === editingExpense._id ? data.expense : e))
        success('Expense updated')
      } else {
        const res = await fetch('/api/expenses', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({})) as { error?: string }
          if (res.status === 401) throw new Error('session_expired')
          if (res.status === 400) throw new Error(data.error ?? 'Please check your inputs and try again.')
          if (res.status === 409) throw new Error(data.error ?? 'A duplicate expense already exists.')
          throw new Error(data.error ?? 'Unable to save the expense right now. Please try again.')
        }
        const data = await res.json()
        setExpenses((prev) => [data.expense, ...prev])
        await draft.deleteDraft()
        const hasProof = (payload.transactionCapture as TransactionCapture | undefined)?.proofs?.length ?? 0
        success(hasProof > 0 ? 'Expense added with transaction proof' : 'Expense added')
      }
      closeModal()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg === 'session_expired') toastError('Your session has expired. Please sign in again.')
      else if (msg === 'forbidden') toastError('You do not have permission to perform this action.')
      else if (msg) toastError(msg)
      else toastError('Failed to save expense. Please try again.')
    }
    finally { setSaving(false) }
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/expenses/${deleteTarget._id}`, { method: 'DELETE' })
      if (!res.ok) {
        if (res.status === 401) throw new Error('Your session has expired. Please sign in again.')
        if (res.status === 403) throw new Error('You do not have permission to delete this expense.')
        if (res.status === 404) throw new Error('Expense not found.')
        throw new Error('Failed to delete expense. Please try again.')
      }
      setExpenses((prev) => prev.filter((e) => e._id !== deleteTarget._id))
      success('Expense deleted'); setDeleteTarget(null)
    } catch (err) {
      toastError(err instanceof Error && err.message ? err.message : 'Failed to delete expense')
    }
    finally { setDeleting(false) }
  }

  // ── OCR fill-from-capture ─────────────────────────────────────────────────
  function handleFillFromCapture(parsed: ParsedTransaction | null, images: CapturedImage[]) {
    setCaptureExpanded(false)
    capturedFilesRef.current = images.filter((i) => i.status === 'done')
    const proofs: TransactionProofMeta[] = capturedFilesRef.current.map((i) => ({
      fileId: '', filename: i.filename, mimeType: i.mimeType, sizeBytes: i.sizeBytes, uploadedAt: new Date().toISOString(),
    }))

    if (!parsed) {
      const noParseCapture: TransactionCapture = {
        currency: 'INR', references: [], extractedAt: new Date().toISOString(),
        extractionMethod: 'ocr_text', multipleDetected: false, lowConfidence: true, proofs,
      }
      setPendingCapture(proofs.length > 0 ? noParseCapture : null)
      setOcrFilled({}); setOcrConfidence(null); setCaptureWarning(null)
      toastError("Couldn't read the transaction details. You can still enter them manually.")
      draft.triggerAutosave()
      return
    }

    if (parsed.direction === 'received') {
      const captureForWarning: TransactionCapture = {
        amountMinor: parsed.amountRupees != null ? Math.round(parsed.amountRupees * 100) : undefined,
        currency: parsed.currency ?? 'INR', direction: parsed.direction, status: parsed.status,
        paidTo: parsed.paidTo, receivedFrom: parsed.receivedFrom, upiId: parsed.upiId,
        phoneNumber: parsed.phoneNumber, bank: parsed.bank, provider: detectProvider(parsed),
        references: parsed.references ?? [], transactionDate: parsed.transactionDate,
        transactionTime: parsed.transactionTime, extractedAt: new Date().toISOString(),
        extractionMethod: 'ocr_text', multipleDetected: parsed.multipleDetected,
        lowConfidence: parsed.lowConfidence, proofs,
      }
      setPendingCapture(captureForWarning)
      doFillForm(parsed, proofs)
      setCaptureWarning('received')
      setCaptureExpanded(true)
      return
    }

    if (parsed.status === 'failed' || parsed.status === 'declined') {
      doFillForm(parsed, proofs); setCaptureWarning('failed'); setCaptureExpanded(true); return
    }
    if (parsed.status === 'pending') { setCaptureWarning('pending'); setCaptureExpanded(true) }

    doFillForm(parsed, proofs)
  }

  function doFillForm(parsed: ParsedTransaction, proofs: TransactionProofMeta[]) {
    const filled: OcrFilledFields = {}
    const newAmount = parsed.amountRupees != null ? String(parsed.amountRupees) : ''
    const newDate   = parsed.transactionDate ?? ''
    const newDesc   = parsed.paidTo ? parsed.paidTo : parsed.receivedFrom ? `From: ${parsed.receivedFrom}` : ''
    const newMethod = detectPaymentMethodFromParsed(parsed)
    const REF_PRIORITY: Record<string, number> = {
      UTR: 1, UPI_TRANSACTION_ID: 2, UPI_REF: 3, TRANSACTION_ID: 4, REFERENCE_NUMBER: 5, OTHER: 6,
    }
    const sortedRefs = [...(parsed.references ?? [])].sort((a, b) => (REF_PRIORITY[a.type] ?? 9) - (REF_PRIORITY[b.type] ?? 9))
    const newRef = sortedRefs[0]?.value ?? ''

    if (newAmount) filled.amount = true
    if (newDate)   filled.date = true
    if (newDesc)   filled.description = true
    if (newMethod) filled.paymentMethod = true
    if (newRef)    filled.transactionReference = true

    setForm((prev) => ({
      ...prev,
      amount:               newAmount  || prev.amount,
      description:          newDesc    || prev.description,
      date:                 newDate    || prev.date,
      paymentMethod:        newMethod  || prev.paymentMethod,
      transactionReference: newRef     || prev.transactionReference,
    }))
    setOcrFilled(filled)
    setOcrConfidence(parsed.confidence)

    const capture: TransactionCapture = {
      amountMinor: parsed.amountRupees != null ? Math.round(parsed.amountRupees * 100) : undefined,
      currency: parsed.currency ?? 'INR', direction: parsed.direction, status: parsed.status,
      paidTo: parsed.paidTo, receivedFrom: parsed.receivedFrom, upiId: parsed.upiId,
      phoneNumber: parsed.phoneNumber, bank: parsed.bank, provider: detectProvider(parsed),
      references: parsed.references ?? [], transactionDate: parsed.transactionDate,
      transactionTime: parsed.transactionTime, extractedAt: new Date().toISOString(),
      extractionMethod: 'ocr_text', multipleDetected: parsed.multipleDetected,
      lowConfidence: parsed.lowConfidence, proofs,
    }
    setPendingCapture(capture)
    draft.triggerAutosave()
  }

  // ── Proof viewer ──────────────────────────────────────────────────────────
  function openProofViewer(fileId: string, filename?: string) {
    setViewerFileId(fileId); setViewerFilename(filename)
  }
  function closeProofViewer() { setViewerFileId(null); setViewerFilename(undefined) }

  // ── Grouping (for transaction list by date) ───────────────────────────────
  const grouped: Record<string, Expense[]> = {}
  for (const e of filtered) {
    if (!grouped[e.date]) grouped[e.date] = []
    grouped[e.date].push(e)
  }
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
  const yesterdayStr = yesterday.toISOString().split('T')[0]
  // For non-"newest" sorts, don't group by date — show flat list
  const shouldGroup = sortOrder === 'newest' || sortOrder === 'oldest'
  const sortedDates = shouldGroup
    ? Object.keys(grouped).sort((a, b) => sortOrder === 'newest' ? b.localeCompare(a) : a.localeCompare(b))
    : [null as unknown as string]

  const isCalendarActive = dateFilter === 'calendar' && !!selectedDate

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-5">
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Personal Spending</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>Your individual expenses</p>
        </div>
        <GlassButton variant="primary" onClick={openCreate} className="gap-1.5">
          <Plus size={15} />
          <span className="hidden sm:inline">Add Expense</span>
          <span className="sm:hidden">Add</span>
        </GlassButton>
      </div>

      {/* ── Main two-column layout ──────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row gap-5 lg:items-start">

        {/* ── Left column ─────────────────────────────────────────────────── */}
        <div className="flex flex-col gap-5 flex-1 min-w-0">

          {/* ── Stat cards ────────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
            {[
              { label: 'Today',       value: todayTotal, icon: <Calendar size={13} />, color: '#0ea5e9',  bg: 'rgba(14,165,233,0.08)'  },
              { label: 'This Week',   value: weekTotal,  icon: <TrendingUp size={13} />, color: '#8b5cf6', bg: 'rgba(139,92,246,0.08)' },
              { label: 'This Month',  value: monthTotal, icon: <Wallet size={13} />,   color: '#10b981',  bg: 'rgba(16,185,129,0.08)'  },
              { label: 'Transactions',value: monthCount, icon: <BarChart2 size={13} />,color: '#f59e0b',  bg: 'rgba(245,158,11,0.08)', isCount: true },
            ].map(({ label, value, icon, color, bg, isCount }) => (
              <div key={label} className="glass rounded-2xl p-3 sm:p-4 flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5" style={{ color }}>
                  <span className="p-1 rounded-lg" style={{ background: bg }}>{icon}</span>
                  <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>{label}</span>
                </div>
                <p className="text-lg sm:text-xl font-bold tabular-nums leading-none" style={{ color: 'var(--text-primary)' }}>
                  {isCount ? value : formatCurrency(value)}
                </p>
              </div>
            ))}
          </div>

          {/* ── Spending trends chart ──────────────────────────────────────── */}
          <div className="glass rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Spending Trends</span>
              <div className="flex gap-1">
                {(['daily', 'weekly', 'monthly'] as ChartPeriod[]).map((p) => (
                  <button
                    key={p}
                    onClick={() => setChartPeriod(p)}
                    className={cn('px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize transition-colors',
                      chartPeriod === p ? 'glass-segment-active' : 'hover:bg-black/[0.04]')}
                    style={chartPeriod !== p ? { color: 'var(--text-muted)' } : {}}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={chartData} barSize={16} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--text-faint)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: 'var(--text-faint)' }} axisLine={false} tickLine={false} tickFormatter={(v) => v === 0 ? '' : `₹${Math.round(v / 1000)}k`} />
                <Tooltip
                  formatter={(value) => [typeof value === 'number' ? formatCurrency(value) : String(value), 'Spent']}
                  contentStyle={{ background: 'var(--glass-bg, rgba(255,255,255,0.9))', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }}
                  cursor={{ fill: 'rgba(99,102,241,0.06)' }}
                />
                <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                  {chartData.map((entry, index) => (
                    <Cell
                      key={index}
                      fill={entry.isToday ? 'var(--accent, #6366f1)' : 'rgba(99,102,241,0.35)'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* ── Category breakdown ─────────────────────────────────────────── */}
          {catBreakdown.length > 0 && (
            <div className="glass rounded-2xl p-4">
              <span className="text-sm font-semibold mb-3 block" style={{ color: 'var(--text-primary)' }}>Category Breakdown</span>
              <div className="flex flex-col gap-2.5">
                {catBreakdown.map((cat) => (
                  <div key={cat.value} className="flex items-center gap-3">
                    <span className="text-base w-6 flex-shrink-0 text-center">{cat.emoji}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-medium truncate" style={{ color: 'var(--text-secondary)' }}>{cat.label}</span>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{formatCurrency(cat.amount)}</span>
                          <span className="text-[10px] w-7 text-right" style={{ color: 'var(--text-faint)' }}>{cat.pct}%</span>
                        </div>
                      </div>
                      <div className="h-1 rounded-full overflow-hidden" style={{ background: 'rgba(0,0,0,0.06)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${cat.pct}%`, background: cat.color }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ── Filters ───────────────────────────────────────────────────── */}
          <div className="flex flex-col gap-2">
            {/* Search + filter controls row */}
            <div className="flex gap-2 flex-wrap">
              <div className="relative flex-1 min-w-[180px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-faint)' }} />
                <input
                  className="glass-input w-full rounded-xl pl-9 pr-9 py-2.5 text-sm"
                  placeholder="Search expenses…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 hover:opacity-80" style={{ color: 'var(--text-faint)' }} aria-label="Clear search">
                    <X size={14} />
                  </button>
                )}
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="glass-input rounded-xl px-3 py-2 text-xs appearance-none"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Filter by category"
              >
                <option value="all">All categories</option>
                {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>)}
              </select>

              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="glass-input rounded-xl px-3 py-2 text-xs appearance-none"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Filter by payment method"
              >
                <option value="all">All methods</option>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="net_banking">Net Banking</option>
                <option value="wallet">Wallet</option>
                <option value="other">Other</option>
              </select>

              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortType)}
                className="glass-input rounded-xl px-3 py-2 text-xs appearance-none"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Sort order"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="highest">Highest first</option>
                <option value="lowest">Lowest first</option>
              </select>

              <div className="relative">
                <button
                  ref={calendarTriggerRef}
                  onClick={() => setCalendarOpen((o) => !o)}
                  aria-label="Open expense calendar"
                  aria-expanded={calendarOpen}
                  aria-haspopup="dialog"
                  className={cn('h-full px-3 rounded-xl transition-colors border text-sm focus-ring flex items-center gap-1.5',
                    isCalendarActive ? 'bg-indigo-500/12 text-indigo-600 border-indigo-500/25' : calendarOpen ? 'bg-black/[0.05] border-black/[0.09]' : 'glass hover:bg-black/[0.04]')}
                  style={!isCalendarActive && !calendarOpen ? { color: 'var(--text-secondary)' } : {}}
                >
                  <Calendar size={14} />
                  <span className="hidden sm:inline text-xs font-medium">{isCalendarActive ? 'Date' : 'Browse'}</span>
                </button>
                <div className="sm:relative">
                  <ExpenseCalendar selectedDate={selectedDate} onSelectDate={handleCalendarSelect} triggerRef={calendarTriggerRef} isOpen={calendarOpen} onClose={() => setCalendarOpen(false)} />
                </div>
              </div>
            </div>

            {/* Date chips row */}
            <div className="flex gap-1.5 flex-wrap items-center">
              {([
                { key: 'today', label: 'Today' },
                { key: 'week',  label: 'This Week' },
                { key: 'month', label: 'This Month' },
                { key: 'custom',label: 'Custom' },
                { key: 'all',   label: 'All' },
              ] as const).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => handleDateChipClick(key)}
                  className={cn('px-3 py-1.5 rounded-xl text-xs font-medium transition-colors',
                    dateFilter === key ? 'bg-indigo-500/12 text-indigo-600 border border-indigo-500/25' : 'glass hover:bg-black/[0.04]')}
                  style={dateFilter !== key ? { color: 'var(--text-secondary)' } : {}}
                >
                  {label}
                </button>
              ))}

              {isCalendarActive && selectedDate && (
                <motion.div initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.92 }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border"
                  style={{ background: 'rgba(37,99,235,0.10)', borderColor: 'rgba(37,99,235,0.22)', color: 'var(--accent)' }}
                >
                  <Calendar size={11} />
                  <span>{formatSelectedDate(selectedDate)}</span>
                  <button onClick={clearCalendarDate} aria-label="Clear selected date" className="ml-0.5 hover:opacity-70"><X size={11} /></button>
                </motion.div>
              )}

              {activeFilterCount > 0 && (
                <button
                  onClick={clearAllFilters}
                  className="ml-auto flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-xl hover:bg-red-500/10 hover:text-red-500 transition-colors"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X size={11} />
                  Clear filters
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[10px] font-bold ml-0.5"
                    style={{ background: 'rgba(99,102,241,0.15)', color: 'var(--accent)' }}>
                    {activeFilterCount}
                  </span>
                </button>
              )}
            </div>

            {dateFilter === 'custom' && (
              <div className="flex gap-2 items-center">
                <GlassInput type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="text-xs" aria-label="Custom range start date" />
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>to</span>
                <GlassInput type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="text-xs" aria-label="Custom range end date" />
              </div>
            )}
          </div>

          {/* ── Calendar active banner ─────────────────────────────────────── */}
          <AnimatePresence>
            {isCalendarActive && selectedDate && (
              <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="glass-elevated rounded-2xl px-4 py-3.5 flex items-center justify-between">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <Calendar size={13} style={{ color: 'var(--accent)' }} />
                    <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{formatSelectedDate(selectedDate)}</span>
                    {selectedDate === today && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full uppercase tracking-wider" style={{ background: 'rgba(37,99,235,0.10)', color: 'var(--accent)' }}>Today</span>}
                  </div>
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {filtered.length > 0 ? `${filtered.length} expense${filtered.length !== 1 ? 's' : ''}` : 'No expenses on this day'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {filtered.length > 0 && <span className="text-base font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatCurrency(totalFiltered)}</span>}
                  <button onClick={clearCalendarDate} className="text-xs px-2.5 py-1 rounded-lg glass hover:bg-black/[0.05] transition-colors" style={{ color: 'var(--text-muted)' }}>Clear date</button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ── Transaction list ──────────────────────────────────────────── */}
          {loading ? (
            <SkeletonList lines={5} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={expenses.length === 0 ? '💸' : isCalendarActive ? '📅' : '🔍'}
              title={
                expenses.length === 0
                  ? 'Your spending starts here.'
                  : isCalendarActive
                    ? `No expenses on ${formatSelectedDate(selectedDate!)}`
                    : 'No expenses match your filters.'
              }
              description={expenses.length === 0 ? 'Start tracking your spending by adding your first expense.' : undefined}
              action={
                expenses.length === 0
                  ? <GlassButton variant="primary" size="sm" onClick={openCreate}><Plus size={14} /> Add Expense</GlassButton>
                  : activeFilterCount > 0
                    ? <GlassButton variant="secondary" size="sm" onClick={clearAllFilters}>Clear Filters</GlassButton>
                    : undefined
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              <AnimatePresence mode="popLayout">
                {shouldGroup
                  ? sortedDates.map((date) => {
                      const dayExpenses = grouped[date]
                      const dayTotal    = dayExpenses.reduce((s, e) => s + e.amount, 0)
                      const dateLabel   = date === today ? 'Today' : date === yesterdayStr ? 'Yesterday' : formatDate(date)
                      return (
                        <motion.div key={date} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{dateLabel}</span>
                            <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>{formatCurrency(dayTotal)}</span>
                          </div>
                          <div className="flex flex-col gap-1">
                            {dayExpenses.map((expense) => (
                              <ExpenseRow
                                key={expense._id}
                                expense={expense}
                                isExpanded={expandedId === expense._id}
                                onToggle={() => setExpandedId((id) => id === expense._id ? null : expense._id)}
                                onEdit={openEdit}
                                onDelete={(e) => setDeleteTarget(e)}
                                onViewProof={openProofViewer}
                              />
                            ))}
                          </div>
                        </motion.div>
                      )
                    })
                  : (
                    <motion.div key="flat" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col gap-1">
                      {filtered.map((expense) => (
                        <ExpenseRow
                          key={expense._id}
                          expense={expense}
                          isExpanded={expandedId === expense._id}
                          onToggle={() => setExpandedId((id) => id === expense._id ? null : expense._id)}
                          onEdit={openEdit}
                          onDelete={(e) => setDeleteTarget(e)}
                          onViewProof={openProofViewer}
                        />
                      ))}
                    </motion.div>
                  )
                }
              </AnimatePresence>

              {/* Footer summary */}
              <div className="glass rounded-xl px-4 py-3 flex items-center justify-between">
                <span className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  {filtered.length} expense{filtered.length !== 1 ? 's' : ''}
                  {dateFilter !== 'all' && <span style={{ color: 'var(--text-faint)' }}> · filtered view</span>}
                </span>
                <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {formatCurrency(totalFiltered)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* ── Right column ────────────────────────────────────────────────── */}
        <div className="flex flex-col gap-4 lg:w-80 xl:w-96 flex-shrink-0">

          {/* ── Insights panel ──────────────────────────────────────────── */}
          {insights && (
            <div className="glass rounded-2xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <Zap size={14} style={{ color: 'var(--accent)' }} />
                <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Spending Insights</span>
              </div>
              <div className="flex flex-col gap-3">

                {/* Top category */}
                {insights.topCat && (
                  <InsightRow
                    icon={<span className="text-base">{insights.topCat.emoji}</span>}
                    label="Top category"
                    value={`${insights.topCat.label} · ${formatCurrency(insights.topCat.amount)}`}
                    sub={`${insights.topCat.pct}% of spending`}
                  />
                )}

                {/* Biggest expense */}
                {insights.biggestExpense && (
                  <InsightRow
                    icon={<ArrowUp size={14} style={{ color: '#ef4444' }} />}
                    label="Biggest expense"
                    value={formatCurrency(insights.biggestExpense.amount)}
                    sub={insights.biggestExpense.description || EXPENSE_CATEGORIES.find((c) => c.value === insights.biggestExpense.category)?.label || insights.biggestExpense.category}
                  />
                )}

                {/* vs previous period */}
                {insights.prevPct !== null && (
                  <InsightRow
                    icon={insights.prevPct > 0
                      ? <TrendingUp size={14} style={{ color: '#ef4444' }} />
                      : <TrendingDown size={14} style={{ color: '#10b981' }} />}
                    label="vs previous period"
                    value={`${insights.prevPct > 0 ? '+' : ''}${insights.prevPct}%`}
                    sub={insights.prevPct > 0 ? 'More than last period' : insights.prevPct < 0 ? 'Less than last period' : 'Same as last period'}
                    valueColor={insights.prevPct > 0 ? '#ef4444' : insights.prevPct < 0 ? '#10b981' : undefined}
                  />
                )}

                {/* Fastest growing category */}
                {insights.fastestGrowing && (
                  <InsightRow
                    icon={<TrendingUp size={14} style={{ color: '#f59e0b' }} />}
                    label="Fastest growing"
                    value={insights.fastestGrowing}
                    sub="Category with biggest increase"
                  />
                )}
              </div>
            </div>
          )}

          {/* ── Quick Add (Add Expense button) for desktop ───────────────── */}
          <div className="hidden lg:block">
            <GlassButton variant="primary" fullWidth onClick={openCreate} className="gap-2">
              <Plus size={15} /> Add Expense
            </GlassButton>
          </div>
        </div>
      </div>

      {/* ── Create / Edit Modal ──────────────────────────────────────────────── */}
      <Modal isOpen={isModalOpen} onClose={handleModalClose} title={editingExpense ? 'Edit Expense' : 'Add Personal Expense'} size="lg">
        <div className="flex flex-col gap-4">

          {!editingExpense && ocrConfidence && (
            <OcrBanner confidence={ocrConfidence} hasProof={!!(pendingCapture?.proofs?.length)} />
          )}

          {/* Amount */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Amount</label>
              {ocrFilled.amount && <VerifyBadge />}
            </div>
            <SmartAmountInput
              value={form.amount}
              onChange={(raw) => {
                setForm((f) => ({ ...f, amount: raw }))
                setOcrFilled((f) => ({ ...f, amount: false }))
                setDupWarning(null)
                setFormErrors((e) => ({ ...e, amount: undefined }))
                if (!editingExpense) draft.triggerAutosave()
              }}
              currency="INR"
              autoFocus
              required
            />
            {formErrors.amount && <p className="text-xs mt-1" style={{ color: '#ef4444' }}>{formErrors.amount}</p>}
          </div>

          {/* Category — emoji grid */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide mb-2 block" style={{ color: 'var(--text-muted)' }}>Category</label>
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {EXPENSE_CATEGORIES.map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => { setForm((f) => ({ ...f, category: cat.value as Expense['category'] })); if (!editingExpense) draft.triggerAutosave() }}
                  className={cn(
                    'flex flex-col items-center gap-1 p-2 rounded-xl border text-center transition-all',
                    form.category === cat.value
                      ? 'border-indigo-500/40 bg-indigo-500/10'
                      : 'border-transparent glass hover:border-black/[0.1]'
                  )}
                >
                  <span className="text-xl leading-none">{cat.emoji}</span>
                  <span className="text-[10px] font-medium leading-none" style={{ color: form.category === cat.value ? 'var(--accent)' : 'var(--text-muted)' }}>{cat.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>Description <span className="font-normal text-xs" style={{ color: 'var(--text-faint)' }}>(optional)</span></label>
              {ocrFilled.description && <VerifyBadge />}
            </div>
            <GlassInput
              placeholder="What was it for?"
              value={form.description}
              onChange={(e) => {
                setForm((f) => ({ ...f, description: e.target.value }))
                setOcrFilled((f) => ({ ...f, description: false }))
                if (!editingExpense) draft.triggerAutosave()
              }}
            />
          </div>

          {/* Date + Payment Method */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>Date</label>
                {ocrFilled.date && <VerifyBadge />}
              </div>
              <GlassInput
                type="date"
                value={form.date}
                onChange={(e) => {
                  setForm((f) => ({ ...f, date: e.target.value }))
                  setOcrFilled((f) => ({ ...f, date: false }))
                  setFormErrors((er) => ({ ...er, date: undefined }))
                  if (!editingExpense) draft.triggerAutosave()
                }}
              />
              {formErrors.date && <p className="text-xs mt-1" style={{ color: '#ef4444' }}>{formErrors.date}</p>}
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>Payment Method</label>
                {ocrFilled.paymentMethod && <VerifyBadge />}
              </div>
              <GlassSelect
                value={form.paymentMethod}
                onChange={(v) => {
                  setForm((f) => ({ ...f, paymentMethod: v }))
                  setOcrFilled((f) => ({ ...f, paymentMethod: false }))
                  if (!editingExpense) draft.triggerAutosave()
                }}
                options={[
                  { value: '',            label: 'Select…'     },
                  { value: 'upi',         label: 'UPI'         },
                  { value: 'cash',        label: 'Cash'        },
                  { value: 'card',        label: 'Card'        },
                  { value: 'net_banking', label: 'Net Banking' },
                  { value: 'wallet',      label: 'Wallet'      },
                  { value: 'other',       label: 'Other'       },
                ]}
              />
            </div>
          </div>

          {/* Transaction Reference */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                Transaction Reference <span className="font-normal text-xs" style={{ color: 'var(--text-faint)' }}>(optional)</span>
              </label>
              {ocrFilled.transactionReference && <VerifyBadge />}
            </div>
            <GlassInput
              placeholder="UTR / UPI Transaction ID"
              value={form.transactionReference}
              onChange={(e) => {
                setForm((f) => ({ ...f, transactionReference: e.target.value }))
                setOcrFilled((f) => ({ ...f, transactionReference: false }))
                setDupWarning(null)
                if (!editingExpense) draft.triggerAutosave()
              }}
            />
          </div>

          {/* Transaction Capture (create mode only) */}
          {!editingExpense && (
            <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
              <button
                type="button"
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-left transition-colors hover:bg-black/[0.03]"
                onClick={() => setCaptureExpanded((v) => !v)}
                aria-expanded={captureExpanded}
              >
                <div className="flex items-center gap-2">
                  <ImageIcon size={14} style={{ color: captureExpanded ? 'var(--accent)' : 'var(--text-muted)' }} />
                  <span className="text-xs font-semibold" style={{ color: captureExpanded ? 'var(--accent)' : 'var(--text-muted)' }}>Transaction Capture</span>
                  {pendingCapture && (pendingCapture.proofs?.length ?? 0) > 0 && !captureExpanded && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full font-medium" style={{ background: 'rgba(22,163,74,0.12)', color: '#15803d' }}>
                      ✓ {pendingCapture.proofs!.length} screenshot{pendingCapture.proofs!.length !== 1 ? 's' : ''} attached
                    </span>
                  )}
                  {!pendingCapture && !captureExpanded && (
                    <span className="text-[10px]" style={{ color: 'var(--text-faint)' }}>Upload or paste a UPI/payment screenshot</span>
                  )}
                </div>
                {captureExpanded ? <ChevronUp size={14} style={{ color: 'var(--text-faint)' }} /> : <ChevronDown size={14} style={{ color: 'var(--text-faint)' }} />}
              </button>

              <AnimatePresence initial={false}>
                {captureExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}
                    style={{ overflow: 'hidden', borderTop: '1px solid var(--border)' }}
                  >
                    <div className="p-3.5 flex flex-col gap-3">
                      {captureWarning === 'received' && (
                        <div className="rounded-xl p-3.5 flex flex-col gap-3" style={{ background: 'rgba(99,102,241,0.07)', border: '1px solid rgba(99,102,241,0.18)' }}>
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle size={15} style={{ color: '#6366f1', flexShrink: 0, marginTop: 1 }} />
                            <div>
                              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>This screenshot appears to show money received.</p>
                              {pendingCapture?.amountMinor != null && (
                                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                  ₹{(pendingCapture.amountMinor / 100).toFixed(2)}{pendingCapture.receivedFrom ? ` from ${pendingCapture.receivedFrom}` : ''}
                                </p>
                              )}
                              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Received money is not a personal expense. What would you like to do?</p>
                            </div>
                          </div>
                          <div className="flex flex-col gap-2">
                            <GlassButton variant="secondary" size="sm" onClick={() => { toastError('Open Money Tracker to record money received from a person.'); setCaptureWarning(null); setCaptureExpanded(false) }}>
                              Add to Money Tracker
                            </GlassButton>
                            <GlassButton variant="ghost" size="sm" onClick={() => {
                              if (pendingCapture) {
                                const fakeProofs = (pendingCapture.proofs ?? []) as TransactionProofMeta[]
                                const fakeParsed: ParsedTransaction = {
                                  amountRupees: pendingCapture.amountMinor != null ? pendingCapture.amountMinor / 100 : undefined,
                                  amountRaw: pendingCapture.amountMinor != null ? String(pendingCapture.amountMinor / 100) : undefined,
                                  currency: pendingCapture.currency ?? 'INR', direction: pendingCapture.direction,
                                  status: pendingCapture.status, paidTo: pendingCapture.paidTo, receivedFrom: pendingCapture.receivedFrom,
                                  upiId: pendingCapture.upiId, phoneNumber: pendingCapture.phoneNumber, bank: pendingCapture.bank,
                                  references: (pendingCapture.references ?? []) as TransactionReference[],
                                  transactionDate: pendingCapture.transactionDate, transactionTime: pendingCapture.transactionTime,
                                  multipleDetected: pendingCapture.multipleDetected ?? false, lowConfidence: pendingCapture.lowConfidence ?? false, confidence: 'low',
                                }
                                setCaptureWarning(null); setCaptureExpanded(false); doFillForm(fakeParsed, fakeProofs)
                              }
                            }}>
                              Continue as Expense Anyway
                            </GlassButton>
                          </div>
                        </div>
                      )}

                      {captureWarning === 'failed' && (
                        <div className="rounded-xl p-3.5 flex flex-col gap-3" style={{ background: 'rgba(220,38,38,0.07)', border: '1px solid rgba(220,38,38,0.18)' }}>
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle size={15} style={{ color: '#dc2626', flexShrink: 0, marginTop: 1 }} />
                            <div>
                              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Transaction appears to have failed.</p>
                              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Review manually before saving.</p>
                            </div>
                          </div>
                          <GlassButton variant="secondary" size="sm" onClick={() => { setCaptureWarning(null); setCaptureExpanded(false) }}>Review Manually</GlassButton>
                        </div>
                      )}

                      {captureWarning === 'pending' && (
                        <div className="rounded-xl p-3 flex items-start gap-2.5" style={{ background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.18)' }}>
                          <Info size={14} style={{ color: '#b45309', flexShrink: 0, marginTop: 1 }} />
                          <p className="text-xs" style={{ color: '#92400e' }}>Transaction appears to be pending. Verify before saving as an expense.</p>
                        </div>
                      )}

                      <TransactionCapturePanel onFillFromCapture={handleFillFromCapture} onViewImage={(fileId, filename) => openProofViewer(fileId, filename)} />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Extracted transaction summary */}
          {!editingExpense && pendingCapture && !captureExpanded && (
            <ExtractedSummary capture={pendingCapture} onViewProof={(fileId, filename) => openProofViewer(fileId, filename)} />
          )}

          {/* Subscription duplicate warning */}
          {subDupWarning && (
            <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
              className="rounded-xl p-3.5 flex flex-col gap-3"
              style={{ background: 'rgba(14,165,233,0.07)', border: '1px solid rgba(14,165,233,0.22)' }}
            >
              <div className="flex items-start gap-2.5">
                <RefreshCw size={14} style={{ color: '#0369a1', flexShrink: 0, marginTop: 1 }} />
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Possible duplicate subscription expense</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    <strong>{subDupWarning.subscriptionName}</strong> · ₹{(parseAmountExpression(form.amount).value ?? 0).toLocaleString('en-IN')} · {form.date}
                    <br />An auto-generated expense already exists for this subscription on this date.
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <GlassButton variant="secondary" size="sm" onClick={() => { setSubDupWarning(null); closeModal() }}>Remove Duplicate</GlassButton>
                <GlassButton variant="ghost" size="sm" onClick={() => { setSubDupWarning(null); void handleSave(true) }}>Keep Both</GlassButton>
              </div>
            </motion.div>
          )}

          {/* Duplicate transaction warning */}
          {dupWarning && (
            <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
              className="rounded-xl p-3.5 flex flex-col gap-3"
              style={{ background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.22)' }}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle size={14} style={{ color: '#b45309', flexShrink: 0, marginTop: 1 }} />
                <div>
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>Possible duplicate transaction</p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>Reference <span className="font-mono">{dupWarning.ref}</span> already exists in your expenses.</p>
                </div>
              </div>
              <div className="flex gap-2">
                <GlassButton variant="secondary" size="sm" onClick={() => { setDupWarning(null); closeModal() }}>View Existing</GlassButton>
                <GlassButton variant="ghost" size="sm" onClick={() => { setDupWarning(null); void handleSave(true) }}>Add Anyway</GlassButton>
              </div>
            </motion.div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between pt-1">
            {!editingExpense && <SaveDraftStatus status={draft.saveStatus} />}
            <div className="flex gap-2 ml-auto">
              {!editingExpense && <GlassButton variant="secondary" size="sm" onClick={() => draft.saveDraft()}>Save Draft</GlassButton>}
              <GlassButton variant="secondary" onClick={handleModalClose}>Cancel</GlassButton>
              <GlassButton variant="primary" onClick={() => void handleSave()} loading={saving} disabled={saving}>
                {editingExpense ? 'Save Changes' : 'Add Expense'}
              </GlassButton>
            </div>
          </div>
        </div>
      </Modal>

      {/* Proof Image Viewer */}
      <ProofImageViewer isOpen={!!viewerFileId} fileId={viewerFileId} filename={viewerFilename} onClose={closeProofViewer} />

      {/* Unsaved changes dialog */}
      <UnsavedChangesDialog
        isOpen={showUnsaved}
        onContinueEditing={() => setShowUnsaved(false)}
        onSaveAsDraft={async () => { await draft.saveDraft(); setShowUnsaved(false); closeModal() }}
        onDiscard={() => { draft.deleteDraft(); setShowUnsaved(false); closeModal() }}
      />

      {/* Delete confirm */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Expense"
        message={
          deleteTarget?.source === 'group_bill'
            ? `Remove your group-bill share of ${formatCurrency(deleteTarget.amount ?? 0)} from personal spending? The original group bill will not be affected.`
            : `Delete ${deleteTarget?.description || EXPENSE_CATEGORIES.find((c) => c.value === deleteTarget?.category)?.label} — ${formatCurrency(deleteTarget?.amount ?? 0)}?`
        }
        confirmLabel="Delete"
        danger
        loading={deleting}
      />
    </div>
  )
}

// ─── ExpenseRow ───────────────────────────────────────────────────────────────

function ExpenseRow({
  expense, isExpanded, onToggle, onEdit, onDelete, onViewProof,
}: {
  expense: Expense
  isExpanded: boolean
  onToggle: () => void
  onEdit: (e: Expense) => void
  onDelete: (e: Expense) => void
  onViewProof: (fileId: string, filename?: string) => void
}) {
  const cat             = EXPENSE_CATEGORIES.find((c) => c.value === expense.category)
  const isFromGroupBill = expense.source === 'group_bill'
  const isFromSub       = expense.source === 'subscription'
  const hasProof        = (expense.transactionCapture?.proofs?.length ?? 0) > 0
  const firstProof      = expense.transactionCapture?.proofs?.[0]
  const time            = formatTimeFromISO(expense.createdAt)

  return (
    <motion.div layout className="flex flex-col glass rounded-xl overflow-hidden">
      {/* Main row */}
      <button
        type="button"
        className="group w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-white/[0.07] transition-colors"
        onClick={onToggle}
      >
        {/* Category icon */}
        <div className="w-8 h-8 rounded-xl flex items-center justify-center text-base flex-shrink-0" style={{ background: `${cat?.color ?? '#6b7280'}18` }}>
          {cat?.emoji ?? '📦'}
        </div>

        {/* Middle: name + meta */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
              {expense.description || cat?.label || expense.category}
            </p>
            {isFromGroupBill && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 border border-indigo-500/20 shrink-0">
                <Users size={9} /> Group
              </span>
            )}
            {isFromSub && (
              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full shrink-0"
                style={{ background: 'rgba(14,165,233,0.12)', color: '#0369a1', border: '1px solid rgba(14,165,233,0.2)' }}>
                <RefreshCw size={9} /> Sub
              </span>
            )}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span className="capitalize">{cat?.label ?? expense.category}</span>
            {expense.paymentMethod && (
              <span style={{ color: 'var(--text-faint)' }}> · {expense.paymentMethod.replace('_', ' ').toUpperCase()}</span>
            )}
            {time && <span style={{ color: 'var(--text-faint)' }}> · {time}</span>}
          </p>
        </div>

        {/* Right: amount + proof + actions */}
        <div className="flex items-center gap-2 flex-shrink-0">
          {hasProof && firstProof && (
            <button
              type="button"
              title="View transaction proof"
              onClick={(e) => { e.stopPropagation(); onViewProof(firstProof.fileId, firstProof.filename) }}
              className="p-1 rounded-lg border hover:bg-indigo-500/10 transition-colors"
              style={{ borderColor: 'rgba(99,102,241,0.25)', color: 'var(--accent)' }}
            >
              <ImageIcon size={11} />
            </button>
          )}
          <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {formatCurrency(expense.amount)}
          </span>
          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            {!isFromGroupBill && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onEdit(expense) }}
                className="p-1.5 rounded-lg hover:bg-black/[0.05] transition-colors"
                style={{ color: 'var(--text-faint)' }} title="Edit"
              >
                <Edit3 size={12} />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onDelete(expense) }}
              className="p-1.5 rounded-lg hover:bg-red-500/10 hover:text-red-500 transition-colors"
              style={{ color: 'var(--text-faint)' }} title="Delete"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      </button>

      {/* Expanded detail */}
      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }}
            style={{ overflow: 'hidden', borderTop: '1px solid var(--border, rgba(0,0,0,0.07))' }}
          >
            <div className="px-3.5 py-3 flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <DetailField label="Amount" value={formatCurrency(expense.amount)} />
                <DetailField label="Date" value={formatDate(expense.date)} />
                <DetailField label="Category" value={`${cat?.emoji ?? ''} ${cat?.label ?? expense.category}`} />
                {expense.paymentMethod && <DetailField label="Payment" value={expense.paymentMethod.replace('_', ' ').toUpperCase()} />}
                {expense.description && <DetailField label="Description" value={expense.description} className="col-span-2" />}
              </div>
              <div className="flex gap-2 mt-1">
                {!isFromGroupBill && (
                  <GlassButton size="sm" variant="secondary" onClick={() => onEdit(expense)}>
                    <Edit3 size={12} /> Edit
                  </GlassButton>
                )}
                <GlassButton size="sm" variant="danger" onClick={() => onDelete(expense)}>
                  <Trash2 size={12} /> Delete
                </GlassButton>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

// ─── DetailField ──────────────────────────────────────────────────────────────

function DetailField({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <span className="block" style={{ color: 'var(--text-faint)', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</span>
      <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>{value}</span>
    </div>
  )
}

// ─── InsightRow ───────────────────────────────────────────────────────────────

function InsightRow({ icon, label, value, sub, valueColor }: { icon: React.ReactNode; label: string; value: string; sub?: string; valueColor?: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="p-1.5 rounded-lg flex-shrink-0 mt-0.5" style={{ background: 'rgba(99,102,241,0.08)' }}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <span className="text-[11px] block" style={{ color: 'var(--text-muted)' }}>{label}</span>
        <span className="text-sm font-semibold block leading-tight" style={{ color: valueColor ?? 'var(--text-primary)' }}>{value}</span>
        {sub && <span className="text-[11px] block" style={{ color: 'var(--text-faint)' }}>{sub}</span>}
      </div>
    </div>
  )
}

// ─── Reference label map ──────────────────────────────────────────────────────

const REF_LABELS: Record<string, string> = {
  UTR:               'UTR',
  UPI_REF:           'UPI Ref No.',
  UPI_TRANSACTION_ID:'UPI Transaction ID',
  TRANSACTION_ID:    'Transaction ID',
  REFERENCE_NUMBER:  'Reference No.',
  OTHER:             'Reference',
}

// ─── Small UI helpers ─────────────────────────────────────────────────────────

function VerifyBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium" title="Detected from screenshot — please verify" style={{ background: 'rgba(22,163,74,0.12)', color: '#15803d' }}>
      <CheckCircle2 size={9} /> Detected
    </span>
  )
}

function OcrBanner({ confidence, hasProof }: { confidence: 'high' | 'partial' | 'low'; hasProof: boolean }) {
  const cfg = {
    high:    { bg: 'rgba(22,163,74,0.07)',   border: 'rgba(22,163,74,0.18)',   color: '#15803d', icon: <CheckCircle2 size={13} style={{ color: '#16a34a', flexShrink: 0 }} />, text: 'Transaction details detected. Review and confirm before saving.' },
    partial: { bg: 'rgba(99,102,241,0.07)',  border: 'rgba(99,102,241,0.15)',  color: '#4338ca', icon: <Info size={13} style={{ color: '#6366f1', flexShrink: 0 }} />,         text: 'Some details detected. Please verify and fill in the rest.' },
    low:     { bg: 'rgba(245,158,11,0.07)',  border: 'rgba(245,158,11,0.18)',  color: '#92400e', icon: <AlertTriangle size={13} style={{ color: '#b45309', flexShrink: 0 }} />, text: 'Could not read all details. Please fill in manually.' },
  }[confidence]

  return (
    <div className="flex items-start gap-2.5 rounded-xl p-3" style={{ background: cfg.bg, border: `1px solid ${cfg.border}` }}>
      {cfg.icon}
      <p className="text-xs leading-relaxed" style={{ color: cfg.color }}>
        ✓ Transaction details detected.{' '}{cfg.text}
        {hasProof && <> Screenshot saved as private transaction proof.</>}
      </p>
    </div>
  )
}

function ExtractedSummary({
  capture, onViewProof,
}: {
  capture: TransactionCapture
  onViewProof?: (fileId: string, filename: string) => void
}) {
  const rows: Array<[string, string]> = []
  if (capture.status)          rows.push(['Status',   capture.status])
  if (capture.paidTo)          rows.push(['Paid To',  capture.paidTo])
  if (capture.receivedFrom)    rows.push(['From',     capture.receivedFrom])
  if (capture.upiId)           rows.push(['UPI ID',   capture.upiId])
  if (capture.bank)            rows.push(['Bank',     capture.bank])
  if (capture.provider)        rows.push(['Provider', capture.provider])
  if (capture.transactionDate) rows.push(['Txn Date', capture.transactionDate])
  if (capture.transactionTime) rows.push(['Txn Time', capture.transactionTime])
  for (const ref of (capture.references as TransactionReference[])) {
    rows.push([(REF_LABELS[ref.type] ?? ref.type), ref.value])
  }
  if (rows.length === 0 && (capture.proofs?.length ?? 0) === 0) return null

  return (
    <div className="rounded-xl px-3.5 py-3 flex flex-col gap-2" style={{ background: 'rgba(22,163,74,0.06)', border: '1px solid rgba(22,163,74,0.18)' }}>
      <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: '#15803d' }}>Extracted Transaction Details</p>
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-start justify-between gap-3">
          <span className="text-xs flex-shrink-0" style={{ color: 'var(--text-muted)', minWidth: 80 }}>{label}</span>
          <span className="text-xs font-medium text-right break-all" style={{ color: 'var(--text-primary)' }}>{value}</span>
        </div>
      ))}
      {(capture.proofs?.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-0.5">
          {(capture.proofs as TransactionProofMeta[]).map((proof) => (
            <button key={proof.fileId} type="button" onClick={() => onViewProof?.(proof.fileId, proof.filename)}
              className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border transition-colors hover:bg-green-500/10"
              style={{ borderColor: 'rgba(22,163,74,0.25)', color: '#15803d' }}
            >
              <ImageIcon size={10} />
              {proof.filename.length > 18 ? proof.filename.slice(0, 15) + '…' : proof.filename}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
