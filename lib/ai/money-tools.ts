import 'server-only'
import { z } from 'zod'
import { isValidObjectId } from 'mongoose'
import Budget from '@/models/Budget'
import Expense, { type ExpenseCategory } from '@/models/Expense'
import GroupBill from '@/models/GroupBill'
import MoneyPayment from '@/models/MoneyPayment'
import MoneyRecord from '@/models/MoneyRecord'
import SavingsContribution from '@/models/SavingsContribution'
import SavingsGoal from '@/models/SavingsGoal'
import Subscription from '@/models/Subscription'
import User from '@/models/User'
import {
  calcBalance,
  deriveStatus,
  paiseToRupees,
  rupeesToPaise,
  validatePayment,
} from '@/lib/moneyCalculator'
import { todayInTimezone } from '@/lib/subscriptionScheduler'
import { recordTombstone } from '@/lib/sync/tombstones'

export interface MoneyToolContext {
  userId: string
  lifeFlowId: string
  confirmed?: boolean
}

export interface MoneyToolResult {
  ok: boolean
  requiresConfirmation?: boolean
  confirmationSummary?: string
  affectedPreview?: string[]
  data?: Record<string, unknown>
  error?: string
}

export const EXPENSE_CATEGORIES = [
  'food',
  'transport',
  'shopping',
  'bills',
  'entertainment',
  'education',
  'health',
  'subscriptions',
  'salary',
  'freelance',
  'investment',
  'gift',
  'other',
] as const

export const BUDGET_CATEGORIES = [
  'food',
  'transport',
  'shopping',
  'bills',
  'entertainment',
  'education',
  'health',
  'subscriptions',
  'other',
] as const

const PAYMENT_METHODS = ['upi', 'cash', 'card', 'net_banking', 'wallet', 'other'] as const
const BILLING_CYCLES = ['weekly', 'monthly', 'quarterly', 'yearly', 'custom'] as const
const SUB_CATEGORIES = [
  'streaming',
  'music',
  'software',
  'cloud',
  'fitness',
  'news',
  'gaming',
  'education',
  'utilities',
  'other',
] as const
const SUPPORTED_CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'])

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeCurrency(input: unknown): { ok: true; currency: string } | { ok: false; error: string } {
  if (input === undefined || input === null || input === '') {
    return { ok: true, currency: 'INR' }
  }
  if (typeof input !== 'string') {
    return { ok: false, error: 'Currency must be a 3-letter ISO code such as INR or USD.' }
  }
  const code = input.trim().toUpperCase()
  if (!SUPPORTED_CURRENCIES.has(code)) {
    return {
      ok: false,
      error: `Unsupported currency "${input}". Supported currencies: ${Array.from(SUPPORTED_CURRENCIES).join(', ')}.`,
    }
  }
  return { ok: true, currency: code }
}

function isValidYmd(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function isValidYm(ym: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(ym)) return false
  const [, m] = ym.split('-').map(Number)
  return m >= 1 && m <= 12
}

async function resolveUserToday(userId: string): Promise<string> {
  const user = await User.findById(userId).select('timezone').lean()
  return todayInTimezone(user?.timezone || 'Asia/Kolkata')
}

export const MONEY_TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'create_expense_or_income',
      description: 'Record a new expense or income transaction with decimal-safe validation and duplicate protection.',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number' },
          entryType: { type: 'string', enum: ['expense', 'income'] },
          category: { type: 'string', enum: [...EXPENSE_CATEGORIES] },
          description: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          paymentMethod: { type: 'string', enum: [...PAYMENT_METHODS] },
          currency: { type: 'string', description: '3-letter currency code, default INR' },
          idempotencyKey: { type: 'string' },
          allowDuplicate: { type: 'boolean' },
        },
        required: ['amount', 'category'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_expense_or_income',
      description: 'Update an existing expense or income record by expenseId or descriptionMatch. Changes only requested fields.',
      parameters: {
        type: 'object',
        properties: {
          expenseId: { type: 'string' },
          descriptionMatch: { type: 'string' },
          amount: { type: 'number' },
          entryType: { type: 'string', enum: ['expense', 'income'] },
          category: { type: 'string', enum: [...EXPENSE_CATEGORIES] },
          description: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          paymentMethod: { type: 'string', enum: [...PAYMENT_METHODS] },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_expense',
      description: 'Delete an expense or income record by expenseId or descriptionMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          expenseId: { type: 'string' },
          descriptionMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_budget',
      description: 'Create or update a monthly budget limit for a category. Requires confirmation if overwriting an existing budget.',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...BUDGET_CATEGORIES] },
          amount: { type: 'number' },
          month: { type: 'string', description: 'YYYY-MM' },
          currency: { type: 'string' },
          status: { type: 'string', enum: ['active', 'paused'] },
        },
        required: ['category', 'amount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_budget',
      description: 'Delete a monthly budget by budgetId or category + month. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          budgetId: { type: 'string' },
          category: { type: 'string', enum: [...BUDGET_CATEGORIES] },
          month: { type: 'string', description: 'YYYY-MM' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_subscription',
      description: 'Create a recurring subscription (Netflix, Spotify, Cloud, etc.).',
      parameters: {
        type: 'object',
        properties: {
          serviceName: { type: 'string' },
          amount: { type: 'number' },
          currency: { type: 'string' },
          billingCycle: { type: 'string', enum: [...BILLING_CYCLES] },
          customIntervalDays: { type: 'number' },
          nextBillingDate: { type: 'string', description: 'YYYY-MM-DD' },
          category: { type: 'string', enum: [...SUB_CATEGORIES] },
          paymentMethod: { type: 'string' },
          autoCreateExpense: { type: 'boolean' },
          notes: { type: 'string' },
          allowDuplicate: { type: 'boolean' },
        },
        required: ['serviceName', 'amount', 'nextBillingDate'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_subscription',
      description: 'Update, pause, or cancel an existing subscription by subscriptionId or serviceNameMatch.',
      parameters: {
        type: 'object',
        properties: {
          subscriptionId: { type: 'string' },
          serviceNameMatch: { type: 'string' },
          serviceName: { type: 'string' },
          amount: { type: 'number' },
          currency: { type: 'string' },
          billingCycle: { type: 'string', enum: [...BILLING_CYCLES] },
          nextBillingDate: { type: 'string', description: 'YYYY-MM-DD' },
          status: { type: 'string', enum: ['active', 'paused', 'cancelled'] },
          autoCreateExpense: { type: 'boolean' },
          notes: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_subscription',
      description: 'Permanently delete a subscription by subscriptionId or serviceNameMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          subscriptionId: { type: 'string' },
          serviceNameMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_savings_goal',
      description: 'Create a new savings goal with a target amount.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          targetAmount: { type: 'number' },
          currency: { type: 'string' },
          targetDate: { type: 'string', description: 'YYYY-MM-DD' },
          notes: { type: 'string' },
        },
        required: ['title', 'targetAmount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_savings_goal',
      description: 'Update an existing savings goal title, targetAmount, targetDate, or notes.',
      parameters: {
        type: 'object',
        properties: {
          goalId: { type: 'string' },
          titleMatch: { type: 'string' },
          title: { type: 'string' },
          targetAmount: { type: 'number' },
          targetDate: { type: 'string', description: 'YYYY-MM-DD' },
          notes: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_savings_goal',
      description: 'Delete a savings goal and its contribution records. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          goalId: { type: 'string' },
          titleMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'add_savings_deposit',
      description: 'Record a deposit into a savings goal.',
      parameters: {
        type: 'object',
        properties: {
          goalId: { type: 'string' },
          titleMatch: { type: 'string' },
          amount: { type: 'number' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          note: { type: 'string' },
        },
        required: ['amount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'withdraw_from_savings_goal',
      description: 'Withdraw an amount from a savings goal without corrupting goal totals. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          goalId: { type: 'string' },
          titleMatch: { type: 'string' },
          amount: { type: 'number' },
        },
        required: ['amount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_savings_contribution',
      description: 'Delete a specific incorrect savings deposit contribution by contributionId. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          contributionId: { type: 'string' },
        },
        required: ['contributionId'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'create_money_record',
      description: 'Record money lent (given) to someone or borrowed from someone.',
      parameters: {
        type: 'object',
        properties: {
          personName: { type: 'string' },
          direction: { type: 'string', enum: ['given', 'borrowed'] },
          amount: { type: 'number' },
          currency: { type: 'string' },
          reason: { type: 'string' },
          givenDate: { type: 'string', description: 'YYYY-MM-DD' },
          dueDate: { type: 'string', description: 'YYYY-MM-DD' },
          note: { type: 'string' },
        },
        required: ['personName', 'direction', 'amount', 'reason'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'record_money_payment',
      description: 'Record a repayment on a lent or borrowed money record, enforcing remaining balance.',
      parameters: {
        type: 'object',
        properties: {
          recordId: { type: 'string' },
          personMatch: { type: 'string' },
          amount: { type: 'number' },
          paymentDate: { type: 'string', description: 'YYYY-MM-DD' },
          note: { type: 'string' },
          idempotencyKey: { type: 'string' },
        },
        required: ['amount'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_money_record',
      description: 'Delete a lent/borrowed money record and its payment history. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          recordId: { type: 'string' },
          personMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_group_bill',
      description: 'Delete a group split bill by billId or nameMatch. Requires confirmation.',
      parameters: {
        type: 'object',
        properties: {
          billId: { type: 'string' },
          nameMatch: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_financial_summary',
      description: 'Calculate decimal-safe financial totals, category breakdown, highest expense category, budget progress, subscriptions, savings progress, and lent/borrowed balances.',
      parameters: {
        type: 'object',
        properties: {
          period: { type: 'string', enum: ['today', 'yesterday', 'this_month', 'last_month', 'all_time', 'custom'] },
          month: { type: 'string', description: 'YYYY-MM' },
          startDate: { type: 'string', description: 'YYYY-MM-DD' },
          endDate: { type: 'string', description: 'YYYY-MM-DD' },
          category: { type: 'string', enum: [...EXPENSE_CATEGORIES] },
        },
      },
    },
  },
] as const

export const MONEY_TOOL_NAMES = MONEY_TOOL_DEFINITIONS.map((t) => t.function.name)

export async function executeMoneyAgentTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: MoneyToolContext,
): Promise<MoneyToolResult | null> {
  switch (toolName) {
    case 'create_expense_or_income': {
      const schema = z.object({
        amount: z.number().finite().positive().max(100_000_000),
        entryType: z.enum(['expense', 'income']).optional().default('expense'),
        category: z.enum(EXPENSE_CATEGORIES),
        description: z.string().max(200).optional().default(''),
        date: z.string().optional(),
        paymentMethod: z.enum(PAYMENT_METHODS).optional(),
        currency: z.string().optional(),
        idempotencyKey: z.string().max(128).optional(),
        allowDuplicate: z.boolean().optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

      const currCheck = normalizeCurrency(parsed.data.currency)
      if (!currCheck.ok) return { ok: false, error: currCheck.error }

      const today = await resolveUserToday(ctx.userId)
      const date = parsed.data.date ? parsed.data.date.trim() : today
      if (!isValidYmd(date)) {
        return { ok: false, error: `Invalid date "${date}". Use YYYY-MM-DD.` }
      }

      const amountMinor = rupeesToPaise(parsed.data.amount)
      const safeAmount = paiseToRupees(amountMinor)
      const desc = parsed.data.description.trim()

      if (parsed.data.idempotencyKey) {
        const existingIdem = await Expense.findOne({
          userId: ctx.userId,
          lastMutationId: parsed.data.idempotencyKey,
        }).lean()
        if (existingIdem) {
          return {
            ok: true,
            data: {
              id: String(existingIdem._id),
              deduplicated: true,
              amount: existingIdem.amount,
              currency: currCheck.currency,
              entryType: existingIdem.entryType,
              category: existingIdem.category,
              description: existingIdem.description,
              date: existingIdem.date,
            },
          }
        }
      }

      if (!parsed.data.allowDuplicate) {
        const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000)
        const recentDup = await Expense.findOne({
          userId: ctx.userId,
          amount: safeAmount,
          entryType: parsed.data.entryType,
          category: parsed.data.category,
          date,
          description: desc,
          createdAt: { $gte: fiveMinsAgo },
        }).lean()
        if (recentDup) {
          return {
            ok: false,
            error: `Duplicate ${parsed.data.entryType} detected (${currCheck.currency} ${safeAmount} in ${parsed.data.category} on ${date}). Pass allowDuplicate=true if intentional.`,
          }
        }
      }

      const created = await Expense.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        amount: safeAmount,
        entryType: parsed.data.entryType,
        category: parsed.data.category as ExpenseCategory,
        description: desc,
        date,
        ...(parsed.data.paymentMethod ? { paymentMethod: parsed.data.paymentMethod } : {}),
        ...(parsed.data.idempotencyKey ? { lastMutationId: parsed.data.idempotencyKey } : {}),
        serverRevision: 1,
      })

      return {
        ok: true,
        data: {
          id: String(created._id),
          amount: created.amount,
          currency: currCheck.currency,
          entryType: created.entryType,
          category: created.category,
          description: created.description,
          date: created.date,
          paymentMethod: created.paymentMethod ?? null,
        },
      }
    }

    case 'update_expense_or_income': {
      const expenseId = typeof args.expenseId === 'string' && isValidObjectId(args.expenseId) ? args.expenseId : null
      const descMatch = typeof args.descriptionMatch === 'string' ? args.descriptionMatch.trim() : ''

      const candidates = expenseId
        ? await Expense.find({ _id: expenseId, userId: ctx.userId }).limit(2)
        : descMatch
          ? await Expense.find({
              userId: ctx.userId,
              $or: [
                { description: { $regex: escapeRegex(descMatch), $options: 'i' } },
                { category: { $regex: escapeRegex(descMatch), $options: 'i' } },
              ],
            })
              .sort({ date: -1, createdAt: -1 })
              .limit(5)
          : await Expense.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(1)

      if (candidates.length === 0) {
        return { ok: false, error: 'Matching expense or income record not found in your account.' }
      }
      if (candidates.length > 1 && !expenseId) {
        return {
          ok: false,
          error: `Multiple transactions match "${descMatch}": ${candidates
            .map((c) => `${c.date} ${c.amount} (${c.category}${c.description ? ` - ${c.description}` : ''}) [id:${c._id}]`)
            .join('; ')}. Please specify which transaction.`,
        }
      }

      const target = candidates[0]
      if (args.amount !== undefined) {
        if (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount <= 0) {
          return { ok: false, error: 'Amount must be a positive number.' }
        }
        target.amount = paiseToRupees(rupeesToPaise(args.amount))
      }
      if (args.entryType === 'expense' || args.entryType === 'income') {
        target.entryType = args.entryType
      }
      if (typeof args.category === 'string') {
        if (!(EXPENSE_CATEGORIES as readonly string[]).includes(args.category)) {
          return { ok: false, error: `Invalid category "${args.category}".` }
        }
        target.category = args.category as ExpenseCategory
      }
      if (typeof args.description === 'string') {
        target.description = args.description.trim().slice(0, 200)
      }
      if (typeof args.date === 'string') {
        if (!isValidYmd(args.date.trim())) {
          return { ok: false, error: `Invalid date "${args.date}". Use YYYY-MM-DD.` }
        }
        target.date = args.date.trim()
      }
      if (typeof args.paymentMethod === 'string') {
        if (!(PAYMENT_METHODS as readonly string[]).includes(args.paymentMethod)) {
          return { ok: false, error: `Invalid paymentMethod "${args.paymentMethod}".` }
        }
        target.paymentMethod = args.paymentMethod as (typeof PAYMENT_METHODS)[number]
      }
      target.serverRevision = (target.serverRevision ?? 0) + 1
      const saved = await target.save()

      return {
        ok: true,
        data: {
          id: String(saved._id),
          amount: saved.amount,
          entryType: saved.entryType,
          category: saved.category,
          description: saved.description,
          date: saved.date,
          paymentMethod: saved.paymentMethod ?? null,
        },
      }
    }

    case 'delete_expense': {
      const expenseId = typeof args.expenseId === 'string' && isValidObjectId(args.expenseId) ? args.expenseId : null
      const descMatch = typeof args.descriptionMatch === 'string' ? args.descriptionMatch.trim() : ''

      const candidates = expenseId
        ? await Expense.find({ _id: expenseId, userId: ctx.userId }).limit(2).lean()
        : descMatch
          ? await Expense.find({
              userId: ctx.userId,
              $or: [
                { description: { $regex: escapeRegex(descMatch), $options: 'i' } },
                { category: { $regex: escapeRegex(descMatch), $options: 'i' } },
              ],
            })
              .sort({ date: -1, createdAt: -1 })
              .limit(5)
              .lean()
          : await Expense.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(1).lean()

      if (candidates.length === 0) {
        return { ok: false, error: 'Financial record not found in your account.' }
      }
      if (candidates.length > 1 && !expenseId) {
        return {
          ok: false,
          error: `Multiple transactions match "${descMatch}": ${candidates
            .map((c) => `${c.date} ${c.amount} (${c.category}${c.description ? ` - ${c.description}` : ''})`)
            .join('; ')}. Please specify which transaction to delete.`,
        }
      }
      const exp = candidates[0]
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete ${exp.entryType || 'expense'} of ${exp.amount} (${exp.category}${exp.description ? ` — ${exp.description}` : ''}) on ${exp.date}?`,
          affectedPreview: [`${exp.date}: ${exp.amount} (${exp.category})`],
        }
      }
      await Expense.deleteOne({ _id: exp._id, userId: ctx.userId })
      await recordTombstone({ userId: ctx.userId, entityType: 'expense', entityId: String(exp._id) })
      return {
        ok: true,
        data: { deletedId: String(exp._id), amount: exp.amount, entryType: exp.entryType, category: exp.category, date: exp.date },
      }
    }

    case 'update_budget': {
      const schema = z.object({
        category: z.enum(BUDGET_CATEGORIES),
        amount: z.number().finite().positive().max(100_000_000),
        month: z.string().optional(),
        currency: z.string().optional(),
        status: z.enum(['active', 'paused']).optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
      const currCheck = normalizeCurrency(parsed.data.currency)
      if (!currCheck.ok) return { ok: false, error: currCheck.error }

      const today = await resolveUserToday(ctx.userId)
      const month = parsed.data.month ? parsed.data.month.trim() : today.slice(0, 7)
      if (!isValidYm(month)) return { ok: false, error: `Invalid month "${month}". Use YYYY-MM.` }

      const amountMinor = rupeesToPaise(parsed.data.amount)
      const existing = await Budget.findOne({ userId: ctx.userId, category: parsed.data.category, month }).lean()
      if (existing && !ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Update ${parsed.data.category} budget for ${month} from ${paiseToRupees(existing.amountMinor)} to ${paiseToRupees(amountMinor)} ${currCheck.currency}?`,
          affectedPreview: [`Budget: ${parsed.data.category} (${month})`],
        }
      }

      const updated = await Budget.findOneAndUpdate(
        { userId: ctx.userId, category: parsed.data.category, month },
        {
          $set: {
            lifeFlowId: ctx.lifeFlowId,
            amountMinor,
            currency: currCheck.currency,
            status: parsed.data.status ?? 'active',
          },
        },
        { upsert: true, returnDocument: 'after' },
      )

      const monthExpenses = await Expense.find({
        userId: ctx.userId,
        category: parsed.data.category,
        entryType: { $ne: 'income' },
        date: { $gte: `${month}-01`, $lte: `${month}-31` },
      })
        .select('amount')
        .lean()
      const spentMinor = monthExpenses.reduce((sum, e) => sum + rupeesToPaise(e.amount), 0)
      const remainingMinor = updated.amountMinor - spentMinor

      return {
        ok: true,
        data: {
          id: String(updated._id),
          category: updated.category,
          limit: paiseToRupees(updated.amountMinor),
          currency: updated.currency,
          month: updated.month,
          spent: paiseToRupees(spentMinor),
          remaining: paiseToRupees(remainingMinor),
          status: updated.status,
        },
      }
    }

    case 'delete_budget': {
      const budgetId = typeof args.budgetId === 'string' && isValidObjectId(args.budgetId) ? args.budgetId : null
      const category = typeof args.category === 'string' ? args.category.trim() : ''
      const today = await resolveUserToday(ctx.userId)
      const month = typeof args.month === 'string' && args.month.trim() ? args.month.trim() : today.slice(0, 7)

      const target = budgetId
        ? await Budget.findOne({ _id: budgetId, userId: ctx.userId }).lean()
        : category && (BUDGET_CATEGORIES as readonly string[]).includes(category)
          ? await Budget.findOne({ userId: ctx.userId, category: category as ExpenseCategory, month }).lean()
          : null

      if (!target) return { ok: false, error: 'Budget not found in your account.' }
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete ${target.category} budget (${target.currency} ${paiseToRupees(target.amountMinor)}) for ${target.month}?`,
          affectedPreview: [`Budget: ${target.category} (${target.month})`],
        }
      }
      await Budget.deleteOne({ _id: target._id, userId: ctx.userId })
      return {
        ok: true,
        data: { deletedId: String(target._id), category: target.category, month: target.month },
      }
    }

    case 'create_subscription': {
      const schema = z.object({
        serviceName: z.string().trim().min(1).max(100),
        amount: z.number().finite().positive().max(10_000_000),
        currency: z.string().optional(),
        billingCycle: z.enum(BILLING_CYCLES).optional().default('monthly'),
        customIntervalDays: z.number().int().min(1).max(3650).optional(),
        nextBillingDate: z.string(),
        category: z.enum(SUB_CATEGORIES).optional().default('other'),
        paymentMethod: z.string().max(100).optional(),
        autoCreateExpense: z.boolean().optional().default(true),
        notes: z.string().max(500).optional(),
        allowDuplicate: z.boolean().optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
      const currCheck = normalizeCurrency(parsed.data.currency)
      if (!currCheck.ok) return { ok: false, error: currCheck.error }
      if (!isValidYmd(parsed.data.nextBillingDate)) {
        return { ok: false, error: `Invalid nextBillingDate "${parsed.data.nextBillingDate}". Use YYYY-MM-DD.` }
      }

      const amountMinor = rupeesToPaise(parsed.data.amount)
      if (!parsed.data.allowDuplicate) {
        const dup = await Subscription.findOne({
          userId: ctx.userId,
          serviceName: { $regex: `^${escapeRegex(parsed.data.serviceName)}$`, $options: 'i' },
          status: 'active',
        }).lean()
        if (dup) {
          return {
            ok: false,
            error: `Active subscription "${dup.serviceName}" already exists. Update it or pass allowDuplicate=true.`,
          }
        }
      }

      const sub = await Subscription.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        serviceName: parsed.data.serviceName,
        amountMinor,
        currency: currCheck.currency,
        billingCycle: parsed.data.billingCycle,
        ...(parsed.data.customIntervalDays ? { customIntervalDays: parsed.data.customIntervalDays } : {}),
        nextBillingDate: parsed.data.nextBillingDate,
        category: parsed.data.category,
        ...(parsed.data.paymentMethod ? { paymentMethod: parsed.data.paymentMethod.trim() } : {}),
        autoCreateExpense: parsed.data.autoCreateExpense,
        ...(parsed.data.notes ? { notes: parsed.data.notes.trim() } : {}),
        status: 'active',
        serverRevision: 1,
      })

      return {
        ok: true,
        data: {
          id: String(sub._id),
          serviceName: sub.serviceName,
          amount: paiseToRupees(sub.amountMinor),
          currency: sub.currency,
          billingCycle: sub.billingCycle,
          nextBillingDate: sub.nextBillingDate,
          status: sub.status,
        },
      }
    }

    case 'update_subscription': {
      const subId = typeof args.subscriptionId === 'string' && isValidObjectId(args.subscriptionId) ? args.subscriptionId : null
      const match = typeof args.serviceNameMatch === 'string' ? args.serviceNameMatch.trim() : ''
      const candidates = subId
        ? await Subscription.find({ _id: subId, userId: ctx.userId }).limit(2)
        : match
          ? await Subscription.find({ userId: ctx.userId, serviceName: { $regex: escapeRegex(match), $options: 'i' } }).limit(5)
          : []

      if (candidates.length === 0) return { ok: false, error: 'Matching subscription not found in your account.' }
      if (candidates.length > 1 && !subId) {
        return {
          ok: false,
          error: `Multiple subscriptions match "${match}": ${candidates.map((c) => c.serviceName).join(', ')}. Please specify.`,
        }
      }
      const sub = candidates[0]
      if (typeof args.serviceName === 'string' && args.serviceName.trim()) {
        sub.serviceName = args.serviceName.trim().slice(0, 100)
      }
      if (args.amount !== undefined) {
        if (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount <= 0) {
          return { ok: false, error: 'Subscription amount must be positive.' }
        }
        sub.amountMinor = rupeesToPaise(args.amount)
      }
      if (args.currency !== undefined) {
        const c = normalizeCurrency(args.currency)
        if (!c.ok) return { ok: false, error: c.error }
        sub.currency = c.currency
      }
      if (typeof args.billingCycle === 'string' && (BILLING_CYCLES as readonly string[]).includes(args.billingCycle)) {
        sub.billingCycle = args.billingCycle as (typeof BILLING_CYCLES)[number]
      }
      if (typeof args.nextBillingDate === 'string') {
        if (!isValidYmd(args.nextBillingDate)) return { ok: false, error: 'Invalid nextBillingDate. Use YYYY-MM-DD.' }
        sub.nextBillingDate = args.nextBillingDate
      }
      if (args.status === 'active' || args.status === 'paused' || args.status === 'cancelled') {
        sub.status = args.status
      }
      if (typeof args.autoCreateExpense === 'boolean') sub.autoCreateExpense = args.autoCreateExpense
      if (typeof args.notes === 'string') sub.notes = args.notes.trim().slice(0, 500)
      sub.serverRevision = (sub.serverRevision ?? 0) + 1
      const saved = await sub.save()

      return {
        ok: true,
        data: {
          id: String(saved._id),
          serviceName: saved.serviceName,
          amount: paiseToRupees(saved.amountMinor),
          currency: saved.currency,
          billingCycle: saved.billingCycle,
          nextBillingDate: saved.nextBillingDate,
          status: saved.status,
        },
      }
    }

    case 'delete_subscription': {
      const subId = typeof args.subscriptionId === 'string' && isValidObjectId(args.subscriptionId) ? args.subscriptionId : null
      const match = typeof args.serviceNameMatch === 'string' ? args.serviceNameMatch.trim() : ''
      const candidates = subId
        ? await Subscription.find({ _id: subId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await Subscription.find({ userId: ctx.userId, serviceName: { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : []

      if (candidates.length === 0) return { ok: false, error: 'Matching subscription not found in your account.' }
      if (candidates.length > 1 && !subId) {
        return {
          ok: false,
          error: `Multiple subscriptions match "${match}": ${candidates.map((c) => c.serviceName).join(', ')}. Please specify.`,
        }
      }
      const sub = candidates[0]
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Permanently delete subscription "${sub.serviceName}" (${sub.currency} ${paiseToRupees(sub.amountMinor)} / ${sub.billingCycle})?`,
          affectedPreview: [`Subscription: ${sub.serviceName}`],
        }
      }
      await Subscription.deleteOne({ _id: sub._id, userId: ctx.userId })
      await recordTombstone({ userId: ctx.userId, entityType: 'subscription', entityId: String(sub._id) })
      return { ok: true, data: { deletedId: String(sub._id), serviceName: sub.serviceName } }
    }

    case 'create_savings_goal': {
      const schema = z.object({
        title: z.string().trim().min(1).max(200),
        targetAmount: z.number().finite().positive().max(100_000_000),
        currency: z.string().optional(),
        targetDate: z.string().optional(),
        notes: z.string().max(500).optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
      const currCheck = normalizeCurrency(parsed.data.currency)
      if (!currCheck.ok) return { ok: false, error: currCheck.error }
      if (parsed.data.targetDate && !isValidYmd(parsed.data.targetDate)) {
        return { ok: false, error: 'Invalid targetDate. Use YYYY-MM-DD.' }
      }

      const goal = await SavingsGoal.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        title: parsed.data.title,
        targetAmountMinor: rupeesToPaise(parsed.data.targetAmount),
        currency: currCheck.currency,
        ...(parsed.data.targetDate ? { targetDate: parsed.data.targetDate } : {}),
        ...(parsed.data.notes ? { notes: parsed.data.notes.trim() } : {}),
      })

      return {
        ok: true,
        data: {
          id: String(goal._id),
          title: goal.title,
          targetAmount: paiseToRupees(goal.targetAmountMinor),
          saved: 0,
          currency: goal.currency,
          progressPct: 0,
        },
      }
    }

    case 'update_savings_goal': {
      const goalId = typeof args.goalId === 'string' && isValidObjectId(args.goalId) ? args.goalId : null
      const match = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
      const candidates = goalId
        ? await SavingsGoal.find({ _id: goalId, userId: ctx.userId }).limit(2)
        : match
          ? await SavingsGoal.find({ userId: ctx.userId, title: { $regex: escapeRegex(match), $options: 'i' } }).limit(5)
          : []

      if (candidates.length === 0) return { ok: false, error: 'Savings goal not found in your account.' }
      if (candidates.length > 1 && !goalId) {
        return {
          ok: false,
          error: `Multiple savings goals match "${match}": ${candidates.map((c) => c.title).join(', ')}. Please specify.`,
        }
      }
      const goal = candidates[0]
      if (typeof args.title === 'string' && args.title.trim()) goal.title = args.title.trim().slice(0, 200)
      if (args.targetAmount !== undefined) {
        if (typeof args.targetAmount !== 'number' || !Number.isFinite(args.targetAmount) || args.targetAmount <= 0) {
          return { ok: false, error: 'Target amount must be positive.' }
        }
        goal.targetAmountMinor = rupeesToPaise(args.targetAmount)
      }
      if (typeof args.targetDate === 'string') {
        if (!isValidYmd(args.targetDate)) return { ok: false, error: 'Invalid targetDate. Use YYYY-MM-DD.' }
        goal.targetDate = args.targetDate
      }
      if (typeof args.notes === 'string') goal.notes = args.notes.trim().slice(0, 500)
      const savedGoal = await goal.save()

      const contribs = await SavingsContribution.find({ userId: ctx.userId, savingsGoalId: savedGoal._id }).lean()
      const savedMinor = contribs.reduce((sum, c) => sum + c.amountMinor, 0)
      return {
        ok: true,
        data: {
          id: String(savedGoal._id),
          title: savedGoal.title,
          targetAmount: paiseToRupees(savedGoal.targetAmountMinor),
          saved: paiseToRupees(savedMinor),
          remaining: paiseToRupees(Math.max(0, savedGoal.targetAmountMinor - savedMinor)),
          currency: savedGoal.currency,
          progressPct: Math.min(100, Math.round((savedMinor / savedGoal.targetAmountMinor) * 100)),
        },
      }
    }

    case 'delete_savings_goal': {
      const goalId = typeof args.goalId === 'string' && isValidObjectId(args.goalId) ? args.goalId : null
      const match = typeof args.titleMatch === 'string' ? args.titleMatch.trim() : ''
      const candidates = goalId
        ? await SavingsGoal.find({ _id: goalId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await SavingsGoal.find({ userId: ctx.userId, title: { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : []

      if (candidates.length === 0) return { ok: false, error: 'Savings goal not found in your account.' }
      if (candidates.length > 1 && !goalId) {
        return {
          ok: false,
          error: `Multiple savings goals match "${match}": ${candidates.map((c) => c.title).join(', ')}. Please specify.`,
        }
      }
      const goal = candidates[0]
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete savings goal "${goal.title}" and all its contribution records?`,
          affectedPreview: [`Savings Goal: ${goal.title}`],
        }
      }
      await SavingsContribution.deleteMany({ userId: ctx.userId, savingsGoalId: goal._id })
      await SavingsGoal.deleteOne({ _id: goal._id, userId: ctx.userId })
      return { ok: true, data: { deletedId: String(goal._id), title: goal.title } }
    }

    case 'add_savings_deposit': {
      const schema = z.object({
        goalId: z.string().optional(),
        titleMatch: z.string().optional(),
        amount: z.number().finite().positive().max(100_000_000),
        date: z.string().optional(),
        note: z.string().max(500).optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

      const goalId = parsed.data.goalId && isValidObjectId(parsed.data.goalId) ? parsed.data.goalId : null
      const match = parsed.data.titleMatch?.trim() || ''
      const candidates = goalId
        ? await SavingsGoal.find({ _id: goalId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await SavingsGoal.find({ userId: ctx.userId, title: { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : await SavingsGoal.find({ userId: ctx.userId }).sort({ createdAt: -1 }).limit(2).lean()

      if (candidates.length === 0) return { ok: false, error: 'Savings goal not found in your account.' }
      if (candidates.length > 1 && !goalId) {
        return {
          ok: false,
          error: `Multiple savings goals found (${candidates.map((c) => c.title).join(', ')}). Please specify which goal.`,
        }
      }
      const goal = candidates[0]
      const today = await resolveUserToday(ctx.userId)
      const date = parsed.data.date ? parsed.data.date.trim() : today
      if (!isValidYmd(date)) return { ok: false, error: 'Invalid date. Use YYYY-MM-DD.' }

      const amountMinor = rupeesToPaise(parsed.data.amount)
      const contrib = await SavingsContribution.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        savingsGoalId: goal._id,
        amountMinor,
        date,
        ...(parsed.data.note ? { note: parsed.data.note.trim() } : {}),
      })
      const allContribs = await SavingsContribution.find({ userId: ctx.userId, savingsGoalId: goal._id }).lean()
      const savedMinor = allContribs.reduce((sum, c) => sum + c.amountMinor, 0)

      return {
        ok: true,
        data: {
          contributionId: String(contrib._id),
          goalId: String(goal._id),
          goalTitle: goal.title,
          deposited: paiseToRupees(amountMinor),
          saved: paiseToRupees(savedMinor),
          targetAmount: paiseToRupees(goal.targetAmountMinor),
          remaining: paiseToRupees(Math.max(0, goal.targetAmountMinor - savedMinor)),
          currency: goal.currency,
          progressPct: Math.min(100, Math.round((savedMinor / goal.targetAmountMinor) * 100)),
          date,
        },
      }
    }

    case 'withdraw_from_savings_goal': {
      const schema = z.object({
        goalId: z.string().optional(),
        titleMatch: z.string().optional(),
        amount: z.number().finite().positive().max(100_000_000),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

      const goalId = parsed.data.goalId && isValidObjectId(parsed.data.goalId) ? parsed.data.goalId : null
      const match = parsed.data.titleMatch?.trim() || ''
      const candidates = goalId
        ? await SavingsGoal.find({ _id: goalId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await SavingsGoal.find({ userId: ctx.userId, title: { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : []

      if (candidates.length === 0) return { ok: false, error: 'Savings goal not found in your account.' }
      if (candidates.length > 1 && !goalId) {
        return {
          ok: false,
          error: `Multiple savings goals match "${match}": ${candidates.map((c) => c.title).join(', ')}.`,
        }
      }
      const goal = candidates[0]
      const contribs = await SavingsContribution.find({ userId: ctx.userId, savingsGoalId: goal._id }).sort({ date: -1, createdAt: -1 })
      const savedMinor = contribs.reduce((sum, c) => sum + c.amountMinor, 0)
      const withdrawMinor = rupeesToPaise(parsed.data.amount)

      if (withdrawMinor > savedMinor) {
        return {
          ok: false,
          error: `Insufficient savings in "${goal.title}". Available: ${goal.currency} ${paiseToRupees(savedMinor)}, requested: ${goal.currency} ${paiseToRupees(withdrawMinor)}.`,
        }
      }
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Withdraw ${goal.currency} ${paiseToRupees(withdrawMinor)} from savings goal "${goal.title}"?`,
          affectedPreview: [`Savings Goal: ${goal.title} (Current: ${goal.currency} ${paiseToRupees(savedMinor)})`],
        }
      }

      let remainingToWithdraw = withdrawMinor
      for (const c of contribs) {
        if (remainingToWithdraw <= 0) break
        if (c.amountMinor <= remainingToWithdraw) {
          remainingToWithdraw -= c.amountMinor
          await SavingsContribution.deleteOne({ _id: c._id, userId: ctx.userId })
        } else {
          c.amountMinor -= remainingToWithdraw
          remainingToWithdraw = 0
          await c.save()
        }
      }

      const newSavedMinor = savedMinor - withdrawMinor
      return {
        ok: true,
        data: {
          goalId: String(goal._id),
          goalTitle: goal.title,
          withdrawn: paiseToRupees(withdrawMinor),
          saved: paiseToRupees(newSavedMinor),
          targetAmount: paiseToRupees(goal.targetAmountMinor),
          currency: goal.currency,
          progressPct: Math.min(100, Math.round((newSavedMinor / goal.targetAmountMinor) * 100)),
        },
      }
    }

    case 'delete_savings_contribution': {
      const contributionId = typeof args.contributionId === 'string' && isValidObjectId(args.contributionId) ? args.contributionId : null
      if (!contributionId) return { ok: false, error: 'Valid contributionId is required.' }
      const contrib = await SavingsContribution.findOne({ _id: contributionId, userId: ctx.userId }).lean()
      if (!contrib) return { ok: false, error: 'Savings contribution not found in your account.' }
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete savings deposit of ${paiseToRupees(contrib.amountMinor)} on ${contrib.date}?`,
          affectedPreview: [`Deposit: ${paiseToRupees(contrib.amountMinor)} (${contrib.date})`],
        }
      }
      await SavingsContribution.deleteOne({ _id: contrib._id, userId: ctx.userId })
      const remainingContribs = await SavingsContribution.find({ userId: ctx.userId, savingsGoalId: contrib.savingsGoalId }).lean()
      const savedMinor = remainingContribs.reduce((sum, c) => sum + c.amountMinor, 0)
      return {
        ok: true,
        data: { deletedId: String(contrib._id), recalculatedSaved: paiseToRupees(savedMinor) },
      }
    }

    case 'create_money_record': {
      const schema = z.object({
        personName: z.string().trim().min(1).max(100),
        direction: z.enum(['given', 'borrowed']),
        amount: z.number().finite().positive().max(100_000_000),
        currency: z.string().optional(),
        reason: z.string().trim().min(1).max(500),
        givenDate: z.string().optional(),
        dueDate: z.string().optional(),
        note: z.string().max(1000).optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
      const currCheck = normalizeCurrency(parsed.data.currency)
      if (!currCheck.ok) return { ok: false, error: currCheck.error }

      const today = await resolveUserToday(ctx.userId)
      const givenDate = parsed.data.givenDate ? parsed.data.givenDate.trim() : today
      if (!isValidYmd(givenDate)) return { ok: false, error: 'Invalid givenDate. Use YYYY-MM-DD.' }
      if (parsed.data.dueDate && !isValidYmd(parsed.data.dueDate)) {
        return { ok: false, error: 'Invalid dueDate. Use YYYY-MM-DD.' }
      }

      const amountMinor = rupeesToPaise(parsed.data.amount)
      const record = await MoneyRecord.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        person: { name: parsed.data.personName },
        direction: parsed.data.direction,
        originalAmountMinor: amountMinor,
        currency: currCheck.currency,
        additionalAmounts: [],
        reason: parsed.data.reason,
        givenDate,
        ...(parsed.data.dueDate ? { dueDate: parsed.data.dueDate } : {}),
        ...(parsed.data.note ? { note: parsed.data.note.trim() } : {}),
        status: 'pending',
        serverRevision: 1,
      })

      return {
        ok: true,
        data: {
          id: String(record._id),
          personName: record.person.name,
          direction: record.direction,
          amount: paiseToRupees(record.originalAmountMinor),
          currency: record.currency,
          givenDate: record.givenDate,
          status: record.status,
        },
      }
    }

    case 'record_money_payment': {
      const schema = z.object({
        recordId: z.string().optional(),
        personMatch: z.string().optional(),
        amount: z.number().finite().positive().max(100_000_000),
        paymentDate: z.string().optional(),
        note: z.string().max(500).optional(),
        idempotencyKey: z.string().max(128).optional(),
      })
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

      const recordId = parsed.data.recordId && isValidObjectId(parsed.data.recordId) ? parsed.data.recordId : null
      const match = parsed.data.personMatch?.trim() || ''
      const candidates = recordId
        ? await MoneyRecord.find({ _id: recordId, userId: ctx.userId }).limit(2)
        : match
          ? await MoneyRecord.find({
              userId: ctx.userId,
              status: { $ne: 'paid' },
              'person.name': { $regex: escapeRegex(match), $options: 'i' },
            }).limit(5)
          : []

      if (candidates.length === 0) return { ok: false, error: 'Open lent/borrowed money record not found in your account.' }
      if (candidates.length > 1 && !recordId) {
        return {
          ok: false,
          error: `Multiple open records match "${match}": ${candidates.map((c) => `${c.person.name} (${c.reason})`).join(', ')}.`,
        }
      }

      const record = candidates[0]
      const today = await resolveUserToday(ctx.userId)
      const paymentDate = parsed.data.paymentDate ? parsed.data.paymentDate.trim() : today
      if (!isValidYmd(paymentDate)) return { ok: false, error: 'Invalid paymentDate. Use YYYY-MM-DD.' }

      if (parsed.data.idempotencyKey) {
        const existingPay = await MoneyPayment.findOne({
          userId: ctx.userId,
          idempotencyKey: parsed.data.idempotencyKey,
        }).lean()
        if (existingPay) {
          return {
            ok: true,
            data: {
              paymentId: String(existingPay._id),
              deduplicated: true,
              amount: paiseToRupees(existingPay.amountMinor),
              currency: record.currency,
              status: record.status,
            },
          }
        }
      }

      const existingPayments = await MoneyPayment.find({ userId: ctx.userId, moneyRecordId: record._id }).lean()
      const currentBalance = calcBalance(
        record.originalAmountMinor,
        record.additionalAmounts ?? [],
        existingPayments.map((p) => p.amountMinor),
      )
      const newPayMinor = rupeesToPaise(parsed.data.amount)
      const check = validatePayment(currentBalance.remainingMinor, newPayMinor)
      if (!check.ok) return { ok: false, error: check.error }

      const payment = await MoneyPayment.create({
        userId: ctx.userId,
        lifeFlowId: ctx.lifeFlowId,
        moneyRecordId: record._id,
        amountMinor: newPayMinor,
        paymentDate,
        ...(parsed.data.note ? { note: parsed.data.note.trim() } : {}),
        ...(parsed.data.idempotencyKey ? { idempotencyKey: parsed.data.idempotencyKey } : {}),
        serverRevision: 1,
      })

      const updatedBalance = calcBalance(
        record.originalAmountMinor,
        record.additionalAmounts ?? [],
        [...existingPayments.map((p) => p.amountMinor), newPayMinor],
      )
      record.status = deriveStatus(updatedBalance, record.dueDate)
      record.serverRevision = (record.serverRevision ?? 0) + 1
      await record.save()

      return {
        ok: true,
        data: {
          paymentId: String(payment._id),
          recordId: String(record._id),
          personName: record.person.name,
          paidNow: paiseToRupees(newPayMinor),
          totalPaid: paiseToRupees(updatedBalance.paidMinor),
          remaining: paiseToRupees(updatedBalance.remainingMinor),
          currency: record.currency,
          status: record.status,
        },
      }
    }

    case 'delete_money_record': {
      const recordId = typeof args.recordId === 'string' && isValidObjectId(args.recordId) ? args.recordId : null
      const match = typeof args.personMatch === 'string' ? args.personMatch.trim() : ''
      const candidates = recordId
        ? await MoneyRecord.find({ _id: recordId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await MoneyRecord.find({ userId: ctx.userId, 'person.name': { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : []

      if (candidates.length === 0) return { ok: false, error: 'Money record not found in your account.' }
      if (candidates.length > 1 && !recordId) {
        return {
          ok: false,
          error: `Multiple money records match "${match}": ${candidates.map((c) => `${c.person.name} (${c.reason})`).join(', ')}.`,
        }
      }
      const record = candidates[0]
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete ${record.direction} record with ${record.person.name} (${record.currency} ${paiseToRupees(record.originalAmountMinor)} — ${record.reason})?`,
          affectedPreview: [`${record.person.name}: ${record.currency} ${paiseToRupees(record.originalAmountMinor)}`],
        }
      }
      const payments = await MoneyPayment.find({ userId: ctx.userId, moneyRecordId: record._id }).select('_id').lean()
      await MoneyPayment.deleteMany({ userId: ctx.userId, moneyRecordId: record._id })
      await MoneyRecord.deleteOne({ _id: record._id, userId: ctx.userId })
      await recordTombstone({ userId: ctx.userId, entityType: 'moneyRecord', entityId: String(record._id) })
      for (const p of payments) {
        await recordTombstone({ userId: ctx.userId, entityType: 'moneyPayment', entityId: String(p._id) })
      }
      return { ok: true, data: { deletedId: String(record._id), personName: record.person.name } }
    }

    case 'delete_group_bill': {
      const billId = typeof args.billId === 'string' && isValidObjectId(args.billId) ? args.billId : null
      const match = typeof args.nameMatch === 'string' ? args.nameMatch.trim() : ''
      const candidates = billId
        ? await GroupBill.find({ _id: billId, userId: ctx.userId }).limit(2).lean()
        : match
          ? await GroupBill.find({ userId: ctx.userId, name: { $regex: escapeRegex(match), $options: 'i' } }).limit(5).lean()
          : []

      if (candidates.length === 0) return { ok: false, error: 'Group bill not found in your account.' }
      if (candidates.length > 1 && !billId) {
        return {
          ok: false,
          error: `Multiple group bills match "${match}": ${candidates.map((c) => c.name).join(', ')}.`,
        }
      }
      const bill = candidates[0]
      if (!ctx.confirmed) {
        return {
          ok: true,
          requiresConfirmation: true,
          confirmationSummary: `Delete group bill "${bill.name}" (${bill.currency} ${bill.total})?`,
          affectedPreview: [`Group Bill: ${bill.name} (${bill.date})`],
        }
      }
      await GroupBill.deleteOne({ _id: bill._id, userId: ctx.userId })
      await recordTombstone({ userId: ctx.userId, entityType: 'groupBill', entityId: String(bill._id) })
      return { ok: true, data: { deletedId: String(bill._id), name: bill.name } }
    }

    case 'get_financial_summary': {
      const today = await resolveUserToday(ctx.userId)
      const period = typeof args.period === 'string' ? args.period : 'this_month'
      const requestedMonth = typeof args.month === 'string' && isValidYm(args.month) ? args.month : today.slice(0, 7)

      let startDate = `${requestedMonth}-01`
      let endDate = `${requestedMonth}-31`
      if (period === 'today') {
        startDate = today
        endDate = today
      } else if (period === 'yesterday') {
        const dt = new Date(`${today}T00:00:00Z`)
        dt.setUTCDate(dt.getUTCDate() - 1)
        const y = dt.toISOString().slice(0, 10)
        startDate = y
        endDate = y
      } else if (period === 'last_month') {
        const [yr, mo] = today.slice(0, 7).split('-').map(Number)
        const prevYm = mo === 1 ? `${yr - 1}-12` : `${yr}-${String(mo - 1).padStart(2, '0')}`
        startDate = `${prevYm}-01`
        endDate = `${prevYm}-31`
      } else if (period === 'all_time') {
        startDate = '1970-01-01'
        endDate = '2999-12-31'
      } else if (period === 'custom' && typeof args.startDate === 'string' && typeof args.endDate === 'string') {
        if (!isValidYmd(args.startDate) || !isValidYmd(args.endDate)) {
          return { ok: false, error: 'Invalid startDate or endDate. Use YYYY-MM-DD.' }
        }
        startDate = args.startDate
        endDate = args.endDate
      }

      const expFilter: Record<string, unknown> = {
        userId: ctx.userId,
        date: { $gte: startDate, $lte: endDate },
      }
      if (typeof args.category === 'string' && (EXPENSE_CATEGORIES as readonly string[]).includes(args.category)) {
        expFilter.category = args.category
      }

      const [txs, budgets, subs, goals, contribs, moneyRecords, moneyPayments] = await Promise.all([
        Expense.find(expFilter).lean(),
        Budget.find({ userId: ctx.userId, month: startDate.slice(0, 7) }).lean(),
        Subscription.find({ userId: ctx.userId }).lean(),
        SavingsGoal.find({ userId: ctx.userId }).lean(),
        SavingsContribution.find({ userId: ctx.userId }).lean(),
        MoneyRecord.find({ userId: ctx.userId }).lean(),
        MoneyPayment.find({ userId: ctx.userId }).lean(),
      ])

      let totalExpensesMinor = 0
      let totalIncomeMinor = 0
      const categoryTotalsMinor: Record<string, number> = {}

      for (const tx of txs) {
        const minor = rupeesToPaise(tx.amount)
        if (tx.entryType === 'income') {
          totalIncomeMinor += minor
        } else {
          totalExpensesMinor += minor
          categoryTotalsMinor[tx.category] = (categoryTotalsMinor[tx.category] ?? 0) + minor
        }
      }

      const sortedCategories = Object.entries(categoryTotalsMinor)
        .sort((a, b) => b[1] - a[1])
        .map(([category, minor]) => ({ category, amount: paiseToRupees(minor) }))

      const highestExpenseCategory = sortedCategories[0] ?? null

      const budgetProgress = budgets.map((b) => {
        const spentMinor = categoryTotalsMinor[b.category] ?? 0
        return {
          category: b.category,
          limit: paiseToRupees(b.amountMinor),
          spent: paiseToRupees(spentMinor),
          remaining: paiseToRupees(b.amountMinor - spentMinor),
          currency: b.currency,
          status: b.status,
        }
      })

      const contribByGoal = new Map<string, number>()
      for (const c of contribs) {
        const gid = String(c.savingsGoalId)
        contribByGoal.set(gid, (contribByGoal.get(gid) ?? 0) + c.amountMinor)
      }
      const savingsSummary = goals.map((g) => {
        const savedMinor = contribByGoal.get(String(g._id)) ?? 0
        return {
          id: String(g._id),
          title: g.title,
          targetAmount: paiseToRupees(g.targetAmountMinor),
          saved: paiseToRupees(savedMinor),
          remaining: paiseToRupees(Math.max(0, g.targetAmountMinor - savedMinor)),
          currency: g.currency,
          progressPct: Math.min(100, Math.round((savedMinor / g.targetAmountMinor) * 100)),
        }
      })

      const payByRecord = new Map<string, number[]>()
      for (const p of moneyPayments) {
        const rid = String(p.moneyRecordId)
        const arr = payByRecord.get(rid) ?? []
        arr.push(p.amountMinor)
        payByRecord.set(rid, arr)
      }
      let totalLentOutstandingMinor = 0
      let totalBorrowedOutstandingMinor = 0
      for (const r of moneyRecords) {
        const bal = calcBalance(r.originalAmountMinor, r.additionalAmounts ?? [], payByRecord.get(String(r._id)) ?? [])
        if (r.direction === 'given') totalLentOutstandingMinor += bal.remainingMinor
        else totalBorrowedOutstandingMinor += bal.remainingMinor
      }

      return {
        ok: true,
        data: {
          range: { startDate, endDate },
          totalExpenses: paiseToRupees(totalExpensesMinor),
          totalIncome: paiseToRupees(totalIncomeMinor),
          netCashFlow: paiseToRupees(totalIncomeMinor - totalExpensesMinor),
          transactionCount: txs.length,
          highestExpenseCategory,
          categoryBreakdown: sortedCategories,
          budgets: budgetProgress,
          subscriptions: subs.map((s) => ({
            id: String(s._id),
            serviceName: s.serviceName,
            amount: paiseToRupees(s.amountMinor),
            currency: s.currency,
            billingCycle: s.billingCycle,
            nextBillingDate: s.nextBillingDate,
            status: s.status,
          })),
          savingsGoals: savingsSummary,
          lentOutstanding: paiseToRupees(totalLentOutstandingMinor),
          borrowedOutstanding: paiseToRupees(totalBorrowedOutstandingMinor),
        },
      }
    }

    default:
      return null
  }
}
