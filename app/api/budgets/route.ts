import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Budget from '@/models/Budget'
import { rupeesToPaise } from '@/lib/moneyCalculator'
import { z } from 'zod'
import { enforceFeatureEnabled } from '@/lib/features/server'
import {
  calculateBudgetSpentMinor,
  getMonthDateRange,
  getWeekDateRange,
  recalculateSingleBudgetAndAlert,
  resolveBudgetBounds,
  resolveUserTodayYmd,
  serializeBudgetWithUsage,
} from '@/lib/budgets/engine'

const budgetSchema = z.object({
  name: z.string().trim().max(100).optional(),
  category: z.enum([
    'all',
    'food',
    'transport',
    'shopping',
    'bills',
    'entertainment',
    'education',
    'health',
    'subscriptions',
    'other',
  ]),
  /** Budget limit in rupees; stored as paise */
  amount: z.number().positive('Amount must be positive').max(100_000_000),
  currency: z.string().max(5).default('INR'),
  periodType: z.enum(['monthly', 'weekly', 'custom']).optional().default('monthly'),
  /** YYYY-MM — defaults to current month */
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM').optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  alertThresholds: z.array(z.number().min(1).max(200)).optional(),
  notifyInApp: z.boolean().optional().default(true),
  notifyEmail: z.boolean().optional().default(true),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const { userId } = auth
    await connectDB()
    const blocked = await enforceFeatureEnabled({
      userId,
      lifeFlowId: auth.lifeFlowId,
      featureKey: 'budgets',
      headers: req.headers,
    })
    if (blocked) return blocked

    const { searchParams } = req.nextUrl
    const todayYmd = await resolveUserTodayYmd(userId)
    const month = searchParams.get('month') ?? todayYmd.slice(0, 7)
    const { startDate: monthStart, endDate: monthEnd } = getMonthDateRange(month)

    // Return monthly budgets for `month` plus any weekly/custom budgets overlapping `month`
    const budgets = await Budget.find({
      userId,
      $or: [
        { month },
        {
          periodType: { $in: ['weekly', 'custom'] },
          startDate: { $lte: monthEnd },
          endDate: { $gte: monthStart },
        },
      ],
    })
      .sort({ category: 1, createdAt: 1 })
      .lean()

    if (budgets.length === 0) {
      return NextResponse.json({ budgets: [], month })
    }

    const serialized = await Promise.all(
      budgets.map(async (b) => {
        const { startDate, endDate } = resolveBudgetBounds(b)
        const spentMinor = await calculateBudgetSpentMinor(userId, b.category, startDate, endDate)
        return serializeBudgetWithUsage(b, spentMinor, todayYmd)
      }),
    )

    return NextResponse.json({ budgets: serialized, month })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[budgets GET]', error)
    return NextResponse.json({ error: 'Failed to fetch budgets' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()

    const parsed = budgetSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const todayYmd = await resolveUserTodayYmd(userId)

    const { amount, month, periodType, startDate: rawStart, endDate: rawEnd, ...rest } = parsed.data
    const amountMinor = rupeesToPaise(amount)

    let startDate: string
    let endDate: string
    let periodKey: string

    if (periodType === 'weekly') {
      if (rawStart && rawEnd) {
        startDate = rawStart
        endDate = rawEnd
      } else {
        const wk = getWeekDateRange(rawStart ?? todayYmd)
        startDate = wk.startDate
        endDate = wk.endDate
      }
      periodKey = `weekly:${startDate}:${endDate}`
    } else if (periodType === 'custom') {
      if (!rawStart || !rawEnd || rawEnd < rawStart) {
        return NextResponse.json(
          { error: 'Custom budgets require valid startDate and endDate' },
          { status: 400 },
        )
      }
      startDate = rawStart
      endDate = rawEnd
      periodKey = `custom:${startDate}:${endDate}`
    } else {
      const targetMonth = month ?? todayYmd.slice(0, 7)
      const mr = getMonthDateRange(targetMonth)
      startDate = mr.startDate
      endDate = mr.endDate
      periodKey = targetMonth
    }

    const alertThresholds =
      rest.alertThresholds && rest.alertThresholds.length > 0
        ? Array.from(new Set(rest.alertThresholds)).sort((a, b) => a - b)
        : [75, 90, 100]

    const budget = await Budget.findOneAndUpdate(
      { userId, category: rest.category, month: periodKey },
      {
        $set: {
          ...(rest.name ? { name: rest.name } : {}),
          amountMinor,
          currency: rest.currency ?? 'INR',
          periodType,
          startDate,
          endDate,
          alertThresholds,
          notifyInApp: rest.notifyInApp,
          notifyEmail: rest.notifyEmail,
          triggeredThresholds: [],
          status: 'active',
        },
        $setOnInsert: {
          userId,
          lifeFlowId,
          category: rest.category,
          month: periodKey,
        },
      },
      { upsert: true, returnDocument: 'after' },
    )

    // Immediately compute spentMinor from existing matching expenses in period
    const { spentMinor } = await recalculateSingleBudgetAndAlert({
      budget,
      userId,
      sendAlerts: true,
    })

    return NextResponse.json(
      {
        budget: serializeBudgetWithUsage(budget, spentMinor, todayYmd),
      },
      { status: 201 },
    )
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[budgets POST]', error)
    return NextResponse.json({ error: 'Failed to create budget' }, { status: 500 })
  }
}
