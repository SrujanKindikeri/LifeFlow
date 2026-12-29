import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import GameConfig, { ensureGameConfigsSeeded } from '@/models/playflow/GameConfig'
import GameRoom from '@/models/playflow/GameRoom'
import GameMatch from '@/models/playflow/GameMatch'

export const dynamic = 'force-dynamic'

const updateGameSchema = z.object({
  gameType: z.enum(['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack']),
  enabled: z.boolean().optional(),
  minPlayers: z.number().int().min(1).max(15).optional(),
  maxPlayers: z.number().int().min(1).max(15).optional(),
  defaultTurnTimerSeconds: z.number().int().min(10).max(600).optional(),
  allowSpectators: z.boolean().optional(),
  allowQuickMatch: z.boolean().optional(),
  customRules: z.record(z.string(), z.unknown()).optional(),
})

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('playflow', 'view', { skipActivityUpdate: true })
    await connectDB()
    await ensureGameConfigsSeeded()

    const [configs, roomAgg, matchAgg] = await Promise.all([
      GameConfig.find({
        gameType: { $in: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'] },
      })
        .sort({ label: 1 })
        .lean(),
      GameRoom.aggregate([
        {
          $group: {
            _id: '$gameType',
            totalRooms: { $sum: 1 },
            activeRooms: {
              $sum: { $cond: [{ $in: ['$status', ['waiting', 'playing']] }, 1, 0] },
            },
          },
        },
      ]),
      GameMatch.aggregate([
        {
          $group: {
            _id: '$gameType',
            totalMatches: { $sum: 1 },
            avgDurationSeconds: { $avg: '$durationSeconds' },
          },
        },
      ]),
    ])

    const roomMap = new Map(roomAgg.map((r) => [r._id, r]))
    const matchMap = new Map(matchAgg.map((m) => [m._id, m]))

    return apiSuccess({
      games: configs.map((c) => {
        const r = roomMap.get(c.gameType)
        const m = matchMap.get(c.gameType)
        return {
          ...c,
          _id: String(c._id),
          stats: {
            totalRooms: r?.totalRooms ?? 0,
            activeRooms: r?.activeRooms ?? 0,
            totalMatches: m?.totalMatches ?? 0,
            avgDurationSeconds: Math.round(m?.avgDurationSeconds ?? 0),
          },
        }
      }),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('playflow', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = updateGameSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid game config payload')
    }

    await connectDB()
    await ensureGameConfigsSeeded()

    const { gameType, ...rest } = parsed.data
    const existing = await GameConfig.findOne({ gameType })
    if (!existing) return notFound('Game config not found')

    if (
      typeof rest.minPlayers === 'number' &&
      typeof rest.maxPlayers === 'number' &&
      rest.minPlayers > rest.maxPlayers
    ) {
      return badRequest('minPlayers cannot exceed maxPlayers')
    }

    const prevEnabled = existing.enabled
    const updates: Record<string, unknown> = { updatedBy: admin.adminId }
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) updates[k] = v
    }

    const updated = await GameConfig.findOneAndUpdate(
      { gameType },
      { $set: updates },
      { new: true },
    ).lean()

    const action =
      typeof rest.enabled === 'boolean' && rest.enabled !== prevEnabled
        ? 'playflow_game_toggled'
        : 'playflow_game_updated'

    await writeAuditLog({
      actor: admin,
      action,
      module: 'playflow',
      result: 'success',
      target: { type: 'playflow_game', id: gameType },
      metadata: { previousEnabled: prevEnabled, updates },
    })

    return apiSuccess({ game: updated ? { ...updated, _id: String(updated._id) } : null })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
