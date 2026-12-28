import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import { createNotificationForUser } from '@/lib/createNotification'
import GameRoom from '@/models/playflow/GameRoom'
import ModerationRecord from '@/models/ModerationRecord'
import SupportTicket from '@/models/SupportTicket'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const roomActionSchema = z.object({
  roomId: z.string().min(1),
  action: z.enum(['close_room', 'remove_player']),
  targetUserId: z.string().optional(),
  reason: z.string().trim().min(3).max(500),
  ticketId: z.string().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('playflow', 'view', { skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status') ?? 'all'
    const gameType = req.nextUrl.searchParams.get('gameType') ?? 'all'
    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const page = Math.max(1, parseInt(req.nextUrl.searchParams.get('page') ?? '1', 10))
    const limit = Math.min(50, Math.max(1, parseInt(req.nextUrl.searchParams.get('limit') ?? '20', 10)))

    const filter: Record<string, unknown> = {}
    if (status !== 'all') filter.status = status
    if (gameType !== 'all') filter.gameType = gameType
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { name: { $regex: esc, $options: 'i' } },
        { roomCode: { $regex: esc, $options: 'i' } },
      ]
    }

    const [rooms, total, roomReports] = await Promise.all([
      GameRoom.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .select('gameType roomCode name mode privacy hostId maxPlayers status matchNumber players spectators roomEvents createdAt updatedAt')
        .lean(),
      GameRoom.countDocuments(filter),
      SupportTicket.aggregate([
        {
          $match: {
            module: 'playflow',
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
        gameType: r.gameType,
        roomCode: r.roomCode,
        name: r.name,
        mode: r.mode,
        privacy: r.privacy,
        hostId: String(r.hostId),
        maxPlayers: r.maxPlayers,
        status: r.status,
        matchNumber: r.matchNumber,
        players: r.players ?? [],
        spectatorsCount: (r.spectators ?? []).length,
        roomEvents: (r.roomEvents ?? []).slice(-10),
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
    const admin = await requirePermission('playflow', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = roomActionSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid room action payload')
    }

    const { roomId, action, targetUserId, reason, ticketId } = parsed.data
    if (!mongoose.Types.ObjectId.isValid(roomId)) return notFound('Game room not found')

    await connectDB()
    const room = await GameRoom.findById(roomId)
    if (!room) return notFound('Game room not found')

    const now = new Date()

    if (action === 'close_room') {
      const prevStatus = room.status
      room.status = 'closed'
      room.endedBy = admin.adminId
      room.endedAt = now
      room.terminationReason = reason
      room.roomEvents = [
        ...(room.roomEvents ?? []),
        {
          id: new mongoose.Types.ObjectId().toString(),
          type: 'admin_room_closed',
          message: `Room closed by ${admin.name}: ${reason}`,
          actorId: admin.adminId,
          createdAt: now,
        },
      ]
      await room.save()

      await writeAuditLog({
        actor: admin,
        action: 'playflow_room_closed',
        module: 'playflow',
        result: 'success',
        target: { type: 'game_room', id: roomId },
        metadata: { roomCode: room.roomCode, gameType: room.gameType, previousStatus: prevStatus, reason, ticketId },
      })

      void createNotificationForUser({
        userId: String(room.hostId),
        title: 'Game room closed by moderation',
        message: `Your PlayFlow room "${room.name}" (${room.roomCode}) was closed: ${reason}`,
        type: 'security',
        priority: 'high',
        relatedEntityId: roomId,
      })

      return apiSuccess({ ok: true, status: 'closed' })
    }

    // remove_player
    if (!targetUserId) {
      return badRequest('targetUserId is required to remove a player')
    }
    const player = (room.players ?? []).find((p) => p.userId === targetUserId && !p.isAi)
    if (!player) return notFound('Human player not found in room')

    await GameRoom.updateOne(
      { _id: room._id },
      {
        $pull: { players: { userId: targetUserId } },
        $push: {
          roomEvents: {
            id: new mongoose.Types.ObjectId().toString(),
            type: 'admin_player_removed',
            message: `${player.name} removed by ${admin.name}: ${reason}`,
            actorId: admin.adminId,
            createdAt: now,
          },
        },
      },
    )

    const targetUser = mongoose.Types.ObjectId.isValid(targetUserId)
      ? await User.findById(targetUserId).select('publicId name').lean()
      : null

    await ModerationRecord.create({
      userId: mongoose.Types.ObjectId.isValid(targetUserId)
        ? new mongoose.Types.ObjectId(targetUserId)
        : room.hostId,
      lifeFlowId: targetUser?.publicId ?? player.publicId ?? 'UNKNOWN',
      userName: targetUser?.name ?? player.name,
      module: 'playflow',
      actionType: 'room_removal',
      targetType: 'game_room',
      targetId: roomId,
      gameType: room.gameType,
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
      action: 'playflow_player_removed',
      module: 'playflow',
      result: 'success',
      target: { type: 'user', id: targetUserId },
      metadata: { roomId, roomCode: room.roomCode, gameType: room.gameType, reason, ticketId },
    })

    if (mongoose.Types.ObjectId.isValid(targetUserId)) {
      void createNotificationForUser({
        userId: targetUserId,
        title: 'Removed from PlayFlow room',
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
