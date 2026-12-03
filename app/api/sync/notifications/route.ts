import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import MoneyRecord from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import GroupBill from '@/models/GroupBill'
import { calcBalance, formatPaise } from '@/lib/moneyCalculator'
import { dispatchMoneyEventNotification } from '@/lib/moneyNotifications'
import type { MoneyTrackingEmailEventType } from '@/lib/auth/email-templates'
import logger from '@/lib/logger'

const outboxItemSchema = z.object({
  notificationId: z.string().min(4).max(128),
  entityType: z.enum(['moneyRecord', 'moneyPayment', 'groupBill']),
  entityId: z.string().min(1).max(100),
  eventType: z.enum([
    'money_record_created',
    'money_record_updated',
    'money_amount_added',
    'money_payment_recorded',
    'money_marked_overdue',
    'group_bill_added',
    'group_bill_updated',
    'group_bill_settled',
    'group_bill_removed',
  ]),
  recipientPersonId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

const outboxBatchSchema = z.object({
  notifications: z.array(outboxItemSchema).min(1).max(30),
})

function mapToEmailEventType(eventType: z.infer<typeof outboxItemSchema>['eventType']): MoneyTrackingEmailEventType {
  switch (eventType) {
    case 'money_record_created':
      return 'payment_assigned'
    case 'money_record_updated':
    case 'money_amount_added':
      return 'expense_updated'
    case 'money_payment_recorded':
      return 'payment_paid'
    case 'money_marked_overdue':
      return 'payment_overdue'
    case 'group_bill_added':
      return 'person_added'
    case 'group_bill_updated':
      return 'expense_updated'
    case 'group_bill_settled':
      return 'payment_paid'
    case 'group_bill_removed':
      return 'person_removed'
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId, name: senderName } = await requireAuth()
    await connectDB()

    const body = await req.json()
    const parsed = outboxBatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid notification outbox payload' },
        { status: 400 },
      )
    }

    const results = []

    for (const item of parsed.data.notifications) {
      if (!mongoose.Types.ObjectId.isValid(item.entityId)) {
        results.push({
          notificationId: item.notificationId,
          status: 'failed',
          emailSent: false,
          error: 'Entity ID is invalid or not yet synchronized',
        })
        continue
      }

      try {
        if (item.entityType === 'moneyRecord' || item.entityType === 'moneyPayment') {
          let record = null
          if (item.entityType === 'moneyPayment') {
            const payment = await MoneyPayment.findOne({ _id: item.entityId, userId }).lean()
            if (payment) {
              record = await MoneyRecord.findOne({ _id: payment.moneyRecordId, userId }).lean()
            }
          } else {
            record = await MoneyRecord.findOne({ _id: item.entityId, userId }).lean()
          }

          if (!record) {
            results.push({
              notificationId: item.notificationId,
              status: 'failed',
              emailSent: false,
              error: 'Authorized financial record not found',
            })
            continue
          }

          const payments = await MoneyPayment.find({ moneyRecordId: record._id, userId }).lean()
          const balance = calcBalance(
            record.originalAmountMinor,
            record.additionalAmounts ?? [],
            payments.map((p) => p.amountMinor),
          )

          const dispatch = await dispatchMoneyEventNotification({
            senderUserId: userId,
            senderLifeFlowId: lifeFlowId,
            senderName,
            recipientPersonId: item.recipientPersonId ?? (record.personId ? record.personId.toString() : undefined),
            recipientUserId: record.person?.linkedUserId ? record.person.linkedUserId.toString() : undefined,
            eventType: mapToEmailEventType(item.eventType),
            entityType: 'money_record',
            entityId: record._id.toString(),
            description: record.reason,
            amountFormatted: formatPaise(balance.totalMinor, record.currency),
            currency: record.currency,
            paymentStatusLabel: record.status,
            dedupKey: `offline-outbox:${item.notificationId}`,
            targetPath: '/app/expenses?tab=money-tracker',
          })

          results.push({
            notificationId: item.notificationId,
            status: dispatch.status,
            emailSent: dispatch.emailSent,
            error: dispatch.error,
            skipReason: dispatch.skipReason,
          })
          continue
        }

        const bill = await GroupBill.findOne({ _id: item.entityId, userId }).lean()
        if (!bill) {
          results.push({
            notificationId: item.notificationId,
            status: 'failed',
            emailSent: false,
            error: 'Authorized group bill not found',
          })
          continue
        }

        const targetParticipant = item.recipientPersonId
          ? bill.people.find((p) => p.personId?.toString() === item.recipientPersonId)
          : undefined

        const dispatch = await dispatchMoneyEventNotification({
          senderUserId: userId,
          senderLifeFlowId: lifeFlowId,
          senderName,
          recipientPersonId: item.recipientPersonId ?? targetParticipant?.personId?.toString(),
          recipientUserId: targetParticipant?.linkedUserId?.toString(),
          eventType: mapToEmailEventType(item.eventType),
          entityType: 'group_bill',
          entityId: bill._id.toString(),
          description: bill.name,
          amountFormatted: `₹${(bill.total ?? 0).toFixed(2)}`,
          currency: bill.currency ?? 'INR',
          paymentStatusLabel: item.eventType === 'group_bill_settled' ? 'settled' : 'shared',
          dedupKey: `offline-outbox:${item.notificationId}`,
          targetPath: '/app/expenses?tab=group',
        })

        results.push({
          notificationId: item.notificationId,
          status: dispatch.status,
          emailSent: dispatch.emailSent,
          error: dispatch.error,
          skipReason: dispatch.skipReason,
        })
      } catch (err) {
        logger.error('[sync/notifications] item error', {
          notificationId: item.notificationId,
          errorMessage: err instanceof Error ? err.message : String(err),
        })
        results.push({
          notificationId: item.notificationId,
          status: 'failed',
          emailSent: false,
          error: err instanceof Error ? err.message : 'Notification dispatch error',
        })
      }
    }

    return NextResponse.json({ results })
  } catch (error) {
    if (error instanceof Error && (error.message === 'Unauthorized' || error.message === 'SessionExpired')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to flush notification outbox' }, { status: 500 })
  }
}
