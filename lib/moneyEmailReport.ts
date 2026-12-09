import 'server-only'
import mongoose, { isValidObjectId } from 'mongoose'
import Expense from '@/models/Expense'
import MoneyPayment from '@/models/MoneyPayment'
import MoneyRecord from '@/models/MoneyRecord'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'
import { calcBalance, formatPaise, rupeesToPaise } from '@/lib/moneyCalculator'
import { getNotificationService } from '@/lib/notifications'
import { todayInTimezone } from '@/lib/subscriptionScheduler'
import logger from '@/lib/logger'

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface MoneyEmailReportResult {
  ok: boolean
  status: number
  sent: boolean
  deduplicated?: boolean
  messageId?: string | null
  error?: string
  errorCategory?: string
}

export async function sendAccountMoneyReportEmail(params: {
  userId: string
  recordId?: string
  startDate?: string
  endDate?: string
  idempotencyKey?: string
}): Promise<MoneyEmailReportResult> {
  if (params.recordId && !isValidObjectId(params.recordId)) {
    return { ok: false, status: 400, sent: false, error: 'Invalid money record ID.' }
  }

  const user = await User.findById(params.userId)
    .select('email emailVerified publicId name timezone currency accountStatus')
    .lean<{
      email?: string
      emailVerified?: boolean
      publicId: string
      name: string
      timezone?: string
      currency?: string
      accountStatus?: string
    } | null>()

  if (!user || (user.accountStatus ?? 'active') !== 'active') {
    return { ok: false, status: 404, sent: false, error: 'Authenticated user account not found.' }
  }

  const recipientEmail = user.email?.trim()
  if (!recipientEmail) {
    return {
      ok: false,
      status: 400,
      sent: false,
      error: 'No email address is linked to your LifeFlow account.',
    }
  }

  if (!user.emailVerified) {
    return {
      ok: false,
      status: 403,
      sent: false,
      error: 'Your LifeFlow account email must be verified before sending Money Tracker reports.',
    }
  }

  const uid = new mongoose.Types.ObjectId(params.userId)
  const today = todayInTimezone(user.timezone || 'Asia/Kolkata')
  const startDate =
    params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
      ? params.startDate
      : `${today.slice(0, 7)}-01`
  const endDate =
    params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
      ? params.endDate
      : today
  const currency = user.currency || 'INR'

  const scopeKey = params.recordId ? params.recordId : 'summary'
  const idemKey = params.idempotencyKey
    ? `${params.userId}:MONEY_ACCOUNT_REPORT:${scopeKey}:${params.idempotencyKey}`
    : null

  if (idemKey) {
    const existing = await NotificationLog.findOne({ key: idemKey, status: 'sent_to_smtp' }).lean()
    if (existing) {
      return {
        ok: true,
        status: 200,
        sent: true,
        deduplicated: true,
        messageId: null,
      }
    }
  }

  // If recordId is given, strictly verify ownership
  let targetRecord: {
    _id: mongoose.Types.ObjectId
    person: { name: string }
    direction: 'given' | 'borrowed'
    originalAmountMinor: number
    additionalAmounts: Array<{ amountMinor: number }>
    currency: string
    reason: string
    givenDate: string
    dueDate?: string
    status: string
  } | null = null

  if (params.recordId) {
    targetRecord = await MoneyRecord.findOne({
      _id: new mongoose.Types.ObjectId(params.recordId),
      userId: uid,
    }).lean()
    if (!targetRecord) {
      return { ok: false, status: 404, sent: false, error: 'Money record not found.' }
    }
  }

  const [txs, moneyRecords, moneyPayments] = await Promise.all([
    Expense.find({
      userId: uid,
      date: { $gte: startDate, $lte: endDate },
    })
      .sort({ date: -1, createdAt: -1 })
      .limit(50)
      .lean(),
    MoneyRecord.find({ userId: uid }).lean(),
    MoneyPayment.find({ userId: uid }).select('moneyRecordId amountMinor').lean(),
  ])

  let incomeMinor = 0
  let expenseMinor = 0
  for (const tx of txs) {
    const minor = rupeesToPaise(tx.amount)
    if (tx.entryType === 'income') incomeMinor += minor
    else expenseMinor += minor
  }
  const netCashFlowMinor = incomeMinor - expenseMinor

  const payByRecord = new Map<string, number[]>()
  for (const p of moneyPayments) {
    const rid = String(p.moneyRecordId)
    const arr = payByRecord.get(rid) ?? []
    arr.push(p.amountMinor)
    payByRecord.set(rid, arr)
  }

  let toCollectMinor = 0
  let toPayMinor = 0
  for (const r of moneyRecords) {
    const bal = calcBalance(r.originalAmountMinor, r.additionalAmounts ?? [], payByRecord.get(String(r._id)) ?? [])
    if (r.direction === 'given') toCollectMinor += bal.remainingMinor
    else toPayMinor += bal.remainingMinor
  }

  let recordSummaryBlock = ''
  if (targetRecord) {
    const bal = calcBalance(
      targetRecord.originalAmountMinor,
      targetRecord.additionalAmounts ?? [],
      payByRecord.get(String(targetRecord._id)) ?? [],
    )
    recordSummaryBlock = [
      `Focused Record (${targetRecord.direction === 'given' ? 'Money Lent' : 'Money Borrowed'}): ${targetRecord.person.name}`,
      `Reason: ${targetRecord.reason}`,
      `Total: ${formatPaise(bal.totalMinor, targetRecord.currency)} | Paid: ${formatPaise(bal.paidMinor, targetRecord.currency)} | Remaining: ${formatPaise(bal.remainingMinor, targetRecord.currency)}`,
      `Date: ${targetRecord.givenDate}${targetRecord.dueDate ? ` | Due: ${targetRecord.dueDate}` : ''}`,
    ].join('\n')
  }

  const recentTxLines = txs.slice(0, 10).map((t) => {
    const sign = t.entryType === 'income' ? '+' : '-'
    return `${t.date} | ${sign}${formatPaise(rupeesToPaise(t.amount), currency)} | ${t.category}${t.description ? ` (${t.description})` : ''}`
  })

  const subject = targetRecord
    ? `LifeFlow Money Tracker Report (${targetRecord.person.name} · ${startDate} to ${endDate})`
    : `LifeFlow Money Tracker Report (${startDate} to ${endDate})`

  const reportText = [
    `Hi ${user.name},`,
    '',
    `Here is your LifeFlow Money Tracker report for LifeFlow ID ${user.publicId}.`,
    `Date Range: ${startDate} to ${endDate}`,
    `Generated On: ${today}`,
    '',
    `Income Summary: ${formatPaise(incomeMinor, currency)}`,
    `Expense Summary: ${formatPaise(expenseMinor, currency)}`,
    `Net Balance (Income - Expense): ${netCashFlowMinor < 0 ? '-' : ''}${formatPaise(Math.abs(netCashFlowMinor), currency)}`,
    `Money To Collect: ${formatPaise(toCollectMinor, currency)}`,
    `Money To Pay: ${formatPaise(toPayMinor, currency)}`,
    ...(recordSummaryBlock ? ['', recordSummaryBlock] : []),
    '',
    'Recent Transactions:',
    ...(recentTxLines.length > 0 ? recentTxLines : ['No transactions in this date range.']),
  ].join('\n')

  const reportHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; color: #111827; line-height: 1.55;">
      <h2 style="margin: 0 0 8px 0; font-size: 18px; color: #0f172a;">LifeFlow Money Tracker Report</h2>
      <p style="margin: 0 0 16px 0; font-size: 13px; color: #475569;">
        Account: <strong>${escapeHtml(user.publicId)}</strong> &middot; Date Range: <strong>${escapeHtml(startDate)} to ${escapeHtml(endDate)}</strong> &middot; Generated: ${escapeHtml(today)}
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; margin-bottom: 16px;">
        <div style="font-size: 13px; margin: 4px 0;"><strong>Income Summary:</strong> ${escapeHtml(formatPaise(incomeMinor, currency))}</div>
        <div style="font-size: 13px; margin: 4px 0;"><strong>Expense Summary:</strong> ${escapeHtml(formatPaise(expenseMinor, currency))}</div>
        <div style="font-size: 13px; margin: 4px 0;"><strong>Net Balance:</strong> ${netCashFlowMinor < 0 ? '-' : ''}${escapeHtml(formatPaise(Math.abs(netCashFlowMinor), currency))}</div>
        <div style="font-size: 13px; margin: 4px 0;"><strong>To Collect:</strong> ${escapeHtml(formatPaise(toCollectMinor, currency))} &middot; <strong>To Pay:</strong> ${escapeHtml(formatPaise(toPayMinor, currency))}</div>
      </div>
      ${
        recordSummaryBlock
          ? `<div style="background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 12px; padding: 12px 16px; margin-bottom: 16px; font-size: 13px; white-space: pre-line;">${escapeHtml(recordSummaryBlock)}</div>`
          : ''
      }
      <div style="margin-bottom: 16px;">
        <div style="font-size: 13px; font-weight: 600; margin-bottom: 6px;">Relevant Transactions (${txs.length})</div>
        ${
          recentTxLines.length > 0
            ? `<ul style="margin: 0; padding-left: 18px; font-size: 12.5px; color: #334155;">${recentTxLines.map((line) => `<li style="margin: 3px 0;">${escapeHtml(line)}</li>`).join('')}</ul>`
            : `<p style="font-size: 12.5px; color: #64748b; margin: 0;">No transactions recorded in this date range.</p>`
        }
      </div>
      <p style="font-size: 11px; color: #94a3b8; margin: 0;">Sent automatically to your verified LifeFlow email (${escapeHtml(user.publicId)}).</p>
    </div>
  `

  const notifier = await getNotificationService()
  const result = await notifier.send({
    to: recipientEmail,
    subject,
    text: reportText,
    html: reportHtml,
  })

  const logKey = idemKey ?? `${params.userId}:MONEY_ACCOUNT_REPORT:${scopeKey}:${Date.now()}`
  const isPermanent =
    !result.ok &&
    (result.errorCategory === 'auth' ||
      result.errorCategory === 'permanent' ||
      result.errorCategory === 'validation')

  await NotificationLog.findOneAndUpdate(
    { key: logKey },
    {
      $set: {
        userId: uid,
        type: 'MONEY_PAYMENT_PENDING',
        forDate: today,
        status: result.ok ? 'sent_to_smtp' : isPermanent ? 'dead_letter' : 'failed',
        sentAt: result.ok ? new Date() : null,
        errorCategory: result.ok ? null : (result.errorCategory ?? 'transient'),
        errorMessage: result.ok ? null : (result.error ?? 'SMTP delivery failed').slice(0, 500),
        attempts: 1,
        lastAttemptAt: new Date(),
        nextRetryAt: result.ok || isPermanent ? null : new Date(Date.now() + 60_000),
      },
    },
    { upsert: true },
  ).catch(() => undefined)

  if (!result.ok) {
    logger.warn('[money-report-email] Delivery failed', {
      userId: params.userId,
      recordId: params.recordId ?? null,
      errorCategory: result.errorCategory,
      providerError: result.error,
    })
    return {
      ok: false,
      status: result.errorCategory === 'validation' ? 422 : 502,
      sent: false,
      error: result.error || 'Email delivery failed. Please check SMTP configuration.',
      errorCategory: result.errorCategory ?? 'transient',
    }
  }

  return {
    ok: true,
    status: 200,
    sent: true,
    messageId: result.messageId ?? null,
  }
}

export function formatRupeesSafe(amount: number, currency = 'INR'): string {
  return formatPaise(rupeesToPaise(amount), currency)
}
