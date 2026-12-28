import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, forbidden, notFound } from '@/lib/api-response'
import { createNotificationForUser } from '@/lib/createNotification'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import SupportTicket from '@/models/SupportTicket'
import ModerationRecord from '@/models/ModerationRecord'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const moderateChatSchema = z.object({
  action: z.enum(['remove_message', 'warn_user', 'suspend_user']),
  messageId: z.string().optional(),
  userId: z.string().optional(),
  reason: z.string().trim().min(3).max(500),
  ticketId: z.string().optional(),
  durationHours: z.number().int().min(1).max(720).optional(),
})

/**
 * GET /api/admin/entertainment/chat
 *
 * Privacy guard:
 * Does NOT allow unrestricted browsing of private watch room chats.
 * Inspection is restricted to rooms/messages referenced by an active
 * entertainment report/ticket, and every inspection is audit-logged.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const roomId = req.nextUrl.searchParams.get('roomId')?.trim() ?? ''
    const ticketId = req.nextUrl.searchParams.get('ticketId')?.trim() ?? ''

    // List reported chat/room tickets + recent moderation history
    if (!roomId && !ticketId) {
      const [reportedTickets, moderationHistory] = await Promise.all([
        SupportTicket.find({
          module: 'entertainment',
          category: { $in: ['abusive_behavior', 'inappropriate_content', 'watch_room_issues'] },
        })
          .sort({ createdAt: -1 })
          .limit(30)
          .select('subject category status priority targetType targetId targetLabel userName lifeFlowId contextMetadata createdAt')
          .lean(),
        ModerationRecord.find({ module: 'entertainment' })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
      ])

      return apiSuccess({
        reportedTickets: reportedTickets.map((t) => ({
          ...t,
          _id: String(t._id),
          createdAt: t.createdAt.toISOString(),
        })),
        moderationHistory: moderationHistory.map((m) => ({
          ...m,
          _id: String(m._id),
          userId: String(m.userId),
          createdAt: m.createdAt.toISOString(),
        })),
      })
    }

    // Verify authorized moderation case exists for the requested room
    let targetRoomId = roomId
    if (ticketId) {
      if (!mongoose.Types.ObjectId.isValid(ticketId)) return notFound('Ticket not found')
      const ticket = await SupportTicket.findById(ticketId).lean()
      if (!ticket || ticket.module !== 'entertainment') {
        return notFound('Entertainment report ticket not found')
      }
      const ctxRoom = (ticket.contextMetadata as Record<string, unknown> | undefined)?.roomId
      targetRoomId =
        targetRoomId ||
        (ticket.targetType === 'room' ? ticket.targetId ?? '' : '') ||
        (typeof ctxRoom === 'string' ? ctxRoom : '')
    } else if (targetRoomId) {
      const hasReport = await SupportTicket.exists({
        module: 'entertainment',
        $or: [
          { targetId: targetRoomId },
          { 'contextMetadata.roomId': targetRoomId },
        ],
      })
      if (!hasReport) {
        return forbidden('Private room chat cannot be inspected without an associated report.')
      }
    }

    if (!targetRoomId || !mongoose.Types.ObjectId.isValid(targetRoomId)) {
      return badRequest('Valid reported roomId is required for chat inspection')
    }

    const room = await WatchRoom.findById(targetRoomId).select('name roomCode privacy isActive').lean()
    if (!room) return notFound('Watch room not found')

    const messages = await WatchRoomMessage.find({ roomId: room._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_chat_inspected',
      module: 'entertainment',
      result: 'success',
      target: { type: 'watch_room', id: targetRoomId },
      metadata: { ticketId: ticketId || null, messageCount: messages.length },
    })

    return apiSuccess({
      room: { ...room, _id: String(room._id) },
      messages: messages.reverse().map((m) => ({
        _id: String(m._id),
        roomId: String(m.roomId),
        senderId: m.senderId,
        senderName: m.senderName,
        type: m.type,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = moderateChatSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid moderation payload')
    }

    const { action, messageId, userId, reason, ticketId, durationHours } = parsed.data
    await connectDB()

    const linkedTicketId =
      ticketId && mongoose.Types.ObjectId.isValid(ticketId)
        ? new mongoose.Types.ObjectId(ticketId)
        : null

    if (action === 'remove_message') {
      if (!messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
        return badRequest('Valid messageId is required')
      }
      const msg = await WatchRoomMessage.findById(messageId)
      if (!msg) return notFound('Message not found')

      const prevContent = msg.content
      msg.content = '[Message removed by moderation]'
      msg.type = 'system'
      await msg.save()

      const targetUser = mongoose.Types.ObjectId.isValid(msg.senderId)
        ? await User.findById(msg.senderId).select('publicId name').lean()
        : null

      if (targetUser) {
        await ModerationRecord.create({
          userId: targetUser._id,
          lifeFlowId: targetUser.publicId,
          userName: targetUser.name,
          module: 'entertainment',
          actionType: 'message_removed',
          targetType: 'watch_room_message',
          targetId: messageId,
          reason,
          previousState: { contentLength: prevContent.length },
          newState: { removed: true },
          isActive: false,
          ticketId: linkedTicketId,
          actorId: admin.adminId,
          actorName: admin.name,
          actorRole: admin.role,
        })

        void createNotificationForUser({
          userId: String(targetUser._id),
          title: 'Chat message removed',
          message: `A message you sent in Entertainment was removed by moderation: ${reason}`,
          type: 'security',
          priority: 'high',
          relatedEntityId: messageId,
        })
      }

      await writeAuditLog({
        actor: admin,
        action: 'entertainment_message_removed',
        module: 'entertainment',
        result: 'success',
        target: { type: 'watch_room_message', id: messageId },
        metadata: { roomId: String(msg.roomId), senderId: msg.senderId, reason, ticketId },
      })

      return apiSuccess({ ok: true, messageId })
    }

    // warn_user or suspend_user
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      return badRequest('Valid userId is required')
    }
    const user = await User.findById(userId).select('publicId name accountStatus')
    if (!user) return notFound('User not found')

    if (action === 'warn_user') {
      await ModerationRecord.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        userName: user.name,
        module: 'entertainment',
        actionType: 'warning',
        targetType: 'user',
        targetId: userId,
        reason,
        isActive: false,
        ticketId: linkedTicketId,
        actorId: admin.adminId,
        actorName: admin.name,
        actorRole: admin.role,
      })

      await writeAuditLog({
        actor: admin,
        action: 'moderation_warning_issued',
        module: 'entertainment',
        result: 'success',
        target: { type: 'user', id: user.publicId },
        metadata: { reason, ticketId },
      })

      void createNotificationForUser({
        userId,
        title: 'Community Guidelines Warning',
        message: `You received a moderation warning in LifeFlow Entertainment: ${reason}`,
        type: 'security',
        priority: 'high',
      })

      return apiSuccess({ ok: true, action: 'warn_user' })
    }

    // suspend_user
    const hours = durationHours ?? 24
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000)
    const prevStatus = user.accountStatus ?? 'active'

    user.accountStatus = 'suspended'
    user.suspendedAt = new Date()
    user.suspendedReason = reason
    user.suspendedBy = admin.adminId
    await user.save()

    await ModerationRecord.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      userName: user.name,
      module: 'entertainment',
      actionType: 'temporary_suspension',
      targetType: 'user',
      targetId: userId,
      reason,
      previousState: { accountStatus: prevStatus },
      newState: { accountStatus: 'suspended', durationHours: hours },
      expiresAt,
      isActive: true,
      ticketId: linkedTicketId,
      actorId: admin.adminId,
      actorName: admin.name,
      actorRole: admin.role,
    })

    await writeAuditLog({
      actor: admin,
      action: 'moderation_user_suspended',
      module: 'entertainment',
      result: 'success',
      target: { type: 'user', id: user.publicId },
      metadata: { reason, durationHours: hours, expiresAt: expiresAt.toISOString(), ticketId },
    })

    return apiSuccess({ ok: true, action: 'suspend_user', expiresAt: expiresAt.toISOString() })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
