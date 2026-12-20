import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Budget from '@/models/Budget'
import Expense from '@/models/Expense'
import { rupeesToPaise } from '@/lib/moneyCalculator'
import { z } from 'zod'
import {
  calculateBudgetSpentMinor,
  computeEligibleExpenseMinor,
  recalculateSingleBudgetAndAlert,
  resolveBudgetBounds,
  resolveUserTodayYmd,
  serializeBudgetWithUsage,
} from '@/lib/budgets/engine'

const updateSchema = z.object({
  name: z.string().trim().max(100).optional(),
  amount: z.number().positive().max(100_000_000).optional(),
  currency: z.string().max(5).optional(),
  status: z.enum(['active', 'paused']).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  alertThresholds: z.array(z.number().min(1).max(200)).optional(),
  notifyInApp: z.boolean().optional(),
  notifyEmail: z.boolean().optional(),
  resetAlerts: z.boolean().optional(),
})

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid budget ID' }, { status: 400 })
    }
    await connectDB()
    const budget = await Budget.findOne({ _id: id, userId }).lean()
    if (!budget) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
    }

    const todayYmd = await resolveUserTodayYmd(userId)
    const { startDate, endDate } = resolveBudgetBounds(budget)

    const expQuery: Record<string, unknown> = {
      userId,
      source: 'personal',
      entryType: { $ne: 'income' },
      date: { $gte: startDate, $lte: endDate },
    }
    if (budget.category !== 'all') {
      expQuery.category = budget.category
    }

    const expenses = await Expense.find(expQuery)
      .sort({ date: -1, createdAt: -1 })
      .limit(50)
      .lean()

    let spentMinor = 0
    const dailyTotals = new Map<string, number>()
    for (const e of expenses) {
      const eligible = computeEligibleExpenseMinor(e)
      spentMinor += eligible
      dailyTotals.set(e.date, (dailyTotals.get(e.date) ?? 0) + eligible)
    }

    // If more than 50 expenses exist, compute exact spentMinor from full set
    if (expenses.length === 50) {
      spentMinor = await calculateBudgetSpentMinor(userId, budget.category, startDate, endDate)
    }

    const trend = Array.from(dailyTotals.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, minor]) => ({ date, amount: Math.round(minor) / 100 }))

    return NextResponse.json({
      budget: serializeBudgetWithUsage(budget, spentMinor, todayYmd),
      expenses: expenses.map((e) => ({
        _id: e._id.toString(),
        amount: e.amount,
        eligibleAmount: computeEligibleExpenseMinor(e) / 100,
        category: e.category,
        description: e.description,
        date: e.date,
        refunded: Boolean(e.refunded),
        refundedAmount: e.refundedAmount ?? 0,
      })),
      trend,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[budget GET]', error)
    return NextResponse.json({ error: 'Failed to fetch budget details' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid budget ID' }, { status: 400 })
    }
    const body = await req.json()

    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { amount, resetAlerts, ...rest } = parsed.data
    const update: Record<string, unknown> = { ...rest }
    if (amount !== undefined) update.amountMinor = rupeesToPaise(amount)
    if (resetAlerts || amount !== undefined || rest.startDate || rest.endDate) {
      update.triggeredThresholds = []
    }

    await connectDB()

    const budget = await Budget.findOneAndUpdate(
      { _id: id, userId },
      { $set: update },
      { returnDocument: 'after' },
    )

    if (!budget) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
    }

    const todayYmd = await resolveUserTodayYmd(userId)
    const { spentMinor } = await recalculateSingleBudgetAndAlert({
      budget,
      userId,
      sendAlerts: true,
    })

    return NextResponse.json({
      budget: serializeBudgetWithUsage(budget, spentMinor, todayYmd),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[budget PATCH]', error)
    return NextResponse.json({ error: 'Failed to update budget' }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid budget ID' }, { status: 400 })
    }

    await connectDB()

    const budget = await Budget.findOneAndDelete({ _id: id, userId })
    if (!budget) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
    }

    return NextResponse.json({ message: 'Budget deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[budget DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete budget' }, { status: 500 })
  }
}
