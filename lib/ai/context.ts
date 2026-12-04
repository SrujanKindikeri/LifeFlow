import mongoose from 'mongoose'
import Activity from '@/models/Activity'
import Budget from '@/models/Budget'
import Expense from '@/models/Expense'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Note from '@/models/Note'
import Task from '@/models/Task'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import { verifyVaultAccessTicket } from '@/lib/vault/crypto'

export type AssistantPeriod = 'daily' | 'weekly' | 'monthly'

export interface PersonalAiContext {
  period: AssistantPeriod
  periodLabel: string
  startDate: string
  endDate: string
  currency: string
  userFirstName: string
  spending: {
    incomeTotal: number
    expenseTotal: number
    netSavings: number
    transactionCount: number
    previousPeriodExpenseTotal: number
    expenseChangePct: number | null
    topCategories: Array<{ category: string; amount: number; sharePct: number }>
  }
  budgets: {
    month: string
    totalBudgeted: number
    totalSpent: number
    overallUtilizationPct: number
    items: Array<{
      category: string
      budgeted: number
      spent: number
      utilizationPct: number
      overBudget: boolean
    }>
  }
  activities: {
    totalInPeriod: number
    byType: Record<string, number>
    recentTitles: string[]
  }
  tasksAndHabits: {
    pendingTasks: number
    completedInPeriod: number
    overdueTasks: number
    activeHabits: number
    habitCheckinsInPeriod: number
    upcomingTaskTitles: string[]
  }
  notes: {
    activeCount: number
    pinnedCount: number
    topTags: string[]
    recentNotes: Array<{ title: string; snippet: string; updatedAt: string }>
  }
  documents: {
    totalCount: number
    accessibleCount: number
    lockedExcludedCount: number
    byExtension: Record<string, number>
    items: Array<{ title: string; extension: string; sizeBytes: number; tags: string[]; preview: string | null }>
  }
  trends: string[]
  dataTransparency: {
    userIdScoped: true
    readOnly: true
    sourcesUsed: Array<{ source: string; recordCount: number }>
    note: string
  }
}

function formatIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function resolvePeriodWindow(period: AssistantPeriod, now = new Date()): {
  startDate: string
  endDate: string
  prevStartDate: string
  prevEndDate: string
  startTs: Date
  periodLabel: string
  currentMonth: string
} {
  const endTs = new Date(now)
  const endDate = formatIsoDate(endTs)
  const currentMonth = endDate.slice(0, 7)

  if (period === 'daily') {
    const startTs = new Date(endTs)
    startTs.setUTCHours(0, 0, 0, 0)
    const prev = new Date(startTs.getTime() - 24 * 60 * 60 * 1000)
    return {
      startDate: formatIsoDate(startTs),
      endDate,
      prevStartDate: formatIsoDate(prev),
      prevEndDate: formatIsoDate(prev),
      startTs,
      periodLabel: `Today (${endDate})`,
      currentMonth,
    }
  }

  if (period === 'weekly') {
    const startTs = new Date(endTs.getTime() - 6 * 24 * 60 * 60 * 1000)
    startTs.setUTCHours(0, 0, 0, 0)
    const prevEnd = new Date(startTs.getTime() - 24 * 60 * 60 * 1000)
    const prevStart = new Date(prevEnd.getTime() - 6 * 24 * 60 * 60 * 1000)
    return {
      startDate: formatIsoDate(startTs),
      endDate,
      prevStartDate: formatIsoDate(prevStart),
      prevEndDate: formatIsoDate(prevEnd),
      startTs,
      periodLabel: `Last 7 Days (${formatIsoDate(startTs)} to ${endDate})`,
      currentMonth,
    }
  }

  const startDate = `${currentMonth}-01`
  const startTs = new Date(`${startDate}T00:00:00.000Z`)
  const prevMonthEnd = new Date(startTs.getTime() - 24 * 60 * 60 * 1000)
  const prevMonthStart = `${formatIsoDate(prevMonthEnd).slice(0, 7)}-01`
  return {
    startDate,
    endDate,
    prevStartDate: prevMonthStart,
    prevEndDate: formatIsoDate(prevMonthEnd),
    startTs,
    periodLabel: `This Month (${currentMonth})`,
    currentMonth,
  }
}

export async function buildPersonalAiContext(params: {
  userId: string
  period: AssistantPeriod
  docTickets?: Record<string, string>
  folderTickets?: Record<string, string>
}): Promise<PersonalAiContext> {
  const uid = new mongoose.Types.ObjectId(params.userId)
  const windowInfo = resolvePeriodWindow(params.period)

  const [
    userDoc,
    periodExpenses,
    prevPeriodExpenses,
    monthExpensesForBudgets,
    budgets,
    activities,
    tasks,
    habits,
    habitLogs,
    notes,
    vaultDocs,
    vaultFolders,
  ] = await Promise.all([
    User.findById(uid).select('name currency').lean<{ name?: string; currency?: string } | null>(),
    Expense.find({
      userId: uid,
      date: { $gte: windowInfo.startDate, $lte: windowInfo.endDate },
    })
      .select('amount entryType category date')
      .lean<Array<{ amount: number; entryType?: string; category: string; date: string }>>(),
    Expense.find({
      userId: uid,
      entryType: { $ne: 'income' },
      date: { $gte: windowInfo.prevStartDate, $lte: windowInfo.prevEndDate },
    })
      .select('amount')
      .lean<Array<{ amount: number }>>(),
    Expense.find({
      userId: uid,
      entryType: { $ne: 'income' },
      date: { $gte: `${windowInfo.currentMonth}-01`, $lte: `${windowInfo.currentMonth}-31` },
    })
      .select('amount category')
      .lean<Array<{ amount: number; category: string }>>(),
    Budget.find({
      userId: uid,
      month: windowInfo.currentMonth,
      status: 'active',
    })
      .select('category amountMinor')
      .lean<Array<{ category: string; amountMinor: number }>>(),
    Activity.find({
      userId: uid,
      createdAt: { $gte: windowInfo.startTs },
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .select('type title createdAt')
      .lean<Array<{ type: string; title: string; createdAt: Date }>>(),
    Task.find({ userId: uid })
      .sort({ updatedAt: -1 })
      .limit(200)
      .select('title completed dueDate updatedAt')
      .lean<Array<{ title: string; completed: boolean; dueDate?: string | null; updatedAt: Date }>>(),
    Habit.find({ userId: uid }).select('_id name').lean<Array<{ _id: unknown; name: string }>>(),
    HabitLog.find({
      userId: uid,
      date: { $gte: windowInfo.startDate, $lte: windowInfo.endDate },
      completed: true,
    })
      .select('habitId date')
      .lean<Array<{ habitId: unknown; date: string }>>(),
    Note.find({ userId: uid, archived: { $ne: true } })
      .sort({ pinned: -1, updatedAt: -1 })
      .limit(100)
      .select('title content tags pinned updatedAt')
      .lean<Array<{ title: string; content: string; tags?: string[]; pinned: boolean; updatedAt: Date }>>(),
    VaultDocument.find({ userId: uid, deleted: false })
      .select('+textPreview folderId title extension sizeBytes tags pinProtected pinVersion')
      .sort({ updatedAt: -1 })
      .limit(150)
      .lean<
        Array<{
          _id: unknown
          folderId?: unknown
          title: string
          extension: string
          sizeBytes: number
          tags?: string[]
          textPreview?: string | null
          pinProtected: boolean
          pinVersion: number
        }>
      >(),
    VaultFolder.find({ userId: uid, deleted: false })
      .select('pinProtected pinVersion')
      .lean<Array<{ _id: unknown; pinProtected?: boolean; pinVersion?: number }>>(),
  ])

  const currency = userDoc?.currency || 'INR'
  const userFirstName = (userDoc?.name || 'User').split(/\s+/)[0]

  // Spending calculation
  let incomeTotal = 0
  let expenseTotal = 0
  const categoryTotals = new Map<string, number>()

  for (const row of periodExpenses) {
    const amt = Number(row.amount) || 0
    if (row.entryType === 'income') {
      incomeTotal += amt
    } else {
      expenseTotal += amt
      const cat = row.category || 'other'
      categoryTotals.set(cat, (categoryTotals.get(cat) ?? 0) + amt)
    }
  }

  const prevExpenseTotal = prevPeriodExpenses.reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
  const expenseChangePct =
    prevExpenseTotal > 0
      ? Math.round(((expenseTotal - prevExpenseTotal) / prevExpenseTotal) * 100)
      : null

  const topCategories = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([category, amount]) => ({
      category,
      amount: Number(amount.toFixed(2)),
      sharePct: expenseTotal > 0 ? Math.round((amount / expenseTotal) * 100) : 0,
    }))

  // Budget calculation (current month)
  const monthSpentByCat = new Map<string, number>()
  for (const row of monthExpensesForBudgets) {
    const cat = row.category || 'other'
    monthSpentByCat.set(cat, (monthSpentByCat.get(cat) ?? 0) + (Number(row.amount) || 0))
  }

  let totalBudgeted = 0
  let totalBudgetSpent = 0
  const budgetItems = budgets.map((b) => {
    const budgeted = Number(((b.amountMinor ?? 0) / 100).toFixed(2))
    const spent = Number((monthSpentByCat.get(b.category) ?? 0).toFixed(2))
    totalBudgeted += budgeted
    totalBudgetSpent += spent
    const utilizationPct = budgeted > 0 ? Math.round((spent / budgeted) * 100) : 0
    return {
      category: b.category,
      budgeted,
      spent,
      utilizationPct,
      overBudget: budgeted > 0 && spent > budgeted,
    }
  })

  // Activity breakdown
  const byType: Record<string, number> = {}
  for (const act of activities) {
    byType[act.type] = (byType[act.type] ?? 0) + 1
  }

  // Tasks & Habits
  const todayStr = windowInfo.endDate
  let pendingTasks = 0
  let completedInPeriod = 0
  let overdueTasks = 0
  const upcomingTaskTitles: string[] = []
  for (const t of tasks) {
    if (!t.completed) {
      pendingTasks += 1
      if (upcomingTaskTitles.length < 5) upcomingTaskTitles.push(t.title)
      if (t.dueDate && t.dueDate < todayStr) overdueTasks += 1
    } else if (t.updatedAt >= windowInfo.startTs) {
      completedInPeriod += 1
    }
  }

  // Notes summary
  const tagCounts = new Map<string, number>()
  let pinnedCount = 0
  for (const n of notes) {
    if (n.pinned) pinnedCount += 1
    for (const tag of n.tags ?? []) {
      const clean = tag.trim().toLowerCase()
      if (clean) tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 1)
    }
  }

  // Vault Document authorization filter (NEVER expose PIN-locked docs without valid server-verified ticket)
  const folderMap = new Map<string, { pinProtected: boolean; pinVersion: number }>()
  for (const f of vaultFolders) {
    folderMap.set(String(f._id), {
      pinProtected: Boolean(f.pinProtected),
      pinVersion: f.pinVersion ?? 0,
    })
  }

  let accessibleCount = 0
  let lockedExcludedCount = 0
  const byExtension: Record<string, number> = {}
  const accessibleDocs: PersonalAiContext['documents']['items'] = []

  for (const doc of vaultDocs) {
    const docId = String(doc._id)
    const folderId = doc.folderId ? String(doc.folderId) : null
    const folderInfo = folderId ? folderMap.get(folderId) : undefined

    let docAuthorized = !doc.pinProtected
    if (doc.pinProtected) {
      const t = params.docTickets?.[docId]
      docAuthorized = verifyVaultAccessTicket(t, {
        userId: params.userId,
        docId,
        pinVersion: doc.pinVersion ?? 0,
      })
    }

    let folderAuthorized = !folderInfo?.pinProtected
    if (folderInfo?.pinProtected && folderId) {
      const ft = params.folderTickets?.[folderId]
      folderAuthorized = verifyVaultAccessTicket(ft, {
        userId: params.userId,
        folderId,
        pinVersion: folderInfo.pinVersion,
      })
    }

    if (!docAuthorized || !folderAuthorized) {
      lockedExcludedCount += 1
      continue
    }

    accessibleCount += 1
    byExtension[doc.extension] = (byExtension[doc.extension] ?? 0) + 1
    if (accessibleDocs.length < 15) {
      accessibleDocs.push({
        title: doc.title,
        extension: doc.extension,
        sizeBytes: doc.sizeBytes,
        tags: doc.tags ?? [],
        preview: doc.textPreview ? doc.textPreview.slice(0, 260) : null,
      })
    }
  }

  // Personal Trends & Observations (purely data-backed, never invented)
  const trends: string[] = []
  if (periodExpenses.length === 0) {
    trends.push(`No income or expense transactions recorded for ${windowInfo.periodLabel}.`)
  } else {
    if (expenseChangePct !== null) {
      trends.push(
        expenseChangePct >= 0
          ? `Spending is up ${expenseChangePct}% compared to the previous period (${prevExpenseTotal.toFixed(2)} ${currency} -> ${expenseTotal.toFixed(2)} ${currency}).`
          : `Spending decreased ${Math.abs(expenseChangePct)}% compared to the previous period (${prevExpenseTotal.toFixed(2)} ${currency} -> ${expenseTotal.toFixed(2)} ${currency}).`,
      )
    }
    if (topCategories[0]) {
      trends.push(
        `Top spending category is "${topCategories[0].category}" accounting for ${topCategories[0].sharePct}% (${topCategories[0].amount.toFixed(2)} ${currency}).`,
      )
    }
    if (incomeTotal > 0) {
      const savingsRate = Math.round(((incomeTotal - expenseTotal) / incomeTotal) * 100)
      trends.push(`Net cashflow is ${(incomeTotal - expenseTotal).toFixed(2)} ${currency} (${savingsRate}% of recorded income).`)
    }
  }

  const overBudgetCats = budgetItems.filter((b) => b.overBudget)
  if (overBudgetCats.length > 0) {
    trends.push(
      `${overBudgetCats.length} budget category exceeds limit (${overBudgetCats.map((b) => `${b.category} at ${b.utilizationPct}%`).join(', ')}).`,
    )
  }
  if (overdueTasks > 0) {
    trends.push(`${overdueTasks} open task(s) are past their due date.`)
  }
  if (lockedExcludedCount > 0) {
    trends.push(`${lockedExcludedCount} PIN-protected vault document(s) were excluded until unlocked.`)
  }

  return {
    period: params.period,
    periodLabel: windowInfo.periodLabel,
    startDate: windowInfo.startDate,
    endDate: windowInfo.endDate,
    currency,
    userFirstName,
    spending: {
      incomeTotal: Number(incomeTotal.toFixed(2)),
      expenseTotal: Number(expenseTotal.toFixed(2)),
      netSavings: Number((incomeTotal - expenseTotal).toFixed(2)),
      transactionCount: periodExpenses.length,
      previousPeriodExpenseTotal: Number(prevExpenseTotal.toFixed(2)),
      expenseChangePct,
      topCategories,
    },
    budgets: {
      month: windowInfo.currentMonth,
      totalBudgeted: Number(totalBudgeted.toFixed(2)),
      totalSpent: Number(totalBudgetSpent.toFixed(2)),
      overallUtilizationPct: totalBudgeted > 0 ? Math.round((totalBudgetSpent / totalBudgeted) * 100) : 0,
      items: budgetItems,
    },
    activities: {
      totalInPeriod: activities.length,
      byType,
      recentTitles: activities.slice(0, 6).map((a) => a.title),
    },
    tasksAndHabits: {
      pendingTasks,
      completedInPeriod,
      overdueTasks,
      activeHabits: habits.length,
      habitCheckinsInPeriod: habitLogs.length,
      upcomingTaskTitles,
    },
    notes: {
      activeCount: notes.length,
      pinnedCount,
      topTags: Array.from(tagCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([t]) => t),
      recentNotes: notes.slice(0, 5).map((n) => ({
        title: n.title,
        snippet: (n.content || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        updatedAt: n.updatedAt instanceof Date ? n.updatedAt.toISOString() : String(n.updatedAt),
      })),
    },
    documents: {
      totalCount: vaultDocs.length,
      accessibleCount,
      lockedExcludedCount,
      byExtension,
      items: accessibleDocs,
    },
    trends,
    dataTransparency: {
      userIdScoped: true,
      readOnly: true,
      sourcesUsed: [
        { source: 'Expenses & Income', recordCount: periodExpenses.length },
        { source: 'Monthly Budgets', recordCount: budgets.length },
        { source: 'Activities', recordCount: activities.length },
        { source: 'Tasks & Habits', recordCount: tasks.length + habitLogs.length },
        { source: 'Notes', recordCount: notes.length },
        { source: 'Authorized Vault Documents', recordCount: accessibleCount },
      ],
      note: 'All figures are calculated exclusively from your authenticated LifeFlow account. Read-only mode: AI Assistant cannot edit or delete records.',
    },
  }
}
