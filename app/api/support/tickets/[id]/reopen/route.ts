import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import {
  apiError,
  apiSuccess,
  badRequest,
  forbidden,
  handleRouteError,
  notFound,
} from '@/lib/api-response'
import { broadcastToTicket } from '@/lib/support/presence'
import SupportTicket from '@/models/SupportTicket'
import SupportMessage from '@/models/SupportMessage'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) return notFound('Ticket not found')

    const body = await req.json().catch(() => ({}))
    const reason = typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : 'User reopened resolved ticket'

    await connectDB()
    const ticket = await SupportTicket.findById(id)
    if (!ticket) return notFound('Ticket not found')

    if (ticket.userId.toString() !== auth.userId) {
      return forbidden('Access denied')
    }

    if (ticket.status !== 'resolved') {
      return apiError('CONFLICT', 'Only resolved tickets can be reopened by the user.', 409)
    }

    const now = new Date()
    const prevStatus = ticket.status
    await SupportTicket.updateOne(
      { _id: ticket._id },
      {
        $set: { status: 'open', lastMessageAt: now },
        $inc: { adminUnreadCount: 1, messageCount: 1 },
        $push: {
          statusHistory: {
            from: prevStatus,
            to: 'open',
            changedBy: auth.userId,
            changedByRole: 'user',
            reason,
            timestamp: now,
          },
        },
      },
    )

    await SupportMessage.create({
      ticketId: ticket._id,
      senderId: 'system',
      senderName: 'System',
      senderRole: 'system',
      content: `Ticket reopened by user: ${reason}`,
      isInternal: false,
    })

    broadcastToTicket(id, 'status', { status: 'open' })

    return apiSuccess({ status: 'open', reopenedAt: now.toISOString() })
  } catch (err) {
    return handleRouteError(err, '[support/tickets/[id]/reopen POST]')
  }
}
