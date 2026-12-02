/**
 * GET  /api/money-records  — list the authenticated user's money records
 * POST /api/money-records  — create a new money record
 *
 * Security: userId is ALWAYS read from the session. Never trusted from body.
 *
 * personId handling (POST):
 *   If the client supplies a personId the server:
 *     1. Verifies the Person document exists AND belongs to the same userId.
 *     2. Copies the current name/email/phone from that Person into the
 *        embedded person sub-document so the record is self-contained.
 *     3. Stores the personId reference for live-lookup and future sync.
 *   If personId is absent the submitted person fields are used as-is
 *   (backward-compatible path for legacy / manual entry).
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import Person from '@/models/Person'
import { moneyRecordSchema } from '@/lib/validations'
import { calcBalance, formatPaise, rupeesToPaise } from '@/lib/moneyCalculator'
import { resolveOwnedPerson, resolveLivePersonMap, type LivePersonInfo } from '@/lib/peopleResolver'
import {
  dispatchMoneyEventNotification,
  getLatestMoneyNotificationStatuses,
  type EntityNotificationStatus,
} from '@/lib/moneyNotifications'
import type { IMoneyRecord } from '@/models/MoneyRecord'
import type { IMoneyAdditionalAmount } from '@/models/MoneyRecord'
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

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = req.nextUrl
    const direction = searchParams.get('direction') // 'given' | 'borrowed' | null
    const status    = searchParams.get('status')    // 'pending' | 'partially_paid' | 'paid' | 'overdue' | null
    const sort      = searchParams.get('sort') ?? 'newest'
    const person    = searchParams.get('person')    // name search
    const personId  = searchParams.get('personId')  // canonical Person _id filter

    const query: Record<string, unknown> = { userId }
    if (direction && ['given', 'borrowed'].includes(direction)) query.direction = direction
    if (status && ['pending', 'partially_paid', 'paid', 'overdue'].includes(status)) query.status = status
    if (personId) {
      if (!mongoose.Types.ObjectId.isValid(personId)) {
        return NextResponse.json({ error: 'Invalid personId' }, { status: 400 })
      }
      query.personId = new mongoose.Types.ObjectId(personId)
    }
    if (person) {
      const escaped = person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(escaped, 'i')
      const matchingPeople = await Person.find({ userId, name: re }).select('_id').lean()
      const matchingIds = matchingPeople.map((p) => p._id)
      query.$or = matchingIds.length > 0
        ? [{ 'person.name': re }, { personId: { $in: matchingIds } }]
        : [{ 'person.name': re }]
    }

    const sortMap: Record<string, Record<string, 1 | -1>> = {
      newest:      { givenDate: -1, createdAt: -1 },
      oldest:      { givenDate:  1, createdAt:  1 },
      highest:     { originalAmountMinor: -1 },
      due_soon:    { dueDate: 1 },
    }
    const sortObj = sortMap[sort] ?? sortMap.newest

    const records = await MoneyRecord.find(query).sort(sortObj).lean()

    if (records.length === 0) {
      return NextResponse.json({ records: [] })
    }

    // Fetch payments, live People names, and latest notification statuses in parallel
    const recordIds = records.map((r) => r._id)
    const [allPayments, liveMap, notifMap] = await Promise.all([
      MoneyPayment.find({ moneyRecordId: { $in: recordIds } })
        .sort({ paymentDate: 1, createdAt: 1 })
        .lean(),
      resolveLivePersonMap(userId, records.map((r) => r.personId)),
      getLatestMoneyNotificationStatuses(userId, recordIds.map((id) => id.toString())),
    ])

    // Group payments by record
    const paymentMap = new Map<string, IMoneyPayment[]>()
    for (const p of allPayments) {
      const key = p.moneyRecordId.toString()
      if (!paymentMap.has(key)) paymentMap.set(key, [])
      paymentMap.get(key)!.push(p)
    }

    const serialized = records.map((r) =>
      serializeRecord(
        r as unknown as IMoneyRecord,
        paymentMap.get(r._id.toString()) ?? [],
        liveMap,
        notifMap,
      )
    )

    // For 'highest_outstanding' sort, re-sort in memory after balance calc
    if (sort === 'highest_outstanding') {
      serialized.sort((a, b) => b.remainingMinor - a.remainingMinor)
    }

    return NextResponse.json({ records: serialized })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records GET]', err)
    return NextResponse.json({ error: 'Failed to fetch money records' }, { status: 500 })
  }
}

// ── POST ──────────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    await connectDB()

    const body = await req.json()
    const parsed = moneyRecordSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      )
    }

    const { amount, currency, personId, person: submittedPerson, ...rest } = parsed.data

    // ── personId ownership & canonical resolution check ────────────────────
    const { resolved, errorResponse } = await resolveOwnedPerson(personId, userId)
    if (errorResponse) return errorResponse

    // Never allow client-supplied linkedUserId or linkedLifeFlowId to override People directory
    const personData = resolved
      ? {
          name:             resolved.canonicalName,
          phone:            resolved.person.phone,
          linkedLifeFlowId: resolved.linkedLifeFlowId,
          linkedUserId:     resolved.linkedUserId,
        }
      : {
          name:  submittedPerson.name.trim(),
          phone: submittedPerson.phone,
        }

    const originalAmountMinor = rupeesToPaise(amount)
    const curr = currency ?? 'INR'

    const record = await MoneyRecord.create({
      userId,
      lifeFlowId,
      ...(resolved ? { personId: resolved.person._id } : {}),
      person: personData,
      ...rest,
      originalAmountMinor,
      currency: curr,
      status: 'pending',
    })

    // Non-fatal ID-based notification to linked recipient
    let notification = null
    if (resolved?.linkedUserId) {
      const amountFormatted = formatPaise(originalAmountMinor, curr)
      notification = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: resolved.person._id,
        eventType: 'payment_assigned',
        entityType: 'money_record',
        entityId: record._id.toString(),
        description: rest.reason,
        amountFormatted,
        currency: curr,
        paymentStatusLabel: 'Pending',
        detailNote: rest.direction === 'given'
          ? `${senderName} recorded lending ${amountFormatted} to you.`
          : `${senderName} recorded borrowing ${amountFormatted} from you.`,
        dedupKey: `${userId}:MONEY_PAYMENT_ASSIGNED:${record._id.toString()}`,
        targetPath: '/app/money',
      }).catch(() => null)
    }

    return NextResponse.json(
      {
        record: serializeRecord(record as unknown as IMoneyRecord, []),
        notification,
      },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[money-records POST]', err)
    return NextResponse.json({ error: 'Failed to create money record' }, { status: 500 })
  }
}
