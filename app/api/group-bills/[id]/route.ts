import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { groupBillUpdateSchema, markSettledSchema } from '@/lib/validations'
import GroupBill from '@/models/GroupBill'
import Expense from '@/models/Expense'
import { calculateBill } from '@/lib/billCalculator'
import { resolveOwnedPerson, resolveLivePersonMap, type LivePersonInfo } from '@/lib/peopleResolver'
import {
  dispatchMoneyEventNotification,
  getLatestMoneyNotificationStatuses,
  type EntityNotificationStatus,
  type MoneyNotificationDispatchResult,
} from '@/lib/moneyNotifications'
import { getTodayString } from '@/lib/utils'

function formatCurrencyAmt(amount: number, currency = 'INR'): string {
  const symbols: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥' }
  const sym = symbols[currency] ?? currency
  return `${sym}${Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// ─── Serialiser ───────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serializeBill(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bill: any,
  liveMap?: Map<string, LivePersonInfo>,
  notifMap?: Map<string, EntityNotificationStatus>,
) {
  return {
    _id: bill._id.toString(),
    userId: bill.userId.toString(),
    name: bill.name,
    date: bill.date,
    currency: bill.currency,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    people: (bill.people ?? []).map((p: any) => {
      const pid = p.personId ? p.personId.toString() : undefined
      const live = pid ? liveMap?.get(pid) : undefined
      return {
        id: p.id,
        name: live?.name ?? p.name,
        paidAmount: p.paidAmount,
        ...(pid ? { personId: pid } : {}),
        ...(live?.linkedLifeFlowId || p.linkedLifeFlowId
          ? { linkedLifeFlowId: live?.linkedLifeFlowId ?? p.linkedLifeFlowId }
          : {}),
      }
    }),
    items: bill.items,
    splitMode: bill.splitMode,
    customSplits: bill.customSplits,
    discountType: bill.discountType,
    discountValue: bill.discountValue,
    taxType: bill.taxType,
    taxValue: bill.taxValue,
    serviceChargeType: bill.serviceChargeType,
    serviceChargeValue: bill.serviceChargeValue,
    tipType: bill.tipType,
    tipValue: bill.tipValue,
    subtotal: bill.subtotal,
    discountAmount: bill.discountAmount,
    taxAmount: bill.taxAmount,
    serviceChargeAmount: bill.serviceChargeAmount,
    tipAmount: bill.tipAmount,
    total: bill.total,
    settlements: bill.settlements,
    savedAsExpense: bill.savedAsExpense,
    expenseId: bill.expenseId ? bill.expenseId.toString() : undefined,
    notificationStatus: notifMap?.get(bill._id.toString()),
    createdAt: bill.createdAt instanceof Date ? bill.createdAt.toISOString() : bill.createdAt,
    updatedAt: bill.updatedAt instanceof Date ? bill.updatedAt.toISOString() : bill.updatedAt,
  }
}

type RouteContext = { params: Promise<{ id: string }> }

// ─── GET /api/group-bills/[id] ────────────────────────────────────────────────

export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    const bill = await GroupBill.findOne({ _id: id, userId }).lean()
    if (!bill) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, bill.people.map((p) => p.personId)),
      getLatestMoneyNotificationStatuses(userId, [id]),
    ])

    return NextResponse.json({
      groupBill: serializeBill(bill as unknown as Record<string, unknown>, liveMap, notifMap),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[group-bills/:id GET]', error)
    return NextResponse.json({ error: 'Failed to fetch group bill' }, { status: 500 })
  }
}

// ─── PATCH /api/group-bills/[id] ─────────────────────────────────────────────
//
// Three actions dispatched by body.action:
//
//  1. action = 'settle'
//     Toggle a settlement's settled flag.
//
//  2. action = 'saveAsExpense'
//     Create a personal Expense for the user's share of this bill.
//
//  3. (default) Full bill update

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const body = await req.json()
    await connectDB()

    const bill = await GroupBill.findOne({ _id: id, userId })
    if (!bill) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    // ── Action: mark settlement settled / unsettled ────────────────────────
    if (body.action === 'settle') {
      const parsed = markSettledSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      const { fromPerson, toPerson } = parsed.data
      const settlement = bill.settlements.find(
        (s) => s.fromPerson === fromPerson && s.toPerson === toPerson
      )
      const notifications: MoneyNotificationDispatchResult[] = []
      if (settlement) {
        settlement.settled = !settlement.settled
        await bill.save()

        const amountFormatted = formatCurrencyAmt(settlement.amount, bill.currency)
        const eventType = settlement.settled ? 'payment_paid' : 'payment_pending'
        const statusLabel = settlement.settled ? 'Paid' : 'Pending'
        const participantIds = [fromPerson, toPerson]
        for (const bpId of participantIds) {
          const participant = bill.people.find((p) => p.id === bpId)
          if (!participant?.personId) continue
          const res = await dispatchMoneyEventNotification({
            senderUserId: userId,
            senderLifeFlowId: lifeFlowId,
            senderName,
            recipientPersonId: participant.personId,
            eventType,
            entityType: 'group_bill',
            entityId: id,
            description: bill.name,
            amountFormatted,
            currency: bill.currency,
            paymentStatusLabel: statusLabel,
            detailNote: settlement.settled
              ? `Settlement of ${amountFormatted} marked as paid.`
              : `Settlement of ${amountFormatted} marked back to pending.`,
            dedupKey: `${userId}:GB_SETTLE:${id}:${fromPerson}:${toPerson}:${bill.updatedAt.getTime()}:${participant.personId}`,
            targetPath: '/app/expenses?tab=group',
          }).catch(() => null)
          if (res) notifications.push(res)
        }
      }

      const [liveMap, notifMap] = await Promise.all([
        resolveLivePersonMap(userId, bill.people.map((p) => p.personId)),
        getLatestMoneyNotificationStatuses(userId, [id]),
      ])

      return NextResponse.json({
        groupBill: serializeBill(bill.toObject(), liveMap, notifMap),
        notifications,
      })
    }

    // ── Action: save user's share as a personal expense ───────────────────
    if (body.action === 'saveAsExpense') {
      // Idempotent guard — already saved
      if (bill.savedAsExpense) {
        return NextResponse.json(
          { error: 'Your share is already added to personal spending.' },
          { status: 400 }
        )
      }

      const { yourPersonId, category: rawCategory = 'other' } = body
      const allowedCategories = new Set([
        'food', 'transport', 'shopping', 'bills', 'entertainment', 'education', 'health', 'subscriptions', 'other',
      ])
      const category = (typeof rawCategory === 'string' && allowedCategories.has(rawCategory)
        ? rawCategory
        : 'other') as import('@/models/Expense').ExpenseCategory
      if (!yourPersonId) {
        return NextResponse.json({ error: 'yourPersonId is required' }, { status: 400 })
      }

      // Always recalculate server-side — never trust client-supplied amounts
      const calcResult = calculateBill(
        bill.people.map((p) => ({ id: p.id, name: p.name, paidAmount: p.paidAmount })),
        bill.items.map((it) => ({
          id: it.id,
          name: it.name,
          price: it.price,
          quantity: it.quantity,
          assignedPeople: it.assignedPeople,
        })),
        {
          discountType: bill.discountType as 'amount' | 'percent',
          discountValue: bill.discountValue,
          taxType: bill.taxType as 'amount' | 'percent',
          taxValue: bill.taxValue,
          serviceChargeType: bill.serviceChargeType as 'amount' | 'percent',
          serviceChargeValue: bill.serviceChargeValue,
          tipType: bill.tipType as 'amount' | 'percent',
          tipValue: bill.tipValue,
        },
        bill.splitMode as 'item' | 'equal' | 'custom',
        bill.customSplits.map((cs) => ({
          personId: cs.personId,
          value: cs.value,
          type: cs.type as 'amount' | 'percent',
        }))
      )

      const myShare = calcResult.personShares.find((ps) => ps.personId === yourPersonId)
      if (!myShare) {
        return NextResponse.json({ error: 'Person not found in bill' }, { status: 400 })
      }

      // Create the personal expense — only the user's share, never the full bill total
      const expense = await Expense.create({
        userId,
        lifeFlowId,
        amount: Math.round(myShare.total * 100) / 100,
        category,
        description: `${bill.name} (your share)`,
        date: bill.date || getTodayString(),
        source: 'group_bill',
        sourceGroupBillId: bill._id,
      })

      bill.savedAsExpense = true
      bill.expenseId = expense._id
      await bill.save()

      return NextResponse.json({
        groupBill: serializeBill(bill.toObject()),
        expense: {
          _id: expense._id.toString(),
          amount: expense.amount,
          category: expense.category,
          description: expense.description,
          date: expense.date,
          source: expense.source,
          sourceGroupBillId: expense.sourceGroupBillId?.toString(),
        },
      })
    }

    // ── Default: full bill update ─────────────────────────────────────────
    const parsed = groupBillUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }
    const data = parsed.data

    const prevPeople = bill.people.map((p) => ({
      id: p.id,
      name: p.name,
      personId: p.personId?.toString(),
      linkedUserId: p.linkedUserId?.toString(),
    }))

    // Resolve & validate any incoming people with personId
    let resolvedPeople: Array<{
      id: string
      name: string
      paidAmount: number
      personId?: unknown
      linkedUserId?: unknown
      linkedLifeFlowId?: string
    }> | undefined

    if (data.people !== undefined) {
      resolvedPeople = []
      for (const p of data.people) {
        if (p.personId) {
          const { resolved, errorResponse } = await resolveOwnedPerson(p.personId, userId)
          if (errorResponse) return errorResponse
          if (resolved) {
            resolvedPeople.push({
              id: p.id,
              name: resolved.canonicalName,
              paidAmount: p.paidAmount,
              personId: resolved.person._id,
              ...(resolved.linkedUserId ? { linkedUserId: resolved.linkedUserId } : {}),
              ...(resolved.linkedLifeFlowId ? { linkedLifeFlowId: resolved.linkedLifeFlowId } : {}),
            })
            continue
          }
        }
        resolvedPeople.push({
          id: p.id,
          name: p.name.trim(),
          paidAmount: p.paidAmount,
        })
      }
    }

    // Recalculate if any core split data changed
    const coreChanged =
      resolvedPeople !== undefined ||
      data.items !== undefined ||
      data.splitMode !== undefined ||
      data.customSplits !== undefined ||
      data.discountValue !== undefined ||
      data.taxValue !== undefined ||
      data.serviceChargeValue !== undefined ||
      data.tipValue !== undefined

    let newShareForPerson: number | null = null
    let latestShares: Array<{ personId: string; total: number }> | undefined

    if (coreChanged) {
      const people =
        resolvedPeople?.map((p) => ({ id: p.id, name: p.name, paidAmount: p.paidAmount })) ??
        bill.people.map((p) => ({ id: p.id, name: p.name, paidAmount: p.paidAmount }))
      const items =
        data.items ??
        bill.items.map((it) => ({
          id: it.id,
          name: it.name,
          price: it.price,
          quantity: it.quantity,
          assignedPeople: it.assignedPeople,
        }))
      const charges = {
        discountType: (data.discountType ?? bill.discountType) as 'amount' | 'percent',
        discountValue: data.discountValue ?? bill.discountValue,
        taxType: (data.taxType ?? bill.taxType) as 'amount' | 'percent',
        taxValue: data.taxValue ?? bill.taxValue,
        serviceChargeType: (data.serviceChargeType ?? bill.serviceChargeType) as 'amount' | 'percent',
        serviceChargeValue: data.serviceChargeValue ?? bill.serviceChargeValue,
        tipType: (data.tipType ?? bill.tipType) as 'amount' | 'percent',
        tipValue: data.tipValue ?? bill.tipValue,
      }
      const splitMode = (data.splitMode ?? bill.splitMode) as 'item' | 'equal' | 'custom'
      const customSplits = (data.customSplits ?? bill.customSplits).map((cs) => ({
        personId: cs.personId,
        value: cs.value,
        type: cs.type as 'amount' | 'percent',
      }))

      const result = calculateBill(people, items, charges, splitMode, customSplits)
      latestShares = result.personShares.map((ps) => ({ personId: ps.personId, total: ps.total }))
      data.subtotal = result.totals.subtotal
      data.discountAmount = result.totals.discountAmount
      data.taxAmount = result.totals.taxAmount
      data.serviceChargeAmount = result.totals.serviceChargeAmount
      data.tipAmount = result.totals.tipAmount
      data.total = result.totals.grandTotal

      if (!data.settlements || data.settlements.length === 0) {
        data.settlements = result.settlements.map((s) => ({ ...s, settled: false }))
      }

      if (bill.savedAsExpense && bill.expenseId && body.yourPersonId) {
        const share = result.personShares.find((ps) => ps.personId === body.yourPersonId)
        if (share) {
          newShareForPerson = Math.round(share.total * 100) / 100
        }
      }
    }

    Object.assign(bill, {
      ...data,
      ...(resolvedPeople !== undefined ? { people: resolvedPeople } : {}),
    })
    await bill.save()

    // Sync linked personal expense amount if share changed
    if (newShareForPerson !== null && bill.expenseId) {
      await Expense.findOneAndUpdate(
        { _id: bill.expenseId, userId },
        {
          $set: {
            amount: newShareForPerson,
            description: `${bill.name} (your share)`,
            date: bill.date,
          },
        }
      )
    }

    // Diff linked participants and notify added / removed / updated recipients
    const notifications: MoneyNotificationDispatchResult[] = []
    const revTs = bill.updatedAt.getTime()
    const prevByPid = new Map(prevPeople.filter((p) => p.personId).map((p) => [p.personId!, p]))
    const nextPeople = bill.people.map((p) => ({
      id: p.id,
      personId: p.personId?.toString(),
      linkedUserId: p.linkedUserId?.toString(),
    }))
    const nextByPid = new Map(nextPeople.filter((p) => p.personId).map((p) => [p.personId!, p]))

    // 1. Removed linked participants
    for (const [pid] of prevByPid) {
      if (!nextByPid.has(pid)) {
        const res = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: pid,
          eventType: 'person_removed',
          entityType: 'group_bill',
          entityId: id,
          description: bill.name,
          amountFormatted: formatCurrencyAmt(bill.total, bill.currency),
          currency: bill.currency,
          paymentStatusLabel: 'Removed',
          detailNote: `You were removed from "${bill.name}".`,
          dedupKey: `${userId}:GB_REMOVED:${id}:${pid}:${revTs}`,
          targetPath: '/app/expenses?tab=group',
        }).catch(() => null)
        if (res) notifications.push(res)
      }
    }

    // 2. Added or updated linked participants
    for (const [pid, nextP] of nextByPid) {
      if (!nextP.linkedUserId) continue
      const shareAmt = latestShares?.find((s) => s.personId === nextP.id)?.total ?? bill.total
      const amountFormatted = formatCurrencyAmt(shareAmt, bill.currency)
      const isNew = !prevByPid.has(pid)
      if (!isNew && !coreChanged && data.name === undefined && data.date === undefined) continue

      const res = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: pid,
        eventType: isNew ? 'person_added' : 'expense_updated',
        entityType: 'group_bill',
        entityId: id,
        description: bill.name,
        amountFormatted,
        currency: bill.currency,
        paymentStatusLabel: isNew ? 'Participant Added' : 'Expense Updated',
        detailNote: isNew
          ? `Added to "${bill.name}" (${bill.date}). Your share: ${amountFormatted}.`
          : `"${bill.name}" was updated. Current share: ${amountFormatted}.`,
        dedupKey: `${userId}:GB_${isNew ? 'ADDED' : 'UPDATED'}:${id}:${pid}:${revTs}`,
        targetPath: '/app/expenses?tab=group',
      }).catch(() => null)
      if (res) notifications.push(res)
    }

    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, bill.people.map((p) => p.personId)),
      getLatestMoneyNotificationStatuses(userId, [id]),
    ])

    return NextResponse.json({
      groupBill: serializeBill(bill.toObject(), liveMap, notifMap),
      notifications,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[group-bills/:id PATCH]', error)
    return NextResponse.json({ error: 'Failed to update group bill' }, { status: 500 })
  }
}

// ─── DELETE /api/group-bills/[id] ─────────────────────────────────────────────

export async function DELETE(req: NextRequest, { params }: RouteContext) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    await connectDB()

    const { searchParams } = new URL(req.url)
    const shouldDeleteExpense = searchParams.get('deleteExpense') === 'true'

    const bill = await GroupBill.findOneAndDelete({ _id: id, userId })
    if (!bill) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'groupBill', entityId: id })

    // Cascade-delete the linked personal expense if the client asked for it
    let expenseDeleted = false
    if (shouldDeleteExpense && bill.savedAsExpense && bill.expenseId) {
      const deleted = await Expense.findOneAndDelete({ _id: bill.expenseId, userId })
      expenseDeleted = !!deleted
      if (deleted) {
        await recordTombstone({ userId, entityType: 'expense', entityId: bill.expenseId.toString() })
      }
    }

    // Notify linked participants that the shared bill was removed
    const seen = new Set<string>()
    for (const p of bill.people) {
      if (!p.personId) continue
      const pid = p.personId.toString()
      if (seen.has(pid)) continue
      seen.add(pid)
      await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: pid,
        eventType: 'person_removed',
        entityType: 'group_bill',
        entityId: id,
        description: bill.name,
        amountFormatted: formatCurrencyAmt(bill.total, bill.currency),
        currency: bill.currency,
        paymentStatusLabel: 'Removed',
        detailNote: `Shared expense "${bill.name}" was deleted by ${senderName}.`,
        dedupKey: `${userId}:GB_DEL:${id}:${pid}`,
        targetPath: '/app/expenses?tab=group',
      }).catch(() => null)
    }

    return NextResponse.json({
      message: 'Group bill deleted',
      expenseDeleted,
      hadLinkedExpense: bill.savedAsExpense && !!bill.expenseId,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[group-bills/:id DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete group bill' }, { status: 500 })
  }
}
