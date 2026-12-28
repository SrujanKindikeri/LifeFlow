import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import { createNotificationForUser } from '@/lib/createNotification'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import PlayerStats from '@/models/playflow/PlayerStats'
import ModerationRecord from '@/models/ModerationRecord'

export const dynamic = 'force-dynamic'

const playerModerationSchema = z.object({
  userId: z.string().min(1),
  action: z.enum(['warn_player', 'suspend_player', 'restore_player', 'restrict_game', 'unrestrict_game']),
  gameType: z.enum(['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack']).optional(),
  reason: z.string().trim().min(3).max(500),
  durationHours: z.number().int().min(1).max(720).optional(),
  ticketId: z.string().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('playflow', 'view', { skipActivityUpdate: true })
    await connectDB()

    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const userIdParam = req.nextUrl.searchParams.get('userId')?.trim() ?? ''

    if (userIdParam && mongoose.Types.ObjectId.isValid(userIdParam)) {
      const [user, stats, history] = await Promise.all([
        User.findById(userIdParam)
          .select('publicId name email avatar accountStatus suspendedAt suspendedReason createdAt')
          .lean(),
        PlayerStats.find({ userId: userIdParam }).lean(),
        ModerationRecord.find({ userId: userIdParam, module: 'playflow' })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean(),
      ])
      if (!user) return notFound('Player not found')

      return apiSuccess({
        player: {
          ...user,
          _id: String(user._id),
          accountStatus: user.accountStatus ?? 'active',
        },
        stats: stats.map((s) => ({ ...s, _id: String(s._id), userId: String(s.userId) })),
        moderationHistory: history.map((h) => ({
          ...h,
          _id: String(h._id),
          userId: String(h.userId),
          createdAt: h.createdAt.toISOString(),
        })),
      })
    }

    const userFilter: Record<string, unknown> = { accountStatus: { $ne: 'deleted' } }
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      userFilter.$or = [
        { name: { $regex: esc, $options: 'i' } },
        { email: { $regex: esc, $options: 'i' } },
        { publicId: { $regex: esc, $options: 'i' } },
      ]
    } else {
      const playerIds = await PlayerStats.distinct('userId')
      userFilter._id = { $in: playerIds }
    }

    const users = await User.find(userFilter)
      .select('publicId name email avatar accountStatus suspendedAt suspendedReason createdAt')
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    const ids = users.map((u) => u._id)
    const [statsAgg, activeRestrictions] = await Promise.all([
      PlayerStats.aggregate([
        { $match: { userId: { $in: ids } } },
        {
          $group: {
            _id: '$userId',
            totalMatches: { $sum: '$totalMatches' },
            totalWins: { $sum: '$wins' },
          },
        },
      ]),
      ModerationRecord.find({
        userId: { $in: ids },
        module: 'playflow',
        actionType: 'game_restriction',
        isActive: true,
      })
        .select('userId gameType')
        .lean(),
    ])

    const statsMap = new Map(statsAgg.map((s) => [String(s._id), s]))
    const restrictMap = new Map<string, string[]>()
    for (const r of activeRestrictions) {
      const k = String(r.userId)
      const list = restrictMap.get(k) ?? []
      if (r.gameType) list.push(r.gameType)
      restrictMap.set(k, list)
    }

    return apiSuccess({
      players: users.map((u) => {
        const s = statsMap.get(String(u._id))
        return {
          _id: String(u._id),
          publicId: u.publicId,
          name: u.name,
          email: u.email,
          accountStatus: u.accountStatus ?? 'active',
          totalMatches: s?.totalMatches ?? 0,
          totalWins: s?.totalWins ?? 0,
          restrictedGames: restrictMap.get(String(u._id)) ?? [],
        }
      }),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('playflow', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = playerModerationSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid player moderation payload')
    }

    const { userId, action, gameType, reason, durationHours, ticketId } = parsed.data
    if (!mongoose.Types.ObjectId.isValid(userId)) return notFound('Player not found')

    await connectDB()
    const user = await User.findById(userId).select('publicId name accountStatus')
    if (!user) return notFound('Player not found')

    const linkedTicketId =
      ticketId && mongoose.Types.ObjectId.isValid(ticketId)
        ? new mongoose.Types.ObjectId(ticketId)
        : null
    const now = new Date()

    if (action === 'warn_player') {
      await ModerationRecord.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        userName: user.name,
        module: 'playflow',
        actionType: 'warning',
        targetType: 'player',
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
        module: 'playflow',
        result: 'success',
        target: { type: 'player', id: user.publicId },
        metadata: { reason, ticketId },
      })

      void createNotificationForUser({
        userId,
        title: 'PlayFlow Fair Play Warning',
        message: `You received a PlayFlow moderation warning: ${reason}`,
        type: 'security',
        priority: 'high',
      })

      return apiSuccess({ ok: true, action })
    }

    if (action === 'suspend_player') {
      const hours = durationHours ?? 24
      const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000)
      const prevStatus = user.accountStatus ?? 'active'
      user.accountStatus = 'suspended'
      user.suspendedAt = now
      user.suspendedReason = reason
      user.suspendedBy = admin.adminId
      await user.save()

      await UserSession.updateMany(
        { userId: user._id, status: { $in: ['active', 'idle'] } },
        { $set: { status: 'revoked', revokedAt: now, revokedBy: admin.adminId, revokeReason: 'playflow_suspension' } },
      )

      await ModerationRecord.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        userName: user.name,
        module: 'playflow',
        actionType: 'temporary_suspension',
        targetType: 'player',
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
        module: 'playflow',
        result: 'success',
        target: { type: 'player', id: user.publicId },
        metadata: { reason, durationHours: hours, ticketId },
      })

      return apiSuccess({ ok: true, action, expiresAt: expiresAt.toISOString() })
    }

    if (action === 'restore_player') {
      const prevStatus = user.accountStatus ?? 'active'
      user.accountStatus = 'active'
      user.suspendedAt = null
      user.suspendedReason = null
      user.suspendedBy = null
      await user.save()

      await ModerationRecord.updateMany(
        { userId: user._id, actionType: 'temporary_suspension', isActive: true },
        { $set: { isActive: false } },
      )

      await ModerationRecord.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        userName: user.name,
        module: 'playflow',
        actionType: 'account_restored',
        targetType: 'player',
        targetId: userId,
        reason,
        previousState: { accountStatus: prevStatus },
        newState: { accountStatus: 'active' },
        isActive: false,
        ticketId: linkedTicketId,
        actorId: admin.adminId,
        actorName: admin.name,
        actorRole: admin.role,
      })

      await writeAuditLog({
        actor: admin,
        action: 'moderation_user_restored',
        module: 'playflow',
        result: 'success',
        target: { type: 'player', id: user.publicId },
        metadata: { reason, ticketId },
      })

      void createNotificationForUser({
        userId,
        title: 'Account Restored',
        message: 'Your LifeFlow PlayFlow account access has been restored.',
        type: 'security',
        priority: 'normal',
      })

      return apiSuccess({ ok: true, action })
    }

    if (!gameType) {
      return badRequest('gameType is required for game restriction actions')
    }

    if (action === 'restrict_game') {
      await ModerationRecord.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        userName: user.name,
        module: 'playflow',
        actionType: 'game_restriction',
        targetType: 'playflow_game',
        targetId: gameType,
        gameType,
        reason,
        previousState: { restricted: false },
        newState: { restricted: true },
        isActive: true,
        ticketId: linkedTicketId,
        actorId: admin.adminId,
        actorName: admin.name,
        actorRole: admin.role,
      })

      await writeAuditLog({
        actor: admin,
        action: 'moderation_game_restricted',
        module: 'playflow',
        result: 'success',
        target: { type: 'player', id: user.publicId },
        metadata: { gameType, reason, ticketId },
      })

      void createNotificationForUser({
        userId,
        title: 'Game Access Restricted',
        message: `Your access to ${gameType} in PlayFlow was restricted: ${reason}`,
        type: 'security',
        priority: 'high',
      })

      return apiSuccess({ ok: true, action, gameType })
    }

    // unrestrict_game
    await ModerationRecord.updateMany(
      { userId: user._id, module: 'playflow', actionType: 'game_restriction', gameType, isActive: true },
      { $set: { isActive: false } },
    )

    await ModerationRecord.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      userName: user.name,
      module: 'playflow',
      actionType: 'game_unrestricted',
      targetType: 'playflow_game',
      targetId: gameType,
      gameType,
      reason,
      previousState: { restricted: true },
      newState: { restricted: false },
      isActive: false,
      ticketId: linkedTicketId,
      actorId: admin.adminId,
      actorName: admin.name,
      actorRole: admin.role,
    })

    await writeAuditLog({
      actor: admin,
      action: 'moderation_game_unrestricted',
      module: 'playflow',
      result: 'success',
      target: { type: 'player', id: user.publicId },
      metadata: { gameType, reason, ticketId },
    })

    void createNotificationForUser({
      userId,
      title: 'Game Access Restored',
      message: `Your access to ${gameType} in PlayFlow has been restored.`,
      type: 'security',
      priority: 'normal',
    })

    return apiSuccess({ ok: true, action, gameType })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
