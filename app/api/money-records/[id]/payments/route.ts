/**
 * POST /api/money-records/[id]/payments
 *
 * Record a new payment against a money record.
 *
 * Security:
 *   - userId always from session
 *   - Record ownership verified before any write
 *   - Overpayment protection: validates new payment ≤ remaining balance
 *   - Idempotency: duplicate key returns 200 (not 201) without creating a second payment
 *   - Status recalculated server-side after every successful payment
 *
 * Notification:
 *   - "Payment received" or "Payment made" created after save
 *   - "Fully paid" notification created when remaining reaches 0
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import Notification from '@/models/Notification'
import { moneyPaymentSchema } from '@/lib/validations'
import {
  calcBalance,
  deriveStatus,
  rupeesToPaise,
  formatPaise,
  validatePayment,
} from '@/lib/moneyCalculator'
import { resolveLivePersonMap, type LivePersonInfo } from '@/lib/peopleResolver'
import {
  dispatchMoneyEventNotification,
  getLatestMoneyNotificationStatuses,
  type EntityNotificationStatus,
} from '@/lib/moneyNotifications'
import type { IMoneyRecord, IMoneyAdditionalAmount } from '@/models/MoneyRecord'
import type { IMoneyPayment } from '@/models/MoneyPayment'

function serializePayment(p: IMoneyPayment) {
  return {
    _id:           p._id.toString(),
    userId:        p.userId.toString(),
    moneyRecordId: p.moneyRecordId.toString(),
    amountMinor:   p.amountMinor,
    paymentDate:   p.paymentDate,
    note:          p.note,
    createdAt:     p.createdAt.toISOString(),
    updatedAt:     p.updatedAt.toISOString(),
  }
}

function serializeRecord(
  record: IMoneyRecord,
  payments: IMoneyPayment[],
  liveMap?: Map<string, LivePersonInfo>,
  notifMap?: Map<string, EntityNotificationStatus>,
) {
  const balance = calcBalance(
    record.originalAmountMinor,
    record.additionalAmounts ?? [],
    payments.map((p) => p.amountMinor)
  )
  const pid = record.personId ? record.personId.toString() : undefined
  const live = pid ? liveMap?.get(pid) : undefined
  return {
    _id:                 record._id.toString(),
    userId:              record.userId.toString(),
    personId:            pid,
    person: {
      name:             live?.name ?? record.person.name,
      phone:            live?.phone ?? record.person.phone,
      linkedLifeFlowId: live?.linkedLifeFlowId ?? record.person.linkedLifeFlowId,
    },
    direction:           record.direction,
    originalAmountMinor: record.originalAmountMinor,
    totalAmountMinor:    balance.totalMinor,
    additionalAmounts:   (record.additionalAmounts ?? []).map((a: IMoneyAdditionalAmount) => ({
      _id:         (a._id as mongoose.Types.ObjectId).toString(),
      amountMinor: a.amountMinor,
      reason:      a.reason,
      date:        a.date,
      note:        a.note,
      createdAt:   a.createdAt instanceof Date ? a.createdAt.toISOString() : a.createdAt,
    })),
    currency:            record.currency,
    reason:              record.reason,
    givenDate:           record.givenDate,
    dueDate:             record.dueDate,
    note:                record.note,
    status:              record.status,
    paidMinor:           balance.paidMinor,
    remainingMinor:      balance.remainingMinor,
    notificationStatus:  notifMap?.get(record._id.toString()),
    payments:            payments.map(serializePayment),
    createdAt:           record.createdAt.toISOString(),
    updatedAt:           record.updatedAt.toISOString(),
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id: recordId } = await params
    if (!mongoose.Types.ObjectId.isValid(recordId)) {
      return NextResponse.json({ error: 'Money record not found' }, { status: 404 })
    }
    await connectDB()

    // ── 1. Find and verify ownership ──────────────────────────────────────────
    const record = await MoneyRecord.findOne({ _id: recordId, userId })
    if (!record) {
      return NextResponse.json({ error: 'Money record not found' }, { status: 404 })
    }

    // Already fully paid — no more payments allowed
    if (record.status === 'paid') {
      return NextResponse.json({ error: 'This record is already fully paid.' }, { status: 400 })
    }

    // ── 2. Parse & validate input ─────────────────────────────────────────────
    const body = await req.json()
    const parsed = moneyPaymentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      )
    }

    const { amount, paymentDate, note, idempotencyKey } = parsed.data
    const amountMinor = rupeesToPaise(amount)

    // ── 3. Idempotency check ──────────────────────────────────────────────────
    if (idempotencyKey) {
      const existing = await MoneyPayment.findOne({ userId, idempotencyKey }).lean()
      if (existing) {
        // Already recorded — return the existing data without creating a duplicate
        const allPayments = await MoneyPayment.find({ moneyRecordId: recordId })
          .sort({ paymentDate: 1, createdAt: 1 })
          .lean()
        return NextResponse.json(
          { record: serializeRecord(record as unknown as IMoneyRecord, allPayments as unknown as IMoneyPayment[]), idempotent: true },
          { status: 200 }
        )
      }
    }

    // ── 4. Calculate current remaining balance ────────────────────────────────
    const existingPayments = await MoneyPayment.find({ moneyRecordId: recordId }).lean()
    const balance = calcBalance(
      record.originalAmountMinor,
      record.additionalAmounts ?? [],
      (existingPayments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
    )

    // ── 5. Overpayment guard ──────────────────────────────────────────────────
    const validation = validatePayment(balance.remainingMinor, amountMinor)
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error, maxAllowedMinor: validation.maxAllowedMinor },
        { status: 422 }
      )
    }

    // ── 6. Create payment ─────────────────────────────────────────────────────
    const payment = await MoneyPayment.create({
      userId,
      lifeFlowId,
      moneyRecordId: recordId,
      amountMinor,
      paymentDate,
      ...(note ? { note } : {}),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    })

    // ── 7. Recalculate balance & status ───────────────────────────────────────
    const updatedPayments = [...existingPayments, payment]
    const newBalance = calcBalance(
      record.originalAmountMinor,
      record.additionalAmounts ?? [],
      (updatedPayments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
    )
    const newStatus = deriveStatus(newBalance, record.dueDate)
    record.status = newStatus
    await record.save()

    // ── 8. Sort payments for response ─────────────────────────────────────────
    const sortedPayments = await MoneyPayment.find({ moneyRecordId: recordId })
      .sort({ paymentDate: 1, createdAt: 1 })
      .lean()

    // ── 9. Notifications (canonical live person name + ID-based email) ─────────
    const liveMap = await resolveLivePersonMap(userId, [record.personId])
    const pid = record.personId?.toString()
    const personName = (pid ? liveMap.get(pid)?.name : undefined) ?? record.person.name
    const amountStr  = formatPaise(amountMinor, record.currency)
    const remainingStr = formatPaise(newBalance.remainingMinor, record.currency)

    try {
      if (newStatus === 'paid') {
        const title =
          record.direction === 'given'
            ? `${personName} fully repaid you`
            : 'You fully repaid'
        const message =
          record.direction === 'given'
            ? `${personName} has fully repaid ${formatPaise(newBalance.totalMinor, record.currency)}.`
            : `You have fully repaid ${formatPaise(newBalance.totalMinor, record.currency)} to ${personName}.`
        await Notification.create({
          userId,
          lifeFlowId,
          title,
          message,
          type: 'expense',
          ...(record.personId ? { relatedPersonId: record.personId } : {}),
          relatedEntityId: recordId,
        })
      } else {
        const title =
          record.direction === 'given'
            ? `${personName} paid you ${amountStr}`
            : `You paid ${personName} ${amountStr}`
        const noteClause = note ? ` Note: "${note}"` : ''
        const message =
          record.direction === 'given'
            ? `${personName} paid you ${amountStr}.${noteClause} Remaining: ${remainingStr}.`
            : `You paid ${personName} ${amountStr}.${noteClause} Remaining: ${remainingStr}.`
        await Notification.create({
          userId,
          lifeFlowId,
          title,
          message,
          type: 'expense',
          ...(record.personId ? { relatedPersonId: record.personId } : {}),
          relatedEntityId: recordId,
        })
      }
    } catch (notifErr) {
      console.error('[payments POST] notification error', notifErr)
    }

    let notification = null
    if (record.personId) {
      notification = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: record.personId,
        eventType: newStatus === 'paid' ? 'payment_paid' : 'expense_updated',
        entityType: 'money_record',
        entityId: recordId,
        description: record.reason,
        amountFormatted: amountStr,
        currency: record.currency,
        paymentStatusLabel: newStatus === 'paid' ? 'Paid' : `Partially Paid (${remainingStr} left)`,
        detailNote: note || (newStatus === 'paid' ? 'Balance fully settled.' : `Remaining balance: ${remainingStr}.`),
        dedupKey: `${userId}:MONEY_PMT:${recordId}:${idempotencyKey ?? payment._id.toString()}`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    const notifMap = await getLatestMoneyNotificationStatuses(userId, [recordId])

    return NextResponse.json(
      {
        payment: serializePayment(payment as unknown as IMoneyPayment),
        record: serializeRecord(
          record as unknown as IMoneyRecord,
          sortedPayments as unknown as IMoneyPayment[],
          liveMap,
          notifMap,
        ),
        notification,
      },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records/[id]/payments POST]', err)
    return NextResponse.json({ error: 'Failed to record payment' }, { status: 500 })
  }
}
