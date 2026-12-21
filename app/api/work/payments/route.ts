import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import { allocatePaymentAcrossShifts, buildPaymentLedger } from '@/lib/work/earnings-engine'
import Expense from '@/models/Expense'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkPayment from '@/models/WorkPayment'
import WorkShift from '@/models/WorkShift'

export const dynamic = 'force-dynamic'

const paymentSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  shiftIds: z.array(z.string().min(12).max(64)).optional(),
  allocations: z
    .array(
      z.object({
        shiftId: z.string().min(12).max(64),
        amount: z.number().positive(),
      }),
    )
    .optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid payment date'),
  receivedAmount: z.number().min(0).max(100_000_000).optional(),
  markAllPaid: z.boolean().optional(),
  paymentMethod: z.enum(['upi', 'cash', 'card', 'net_banking', 'wallet', 'other']).optional(),
  nextPaymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().trim().max(400).optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const jobProfileId = req.nextUrl.searchParams.get('jobProfileId')
    const filter: Record<string, unknown> = { userId: auth.userId }
    if (jobProfileId && isValidObjectId(jobProfileId)) filter.jobProfileId = jobProfileId

    const payments = await WorkPayment.find(filter).sort({ paymentDate: -1, createdAt: -1 }).lean()
    return NextResponse.json({
      payments: payments.map((p) => ({
        ...p,
        _id: String(p._id),
        userId: String(p.userId),
        jobProfileId: String(p.jobProfileId),
        allocations: Array.isArray(p.allocations)
          ? p.allocations.map((a) => ({
              shiftId: String(a.shiftId),
              workDate: a.workDate,
              allocatedMinor: a.allocatedMinor,
            }))
          : [],
        linkedExpenseIncomeId: p.linkedExpenseIncomeId ? String(p.linkedExpenseIncomeId) : null,
      })),
    })
  } catch (err) {
    return handleWorkApiError('Loading payments', err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = paymentSchema.safeParse(body)
    if (!parsed.success || !isValidObjectId(parsed.data.jobProfileId)) {
      return NextResponse.json(
        { error: parsed.error?.issues[0]?.message ?? 'Invalid payment details' },
        { status: 400 },
      )
    }

    const d = parsed.data
    const selectedShiftIds = (d.shiftIds ?? []).filter((id) => isValidObjectId(id))

    await connectDB()
    const job = await WorkJobProfile.findOne({ _id: d.jobProfileId, userId: auth.userId }).lean()
    if (!job) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    const [shifts, priorPayments] = await Promise.all([
      WorkShift.find({ userId: auth.userId, jobProfileId: job._id })
        .sort({ workDate: 1 })
        .lean(),
      WorkPayment.find({ userId: auth.userId, jobProfileId: job._id })
        .sort({ paymentDate: 1 })
        .lean(),
    ])

    const { ledger } = buildPaymentLedger({
      jobs: [
        {
          _id: String(job._id),
          companyName: job.companyName,
          jobTitle: job.jobTitle,
          paymentType: job.paymentType === 'daily' ? 'daily' : 'hourly',
          rateMinor: job.paymentType === 'daily' ? job.baseDailyRateMinor : job.baseHourlyRateMinor,
          currency: job.currency,
        },
      ],
      logs: shifts.map((s) => ({
        _id: String(s._id),
        jobProfileId: String(s.jobProfileId),
        workDate: s.workDate,
        paymentType: s.paymentType === 'daily' ? 'daily' : 'hourly',
        quantity: s.quantity,
        appliedRateMinor: s.appliedRateMinor,
        finalEarningsMinor: s.finalEarningsMinor,
      })),
      payments: priorPayments.map((p) => ({
        _id: String(p._id),
        jobProfileId: String(p.jobProfileId),
        receivedAmountMinor: p.receivedAmountMinor,
        paymentDate: p.paymentDate,
        nextPaymentDate: p.nextPaymentDate,
        allocations: Array.isArray(p.allocations)
          ? p.allocations.map((a) => ({
              shiftId: String(a.shiftId),
              workDate: a.workDate,
              allocatedMinor: a.allocatedMinor,
            }))
          : [],
      })),
    })

    const ledgerShifts = ledger.map((r) => ({
      _id: r.shiftId,
      workDate: r.workDate,
      remainingMinor: r.remainingMinor,
    }))

    let receivedMinor = Math.round((d.receivedAmount ?? 0) * 100)
    let allocations: Array<{ shiftId: string; workDate: string; allocatedMinor: number }> = []

    if (Array.isArray(d.allocations) && d.allocations.length > 0) {
      const ledgerById = new Map(ledgerShifts.map((s) => [s._id, s]))
      const seenShifts = new Set<string>()
      let sumMinor = 0
      for (const reqAlloc of d.allocations) {
        if (!isValidObjectId(reqAlloc.shiftId) || seenShifts.has(reqAlloc.shiftId)) {
          return NextResponse.json({ error: 'Duplicate or invalid work date selection' }, { status: 400 })
        }
        seenShifts.add(reqAlloc.shiftId)
        const targetShift = ledgerById.get(reqAlloc.shiftId)
        if (!targetShift || targetShift.remainingMinor <= 0) {
          return NextResponse.json({ error: 'Selected work date is already paid or invalid' }, { status: 400 })
        }
        const allocMinor = Math.round(reqAlloc.amount * 100)
        if (allocMinor <= 0 || allocMinor > targetShift.remainingMinor) {
          return NextResponse.json(
            { error: `Allocation for ${targetShift.workDate} exceeds its remaining unpaid balance.` },
            { status: 400 },
          )
        }
        allocations.push({
          shiftId: targetShift._id,
          workDate: targetShift.workDate,
          allocatedMinor: allocMinor,
        })
        sumMinor += allocMinor
      }
      receivedMinor = sumMinor
    } else {
      if (d.markAllPaid) {
        const targetSet = selectedShiftIds.length > 0 ? new Set(selectedShiftIds) : null
        receivedMinor = ledgerShifts
          .filter((s) => !targetSet || targetSet.has(s._id))
          .reduce((sum, s) => sum + s.remainingMinor, 0)
        if (receivedMinor <= 0) {
          return NextResponse.json(
            { error: 'No pending earnings left to mark as paid' },
            { status: 400 },
          )
        }
      }

      if (receivedMinor <= 0) {
        return NextResponse.json({ error: 'Payment amount must be greater than 0' }, { status: 400 })
      }

      try {
        const allocated = allocatePaymentAcrossShifts({
          shifts: ledgerShifts,
          selectedShiftIds,
          amountMinor: receivedMinor,
        })
        allocations = allocated.allocations
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid payment allocation' },
          { status: 400 },
        )
      }
    }

    // Prevent duplicate payment records for the same job, date, and amount
    const duplicate = await WorkPayment.findOne({
      userId: auth.userId,
      jobProfileId: job._id,
      paymentDate: d.paymentDate,
      receivedAmountMinor: receivedMinor,
    }).lean()
    if (duplicate) {
      return NextResponse.json(
        { error: 'A payment with this job, date, and amount has already been recorded' },
        { status: 409 },
      )
    }

    const method = d.paymentMethod || 'net_banking'

    // Record received payment as Money income
    const income = await Expense.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      entryType: 'income',
      amount: Math.round((receivedMinor / 100) * 100) / 100,
      category: 'salary',
      description: `${job.jobTitle} · ${job.companyName}`,
      date: d.paymentDate,
      paymentMethod: method,
      source: 'work_earnings',
    })

    const created = await WorkPayment.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      employerName: `${job.jobTitle} · ${job.companyName}`,
      receivedAmountMinor: receivedMinor,
      paymentDate: d.paymentDate,
      paymentMethod: method,
      nextPaymentDate: d.nextPaymentDate || null,
      currency: job.currency,
      notes: d.notes,
      allocations: allocations.map((a) => ({
        shiftId: a.shiftId,
        workDate: a.workDate,
        allocatedMinor: a.allocatedMinor,
      })),
      linkedExpenseIncomeId: income._id,
    })

    return NextResponse.json(
      {
        payment: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
          jobProfileId: String(created.jobProfileId),
          allocations: created.allocations.map((a) => ({
            shiftId: String(a.shiftId),
            workDate: a.workDate,
            allocatedMinor: a.allocatedMinor,
          })),
          linkedExpenseIncomeId: String(income._id),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleWorkApiError('Recording payment', err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid payment ID' }, { status: 400 })
    }

    await connectDB()
    const deleted = await WorkPayment.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
    }
    if (deleted.linkedExpenseIncomeId) {
      await Expense.deleteOne({ _id: deleted.linkedExpenseIncomeId, userId: auth.userId })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleWorkApiError('Deleting payment', err)
  }
}
