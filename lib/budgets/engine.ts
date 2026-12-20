import 'server-only'
import Budget, { type BudgetCategory, type BudgetPeriodType, type IBudget } from '@/models/Budget'
import Expense from '@/models/Expense'
import User from '@/models/User'
import { paiseToRupees } from '@/lib/moneyCalculator'
import { formatYmdInTimezone, isValidIanaTimezone } from '@/lib/calendar/engine'
import { createNotificationForUser } from '@/lib/createNotification'
import { renderLifeFlowEmail, getAppBaseUrl } from '@/lib/email/design-system'
import { isEmailSuppressed } from '@/lib/email/suppression'
import { SmtpProvider } from '@/lib/notifications/smtp.provider'
import logger from '@/lib/logger'

export type BudgetStatusIndicator =
  | 'normal'
  | 'approaching'
  | 'nearly_exhausted'
  | 'limit_reached'
  | 'exceeded'

export interface BudgetAlertEmailPayload {
  to: string
  userName?: string
  subject: string
  budgetName: string
  categoryLabel: string
  limitFormatted: string
  spentFormatted: string
  remainingFormatted: string
  pct: number
  periodEndDate: string
  budgetUrl: string
  expensesUrl: string
  thresholdCode: number
}

export type BudgetEmailSender = (payload: BudgetAlertEmailPayload) => Promise<void>

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Total',
  food: 'Food',
  transport: 'Transport',
  shopping: 'Shopping',
  bills: 'Bills & Utilities',
  entertainment: 'Entertainment',
  education: 'Education',
  health: 'Health',
  subscriptions: 'Subscriptions',
  other: 'Other',
}

export function getBudgetCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category.charAt(0).toUpperCase() + category.slice(1)
}

export function formatCurrencyAmount(minor: number, currency = 'INR'): string {
  const major = paiseToRupees(Math.abs(minor))
  const symbol = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : `${currency} `
  const formatted = major.toLocaleString('en-IN', {
    minimumFractionDigits: major % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
  return `${minor < 0 ? '-' : ''}${symbol}${formatted}`
}

export function getMonthDateRange(month: string): { startDate: string; endDate: string } {
  const [year, m] = month.split('-').map(Number)
  const startDate = `${month}-01`
  const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate()
  const endDate = `${month}-${String(lastDay).padStart(2, '0')}`
  return { startDate, endDate }
}

export function getWeekDateRange(refYmd: string): { startDate: string; endDate: string } {
  const [y, m, d] = refYmd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const dow = dt.getUTCDay()
  const mondayOffset = dow === 0 ? -6 : 1 - dow
  const start = new Date(dt)
  start.setUTCDate(dt.getUTCDate() + mondayOffset)
  const end = new Date(start)
  end.setUTCDate(start.getUTCDate() + 6)
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  }
}

export function resolveBudgetBounds(budget: {
  month: string
  periodType?: BudgetPeriodType
  startDate?: string
  endDate?: string
}): { startDate: string; endDate: string; periodType: BudgetPeriodType } {
  const periodType: BudgetPeriodType = budget.periodType ?? 'monthly'
  if (budget.startDate && budget.endDate) {
    return { startDate: budget.startDate, endDate: budget.endDate, periodType }
  }
  if (/^\d{4}-\d{2}$/.test(budget.month)) {
    const { startDate, endDate } = getMonthDateRange(budget.month)
    return { startDate, endDate, periodType }
  }
  const parts = budget.month.split(':')
  if (parts.length === 3 && /^\d{4}-\d{2}-\d{2}$/.test(parts[1]) && /^\d{4}-\d{2}-\d{2}$/.test(parts[2])) {
    return { startDate: parts[1], endDate: parts[2], periodType }
  }
  const today = new Date().toISOString().slice(0, 10)
  return { ...getMonthDateRange(today.slice(0, 7)), periodType }
}

export function computeDaysRemaining(endDate: string, todayYmd: string): number {
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`)
  if (Number.isNaN(endMs) || Number.isNaN(todayMs)) return 0
  return Math.max(0, Math.floor((endMs - todayMs) / 86_400_000) + 1)
}

export function computeEligibleExpenseMinor(expense: {
  amount: number
  entryType?: string
  refunded?: boolean
  refundedAmount?: number
}): number {
  if (expense.entryType === 'income') return 0
  const grossMinor = Math.round((expense.amount ?? 0) * 100)
  if (grossMinor <= 0) return 0
  if (expense.refunded) {
    if (typeof expense.refundedAmount === 'number' && expense.refundedAmount >= 0) {
      const refundedMinor = Math.round(expense.refundedAmount * 100)
      return Math.max(0, grossMinor - refundedMinor)
    }
    return 0
  }
  if (typeof expense.refundedAmount === 'number' && expense.refundedAmount > 0) {
    const refundedMinor = Math.round(expense.refundedAmount * 100)
    return Math.max(0, grossMinor - refundedMinor)
  }
  return grossMinor
}

export function computeBudgetStatusIndicator(spentMinor: number, amountMinor: number): BudgetStatusIndicator {
  if (amountMinor <= 0) return 'normal'
  if (spentMinor > amountMinor) return 'exceeded'
  const rawPct = (spentMinor / amountMinor) * 100
  if (spentMinor === amountMinor || rawPct >= 100) return 'limit_reached'
  if (rawPct >= 90) return 'nearly_exhausted'
  if (rawPct >= 75) return 'approaching'
  return 'normal'
}

export async function calculateBudgetSpentMinor(
  userId: string,
  category: BudgetCategory,
  startDate: string,
  endDate: string,
): Promise<number> {
  const query: Record<string, unknown> = {
    userId,
    source: 'personal',
    entryType: { $ne: 'income' },
    date: { $gte: startDate, $lte: endDate },
  }
  if (category !== 'all') {
    query.category = category
  }

  const expenses = await Expense.find(query)
    .select('amount entryType refunded refundedAmount')
    .lean<Array<{ amount: number; entryType?: string; refunded?: boolean; refundedAmount?: number }>>()

  let totalMinor = 0
  for (const e of expenses) {
    totalMinor += computeEligibleExpenseMinor(e)
  }
  return totalMinor
}

export function serializeBudgetWithUsage(
  budget: Pick<
    IBudget,
    | '_id'
    | 'name'
    | 'category'
    | 'amountMinor'
    | 'currency'
    | 'month'
    | 'periodType'
    | 'startDate'
    | 'endDate'
    | 'alertThresholds'
    | 'notifyInApp'
    | 'notifyEmail'
    | 'triggeredThresholds'
    | 'status'
    | 'createdAt'
    | 'updatedAt'
  > & { _id: { toString(): string } },
  spentMinor: number,
  todayYmd = new Date().toISOString().slice(0, 10),
) {
  const { startDate, endDate, periodType } = resolveBudgetBounds(budget)
  const remainingMinor = budget.amountMinor - spentMinor
  const rawPct = budget.amountMinor > 0 ? Math.round((spentMinor / budget.amountMinor) * 100) : 0
  const statusIndicator = computeBudgetStatusIndicator(spentMinor, budget.amountMinor)
  const daysRemaining = computeDaysRemaining(endDate, todayYmd)

  return {
    _id: budget._id.toString(),
    name: budget.name ?? `${getBudgetCategoryLabel(budget.category)} Budget`,
    category: budget.category,
    amountMinor: budget.amountMinor,
    amount: paiseToRupees(budget.amountMinor),
    currency: budget.currency ?? 'INR',
    month: budget.month,
    periodType,
    startDate,
    endDate,
    daysRemaining,
    alertThresholds: Array.isArray(budget.alertThresholds) && budget.alertThresholds.length > 0
      ? budget.alertThresholds
      : [75, 90, 100],
    notifyInApp: budget.notifyInApp !== false,
    notifyEmail: budget.notifyEmail !== false,
    triggeredThresholds: Array.isArray(budget.triggeredThresholds) ? budget.triggeredThresholds : [],
    status: budget.status,
    statusIndicator,
    spentMinor,
    spent: paiseToRupees(spentMinor),
    remainingMinor,
    remaining: paiseToRupees(remainingMinor),
    pct: Math.min(rawPct, 100),
    rawPct,
    overBudget: remainingMinor < 0,
    overAmount: remainingMinor < 0 ? paiseToRupees(-remainingMinor) : 0,
    createdAt: budget.createdAt instanceof Date ? budget.createdAt.toISOString() : String(budget.createdAt ?? ''),
    updatedAt: budget.updatedAt instanceof Date ? budget.updatedAt.toISOString() : String(budget.updatedAt ?? ''),
  }
}

export async function defaultBudgetEmailSender(payload: BudgetAlertEmailPayload): Promise<void> {
  const suppressed = await isEmailSuppressed(payload.to)
  if (suppressed.suppressed) {
    logger.info('[budget-alerts] Email skipped because recipient is suppressed', {
      reason: suppressed.reason ?? 'suppressed',
    })
    return
  }

  const tone =
    payload.thresholdCode >= 100
      ? 'danger'
      : payload.thresholdCode >= 90
        ? 'warning'
        : 'brand'

  const { html, text } = renderLifeFlowEmail({
    subject: payload.subject,
    preheader: `${payload.budgetName}: ${payload.pct}% used (${payload.spentFormatted} of ${payload.limitFormatted})`,
    badge: { text: payload.thresholdCode > 100 ? 'Budget Exceeded' : 'Budget Alert', tone },
    heading: payload.subject.replace(/^LifeFlow Budget Alert:\s*/i, ''),
    greeting: payload.userName ? `Hi ${payload.userName},` : 'Hi there,',
    intro:
      payload.thresholdCode > 100
        ? `Your ${payload.budgetName} has exceeded its limit for the current period.`
        : `Your ${payload.budgetName} has reached ${payload.pct}% of its limit for the current period.`,
    details: [
      { label: 'Budget', value: `${payload.budgetName} (${payload.categoryLabel})` },
      { label: 'Budget Limit', value: payload.limitFormatted },
      { label: 'Total Spent', value: payload.spentFormatted },
      {
        label: payload.thresholdCode > 100 ? 'Exceeded By' : 'Remaining Balance',
        value: payload.remainingFormatted,
      },
      { label: 'Consumed', value: `${payload.pct}%` },
      { label: 'Period Ends', value: payload.periodEndDate },
    ],
    cta: {
      label: 'Review Budget & Expenses',
      url: payload.budgetUrl,
      tone,
    },
    secondaryNote: `View matching expenses: ${payload.expensesUrl}`,
    footerReason: 'You received this alert because budget email notifications are enabled in LifeFlow.',
  })

  const smtp = new SmtpProvider()
  const res = await smtp.send({
    to: payload.to,
    subject: payload.subject,
    html,
    text,
  })
  if (!res.ok) {
    logger.warn('[budget-alerts] Failed to send budget alert email', {
      error: (res as { error?: string }).error ?? 'unknown',
    })
  }
}

function buildBudgetAlertContent(params: {
  budgetName: string
  categoryLabel: string
  periodType: BudgetPeriodType
  currency: string
  amountMinor: number
  spentMinor: number
  remainingMinor: number
  rawPct: number
  thresholdCode: number
}) {
  const {
    budgetName,
    categoryLabel,
    periodType,
    currency,
    amountMinor,
    remainingMinor,
    rawPct,
    thresholdCode,
  } = params
  const limitFormatted = formatCurrencyAmount(amountMinor, currency)
  const remainingFormatted = formatCurrencyAmount(Math.max(0, remainingMinor), currency)
  const overFormatted = formatCurrencyAmount(Math.max(0, -remainingMinor), currency)
  const periodWord = periodType === 'weekly' ? 'weekly' : periodType === 'custom' ? 'period' : 'monthly'

  if (thresholdCode > 100) {
    return {
      title: `Budget exceeded: ${budgetName}`,
      message: `Your ${categoryLabel} budget has been exceeded by ${overFormatted}.`,
      subject: `LifeFlow Budget Alert: Your ${categoryLabel} budget has been exceeded (${rawPct}%)`,
      priority: 'high' as const,
    }
  }
  if (thresholdCode === 100) {
    return {
      title: `Budget limit reached: ${budgetName}`,
      message: `You have reached your ${periodWord} ${categoryLabel} budget of ${limitFormatted}.`,
      subject: `LifeFlow Budget Alert: Your ${categoryLabel} budget has reached 100%`,
      priority: 'high' as const,
    }
  }
  if (thresholdCode === 90) {
    return {
      title: `Budget almost exhausted: ${budgetName}`,
      message: `Your ${categoryLabel} budget is almost exhausted. Only ${remainingFormatted} remains.`,
      subject: `LifeFlow Budget Alert: Your ${categoryLabel} budget has reached 90%`,
      priority: 'high' as const,
    }
  }
  return {
    title: `Budget warning (${thresholdCode}%): ${budgetName}`,
    message: `Your ${categoryLabel} budget has reached ${thresholdCode}%. You have ${remainingFormatted} remaining.`,
    subject: `LifeFlow Budget Alert: Your ${categoryLabel} budget has reached ${thresholdCode}%`,
    priority: 'normal' as const,
  }
}

export async function recalculateSingleBudgetAndAlert(params: {
  budget: IBudget | (Record<string, unknown> & { _id: { toString(): string }; month: string; category: BudgetCategory; amountMinor: number; currency?: string; name?: string; periodType?: BudgetPeriodType; startDate?: string; endDate?: string; alertThresholds?: number[]; notifyInApp?: boolean; notifyEmail?: boolean; status: string })
  userId: string
  sendAlerts?: boolean
  emailSender?: BudgetEmailSender
}): Promise<{ spentMinor: number; triggeredNow: number[] }> {
  const { budget, userId, sendAlerts = true, emailSender = defaultBudgetEmailSender } = params
  const { startDate, endDate, periodType } = resolveBudgetBounds(budget)
  const spentMinor = await calculateBudgetSpentMinor(userId, budget.category, startDate, endDate)

  const budgetIdStr = budget._id.toString()
  await Budget.updateOne({ _id: budgetIdStr, userId }, { $set: { spentMinor } })

  if (!sendAlerts || budget.status !== 'active' || budget.amountMinor <= 0) {
    return { spentMinor, triggeredNow: [] }
  }

  const rawPct = Math.round((spentMinor / budget.amountMinor) * 100)
  const configured = Array.isArray(budget.alertThresholds) && budget.alertThresholds.length > 0
    ? budget.alertThresholds
    : [75, 90, 100]

  const candidateCodes: number[] = []
  for (const t of configured) {
    if (rawPct >= t) candidateCodes.push(t)
  }
  // 101 represents strictly exceeded (> 100%)
  if (spentMinor > budget.amountMinor) {
    candidateCodes.push(101)
  }

  if (candidateCodes.length === 0) {
    return { spentMinor, triggeredNow: [] }
  }

  // Sort ascending so crossing multiple thresholds fires cleanly in order,
  // and send notification/email only for newly crossed thresholds.
  const uniqueCandidates = Array.from(new Set(candidateCodes)).sort((a, b) => a - b)
  const triggeredNow: number[] = []
  const currency = budget.currency ?? 'INR'
  const categoryLabel = getBudgetCategoryLabel(budget.category)
  const budgetName = budget.name ?? `${categoryLabel} Budget`
  const remainingMinor = budget.amountMinor - spentMinor
  const baseUrl = getAppBaseUrl()
  const budgetUrl = `${baseUrl}/app/budgets?budgetId=${budget._id.toString()}`
  const expensesUrl =
    budget.category === 'all'
      ? `${baseUrl}/app/expenses?from=${startDate}&to=${endDate}`
      : `${baseUrl}/app/expenses?category=${budget.category}&from=${startDate}&to=${endDate}`

  let userInfo: { name?: string; email?: string; notificationPreferences?: { email?: boolean; budgetAlerts?: boolean } } | null = null

  for (const code of uniqueCandidates) {
    // Atomic claim: only one concurrent request can add `code` to `triggeredThresholds`
    const claimed = await Budget.findOneAndUpdate(
      { _id: budgetIdStr, userId, triggeredThresholds: { $ne: code } },
      { $addToSet: { triggeredThresholds: code } },
      { returnDocument: 'after' },
    ).lean()

    if (!claimed) continue
    triggeredNow.push(code)

    const content = buildBudgetAlertContent({
      budgetName,
      categoryLabel,
      periodType,
      currency,
      amountMinor: budget.amountMinor,
      spentMinor,
      remainingMinor,
      rawPct,
      thresholdCode: code,
    })

    if (budget.notifyInApp !== false) {
      await createNotificationForUser({
        userId,
        title: content.title,
        message: content.message,
        type: 'expense',
        priority: content.priority,
        category: 'budgets',
        idempotencyKey: `budget-alert:${budget._id.toString()}:${budget.month}:${code}`,
        relatedEntityId: budget._id.toString(),
        target: {
          module: 'budgets',
          entityId: budgetIdStr,
        },
        deepLink: `/app/budgets?budgetId=${budget._id.toString()}`,
        metadata: {
          budgetId: budget._id.toString(),
          category: budget.category,
          threshold: code,
          pct: rawPct,
          spentMinor,
          amountMinor: budget.amountMinor,
        },
      })
    }

    if (budget.notifyEmail !== false) {
      if (!userInfo) {
        userInfo = await User.findById(userId)
          .select('name email notificationPreferences')
          .lean<{ name?: string; email?: string; notificationPreferences?: { email?: boolean; budgetAlerts?: boolean } } | null>()
      }
      const emailAllowed =
        userInfo?.email &&
        userInfo.notificationPreferences?.email !== false &&
        userInfo.notificationPreferences?.budgetAlerts !== false

      if (emailAllowed && userInfo?.email) {
        await emailSender({
          to: userInfo.email,
          userName: userInfo.name,
          subject: content.subject,
          budgetName,
          categoryLabel,
          limitFormatted: formatCurrencyAmount(budget.amountMinor, currency),
          spentFormatted: formatCurrencyAmount(spentMinor, currency),
          remainingFormatted:
            code > 100
              ? `${formatCurrencyAmount(Math.max(0, -remainingMinor), currency)} over`
              : formatCurrencyAmount(Math.max(0, remainingMinor), currency),
          pct: rawPct,
          periodEndDate: endDate,
          budgetUrl,
          expensesUrl,
          thresholdCode: code,
        }).catch((err) => {
          logger.warn('[budget-alerts] Email dispatch error', {
            error: err instanceof Error ? err.message : String(err),
          })
        })
      }
    }
  }

  return { spentMinor, triggeredNow }
}

export async function recalculateBudgetsForExpenseChange(params: {
  userId: string
  category?: string
  date?: string
  sendAlerts?: boolean
  emailSender?: BudgetEmailSender
}): Promise<void> {
  const { userId, category, date, sendAlerts = true, emailSender } = params
  const filter: Record<string, unknown> = { userId, status: 'active' }
  if (category) {
    filter.category = { $in: [category, 'all'] }
  }
  const budgets = await Budget.find(filter).lean()
  if (budgets.length === 0) return

  for (const b of budgets) {
    const { startDate, endDate } = resolveBudgetBounds(b)
    if (date && (date < startDate || date > endDate)) {
      continue
    }
    await recalculateSingleBudgetAndAlert({
      budget: b as unknown as IBudget,
      userId,
      sendAlerts,
      emailSender,
    })
  }
}

export async function resolveUserTodayYmd(userId: string): Promise<string> {
  const user = await User.findById(userId).select('timezone').lean<{ timezone?: string } | null>()
  const tz = user?.timezone && isValidIanaTimezone(user.timezone) ? user.timezone : 'Asia/Kolkata'
  return formatYmdInTimezone(new Date(), tz)
}
