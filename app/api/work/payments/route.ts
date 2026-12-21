import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { localDateTimeToUtc } from '@/lib/calendar/engine'
import CalendarEvent from '@/models/CalendarEvent'
import Expense from '@/models/Expense'
import User from '@/models/User'
import WorkJobProfile from '@/models/WorkJobProfile'
import WorkPayment from '@/models/WorkPayment'
import WorkShift from '@/models/WorkShift'

export const dynamic = 'force-dynamic'

const paymentSchema = z.object({
  jobProfileId: z.string().min(12).max(64),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedAmount: z.number().min(0).max(100_000_000).optional(),
  receivedAmount: z.number().min(0).max(100_000_000).default(0),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['upi', 'cash', 'card', 'net_banking', 'wallet', 'other']).default('net_banking'),
  notes: z.string().trim().max(400).optional(),
})

function resolvePaymentStatus(expectedMinor: number, receivedMinor: number): 'pending' | 'partially_paid' | 'paid' {
  if (receivedMinor <= 0) return 'pending'
  if (expectedMinor > 0 && receivedMinor < expectedMinor) return 'partially_paid'
  return 'paid'
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const jobProfileId = req.nextUrl.searchParams.get('jobProfileId')
    const filter: Record<string, unknown> = { userId: auth.userId }
    if (jobProfileId && isValidObjectId(jobProfileId)) filter.jobProfileId = jobProfileId

    const payments = await WorkPayment.find(filter).sort({ paymentDate: -1 }).lean()
    return NextResponse.json({
      payments: payments.map((p) => ({
        ...p,
        _id: String(p._id),
        userId: String(p.userId),
        jobProfileId: String(p.jobProfileId),
        linkedExpenseIncomeId: p.linkedExpenseIncomeId ? String(p.linkedExpenseIncomeId) : null,
        dueCalendarEventId: p.dueCalendarEventId ? String(p.dueCalendarEventId) : null,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = paymentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid payment data' }, { status: 400 })
    }

    const d = parsed.data
    if (!isValidObjectId(d.jobProfileId)) {
      return NextResponse.json({ error: 'Invalid jobProfileId' }, { status: 400 })
    }

    await connectDB()
    const [job, user] = await Promise.all([
      WorkJobProfile.findOne({ _id: d.jobProfileId, userId: auth.userId }).lean(),
      User.findById(auth.userId).select('timezone').lean(),
    ])
    if (!job) {
      return NextResponse.json({ error: 'Job profile not found' }, { status: 404 })
    }

    // Reconcile expected amount from shifts in the work period if omitted
    let expectedMinor = d.expectedAmount !== undefined ? Math.round(d.expectedAmount * 100) : 0
    if (d.expectedAmount === undefined) {
      const periodShifts = await WorkShift.find({
        userId: auth.userId,
        jobProfileId: job._id,
        workDate: { $gte: d.periodStart, $lte: d.periodEnd },
      })
        .select('finalEarningsMinor')
        .lean()
      expectedMinor = periodShifts.reduce((sum, s) => sum + (s.finalEarningsMinor || 0), 0)
    }

    const receivedMinor = Math.round(d.receivedAmount * 100)
    const status = resolvePaymentStatus(expectedMinor, receivedMinor)
    const tz = user?.timezone || 'Asia/Kolkata'

    let linkedExpenseIncomeId = null
    // Only confirmed received payments create an Expense(entryType='income') record — never expected wages
    if (receivedMinor > 0) {
      const income = await Expense.create({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        entryType: 'income',
        amount: Math.round((receivedMinor / 100) * 100) / 100,
        category: 'salary',
        description: `${job.companyName} (${d.periodStart} to ${d.periodEnd})`,
        date: d.paymentDate,
        paymentMethod: d.paymentMethod,
        source: 'work_earnings',
      })
      linkedExpenseIncomeId = income._id
    }

    const dueCalEvent = await CalendarEvent.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      title: `Payday: ${job.companyName}`,
      description: `Period ${d.periodStart} – ${d.periodEnd} · Status: ${status.replace('_', ' ')}`,
      category: 'deadline',
      color: '#059669',
      startAt: localDateTimeToUtc(d.paymentDate, '09:00', tz),
      endAt: localDateTimeToUtc(d.paymentDate, '09:30', tz),
      startDate: d.paymentDate,
      endDate: d.paymentDate,
      startTime: '09:00',
      endTime: '09:30',
      allDay: false,
      timezone: tz,
    })

    const created = await WorkPayment.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      jobProfileId: job._id,
      employerName: job.companyName,
      periodStart: d.periodStart,
      periodEnd: d.periodEnd,
      expectedAmountMinor: expectedMinor,
      receivedAmountMinor: receivedMinor,
      paymentDate: d.paymentDate,
      paymentMethod: d.paymentMethod,
      status,
      currency: job.currency,
      notes: d.notes,
      linkedExpenseIncomeId,
      dueCalendarEventId: dueCalEvent._id,
    })

    return NextResponse.json(
      {
        payment: {
          ...created.toObject(),
          _id: String(created._id),
          userId: String(created.userId),
          jobProfileId: String(created.jobProfileId),
          linkedExpenseIncomeId: linkedExpenseIncomeId ? String(linkedExpenseIncomeId) : null,
          dueCalendarEventId: String(dueCalEvent._id),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid payment ID' }, { status: 400 })
    }

    await connectDB()
    const payment = await WorkPayment.findOne({ _id: id, userId: auth.userId })
    if (!payment) {
      return NextResponse.json({ error: 'Payment record not found' }, { status: 404 })
    }

    if (typeof body?.expectedAmount === 'number' && body.expectedAmount >= 0) {
      payment.expectedAmountMinor = Math.round(body.expectedAmount * 100)
    }
    if (typeof body?.receivedAmount === 'number' && body.receivedAmount >= 0) {
      payment.receivedAmountMinor = Math.round(body.receivedAmount * 100)
    }
    if (typeof body?.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paymentDate)) {
      payment.paymentDate = body.paymentDate
    }
    if (
      typeof body?.paymentMethod === 'string' &&
      ['upi', 'cash', 'card', 'net_banking', 'wallet', 'other'].includes(body.paymentMethod)
    ) {
      payment.paymentMethod = body.paymentMethod as typeof payment.paymentMethod
    }
    if (typeof body?.notes === 'string') {
      payment.notes = body.notes.trim().slice(0, 400)
    }

    payment.status = resolvePaymentStatus(payment.expectedAmountMinor, payment.receivedAmountMinor)

    // Synchronize the single linked Expense(entryType='income') without creating duplicates
    if (payment.receivedAmountMinor > 0) {
      if (payment.linkedExpenseIncomeId) {
        await Expense.updateOne(
          { _id: payment.linkedExpenseIncomeId, userId: auth.userId },
          {
            $set: {
              amount: Math.round((payment.receivedAmountMinor / 100) * 100) / 100,
              amountMinor: payment.receivedAmountMinor,
              date: payment.paymentDate,
              paymentMethod: payment.paymentMethod,
              notes: payment.notes || `Work payment (${payment.status.replace('_', ' ')})`,
            },
          },
        )
      } else {
        const income = await Expense.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          entryType: 'income',
          amount: Math.round((payment.receivedAmountMinor / 100) * 100) / 100,
          category: 'salary',
          description: `${payment.employerName} (${payment.periodStart} to ${payment.periodEnd})`,
          date: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          source: 'work_earnings',
        })
        payment.linkedExpenseIncomeId = income._id
      }
    } else if (payment.linkedExpenseIncomeId) {
      await Expense.deleteOne({ _id: payment.linkedExpenseIncomeId, userId: auth.userId })
      payment.linkedExpenseIncomeId = null
    }

    await payment.save()
    return NextResponse.json({
      payment: {
        ...payment.toObject(),
        _id: String(payment._id),
        userId: String(payment.userId),
        jobProfileId: String(payment.jobProfileId),
        linkedExpenseIncomeId: payment.linkedExpenseIncomeId ? String(payment.linkedExpenseIncomeId) : null,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid payment ID' }, { status: 400 })
    }
    await connectDB()
    const deleted = await WorkPayment.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!deleted) {
      return NextResponse.json({ error: 'Payment record not found' }, { status: 404 })
    }
    if (deleted.linkedExpenseIncomeId) {
      await Expense.deleteOne({ _id: deleted.linkedExpenseIncomeId, userId: auth.userId }).catch(() => undefined)
    }
    if (deleted.dueCalendarEventId) {
      await CalendarEvent.deleteOne({ _id: deleted.dueCalendarEventId, userId: auth.userId }).catch(() => undefined)
    }
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
