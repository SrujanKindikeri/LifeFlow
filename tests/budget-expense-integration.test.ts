import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import User from '@/models/User'
import Budget from '@/models/Budget'
import Expense from '@/models/Expense'
import Notification from '@/models/Notification'
import {
  calculateBudgetSpentMinor,
  computeEligibleExpenseMinor,
  recalculateBudgetsForExpenseChange,
  recalculateSingleBudgetAndAlert,
  serializeBudgetWithUsage,
  type BudgetAlertEmailPayload,
} from '@/lib/budgets/engine'
import { resolveNotificationWebPath } from '@/lib/notifications/deep-link'

let mongoServer: MongoMemoryServer | null = null

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

describe('LifeFlow — Smart Budget & Expense Integration with Alerts', () => {
  it('tracks category & overlapping total budgets, crosses 75/90/100/exceeded once without duplicates, handles edit/delete/refund, and isolates new periods', async () => {
    const user = await User.create({
      publicId: 'LF-BUDGET1',
      name: 'Budget Tester',
      email: 'budget-tester@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
      notificationPreferences: { email: true, budgetAlerts: true },
    })
    const userId = user._id.toString()

    // 1. Create Food budget (₹5,000) and overlapping Total Monthly budget (₹15,000)
    const foodBudget = await Budget.create({
      userId,
      lifeFlowId: user.publicId,
      name: 'Food Budget',
      category: 'food',
      amountMinor: 500_000, // ₹5,000
      currency: 'INR',
      month: '2026-12',
      periodType: 'monthly',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      alertThresholds: [75, 90, 100],
      notifyInApp: true,
      notifyEmail: true,
      status: 'active',
    })

    const totalBudget = await Budget.create({
      userId,
      lifeFlowId: user.publicId,
      name: 'Monthly Total Budget',
      category: 'all',
      amountMinor: 1_500_000, // ₹15,000
      currency: 'INR',
      month: '2026-12',
      periodType: 'monthly',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      alertThresholds: [75, 90, 100],
      notifyInApp: true,
      notifyEmail: true,
      status: 'active',
    })

    const sentEmails: BudgetAlertEmailPayload[] = []
    const mockEmailSender = vi.fn(async (payload: BudgetAlertEmailPayload) => {
      sentEmails.push(payload)
    })

    // 2. Add ₹3,900 food expense (78% of Food, 26% of Total) -> triggers 75% alert on Food only
    const exp1 = await Expense.create({
      userId,
      lifeFlowId: user.publicId,
      amount: 3900,
      entryType: 'expense',
      category: 'food',
      description: 'Groceries',
      date: '2026-12-10',
      source: 'personal',
    })

    await recalculateBudgetsForExpenseChange({
      userId,
      category: 'food',
      date: '2026-12-10',
      sendAlerts: true,
      emailSender: mockEmailSender,
    })

    let refreshedFood = await Budget.findById(foodBudget._id).lean()
    const refreshedTotal = await Budget.findById(totalBudget._id).lean()
    expect(refreshedFood?.spentMinor).toBe(390_000)
    expect(refreshedTotal?.spentMinor).toBe(390_000)
    expect(refreshedFood?.triggeredThresholds).toEqual([75])
    expect(refreshedTotal?.triggeredThresholds).toEqual([])
    expect(sentEmails).toHaveLength(1)
    expect(sentEmails[0].subject).toContain('75%')

    // Duplicate recalculation must NOT re-send 75% alert
    await recalculateBudgetsForExpenseChange({
      userId,
      category: 'food',
      date: '2026-12-10',
      sendAlerts: true,
      emailSender: mockEmailSender,
    })
    expect(sentEmails).toHaveLength(1)

    // 3. Add ₹700 food expense (total ₹4,600 = 92%) -> triggers 90% alert
    const exp2 = await Expense.create({
      userId,
      lifeFlowId: user.publicId,
      amount: 700,
      entryType: 'expense',
      category: 'food',
      description: 'Dinner',
      date: '2026-12-11',
      source: 'personal',
    })
    await recalculateBudgetsForExpenseChange({
      userId,
      category: 'food',
      date: '2026-12-11',
      sendAlerts: true,
      emailSender: mockEmailSender,
    })
    refreshedFood = await Budget.findById(foodBudget._id).lean()
    expect(refreshedFood?.triggeredThresholds).toEqual([75, 90])
    expect(sentEmails).toHaveLength(2)

    // 4. Add ₹850 food expense (total ₹5,450 = 109%) -> triggers 100% and exceeded (101)
    await Expense.create({
      userId,
      lifeFlowId: user.publicId,
      amount: 850,
      entryType: 'expense',
      category: 'food',
      description: 'Catering',
      date: '2026-12-12',
      source: 'personal',
    })
    await recalculateBudgetsForExpenseChange({
      userId,
      category: 'food',
      date: '2026-12-12',
      sendAlerts: true,
      emailSender: mockEmailSender,
    })
    refreshedFood = await Budget.findById(foodBudget._id).lean()
    expect(refreshedFood?.spentMinor).toBe(545_000)
    expect(refreshedFood?.triggeredThresholds).toEqual([75, 90, 100, 101])
    expect(sentEmails).toHaveLength(4)
    expect(sentEmails[3].budgetUrl).toContain(`/app/budgets?budgetId=${foodBudget._id.toString()}`)

    const notifs = await Notification.find({ userId, category: 'budgets' }).lean()
    expect(notifs).toHaveLength(4)
    expect(notifs.some((n) => n.message.includes('exceeded by ₹450'))).toBe(true)
    expect(
      resolveNotificationWebPath({
        type: 'expense',
        target: { module: 'budgets', entityId: foodBudget._id.toString() },
      }),
    ).toBe(`/app/budgets?budgetId=${foodBudget._id.toString()}`)

    // 5. Refund exp2 (₹700) -> eligible amount drops to 0, spent becomes ₹4,750
    await Expense.findByIdAndUpdate(exp2._id, { $set: { refunded: true } })
    expect(computeEligibleExpenseMinor({ amount: 700, refunded: true })).toBe(0)
    await recalculateBudgetsForExpenseChange({
      userId,
      category: 'food',
      date: '2026-12-11',
      sendAlerts: false,
    })
    refreshedFood = await Budget.findById(foodBudget._id).lean()
    expect(refreshedFood?.spentMinor).toBe(475_000)

    // 6. Edit exp1 from ₹3,900 to ₹2,000, then delete it -> spent drops cleanly
    await Expense.findByIdAndUpdate(exp1._id, { $set: { amount: 2000 } })
    await recalculateBudgetsForExpenseChange({ userId, category: 'food', date: '2026-12-10', sendAlerts: false })
    expect((await Budget.findById(foodBudget._id).lean())?.spentMinor).toBe(285_000)

    await Expense.findByIdAndDelete(exp1._id)
    await recalculateBudgetsForExpenseChange({ userId, category: 'food', date: '2026-12-10', sendAlerts: false })
    expect((await Budget.findById(foodBudget._id).lean())?.spentMinor).toBe(85_000)

    // 7. New period budget (2027-01) starts fresh with 0 spent & empty triggeredThresholds
    const nextMonthBudget = await Budget.create({
      userId,
      lifeFlowId: user.publicId,
      name: 'Food Budget',
      category: 'food',
      amountMinor: 500_000,
      currency: 'INR',
      month: '2027-01',
      periodType: 'monthly',
      startDate: '2027-01-01',
      endDate: '2027-01-31',
      status: 'active',
    })
    const { spentMinor: janSpent } = await recalculateSingleBudgetAndAlert({
      budget: nextMonthBudget,
      userId,
      sendAlerts: true,
      emailSender: mockEmailSender,
    })
    expect(janSpent).toBe(0)
    const serializedJan = serializeBudgetWithUsage(nextMonthBudget, janSpent, '2027-01-05')
    expect(serializedJan.statusIndicator).toBe('normal')
    expect(serializedJan.daysRemaining).toBe(27)

    // 8. Verify direct DB spent calculation helper for weekly/custom periods
    const decSpent = await calculateBudgetSpentMinor(userId, 'food', '2026-12-01', '2026-12-31')
    expect(decSpent).toBe(85_000)
  })
})
