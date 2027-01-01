import 'server-only'
import mongoose, { isValidObjectId } from 'mongoose'
import Expense from '@/models/Expense'
import MoneyPayment from '@/models/MoneyPayment'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyRecordEmailLog from '@/models/MoneyRecordEmailLog'
import NotificationLog from '@/models/NotificationLog'
import Person from '@/models/Person'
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

async function resolveVerifiedOrConfirmedRecipient(params: {
  userId: string
  recipientEmail?: string
}): Promise<
  | { ok: true; user: { publicId: string; name: string; timezone?: string; currency?: string }; recipientEmail: string }
  | { ok: false; result: MoneyEmailReportResult }
> {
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
    return { ok: false, result: { ok: false, status: 404, sent: false, error: 'Authenticated user account not found.' } }
  }

  const customEmail = params.recipientEmail?.trim()
  if (customEmail) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customEmail)) {
      return { ok: false, result: { ok: false, status: 400, sent: false, error: 'Please enter a valid recipient email address.' } }
    }
    return { ok: true, user, recipientEmail: customEmail }
  }

  const accountEmail = user.email?.trim()
  if (!accountEmail) {
    return { ok: false, result: { ok: false, status: 400, sent: false, error: 'No email address is linked to your LifeFlow account.' } }
  }
  if (!user.emailVerified) {
    return {
      ok: false,
      result: {
        ok: false,
        status: 403,
        sent: false,
        error: 'Your LifeFlow account email must be verified before sending emails.',
      },
    }
  }
  return { ok: true, user, recipientEmail: accountEmail }
}

export function maskEmailAddress(email: string): string {
  const clean = email.trim()
  const atIdx = clean.indexOf('@')
  if (atIdx <= 0) return '***'
  const local = clean.slice(0, atIdx)
  const domain = clean.slice(atIdx + 1)
  const maskedLocal =
    local.length <= 2
      ? `${local[0] ?? '*'}***`
      : `${local.slice(0, 2)}${'*'.repeat(Math.min(5, Math.max(2, local.length - 2)))}${local.slice(-1)}`
  return `${maskedLocal}@${domain}`
}

interface ResolvedMoneyRecipient {
  ok: true
  sender: {
    _id: mongoose.Types.ObjectId
    name: string
    publicId: string
    timezone?: string
    currency?: string
  }
  recipient: {
    userId: mongoose.Types.ObjectId
    name: string
    lifeFlowId: string
    email: string
    maskedEmail: string
  }
  record: {
    _id: mongoose.Types.ObjectId
    person: {
      name: string
      linkedLifeFlowId?: string
      linkedUserId?: mongoose.Types.ObjectId
    }
    personId?: mongoose.Types.ObjectId
    direction: 'given' | 'borrowed'
    originalAmountMinor: number
    additionalAmounts?: Array<{ amountMinor: number; reason?: string; date?: string }>
    currency: string
    reason: string
    category?: string
    givenDate: string
    dueDate?: string
    note?: string
    status: string
  }
}

export async function resolveMoneyRecordRecipient(params: {
  userId: string
  recordId: string
}): Promise<
  | ResolvedMoneyRecipient
  | { ok: false; result: MoneyEmailReportResult }
> {
  if (!isValidObjectId(params.recordId)) {
    return {
      ok: false,
      result: { ok: false, status: 400, sent: false, error: 'Invalid money record ID.' },
    }
  }

  const uid = new mongoose.Types.ObjectId(params.userId)
  const [sender, record] = await Promise.all([
    User.findById(uid)
      .select('_id name publicId timezone currency accountStatus')
      .lean<{
        _id: mongoose.Types.ObjectId
        name: string
        publicId: string
        timezone?: string
        currency?: string
        accountStatus?: string
      } | null>(),
    MoneyRecord.findOne({
      _id: new mongoose.Types.ObjectId(params.recordId),
      userId: uid,
    }).lean<ResolvedMoneyRecipient['record'] | null>(),
  ])

  if (!sender || (sender.accountStatus ?? 'active') !== 'active') {
    return {
      ok: false,
      result: {
        ok: false,
        status: 404,
        sent: false,
        error: 'Authenticated user account not found.',
      },
    }
  }

  if (!record) {
    return {
      ok: false,
      result: { ok: false, status: 404, sent: false, error: 'Money record not found.' },
    }
  }

  // Resolve linked LifeFlow ID / linkedUserId from embedded person or Person directory
  let linkedUserId = record.person?.linkedUserId
  let linkedLifeFlowId = record.person?.linkedLifeFlowId?.trim().toUpperCase() || ''

  if ((!linkedUserId || !linkedLifeFlowId) && record.personId) {
    const dirPerson = await Person.findOne({ _id: record.personId, userId: uid })
      .select('linkedUserId linkedLifeFlowId')
      .lean<{ linkedUserId?: mongoose.Types.ObjectId; linkedLifeFlowId?: string } | null>()
    if (dirPerson) {
      if (!linkedUserId && dirPerson.linkedUserId) linkedUserId = dirPerson.linkedUserId
      if (!linkedLifeFlowId && dirPerson.linkedLifeFlowId) {
        linkedLifeFlowId = dirPerson.linkedLifeFlowId.trim().toUpperCase()
      }
    }
  }

  if (!linkedUserId && !linkedLifeFlowId) {
    return {
      ok: false,
      result: {
        ok: false,
        status: 400,
        sent: false,
        error:
          'This transaction does not have a linked LifeFlow ID. Please link a valid LifeFlow ID to this contact first.',
      },
    }
  }

  const recipientUser = await User.findOne(
    linkedUserId
      ? { _id: linkedUserId }
      : { publicId: linkedLifeFlowId },
  )
    .select('_id name publicId email accountStatus emailVerified')
    .lean<{
      _id: mongoose.Types.ObjectId
      name?: string
      publicId?: string
      email?: string
      accountStatus?: string
      emailVerified?: boolean
    } | null>()

  if (!recipientUser) {
    return {
      ok: false,
      result: {
        ok: false,
        status: 404,
        sent: false,
        error: `No registered LifeFlow account found for LifeFlow ID ${linkedLifeFlowId || 'linked contact'}.`,
      },
    }
  }

  if ((recipientUser.accountStatus ?? 'active') !== 'active') {
    return {
      ok: false,
      result: {
        ok: false,
        status: 400,
        sent: false,
        error: 'The linked LifeFlow account is not active and cannot receive emails.',
      },
    }
  }

  if (String(recipientUser._id) === String(sender._id)) {
    return {
      ok: false,
      result: {
        ok: false,
        status: 400,
        sent: false,
        error: 'Cannot send a transaction email to your own LifeFlow account.',
      },
    }
  }

  const recipientEmail = recipientUser.email?.trim().toLowerCase() ?? ''
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipientEmail)) {
    return {
      ok: false,
      result: {
        ok: false,
        status: 400,
        sent: false,
        error: 'The linked LifeFlow account does not have a valid registered email address.',
      },
    }
  }

  const resolvedLifeFlowId = recipientUser.publicId || linkedLifeFlowId
  const resolvedName =
    recipientUser.name?.trim() || record.person?.name?.trim() || resolvedLifeFlowId

  return {
    ok: true,
    sender,
    recipient: {
      userId: recipientUser._id,
      name: resolvedName,
      lifeFlowId: resolvedLifeFlowId,
      email: recipientEmail,
      maskedEmail: maskEmailAddress(recipientEmail),
    },
    record,
  }
}

function sanitizeTransactionTitle(reason?: string | null): string {
  const trimmed = (reason ?? '').trim()
  if (!trimmed || /^[\p{P}\p{S}\s]+$/u.test(trimmed)) {
    return 'Payment Details'
  }
  return trimmed
}

function resolvePaymentStatusInfo(
  rawStatus: string | undefined,
  bal: { totalMinor: number; paidMinor: number; remainingMinor: number },
): {
  label: 'Paid' | 'Partially Paid' | 'Overdue' | 'Pending'
  bg: string
  border: string
  text: string
  dot: string
} {
  if (rawStatus === 'paid' || (bal.totalMinor > 0 && bal.remainingMinor <= 0)) {
    return {
      label: 'Paid',
      bg: '#ecfdf5',
      border: '#a7f3d0',
      text: '#047857',
      dot: '#10b981',
    }
  }
  if (rawStatus === 'overdue') {
    return {
      label: 'Overdue',
      bg: '#fef2f2',
      border: '#fecaca',
      text: '#b91c1c',
      dot: '#ef4444',
    }
  }
  if (rawStatus === 'partially_paid' || (bal.paidMinor > 0 && bal.remainingMinor > 0)) {
    return {
      label: 'Partially Paid',
      bg: '#eff6ff',
      border: '#bfdbfe',
      text: '#1d4ed8',
      dot: '#2563eb',
    }
  }
  return {
    label: 'Pending',
    bg: '#fffbeb',
    border: '#fde68a',
    text: '#b45309',
    dot: '#f59e0b',
  }
}

export async function getMoneyRecordEmailPreviewAndHistory(params: {
  userId: string
  recordId: string
}) {
  const resolved = await resolveMoneyRecordRecipient(params)
  const uid = new mongoose.Types.ObjectId(params.userId)

  const historyDocs = isValidObjectId(params.recordId)
    ? await MoneyRecordEmailLog.find({
        userId: uid,
        moneyRecordId: new mongoose.Types.ObjectId(params.recordId),
      })
        .sort({ sentAt: -1 })
        .limit(15)
        .lean()
    : []

  const history = historyDocs.map((h) => ({
    id: String(h._id),
    recipientName: h.recipientName,
    recipientLifeFlowId: h.recipientLifeFlowId,
    recipientEmailMasked: h.recipientEmailMasked,
    subject: h.subject,
    status: h.status,
    errorMessage: h.errorMessage ?? null,
    sentAt: h.sentAt ? new Date(h.sentAt).toISOString() : null,
  }))

  if (!resolved.ok) {
    return {
      ok: false as const,
      status: resolved.result.status,
      error: resolved.result.error ?? 'Recipient verification failed.',
      history,
    }
  }

  const { sender, recipient, record } = resolved
  const payments = await MoneyPayment.find({ moneyRecordId: record._id, userId: uid })
    .sort({ paymentDate: -1, createdAt: -1 })
    .select('amountMinor paymentDate')
    .lean<Array<{ amountMinor: number; paymentDate?: string }>>()

  const bal = calcBalance(
    record.originalAmountMinor,
    record.additionalAmounts ?? [],
    payments.map((p) => p.amountMinor),
  )

  const latestPaymentDate = payments[0]?.paymentDate || null
  const currency = record.currency || 'INR'
  const originalStr = formatPaise(record.originalAmountMinor, currency)
  const additionalMinor = Math.max(0, bal.totalMinor - record.originalAmountMinor)
  const additionalStr = formatPaise(additionalMinor, currency)
  const totalStr = formatPaise(bal.totalMinor, currency)
  const paidStr = formatPaise(bal.paidMinor, currency)
  const remainingStr = formatPaise(bal.remainingMinor, currency)
  const txRef = `TXN-${String(record._id).slice(-8).toUpperCase()}`

  const safeTitle = sanitizeTransactionTitle(record.reason)
  const defaultSubject = `Payment Details (${txRef}): ${safeTitle} (${totalStr})`
  const defaultMessage = [
    `Hi ${recipient.name},`,
    '',
    `${sender.name} has shared a payment update with you. Here's the complete breakdown for your reference.`,
  ].join('\n')

  return {
    ok: true as const,
    status: 200,
    recipient: {
      name: recipient.name,
      lifeFlowId: recipient.lifeFlowId,
      maskedEmail: recipient.maskedEmail,
    },
    preview: {
      subject: defaultSubject,
      message: defaultMessage,
      details: {
        transactionRef: txRef,
        senderName: sender.name,
        recipientName: recipient.name,
        originalAmount: originalStr,
        additionalAmount: additionalStr,
        totalAmount: totalStr,
        paidAmount: paidStr,
        remainingBalance: remainingStr,
        givenDate: record.givenDate,
        dueDate: record.dueDate ?? null,
        paymentDate: latestPaymentDate,
        direction: record.direction === 'given' ? 'Money Lent' : 'Money Borrowed',
      },
    },
    history,
  }
}

export async function sendSingleMoneyRecordEmail(params: {
  userId: string
  recordId: string
  subject?: string
  message?: string
  includeNotes?: boolean
  idempotencyKey?: string
}): Promise<MoneyEmailReportResult & { recipientMaskedEmail?: string; recipientName?: string }> {
  const resolved = await resolveMoneyRecordRecipient({
    userId: params.userId,
    recordId: params.recordId,
  })
  if (!resolved.ok) return resolved.result

  const { sender, recipient, record } = resolved
  const uid = sender._id
  const today = todayInTimezone(sender.timezone || 'Asia/Kolkata')
  const idemKey = params.idempotencyKey
    ? `${params.userId}:MONEY_RECORD_EMAIL:${params.recordId}:${params.idempotencyKey}`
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
        recipientMaskedEmail: recipient.maskedEmail,
        recipientName: recipient.name,
      }
    }
  }

  const payments = await MoneyPayment.find({ moneyRecordId: record._id, userId: uid })
    .sort({ paymentDate: -1, createdAt: -1 })
    .select('amountMinor paymentDate note')
    .lean<Array<{ amountMinor: number; paymentDate?: string; note?: string }>>()

  const bal = calcBalance(
    record.originalAmountMinor,
    record.additionalAmounts ?? [],
    payments.map((p) => p.amountMinor),
  )

  const latestPaymentDate = payments[0]?.paymentDate || null
  const currency = record.currency || 'INR'
  const originalStr = formatPaise(record.originalAmountMinor, currency)
  const additionalMinor = Math.max(0, bal.totalMinor - record.originalAmountMinor)
  const additionalStr = formatPaise(additionalMinor, currency)
  const totalStr = formatPaise(bal.totalMinor, currency)
  const paidStr = formatPaise(bal.paidMinor, currency)
  const remainingStr = formatPaise(bal.remainingMinor, currency)
  const txRef = `TXN-${String(record._id).slice(-8).toUpperCase()}`
  const safeTitle = sanitizeTransactionTitle(record.reason)
  const categoryLabel =
    record.category?.trim() || (record.direction === 'given' ? 'Money Lent' : 'Money Borrowed')
  const includeNotes = params.includeNotes === true && Boolean(record.note?.trim())
  const statusInfo = resolvePaymentStatusInfo(record.status, bal)
  const isPartiallyPaid = statusInfo.label === 'Partially Paid'
  const paidPct =
    bal.totalMinor > 0
      ? Math.min(100, Math.max(0, Math.round((bal.paidMinor / bal.totalMinor) * 100)))
      : 0

  const subject =
    params.subject?.trim().slice(0, 200) ||
    `Payment Details (${txRef}): ${safeTitle} (${totalStr})`

  const detailLines = [
    `Recipient: ${recipient.name} (${recipient.lifeFlowId})`,
    `Sender: ${sender.name}`,
    `Transaction Reference: ${txRef}`,
    `Transaction Title: ${safeTitle}`,
    `Transaction Type: ${categoryLabel}`,
    `Original Amount: ${originalStr}`,
    `Additional Amounts: ${additionalStr}`,
    `Total Amount: ${totalStr}`,
    `Amount Paid: ${paidStr}`,
    `Remaining Balance: ${remainingStr}`,
    `Transaction Date: ${record.givenDate}`,
    ...(latestPaymentDate ? [`Latest Payment Date: ${latestPaymentDate}`] : []),
    ...(record.dueDate ? [`Due Date: ${record.dueDate}`] : []),
    ...(includeNotes ? [`Notes: ${record.note!.trim()}`] : []),
  ]

  const paymentHistoryText =
    payments.length > 0
      ? [
          '',
          'Payment History:',
          ...payments.map((p) => {
            const pAmt = formatPaise(p.amountMinor, currency)
            const pDate = p.paymentDate || 'Date not specified'
            const pNote = p.note?.trim() ? ` — ${p.note.trim()}` : ''
            return `- ${pDate}: ${pAmt}${pNote}`
          }),
        ]
      : []

  const customMsg = params.message?.trim()
  const greetingTextLines = customMsg
    ? [customMsg]
    : [
        `Hi ${recipient.name},`,
        '',
        `${sender.name} has shared a payment update with you. Here's the complete breakdown for your reference.`,
      ]

  const textBody = [
    'LifeFlow — Payment Details',
    'A clear summary of the amount shared with you.',
    '',
    `Total Amount: ${totalStr}`,
    `Status: ${statusInfo.label}`,
    '',
    ...greetingTextLines,
    '',
    'Payment Breakdown:',
    ...detailLines,
    '',
    `Payment Progress: ${paidPct}% paid (${paidStr} of ${totalStr}, ${remainingStr} remaining)`,
    ...paymentHistoryText,
    '',
    '---',
    'This payment update was shared with you through LifeFlow.',
    'Support: lifeflow4u.support@gmail.com',
    'Note: This email is informational and replies may not be monitored.',
  ].join('\n')

  const breakdownItems: Array<{ label: string; value: string; highlight?: boolean }> = [
    { label: 'Transaction Reference', value: txRef },
    { label: 'Transaction Title', value: safeTitle },
    { label: 'Transaction Type', value: categoryLabel },
    { label: 'Original Amount', value: originalStr },
    { label: 'Additional Amounts', value: additionalStr },
    { label: 'Total Amount', value: totalStr },
    { label: 'Amount Paid', value: paidStr },
    { label: 'Remaining Balance', value: remainingStr, highlight: isPartiallyPaid },
    { label: 'Transaction Date', value: record.givenDate },
    ...(latestPaymentDate ? [{ label: 'Latest Payment Date', value: latestPaymentDate }] : []),
    ...(record.dueDate ? [{ label: 'Due Date', value: record.dueDate }] : []),
    ...(includeNotes ? [{ label: 'Notes', value: record.note!.trim() }] : []),
  ]

  const htmlRows = breakdownItems
    .map(({ label, value, highlight }) => {
      const rowBg = highlight ? 'background-color:#eff6ff;' : ''
      const labelColor = highlight ? '#1d4ed8' : '#64748b'
      const valueColor = highlight ? '#1e40af' : '#0f172a'
      const valueWeight = highlight ? '700' : '600'
      return `<tr>
        <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;color:${labelColor};font-size:13px;font-weight:500;width:44%;${rowBg}">${escapeHtml(label)}</td>
        <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;color:${valueColor};font-size:13px;font-weight:${valueWeight};text-align:right;${rowBg}">${escapeHtml(value)}</td>
      </tr>`
    })
    .join('')

  const greetingHtml = customMsg
    ? `<p style="margin:0;font-size:14.5px;color:#334155;line-height:1.65;white-space:pre-line;">${escapeHtml(customMsg)}</p>`
    : `<p style="margin:0 0 8px 0;font-size:15px;font-weight:600;color:#0f172a;line-height:1.5;">Hi ${escapeHtml(recipient.name)},</p>
       <p style="margin:0;font-size:14.5px;color:#475569;line-height:1.65;">${escapeHtml(sender.name)} has shared a payment update with you. Here's the complete breakdown for your reference.</p>`

  const paymentHistoryHtml =
    payments.length > 0
      ? `<div style="margin-top:22px;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:10px;">Payment History</div>
          <table role="presentation" style="width:100%;border-collapse:collapse;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
            <tbody>
              ${payments
                .map((p) => {
                  const pAmt = formatPaise(p.amountMinor, currency)
                  const pDate = p.paymentDate || 'Date not specified'
                  const pNote = p.note?.trim()
                  return `<tr>
                    <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;vertical-align:top;">
                      <div style="font-size:13px;font-weight:600;color:#0f172a;">${escapeHtml(pDate)}</div>
                      ${pNote ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${escapeHtml(pNote)}</div>` : ''}
                    </td>
                    <td style="padding:10px 14px;border-bottom:1px solid #f1f5f9;text-align:right;vertical-align:top;font-size:13.5px;font-weight:600;color:#047857;white-space:nowrap;">${escapeHtml(pAmt)}</td>
                  </tr>`
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : ''

  const htmlBody = `
    <div style="background-color:#f8fafc;padding:28px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
      <div style="max-width:580px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;box-shadow:0 8px 28px rgba(15,23,42,0.06);">
        <div style="height:4px;background:linear-gradient(90deg,#2563eb 0%,#7c3aed 100%);font-size:0;line-height:0;">&nbsp;</div>
        <div style="padding:26px 28px 20px 28px;background-color:#ffffff;border-bottom:1px solid #f1f5f9;">
          <table role="presentation" style="width:100%;border-collapse:collapse;">
            <tr>
              <td style="vertical-align:middle;">
                <span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:8px;background:linear-gradient(135deg,#2563eb 0%,#7c3aed 100%);color:#ffffff;font-size:12px;font-weight:800;letter-spacing:-0.02em;vertical-align:middle;">LF</span>
                <span style="display:inline-block;margin-left:8px;font-size:16px;font-weight:700;color:#0f172a;letter-spacing:-0.01em;vertical-align:middle;">LifeFlow</span>
              </td>
              <td style="text-align:right;vertical-align:middle;">
                <span style="font-size:11px;font-weight:600;color:#6366f1;background-color:#eef2ff;padding:4px 10px;border-radius:999px;">${escapeHtml(txRef)}</span>
              </td>
            </tr>
          </table>
          <h1 style="margin:18px 0 4px 0;font-size:22px;font-weight:700;color:#0f172a;letter-spacing:-0.02em;line-height:1.25;">Payment Details</h1>
          <p style="margin:0;font-size:14px;color:#64748b;line-height:1.5;">A clear summary of the amount shared with you.</p>
        </div>

        <div style="padding:24px 28px 28px 28px;">
          <div style="background:linear-gradient(135deg,#f8fafc 0%,#f5f3ff 100%);border:1px solid #e2e8f0;border-radius:16px;padding:20px 22px;margin-bottom:22px;">
            <table role="presentation" style="width:100%;border-collapse:collapse;">
              <tr>
                <td style="vertical-align:middle;">
                  <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#64748b;margin-bottom:4px;">Total Amount</div>
                  <div style="font-size:32px;font-weight:800;color:#0f172a;letter-spacing:-0.03em;line-height:1.1;">${escapeHtml(totalStr)}</div>
                </td>
                <td style="text-align:right;vertical-align:middle;">
                  <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:${statusInfo.bg};border:1px solid ${statusInfo.border};color:${statusInfo.text};font-size:12px;font-weight:700;white-space:nowrap;">
                    <span style="display:inline-block;width:7px;height:7px;border-radius:999px;background-color:${statusInfo.dot};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(statusInfo.label)}
                  </span>
                </td>
              </tr>
            </table>
          </div>

          <div style="margin-bottom:22px;">
            ${greetingHtml}
          </div>

          <div style="margin-bottom:22px;">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:10px;">Payment Breakdown</div>
            <table role="presentation" style="width:100%;border-collapse:collapse;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
              <tbody>${htmlRows}</tbody>
            </table>
          </div>

          <div style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:14px;padding:16px 18px;">
            <table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:8px;">
              <tr>
                <td style="font-size:12.5px;font-weight:600;color:#334155;">Payment Progress</td>
                <td style="text-align:right;font-size:12.5px;font-weight:700;color:#2563eb;">${paidPct}%</td>
              </tr>
            </table>
            <div style="width:100%;height:8px;background-color:#e2e8f0;border-radius:999px;overflow:hidden;">
              <div style="width:${paidPct}%;height:8px;background:linear-gradient(90deg,#2563eb 0%,#7c3aed 100%);border-radius:999px;"></div>
            </div>
            <table role="presentation" style="width:100%;border-collapse:collapse;margin-top:8px;">
              <tr>
                <td style="font-size:12px;color:#64748b;">Paid: <strong style="color:#0f172a;">${escapeHtml(paidStr)}</strong></td>
                <td style="text-align:right;font-size:12px;color:#64748b;">Remaining: <strong style="color:#0f172a;">${escapeHtml(remainingStr)}</strong></td>
              </tr>
            </table>
          </div>

          ${paymentHistoryHtml}
        </div>

        <div style="padding:18px 28px 22px 28px;background-color:#f8fafc;border-top:1px solid #f1f5f9;text-align:center;">
          <p style="margin:0 0 6px 0;font-size:12.5px;font-weight:500;color:#475569;">This payment update was shared with you through <strong>LifeFlow</strong>.</p>
          <p style="margin:0 0 6px 0;font-size:12px;color:#64748b;">Need help? Contact <a href="mailto:lifeflow4u.support@gmail.com" style="color:#2563eb;text-decoration:none;font-weight:600;">lifeflow4u.support@gmail.com</a></p>
          <p style="margin:0;font-size:11px;color:#94a3b8;">This email is informational and replies may not be monitored.</p>
        </div>
      </div>
    </div>
  `

  const notifier = await getNotificationService()
  const result = await notifier.send({
    to: recipient.email,
    subject,
    text: textBody,
    html: htmlBody,
  })

  const logKey = idemKey ?? `${params.userId}:MONEY_RECORD_EMAIL:${params.recordId}:${Date.now()}`
  const isPermanent =
    !result.ok &&
    (result.errorCategory === 'auth' || result.errorCategory === 'permanent' || result.errorCategory === 'validation')

  await Promise.all([
    NotificationLog.findOneAndUpdate(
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
    ).catch(() => undefined),
    MoneyRecordEmailLog.create({
      userId: uid,
      moneyRecordId: record._id,
      recipientUserId: recipient.userId,
      recipientLifeFlowId: recipient.lifeFlowId,
      recipientName: recipient.name,
      recipientEmailMasked: recipient.maskedEmail,
      subject,
      status: result.ok ? 'sent' : 'failed',
      messageId: result.ok ? (result.messageId ?? null) : null,
      errorMessage: result.ok ? null : (result.error ?? 'SMTP delivery failed').slice(0, 500),
      sentAt: new Date(),
    }).catch(() => undefined),
  ])

  if (!result.ok) {
    logger.warn('[money-record-email] Delivery failed', {
      userId: params.userId,
      recordId: params.recordId,
      recipientLifeFlowId: recipient.lifeFlowId,
      errorCategory: result.errorCategory,
    })
    return {
      ok: false,
      status: result.errorCategory === 'validation' ? 422 : 502,
      sent: false,
      error: result.error || 'Email delivery failed. Please check SMTP configuration.',
      errorCategory: result.errorCategory ?? 'transient',
      recipientMaskedEmail: recipient.maskedEmail,
      recipientName: recipient.name,
    }
  }

  logger.info('[money-record-email] Email sent', {
    userId: params.userId,
    recordId: params.recordId,
    recipientLifeFlowId: recipient.lifeFlowId,
  })
  return {
    ok: true,
    status: 200,
    sent: true,
    messageId: result.messageId ?? null,
    recipientMaskedEmail: recipient.maskedEmail,
    recipientName: recipient.name,
  }
}

export async function sendSingleExpenseTransactionEmail(params: {
  userId: string
  expenseId: string
  recipientEmail?: string
  subject?: string
  message?: string
  includeNotes?: boolean
  idempotencyKey?: string
}): Promise<MoneyEmailReportResult> {
  if (!isValidObjectId(params.expenseId)) {
    return { ok: false, status: 400, sent: false, error: 'Invalid transaction ID.' }
  }

  const resolved = await resolveVerifiedOrConfirmedRecipient({
    userId: params.userId,
    recipientEmail: params.recipientEmail,
  })
  if (!resolved.ok) return resolved.result

  const uid = new mongoose.Types.ObjectId(params.userId)
  const tx = await Expense.findOne({
    _id: new mongoose.Types.ObjectId(params.expenseId),
    userId: uid,
  }).lean<{
    _id: mongoose.Types.ObjectId
    entryType: 'expense' | 'income'
    amount: number
    category: string
    date: string
    description?: string
    merchantName?: string
    paymentMethod?: string
    notes?: string
  } | null>()

  if (!tx) {
    return { ok: false, status: 404, sent: false, error: 'Transaction not found.' }
  }

  const today = todayInTimezone(resolved.user.timezone || 'Asia/Kolkata')
  const currency = resolved.user.currency || 'INR'
  const idemKey = params.idempotencyKey
    ? `${params.userId}:EXPENSE_EMAIL:${params.expenseId}:${params.idempotencyKey}`
    : null

  if (idemKey) {
    const existing = await NotificationLog.findOne({ key: idemKey, status: 'sent_to_smtp' }).lean()
    if (existing) {
      return { ok: true, status: 200, sent: true, deduplicated: true, messageId: null }
    }
  }

  const title = tx.description?.trim() || tx.merchantName?.trim() || tx.category
  const amountStr = formatPaise(rupeesToPaise(tx.amount), currency)
  const includeNotes = params.includeNotes === true && Boolean(tx.notes?.trim())
  const subject =
    params.subject?.trim().slice(0, 200) ||
    `Transaction Details: ${title} (${amountStr})`

  const detailLines = [
    `Title: ${title}`,
    `Amount: ${amountStr} (${currency})`,
    `Date: ${tx.date}`,
    `Category: ${tx.category}`,
    ...(tx.paymentMethod ? [`Payment Method: ${tx.paymentMethod.replace(/_/g, ' ')}`] : []),
    ...(includeNotes ? [`Notes: ${tx.notes!.trim()}`] : []),
  ]

  const customMsg = params.message?.trim()
  const textBody = [
    ...(customMsg ? [customMsg, ''] : ['Here are the transaction details:', '']),
    ...detailLines,
  ].join('\n')

  const htmlRows = [
    ['Title', title],
    ['Amount', `${amountStr} (${currency})`],
    ['Date', tx.date],
    ['Category', tx.category],
    ...(tx.paymentMethod ? [['Payment Method', tx.paymentMethod.replace(/_/g, ' ')]] : []),
    ...(includeNotes ? [['Notes', tx.notes!.trim()]] : []),
  ]
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 0;color:#64748b;font-size:13px;width:130px;">${escapeHtml(k)}</td><td style="padding:6px 0;color:#111827;font-size:13px;font-weight:600;">${escapeHtml(v)}</td></tr>`,
    )
    .join('')

  const htmlBody = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;color:#111827;line-height:1.5;">
      <h2 style="margin:0 0 10px 0;font-size:17px;color:#0f172a;">${escapeHtml(subject)}</h2>
      ${customMsg ? `<p style="margin:0 0 14px 0;font-size:13.5px;color:#334155;white-space:pre-line;">${escapeHtml(customMsg)}</p>` : ''}
      <table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;">
        <tbody>${htmlRows}</tbody>
      </table>
    </div>
  `

  const notifier = await getNotificationService()
  const result = await notifier.send({
    to: resolved.recipientEmail,
    subject,
    text: textBody,
    html: htmlBody,
  })

  const logKey = idemKey ?? `${params.userId}:EXPENSE_EMAIL:${params.expenseId}:${Date.now()}`
  const isPermanent =
    !result.ok &&
    (result.errorCategory === 'auth' || result.errorCategory === 'permanent' || result.errorCategory === 'validation')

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
    logger.warn('[expense-email] Delivery failed', {
      userId: params.userId,
      expenseId: params.expenseId,
      errorCategory: result.errorCategory,
    })
    return {
      ok: false,
      status: result.errorCategory === 'validation' ? 422 : 502,
      sent: false,
      error: result.error || 'Email delivery failed. Please check SMTP configuration.',
      errorCategory: result.errorCategory ?? 'transient',
    }
  }

  logger.info('[expense-email] Email sent', { userId: params.userId, expenseId: params.expenseId })
  return { ok: true, status: 200, sent: true, messageId: result.messageId ?? null }
}

export function formatRupeesSafe(amount: number, currency = 'INR'): string {
  return formatPaise(rupeesToPaise(amount), currency)
}
