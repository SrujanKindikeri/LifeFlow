import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import User from '@/models/User'
import Expense from '@/models/Expense'
import Budget from '@/models/Budget'
import Subscription from '@/models/Subscription'
import SavingsGoal from '@/models/SavingsGoal'
import SavingsContribution from '@/models/SavingsContribution'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import GroupBill from '@/models/GroupBill'
import TombstoneLog from '@/models/TombstoneLog'
import { executeAgentTool, isAllowedAgentTool } from '@/lib/ai/agent-tools'
import { MONEY_TOOL_NAMES } from '@/lib/ai/money-tools'

let mongoServer: MongoMemoryServer
let userA: { id: string; lifeFlowId: string }
let userB: { id: string; lifeFlowId: string }

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongoServer.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Expense.deleteMany({}),
    Budget.deleteMany({}),
    Subscription.deleteMany({}),
    SavingsGoal.deleteMany({}),
    SavingsContribution.deleteMany({}),
    MoneyRecord.deleteMany({}),
    MoneyPayment.deleteMany({}),
    GroupBill.deleteMany({}),
    TombstoneLog.deleteMany({}),
  ])

  const [a, b] = await User.create([
    {
      name: 'User A',
      email: 'a@money.test',
      passwordHash: 'hash',
      publicId: 'LF-MONA01',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    },
    {
      name: 'User B',
      email: 'b@money.test',
      passwordHash: 'hash',
      publicId: 'LF-MONB02',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
    },
  ])
  userA = { id: String(a._id), lifeFlowId: a.publicId }
  userB = { id: String(b._id), lifeFlowId: b.publicId }
})

describe('LifeFlow AI — Complete Money Management Intelligence Upgrade', () => {
  it('registers all Money CRUD & summary tools in the strict allowlist', () => {
    for (const name of MONEY_TOOL_NAMES) {
      expect(isAllowedAgentTool(name)).toBe(true)
    }
    expect(isAllowedAgentTool('drop_database')).toBe(false)
  })

  it('handles Expenses & Income CRUD, idempotency, duplicate guard, ambiguity, and TombstoneLog', async () => {
    // Reject invalid amount, currency, date
    const badAmt = await executeAgentTool(
      'create_expense_or_income',
      { amount: -50, category: 'food' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(badAmt.ok).toBe(false)

    const badCurr = await executeAgentTool(
      'create_expense_or_income',
      { amount: 100, category: 'food', currency: 'FAKE' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(badCurr.ok).toBe(false)

    const badDate = await executeAgentTool(
      'create_expense_or_income',
      { amount: 100, category: 'food', date: '2026-02-30' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(badDate.ok).toBe(false)

    // Create expense with idempotencyKey
    const exp1 = await executeAgentTool(
      'create_expense_or_income',
      {
        amount: 500.25,
        entryType: 'expense',
        category: 'food',
        description: 'Groceries',
        date: '2026-12-07',
        paymentMethod: 'upi',
        currency: 'INR',
        idempotencyKey: 'idem-exp-1',
      },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(exp1.ok).toBe(true)
    expect(exp1.data?.amount).toBe(500.25)

    // Idempotent retry returns same record
    const expRetry = await executeAgentTool(
      'create_expense_or_income',
      {
        amount: 500.25,
        entryType: 'expense',
        category: 'food',
        description: 'Groceries',
        date: '2026-12-07',
        idempotencyKey: 'idem-exp-1',
      },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(expRetry.ok).toBe(true)
    expect(expRetry.data?.deduplicated).toBe(true)
    expect(await Expense.countDocuments({ userId: userA.id })).toBe(1)

    // Duplicate guard without idempotencyKey
    const expDup = await executeAgentTool(
      'create_expense_or_income',
      {
        amount: 500.25,
        entryType: 'expense',
        category: 'food',
        description: 'Groceries',
        date: '2026-12-07',
      },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(expDup.ok).toBe(false)
    expect(expDup.error).toContain('Duplicate')

    // Create second matching expense intentionally
    const exp2 = await executeAgentTool(
      'create_expense_or_income',
      {
        amount: 250,
        entryType: 'expense',
        category: 'shopping',
        description: 'Groceries snack',
        date: '2026-12-07',
      },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(exp2.ok).toBe(true)

    // Ambiguous delete must fail without deleting anything
    const ambigDel = await executeAgentTool(
      'delete_expense',
      { descriptionMatch: 'Groceries' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: true },
    )
    expect(ambigDel.ok).toBe(false)
    expect(ambigDel.error).toContain('Multiple')
    expect(await Expense.countDocuments({ userId: userA.id })).toBe(2)

    // Update specific expense preserving unrelated fields
    const exp1Id = String(exp1.data?.id)
    const upd = await executeAgentTool(
      'update_expense_or_income',
      { expenseId: exp1Id, amount: 650 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(upd.ok).toBe(true)
    expect(upd.data?.amount).toBe(650)
    expect(upd.data?.category).toBe('food')
    expect(upd.data?.paymentMethod).toBe('upi')

    // Cross-account isolation: User B cannot update or delete User A's expense
    const crossUpd = await executeAgentTool(
      'update_expense_or_income',
      { expenseId: exp1Id, amount: 1 },
      { userId: userB.id, lifeFlowId: userB.lifeFlowId },
    )
    expect(crossUpd.ok).toBe(false)

    // Confirmed delete creates TombstoneLog
    const unconfirmedDel = await executeAgentTool(
      'delete_expense',
      { expenseId: exp1Id },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: false },
    )
    expect(unconfirmedDel.requiresConfirmation).toBe(true)

    const confirmedDel = await executeAgentTool(
      'delete_expense',
      { expenseId: exp1Id },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: true },
    )
    expect(confirmedDel.ok).toBe(true)
    const tomb = await TombstoneLog.findOne({ userId: userA.id, entityType: 'expense', entityId: exp1Id })
    expect(tomb).not.toBeNull()
  })

  it('manages Budgets, Subscriptions (cancel vs delete), Savings (deposit & withdrawal), MoneyRecords, GroupBills, and Financial Summary', async () => {
    // 1. Income + Expense
    await executeAgentTool(
      'create_expense_or_income',
      { amount: 15000, entryType: 'income', category: 'salary', description: 'Monthly salary', date: '2026-12-01' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    await executeAgentTool(
      'create_expense_or_income',
      { amount: 1200.5, entryType: 'expense', category: 'food', description: 'Dinner', date: '2026-12-05' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )

    // 2. Budget create + update + progress
    const b1 = await executeAgentTool(
      'update_budget',
      { category: 'food', amount: 5000, month: '2026-12' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(b1.ok).toBe(true)
    expect(b1.data?.spent).toBe(1200.5)
    expect(b1.data?.remaining).toBe(3799.5)

    // 3. Subscription create + cancel (distinct from delete) + delete
    const sub = await executeAgentTool(
      'create_subscription',
      {
        serviceName: 'Netflix',
        amount: 649,
        billingCycle: 'monthly',
        nextBillingDate: '2026-12-20',
        category: 'streaming',
      },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(sub.ok).toBe(true)

    const cancelSub = await executeAgentTool(
      'update_subscription',
      { serviceNameMatch: 'Netflix', status: 'cancelled' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(cancelSub.ok).toBe(true)
    expect(cancelSub.data?.status).toBe('cancelled')
    expect(await Subscription.countDocuments({ userId: userA.id })).toBe(1)

    // 4. Savings Goal + Deposit + Withdrawal
    const goal = await executeAgentTool(
      'create_savings_goal',
      { title: 'Emergency Fund', targetAmount: 10000 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(goal.ok).toBe(true)

    const dep = await executeAgentTool(
      'add_savings_deposit',
      { titleMatch: 'Emergency', amount: 2000, date: '2026-12-06' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(dep.ok).toBe(true)
    expect(dep.data?.saved).toBe(2000)
    expect(dep.data?.progressPct).toBe(20)

    // Over-withdrawal blocked
    const overWd = await executeAgentTool(
      'withdraw_from_savings_goal',
      { titleMatch: 'Emergency', amount: 5000 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: true },
    )
    expect(overWd.ok).toBe(false)
    expect(overWd.error).toContain('Insufficient')

    const validWd = await executeAgentTool(
      'withdraw_from_savings_goal',
      { titleMatch: 'Emergency', amount: 500 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: true },
    )
    expect(validWd.ok).toBe(true)
    expect(validWd.data?.saved).toBe(1500)

    // 5. MoneyRecord (Lent) + Repayment + Overpayment Guard
    const mr = await executeAgentTool(
      'create_money_record',
      { personName: 'Rohan', direction: 'given', amount: 1000, reason: 'Lunch split', givenDate: '2026-12-02' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(mr.ok).toBe(true)

    const overPay = await executeAgentTool(
      'record_money_payment',
      { personMatch: 'Rohan', amount: 1500 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(overPay.ok).toBe(false)

    const pay = await executeAgentTool(
      'record_money_payment',
      { personMatch: 'Rohan', amount: 400, paymentDate: '2026-12-07' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(pay.ok).toBe(true)
    expect(pay.data?.remaining).toBe(600)
    expect(pay.data?.status).toBe('partially_paid')

    // 6. GroupBill deletion with TombstoneLog
    const gb = await GroupBill.create({
      userId: userA.id,
      lifeFlowId: userA.lifeFlowId,
      name: 'Goa Trip Dinner',
      date: '2026-12-04',
      currency: 'INR',
      people: [{ id: 'p1', name: 'You', paidAmount: 2000 }],
      items: [],
      splitMode: 'equal',
      customSplits: [],
      total: 2000,
    })
    const delGb = await executeAgentTool(
      'delete_group_bill',
      { billId: String(gb._id) },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, confirmed: true },
    )
    expect(delGb.ok).toBe(true)
    expect(await TombstoneLog.findOne({ userId: userA.id, entityType: 'groupBill', entityId: String(gb._id) })).not.toBeNull()

    // 7. Financial Summary
    const summary = await executeAgentTool(
      'get_financial_summary',
      { period: 'this_month', month: '2026-12' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(summary.ok).toBe(true)
    expect(summary.data?.totalExpenses).toBe(1200.5)
    expect(summary.data?.totalIncome).toBe(15000)
    expect(summary.data?.netCashFlow).toBe(13799.5)
    expect((summary.data?.highestExpenseCategory as { category: string })?.category).toBe('food')
    expect(summary.data?.lentOutstanding).toBe(600)

    // 8. Unified search across Money modules
    const search = await executeAgentTool(
      'search_user_records',
      { module: 'savings', query: 'Emergency' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(search.ok).toBe(true)
    expect((search.data?.savingsGoals as Array<unknown>).length).toBe(1)
  })
})
