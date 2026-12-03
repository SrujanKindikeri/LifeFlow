import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import SavingsGoal from '@/models/SavingsGoal'
import SavingsContribution from '@/models/SavingsContribution'
import Activity from '@/models/Activity'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { sendPushToUser } from '@/lib/pushSender'
import { rupeesToPaise, paiseToRupees } from '@/lib/moneyCalculator'
import { z } from 'zod'

const contributionSchema = z.object({
  /** Amount in rupees from client; stored as paise */
  amount: z.number().positive('Amount must be positive').max(100_000_000),
  date:   z.string().min(1, 'Date is required'),
  note:   z.string().max(500).optional(),
})

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    await connectDB()

    // Verify ownership
    const goal = await SavingsGoal.findOne({ _id: id, userId }).lean()
    if (!goal) {
      return NextResponse.json({ error: 'Savings goal not found' }, { status: 404 })
    }

    const contributions = await SavingsContribution.find({ userId, savingsGoalId: id })
      .sort({ date: -1, createdAt: -1 })
      .lean()

    return NextResponse.json({
      contributions: contributions.map((c) => ({
        _id:           c._id.toString(),
        savingsGoalId: c.savingsGoalId.toString(),
        amountMinor:   c.amountMinor,
        amount:        paiseToRupees(c.amountMinor),
        date:          c.date,
        note:          c.note,
        createdAt:     c.createdAt.toISOString(),
      })),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[savings contributions GET]', error)
    return NextResponse.json({ error: 'Failed to fetch contributions' }, { status: 500 })
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const { id } = await params
    const body = await req.json()

    const parsed = contributionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    // Verify ownership
    const goal = await SavingsGoal.findOne({ _id: id, userId }).lean()
    if (!goal) {
      return NextResponse.json({ error: 'Savings goal not found' }, { status: 404 })
    }

    const amountMinor = rupeesToPaise(parsed.data.amount)

    const contribution = await SavingsContribution.create({
      userId,
      lifeFlowId,
      savingsGoalId: id,
      amountMinor,
      date: parsed.data.date,
      note: parsed.data.note,
    })

    await Activity.create({
      userId,
      lifeFlowId,
      type: 'savings_contributed',
      referenceId: goal._id,
      title: `Added ₹${parsed.data.amount.toLocaleString('en-IN')} to ${goal.title}`,
      metadata: { amountMinor, goalTitle: goal.title },
    })

    // Check milestone threshold crossings (50% & 100%) idempotently
    if (goal.targetAmountMinor > 0) {
      const totalContribs = await SavingsContribution.aggregate<{ totalMinor: number }>([
        { $match: { userId: goal.userId, savingsGoalId: goal._id } },
        { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } },
      ])
      const newTotalMinor = totalContribs[0]?.totalMinor ?? amountMinor
      const pct = Math.round((newTotalMinor / goal.targetAmountMinor) * 100)
      const milestone = pct >= 100 ? 100 : pct >= 50 ? 50 : null
      if (milestone) {
        const milestoneKey = `${userId}:SAVINGS_GOAL_ALERT:${goal._id.toString()}:${milestone}`
        const claimed = await NotificationLog.create({
          key: milestoneKey,
          userId,
          type: 'SAVINGS_GOAL_ALERT',
          forDate: new Date().toISOString().slice(0, 10),
          scheduledAt: new Date(),
          sentAt: new Date(),
          status: 'sent_to_smtp',
          contentPreview: `${goal.title}: ${milestone}% savings milestone reached`,
        }).catch(() => null)

        if (claimed) {
          const title = milestone >= 100 ? `Savings goal reached: ${goal.title}` : `Halfway to ${goal.title}!`
          const msg = `You have reached ${pct}% of your ${goal.title} savings target.`
          await Notification.create({
            userId,
            lifeFlowId,
            title: title.slice(0, 100),
            message: msg.slice(0, 500),
            type: 'expense',
            relatedEntityId: goal._id.toString(),
          }).catch(() => undefined)
          await sendPushToUser(userId, {
            title,
            body: `You hit ${pct}% of a savings goal.`,
            url: '/app/savings',
            tag: `SAVINGS_GOAL_${goal._id.toString()}`,
          }).catch(() => undefined)
        }
      }
    }

    return NextResponse.json({
      contribution: {
        _id:           contribution._id.toString(),
        savingsGoalId: contribution.savingsGoalId.toString(),
        amountMinor:   contribution.amountMinor,
        amount:        paiseToRupees(contribution.amountMinor),
        date:          contribution.date,
        note:          contribution.note,
        createdAt:     contribution.createdAt.toISOString(),
      },
    }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[savings contributions POST]', error)
    return NextResponse.json({ error: 'Failed to add contribution' }, { status: 500 })
  }
}
