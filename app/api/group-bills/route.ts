import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { groupBillSchema } from '@/lib/validations'
import GroupBill from '@/models/GroupBill'
import { calculateBill } from '@/lib/billCalculator'
import { resolveOwnedPerson, resolveLivePersonMap, type LivePersonInfo } from '@/lib/peopleResolver'
import {
  dispatchMoneyEventNotification,
  getLatestMoneyNotificationStatuses,
  type EntityNotificationStatus,
  type MoneyNotificationDispatchResult,
} from '@/lib/moneyNotifications'
import logger from '@/lib/logger'

// ─── Serialiser ───────────────────────────────────────────────────────────

function formatCurrencyAmt(amount: number, currency = 'INR'): string {
  const symbols: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥' }
  const sym = symbols[currency] ?? currency
  return `${sym}${Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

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

// ─── GET /api/group-bills ─────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const rawLimit = parseInt(searchParams.get('limit') ?? '50', 10)
    const rawSkip = parseInt(searchParams.get('skip') ?? '0', 10)
    const limit = Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50, 100)
    const skip = Number.isFinite(rawSkip) && rawSkip >= 0 ? rawSkip : 0

    const bills = await GroupBill.find({ userId })
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean()

    const allPersonIds = bills.flatMap((b) => b.people.map((p) => p.personId))
    const billIds = bills.map((b) => b._id.toString())
    const [liveMap, notifMap] = await Promise.all([
      resolveLivePersonMap(userId, allPersonIds),
      getLatestMoneyNotificationStatuses(userId, billIds),
    ])

    return NextResponse.json({
      groupBills: bills.map((b) => serializeBill(b as unknown as Record<string, unknown>, liveMap, notifMap)),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[group-bills GET]', { errorMessage: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Failed to fetch group bills' }, { status: 500 })
  }
}

// ─── POST /api/group-bills ────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    // ── Step 1: Authentication ────────────────────────────────────────────
    const { userId, lifeFlowId, name: senderName } = await requireAuth()

    // ── Step 2: Parse request body ────────────────────────────────────────
    let body: unknown
    try {
      body = await req.json()
    } catch {
      logger.error('[group-bills POST] failed to parse request body as JSON', {})
      return NextResponse.json(
        { error: 'Invalid request body — expected JSON' },
        { status: 400 }
      )
    }

    // ── Step 3: Zod validation ────────────────────────────────────────────
    const parsed = groupBillSchema.safeParse(body)
    if (!parsed.success) {
      const allIssues = parsed.error.issues.map(
        (i) => `${i.path.join('.')}: ${i.message}`
      )
      logger.error('[group-bills POST] validation failed', { issues: allIssues })
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      )
    }

    const data = parsed.data

    // ── Step 3b: Resolve & authorize any linked personId entries ──────────
    await connectDB()
    const resolvedPeople: Array<{
      id: string
      name: string
      paidAmount: number
      personId?: mongoose.Types.ObjectId
      linkedUserId?: mongoose.Types.ObjectId
      linkedLifeFlowId?: string
    }> = []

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

    // ── Step 4: Server-side recalculation ─────────────────────────────────
    let result: ReturnType<typeof calculateBill>
    try {
      result = calculateBill(
        resolvedPeople.map((p) => ({ id: p.id, name: p.name, paidAmount: p.paidAmount })),
        data.items,
        {
          discountType: data.discountType,
          discountValue: data.discountValue,
          taxType: data.taxType,
          taxValue: data.taxValue,
          serviceChargeType: data.serviceChargeType,
          serviceChargeValue: data.serviceChargeValue,
          tipType: data.tipType,
          tipValue: data.tipValue,
        },
        data.splitMode,
        data.customSplits
      )
    } catch (calcError) {
      logger.error('[group-bills POST] calculateBill threw', {
        errorMessage: calcError instanceof Error ? calcError.message : String(calcError),
      })
      return NextResponse.json(
        { error: 'Failed to calculate bill totals. Check item and people data.' },
        { status: 422 }
      )
    }

    // ── Step 5: Database save ─────────────────────────────────────────────
    const bill = await GroupBill.create({
      ...data,
      people: resolvedPeople,
      userId,
      lifeFlowId,
      subtotal: result.totals.subtotal,
      discountAmount: result.totals.discountAmount,
      taxAmount: result.totals.taxAmount,
      serviceChargeAmount: result.totals.serviceChargeAmount,
      tipAmount: result.totals.tipAmount,
      total: result.totals.grandTotal,
      settlements: result.settlements.map((s) => ({ ...s, settled: false })),
    })

    // ── Step 6: ID-based notifications for added linked participants ─────
    const notifications: MoneyNotificationDispatchResult[] = []
    const seenPersonIds = new Set<string>()
    for (const p of resolvedPeople) {
      if (!p.personId || !p.linkedUserId) continue
      const pidStr = String(p.personId)
      if (seenPersonIds.has(pidStr)) continue
      seenPersonIds.add(pidStr)

      const share = result.personShares.find((ps) => ps.personId === p.id)
      const shareAmt = share ? share.total : result.totals.grandTotal
      const amountFormatted = formatCurrencyAmt(shareAmt, data.currency)
      const owedSettlement = result.settlements.find((s) => s.fromPerson === p.id)

      const res = await dispatchMoneyEventNotification({
        senderUserId: userId,
        senderLifeFlowId: lifeFlowId,
        senderName,
        recipientPersonId: pidStr,
        eventType: owedSettlement ? 'payment_assigned' : 'person_added',
        entityType: 'group_bill',
        entityId: bill._id.toString(),
        description: data.name,
        amountFormatted,
        currency: data.currency,
        paymentStatusLabel: owedSettlement ? 'Pending Settlement' : 'Participant Added',
        detailNote: owedSettlement
          ? `Your share is ${amountFormatted} on ${data.date}.`
          : `Added to "${data.name}" (${data.date}).`,
        dedupKey: `${userId}:MONEY_PERSON_ADDED:${bill._id.toString()}:${pidStr}`,
        targetPath: '/app/expenses?tab=group',
      }).catch(() => null)
      if (res) notifications.push(res)
    }

    return NextResponse.json(
      { groupBill: serializeBill(bill.toObject()), notifications },
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (error instanceof Error && error.message === 'UserNotFound') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // Log the real error server-side (never exposed to client)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyErr = error as any
    const validationErrors = anyErr?.errors
      ? Object.entries(anyErr.errors as Record<string, { message: string }>).map(
          ([field, e]) => `${field}: ${e.message}`
        )
      : undefined
    logger.error('[group-bills POST] save failed', {
      errorName: error instanceof Error ? error.name : typeof error,
      errorMessage: error instanceof Error ? error.message : String(error),
      // Mongoose validation errors carry an 'errors' object with per-field details
      validationErrors,
    })
    return NextResponse.json({ error: 'Failed to create group bill' }, { status: 500 })
  }
}
