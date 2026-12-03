import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { getDashboardData } from '@/lib/dashboard'
import Budget from '@/models/Budget'
import Expense from '@/models/Expense'
import Notification from '@/models/Notification'
import { paiseToRupees } from '@/lib/moneyCalculator'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const authUser = await requireAuth()
    await connectDB()

    const now = new Date()
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    const monthStart = `${currentMonth}-01`
    const monthEnd = `${currentMonth}-${String(lastDay).padStart(2, '0')}`

    const [dashboard, budgets, monthEntries, recentNotifications] = await Promise.all([
      getDashboardData(authUser.userId, authUser.name, authUser.email),
      Budget.find({ userId: authUser.userId, month: currentMonth }).sort({ category: 1 }).lean(),
      Expense.find({
        userId: authUser.userId,
        date: { $gte: monthStart, $lte: monthEnd },
      })
        .sort({ date: -1, createdAt: -1 })
        .lean(),
      Notification.find({ userId: authUser.userId })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ])

    let monthIncome = 0
    let monthExpense = 0
    const spendMapMinor: Record<string, number> = {}

    for (const entry of monthEntries) {
      const eType = (entry as { entryType?: string }).entryType ?? 'expense'
      if (eType === 'income') {
        monthIncome += entry.amount
      } else {
        monthExpense += entry.amount
        if ((entry.source ?? 'personal') === 'personal') {
          spendMapMinor[entry.category] =
            (spendMapMinor[entry.category] ?? 0) + Math.round(entry.amount * 100)
        }
      }
    }

    const budgetSummary = budgets.map((b) => {
      const spentMinor = spendMapMinor[b.category] ?? 0
      const remainingMinor = b.amountMinor - spentMinor
      return {
        _id: b._id.toString(),
        category: b.category,
        amount: paiseToRupees(b.amountMinor),
        spent: paiseToRupees(spentMinor),
        remaining: paiseToRupees(remainingMinor),
        pct: b.amountMinor > 0 ? Math.min(Math.round((spentMinor / b.amountMinor) * 100), 100) : 0,
        overBudget: remainingMinor < 0,
        currency: b.currency,
        month: b.month,
      }
    })

    const recentTransactions = monthEntries.slice(0, 10).map((e) => ({
      _id: e._id.toString(),
      amount: e.amount,
      entryType: ((e as { entryType?: string }).entryType ?? 'expense') as 'expense' | 'income',
      category: e.category,
      description: e.description,
      date: e.date,
      paymentMethod: e.paymentMethod ?? undefined,
      source: e.source ?? 'personal',
      createdAt: e.createdAt.toISOString(),
    }))

    return NextResponse.json(
      {
        ...dashboard,
        financeSummary: {
          month: currentMonth,
          income: Math.round(monthIncome * 100) / 100,
          expenses: Math.round(monthExpense * 100) / 100,
          balance: Math.round((monthIncome - monthExpense) * 100) / 100,
        },
        budgets: budgetSummary,
        recentTransactions,
        notifications: recentNotifications.map((n) => ({
          _id: n._id.toString(),
          title: n.title,
          message: n.message,
          type: n.type,
          read: n.read,
          createdAt: n.createdAt.toISOString(),
        })),
      },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } },
    )
  } catch (error) {
    if (error instanceof Error && (error.message === 'Unauthorized' || error.message === 'SessionExpired')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load dashboard' }, { status: 500 })
  }
}
