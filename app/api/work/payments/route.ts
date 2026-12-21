import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import Expense from '@/models/Expense'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkPayment from '@/models/WorkPayment'
import WorkShift from '@/models/WorkShift'

export const dynamic = 'force-dynamic'

const paymentSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid payment date'),
  receivedAmount: z.number().min(0).max(100_000_000).optional(),
  markAllPaid: z.boolean().optional(),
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
    await connectDB()
    const job = await WorkJobProfile.findOne({ _id: d.jobProfileId, userId: auth.userId }).lean()
    if (!job) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }

    let receivedMinor = Math.round((d.receivedAmount ?? 0) * 100)
    if (d.markAllPaid) {
      const [logs, priorPayments] = await Promise.all([
        WorkShift.find({ userId: auth.userId, jobProfileId: job._id })
          .select('finalEarningsMinor')
          .lean(),
        WorkPayment.find({ userId: auth.userId, jobProfileId: job._id })
          .select('receivedAmountMinor')
          .lean(),
      ])
      const totalEarned = logs.reduce((sum, l) => sum + (l.finalEarningsMinor || 0), 0)
      const totalReceived = priorPayments.reduce((sum, p) => sum + (p.receivedAmountMinor || 0), 0)
      receivedMinor = Math.max(0, totalEarned - totalReceived)
      if (receivedMinor <= 0) {
        return NextResponse.json({ error: 'No pending earnings left to mark as paid' }, { status: 400 })
      }
    }

    if (receivedMinor <= 0) {
      return NextResponse.json({ error: 'Payment amount must be greater than 0' }, { status: 400 })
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

    // Record received payment as Money income
    const income = await Expense.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      entryType: 'income',
      amount: Math.round((receivedMinor / 100) * 100) / 100,
      category: 'salary',
      description: `${job.jobTitle} · ${job.companyName}`,
      date: d.paymentDate,
      paymentMethod: 'net_banking',
      source: 'work_earnings',
    })

    const created = await WorkPayment.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      employerName: `${job.jobTitle} · ${job.companyName}`,
      receivedAmountMinor: receivedMinor,
      paymentDate: d.paymentDate,
      currency: job.currency,
      notes: d.notes,
      linkedExpenseIncomeId: income._id,
    })

    return NextResponse.json(
      {
        payment: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
          jobProfileId: String(created.jobProfileId),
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
