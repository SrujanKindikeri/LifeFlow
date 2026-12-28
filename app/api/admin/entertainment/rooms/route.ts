import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import { createNotificationForUser } from '@/lib/createNotification'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import ModerationRecord from '@/models/ModerationRecord'
import SupportTicket from '@/models/SupportTicket'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const roomActionSchema = z.object({
  roomId: z.string().min(1),
  action: z.enum(['close_room', 'remove_participant']),
  targetUserId: z.string().optional(),
  reason: z.string().trim().min(3).max(500),
  ticketId: z.string().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status') ?? 'all'
    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const page = Math.max(1, parseInt(req.nextUrl.searchParams.get('page') ?? '1', 10))
    const limit = Math.min(50, Math.max(1, parseInt(req.nextUrl.searchParams.get('limit') ?? '20', 10)))

    const filter: Record<string, unknown> = {}
    if (status === 'active') filter.isActive = true
    if (status === 'completed') filter.isActive = false
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { name: { $regex: esc, $options: 'i' } },
        { roomCode: { $regex: esc, $options: 'i' } },
        { movieTitle: { $regex: esc, $options: 'i' } },
      ]
    }

    const [rooms, total, roomReports] = await Promise.all([
      WatchRoom.find(filter)
        .sort({ isActive: -1, updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      WatchRoom.countDocuments(filter),
      SupportTicket.aggregate([
        {
          $match: {
            module: 'entertainment',
            targetType: 'room',
            status: { $in: ['open', 'under_review', 'waiting_for_admin', 'escalated'] },
          },
        },
        { $group: { _id: '$targetId', count: { $sum: 1 } } },
      ]),
    ])

    const reportMap = new Map<string, number>()
    for (const r of roomReports) {
      if (r._id) reportMap.set(String(r._id), r.count)
    }

    return apiSuccess({
      rooms: rooms.map((r) => ({
        _id: String(r._id),
        roomCode: r.roomCode,
        name: r.name,
        hostId: String(r.hostId),
        sourceType: r.sourceType,
        movieId: r.movieId,
        movieTitle: r.movieTitle,
        privacy: r.privacy,
        isActive: r.isActive,
        participants: r.participants ?? [],
        openReportCount: (reportMap.get(String(r._id)) ?? 0) + (reportMap.get(r.roomCode) ?? 0),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      total,
      page,
      pages: Math.ceil(total / limit),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = roomActionSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid room action payload')
    }

    const { roomId, action, targetUserId, reason, ticketId } = parsed.data
    if (!mongoose.Types.ObjectId.isValid(roomId)) return notFound('Watch room not found')

    await connectDB()
    const room = await WatchRoom.findById(roomId)
    if (!room) return notFound('Watch room not found')

    if (action === 'close_room') {
      const prevActive = room.isActive
      room.isActive = false
      await room.save()

      await WatchRoomMessage.create({
        roomId: room._id,
        senderId: 'system',
        senderName: 'Moderation',
        type: 'system',
        content: `Room closed by administrator: ${reason}`,
      })

      await writeAuditLog({
        actor: admin,
        action: 'entertainment_room_closed',
        module: 'entertainment',
        result: 'success',
        target: { type: 'watch_room', id: roomId },
        metadata: { roomCode: room.roomCode, previousActive: prevActive, newActive: false, reason, ticketId },
      })

      void createNotificationForUser({
        userId: String(room.hostId),
        title: 'Watch room closed by moderation',
        message: `Your watch room "${room.name}" was closed: ${reason}`,
        type: 'security',
        priority: 'high',
        relatedEntityId: roomId,
      })

      return apiSuccess({ ok: true, isActive: false })
    }

    // remove_participant
    if (!targetUserId) {
      return badRequest('targetUserId is required to remove a participant')
    }
    const participant = (room.participants ?? []).find((p) => p.userId === targetUserId)
    if (!participant) {
      return notFound('Participant not found in this room')
    }

    await WatchRoom.updateOne(
      { _id: room._id },
      { $pull: { participants: { userId: targetUserId } } },
    )

    const targetUser = mongoose.Types.ObjectId.isValid(targetUserId)
      ? await User.findById(targetUserId).select('publicId name').lean()
      : null

    await ModerationRecord.create({
      userId: mongoose.Types.ObjectId.isValid(targetUserId)
        ? new mongoose.Types.ObjectId(targetUserId)
        : room.hostId,
      lifeFlowId: targetUser?.publicId ?? participant.publicId ?? 'UNKNOWN',
      userName: targetUser?.name ?? participant.name,
      module: 'entertainment',
      actionType: 'room_removal',
      targetType: 'watch_room',
      targetId: roomId,
      reason,
      previousState: { inRoom: true },
      newState: { inRoom: false },
      isActive: false,
      ticketId: ticketId && mongoose.Types.ObjectId.isValid(ticketId) ? new mongoose.Types.ObjectId(ticketId) : null,
      actorId: admin.adminId,
      actorName: admin.name,
      actorRole: admin.role,
    })

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_participant_removed',
      module: 'entertainment',
      result: 'success',
      target: { type: 'user', id: targetUserId },
      metadata: { roomId, roomCode: room.roomCode, reason, ticketId },
    })

    if (mongoose.Types.ObjectId.isValid(targetUserId)) {
      void createNotificationForUser({
        userId: targetUserId,
        title: 'Removed from watch room',
        message: `You were removed from "${room.name}" by moderation: ${reason}`,
        type: 'security',
        priority: 'high',
        relatedEntityId: roomId,
      })
    }

    return apiSuccess({ ok: true, removedUserId: targetUserId })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
