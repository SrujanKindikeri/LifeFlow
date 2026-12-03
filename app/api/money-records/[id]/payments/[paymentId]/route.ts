/**
 * PATCH  /api/money-records/[id]/payments/[paymentId]  — edit a payment
 * DELETE /api/money-records/[id]/payments/[paymentId]  — delete a payment
 *
 * Both operations:
 *  - verify ownership of both the record and the payment
 *  - recalculate balance + status after the mutation
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import { moneyPaymentUpdateSchema } from '@/lib/validations'
import {
  calcBalance,
  deriveStatus,
  formatPaise,
  rupeesToPaise,
  validatePaymentEdit,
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

// ── PATCH ─────────────────────────────────────────────────────────────────────

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id: recordId, paymentId } = await params
    if (!mongoose.Types.ObjectId.isValid(recordId) || !mongoose.Types.ObjectId.isValid(paymentId)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    // Verify record ownership
    const record = await MoneyRecord.findOne({ _id: recordId, userId })
    if (!record) {
      return NextResponse.json({ error: 'Money record not found' }, { status: 404 })
    }

    // Verify payment ownership & association
    const payment = await MoneyPayment.findOne({ _id: paymentId, userId, moneyRecordId: recordId })
    if (!payment) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
    }

    const body = await req.json()
    const parsed = moneyPaymentUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      )
    }

    const { amount, paymentDate, note } = parsed.data

    // If changing the amount, validate against remaining balance
    if (amount !== undefined) {
      const newAmountMinor = rupeesToPaise(amount)

      // Remaining balance excluding the current payment (as if it were deleted)
      const otherPayments = await MoneyPayment.find({
        moneyRecordId: recordId,
        _id: { $ne: paymentId },
      }).lean()
      const balanceWithoutThisPayment = calcBalance(
        record.originalAmountMinor,
        record.additionalAmounts ?? [],
        (otherPayments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
      )

      const validation = validatePaymentEdit(
        balanceWithoutThisPayment.remainingMinor,
        payment.amountMinor,
        newAmountMinor
      )
      if (!validation.ok) {
        return NextResponse.json(
          { error: validation.error, maxAllowedMinor: validation.maxAllowedMinor },
          { status: 422 }
        )
      }

      payment.amountMinor = newAmountMinor
    }

    if (paymentDate !== undefined) payment.paymentDate = paymentDate
    if (note !== undefined) payment.note = note
    await payment.save()

    // Recalculate balance + status
    const allPayments = await MoneyPayment.find({ moneyRecordId: recordId })
      .sort({ paymentDate: 1, createdAt: 1 })
      .lean()
    const newBalance = calcBalance(
      record.originalAmountMinor,
      record.additionalAmounts ?? [],
      (allPayments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
    )
    const prevStatus = record.status
    const nextStatus = deriveStatus(newBalance, record.dueDate)
    record.status = nextStatus
    await record.save()

    let notification = null
    if (record.personId) {
      const eventType = nextStatus === 'paid'
        ? 'payment_paid'
        : nextStatus === 'overdue'
          ? 'payment_overdue'
          : (prevStatus === 'paid' && nextStatus === 'pending')
            ? 'payment_pending'
            : 'expense_updated'
      notification = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: record.personId,
        eventType,
        entityType: 'money_record',
        entityId: recordId,
        description: record.reason,
        amountFormatted: formatPaise(payment.amountMinor, record.currency),
        currency: record.currency,
        paymentStatusLabel: nextStatus === 'paid' ? 'Paid' : nextStatus === 'overdue' ? 'Overdue' : nextStatus === 'pending' ? 'Pending' : 'Partially Paid',
        dedupKey: `${userId}:MONEY_PMT_EDIT:${paymentId}:${record.updatedAt.getTime()}`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, [record.personId]),
      getLatestMoneyNotificationStatuses(userId, [recordId]),
    ])

    return NextResponse.json({
      payment: serializePayment(payment as unknown as IMoneyPayment),
      record: serializeRecord(
        record as unknown as IMoneyRecord,
        allPayments as unknown as IMoneyPayment[],
        liveMap,
        notifMap,
      ),
      notification,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[payments/[paymentId] PATCH]', err)
    return NextResponse.json({ error: 'Failed to update payment' }, { status: 500 })
  }
}

// ── DELETE ────────────────────────────────────────────────────────────────────

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; paymentId: string }> }
) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id: recordId, paymentId } = await params
    if (!mongoose.Types.ObjectId.isValid(recordId) || !mongoose.Types.ObjectId.isValid(paymentId)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    // Verify record ownership
    const record = await MoneyRecord.findOne({ _id: recordId, userId })
    if (!record) {
      return NextResponse.json({ error: 'Money record not found' }, { status: 404 })
    }

    // Verify payment ownership & delete
    const payment = await MoneyPayment.findOneAndDelete({
      _id: paymentId,
      userId,
      moneyRecordId: recordId,
    })
    if (!payment) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'moneyPayment', entityId: paymentId })

    // Recalculate balance + status
    const remainingPayments = await MoneyPayment.find({ moneyRecordId: recordId })
      .sort({ paymentDate: 1, createdAt: 1 })
      .lean()
    const newBalance = calcBalance(
      record.originalAmountMinor,
      record.additionalAmounts ?? [],
      (remainingPayments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
    )
    const nextStatus = deriveStatus(newBalance, record.dueDate)
    record.status = nextStatus
    await record.save()

    let notification = null
    if (record.personId) {
      const eventType = nextStatus === 'overdue'
        ? 'payment_overdue'
        : nextStatus === 'pending'
          ? 'payment_pending'
          : 'expense_updated'
      notification = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: record.personId,
        eventType,
        entityType: 'money_record',
        entityId: recordId,
        description: record.reason,
        amountFormatted: formatPaise(newBalance.remainingMinor, record.currency),
        currency: record.currency,
        paymentStatusLabel: nextStatus === 'overdue' ? 'Overdue' : nextStatus === 'pending' ? 'Pending' : 'Partially Paid',
        detailNote: 'A recorded payment entry was removed.',
        dedupKey: `${userId}:MONEY_PMT_DEL:${paymentId}`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, [record.personId]),
      getLatestMoneyNotificationStatuses(userId, [recordId]),
    ])

    return NextResponse.json({
      message: 'Payment deleted',
      record: serializeRecord(
        record as unknown as IMoneyRecord,
        remainingPayments as unknown as IMoneyPayment[],
        liveMap,
        notifMap,
      ),
      notification,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[payments/[paymentId] DELETE]', err)
    return NextResponse.json({ error: 'Failed to delete payment' }, { status: 500 })
  }
}
