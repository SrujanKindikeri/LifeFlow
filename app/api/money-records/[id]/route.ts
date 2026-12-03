/**
 * GET    /api/money-records/[id]  — fetch single record + payments
 * PATCH  /api/money-records/[id]  — update record fields
 * DELETE /api/money-records/[id]  — delete record + all its payments
 *
 * Security: ownership verified via userId from session on every operation.
 *
 * personId handling (PATCH):
 *   If the client sends personId the server verifies ownership (same userId)
 *   and refreshes the embedded person sub-document from the People record.
 *   Sending personId: null explicitly unlinks the record (embedded person
 *   fields remain as a snapshot).
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import { moneyRecordUpdateSchema } from '@/lib/validations'
import { calcBalance, deriveStatus, formatPaise, rupeesToPaise } from '@/lib/moneyCalculator'
import { resolveOwnedPerson, resolveLivePersonMap, type LivePersonInfo } from '@/lib/peopleResolver'
import {
  dispatchMoneyEventNotification,
  getLatestMoneyNotificationStatuses,
  type EntityNotificationStatus,
} from '@/lib/moneyNotifications'
import type { IMoneyRecord, IMoneyAdditionalAmount } from '@/models/MoneyRecord'
import type { IMoneyPayment } from '@/models/MoneyPayment'

// ── Serialiser ────────────────────────────────────────────────────────────────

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
    category:            record.category,
    givenDate:           record.givenDate,
    dueDate:             record.dueDate,
    note:                record.note,
    status:              record.status,
    paidMinor:           balance.paidMinor,
    remainingMinor:      balance.remainingMinor,
    notificationStatus:  notifMap?.get(record._id.toString()),
    payments: payments.map((p) => ({
      _id:           p._id.toString(),
      userId:        p.userId.toString(),
      moneyRecordId: p.moneyRecordId.toString(),
      amountMinor:   p.amountMinor,
      paymentDate:   p.paymentDate,
      note:          p.note,
      createdAt:     p.createdAt.toISOString(),
      updatedAt:     p.updatedAt.toISOString(),
    })),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  }
}

function statusDisplayLabel(s: string): string {
  switch (s) {
    case 'paid': return 'Paid'
    case 'partially_paid': return 'Partially Paid'
    case 'overdue': return 'Overdue'
    default: return 'Pending'
  }
}

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    const record = await MoneyRecord.findOne({ _id: id, userId }).lean()
    if (!record) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const [payments, liveMap, notifMap] = await Promise.all([
      MoneyPayment.find({ moneyRecordId: id })
        .sort({ paymentDate: 1, createdAt: 1 })
        .lean(),
      resolveLivePersonMap(userId, [record.personId]),
      getLatestMoneyNotificationStatuses(userId, [id]),
    ])

    return NextResponse.json({
      record: serializeRecord(
        record as unknown as IMoneyRecord,
        payments as unknown as IMoneyPayment[],
        liveMap,
        notifMap,
      ),
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records/[id] GET]', err)
    return NextResponse.json({ error: 'Failed to fetch money record' }, { status: 500 })
  }
}

// ── PATCH ─────────────────────────────────────────────────────────────────────

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    const record = await MoneyRecord.findOne({ _id: id, userId })
    if (!record) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const body = await req.json()
    const parsed = moneyRecordUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      )
    }

    const prevPersonId = record.personId?.toString()
    const prevStatus = record.status
    const prevAmount = record.originalAmountMinor
    const prevDueDate = record.dueDate
    const prevReason = record.reason
    const prevDirection = record.direction

    const { amount, personId, person: submittedPerson, ...rest } = parsed.data

    // ── personId ownership check ───────────────────────────────────────────
    if (personId === null) {
      record.personId = undefined
      record.person = {
        name: submittedPerson?.name?.trim() || record.person.name,
        phone: submittedPerson?.phone ?? record.person.phone,
      }
    } else if (personId !== undefined) {
      const { resolved, errorResponse } = await resolveOwnedPerson(personId, userId)
      if (errorResponse) return errorResponse

      if (resolved) {
        record.personId = resolved.person._id
        record.person = {
          name:             resolved.canonicalName,
          phone:            resolved.person.phone,
          linkedLifeFlowId: resolved.linkedLifeFlowId,
          linkedUserId:     resolved.linkedUserId,
        }
      }
    } else if (submittedPerson && !record.personId) {
      // Only update manual embedded fields when not linked to a canonical Person record
      record.person = {
        ...record.person,
        name: submittedPerson.name?.trim() ?? record.person.name,
        phone: submittedPerson.phone ?? record.person.phone,
      }
    }

    const updateData: Record<string, unknown> = { ...rest }
    if (amount !== undefined) {
      updateData.originalAmountMinor = rupeesToPaise(amount)
    }
    delete updateData.person
    delete updateData.personId

    Object.assign(record, updateData)

    const payments = await MoneyPayment.find({ moneyRecordId: id }).lean()
    const balance = calcBalance(
      record.originalAmountMinor,
      record.additionalAmounts ?? [],
      (payments as unknown as IMoneyPayment[]).map((p) => p.amountMinor)
    )
    record.status = deriveStatus(balance, record.dueDate)
    record.serverRevision = (record.serverRevision ?? 0) + 1
    await record.save()

    // Notify affected linked recipients (non-fatal)
    let notification = null
    const nextPersonId = record.personId?.toString()
    const amountFormatted = formatPaise(balance.totalMinor, record.currency)
    const revTs = record.updatedAt.getTime()

    if (prevPersonId && prevPersonId !== nextPersonId) {
      await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: prevPersonId,
        eventType: 'person_removed',
        entityType: 'money_record',
        entityId: id,
        description: prevReason,
        amountFormatted: formatPaise(prevAmount, record.currency),
        currency: record.currency,
        paymentStatusLabel: 'Removed',
        dedupKey: `${userId}:MONEY_PERSON_REMOVED:${id}:${prevPersonId}:${revTs}`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    if (nextPersonId) {
      const switchedPerson = nextPersonId !== prevPersonId
      const statusChanged = record.status !== prevStatus
      const termsChanged =
        record.originalAmountMinor !== prevAmount ||
        record.dueDate !== prevDueDate ||
        record.reason !== prevReason ||
        record.direction !== prevDirection

      if (switchedPerson) {
        notification = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: nextPersonId,
          eventType: 'payment_assigned',
          entityType: 'money_record',
          entityId: id,
          description: record.reason,
          amountFormatted,
          currency: record.currency,
          paymentStatusLabel: statusDisplayLabel(record.status),
          dedupKey: `${userId}:MONEY_PAYMENT_ASSIGNED:${id}:${nextPersonId}:${revTs}`,
          targetPath: '/app/money',
        }).catch(() => null)
      } else if (statusChanged && record.status === 'overdue') {
        notification = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: nextPersonId,
          eventType: 'payment_overdue',
          entityType: 'money_record',
          entityId: id,
          description: record.reason,
          amountFormatted: formatPaise(balance.remainingMinor, record.currency),
          currency: record.currency,
          paymentStatusLabel: 'Overdue',
          detailNote: record.dueDate ? `Due date was ${record.dueDate}.` : undefined,
          dedupKey: `${userId}:MONEY_PAYMENT_OVERDUE:${id}:${revTs}`,
          targetPath: '/app/money',
        }).catch(() => null)
      } else if (statusChanged && record.status === 'pending') {
        notification = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: nextPersonId,
          eventType: 'payment_pending',
          entityType: 'money_record',
          entityId: id,
          description: record.reason,
          amountFormatted: formatPaise(balance.remainingMinor, record.currency),
          currency: record.currency,
          paymentStatusLabel: 'Pending',
          dedupKey: `${userId}:MONEY_PAYMENT_PENDING:${id}:${revTs}`,
          targetPath: '/app/money',
        }).catch(() => null)
      } else if (statusChanged && record.status === 'paid') {
        notification = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: nextPersonId,
          eventType: 'payment_paid',
          entityType: 'money_record',
          entityId: id,
          description: record.reason,
          amountFormatted,
          currency: record.currency,
          paymentStatusLabel: 'Paid',
          dedupKey: `${userId}:MONEY_PAYMENT_PAID:${id}:${revTs}`,
          targetPath: '/app/money',
        }).catch(() => null)
      } else if (termsChanged) {
        notification = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: nextPersonId,
          eventType: 'expense_updated',
          entityType: 'money_record',
          entityId: id,
          description: record.reason,
          amountFormatted,
          currency: record.currency,
          paymentStatusLabel: statusDisplayLabel(record.status),
          dedupKey: `${userId}:MONEY_EXPENSE_UPDATED:${id}:${revTs}`,
          targetPath: '/app/money',
        }).catch(() => null)
      }
    }

    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, [record.personId]),
      getLatestMoneyNotificationStatuses(userId, [id]),
    ])

    return NextResponse.json({
      record: serializeRecord(
        record as unknown as IMoneyRecord,
        payments as unknown as IMoneyPayment[],
        liveMap,
        notifMap,
      ),
      notification,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records/[id] PATCH]', err)
    return NextResponse.json({ error: 'Failed to update money record' }, { status: 500 })
  }
}

// ── DELETE ────────────────────────────────────────────────────────────────────

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    const record = await MoneyRecord.findOneAndDelete({ _id: id, userId })
    if (!record) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const deletedPayments = await MoneyPayment.find({ moneyRecordId: id }).select('_id').lean()
    await MoneyPayment.deleteMany({ moneyRecordId: id })
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'moneyRecord', entityId: id })
    for (const p of deletedPayments) {
      await recordTombstone({ userId, entityType: 'moneyPayment', entityId: p._id.toString() })
    }

    let notification = null
    if (record.personId) {
      notification = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: record.personId,
        eventType: 'person_removed',
        entityType: 'money_record',
        entityId: id,
        description: record.reason,
        amountFormatted: formatPaise(record.originalAmountMinor, record.currency),
        currency: record.currency,
        paymentStatusLabel: 'Removed',
        detailNote: 'The tracked money record was deleted by the creator.',
        dedupKey: `${userId}:MONEY_PERSON_REMOVED:${id}:delete`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    return NextResponse.json({ message: 'Deleted', notification })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records/[id] DELETE]', err)
    return NextResponse.json({ error: 'Failed to delete money record' }, { status: 500 })
  }
}
