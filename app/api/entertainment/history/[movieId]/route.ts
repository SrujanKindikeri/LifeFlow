import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchHistory from '@/models/entertainment/WatchHistory'
import {
  serializeWatchHistory,
  WATCH_COMPLETION_THRESHOLD_PERCENT,
} from '@/lib/entertainment/history'

export const dynamic = 'force-dynamic'

const patchHistorySchema = z.object({
  status: z.enum(['watching', 'paused', 'watched']).optional(),
  playbackPositionSeconds: z.number().min(0).max(60000).optional(),
  completionPercent: z.number().min(0).max(100).optional(),
})

function buildOwnerRecordFilter(userId: string, movieIdOrId: string) {
  const decoded = decodeURIComponent(movieIdOrId)
  const userObjectId = new mongoose.Types.ObjectId(userId)
  if (mongoose.Types.ObjectId.isValid(decoded)) {
    return {
      userId: userObjectId,
      $or: [{ movieId: decoded }, { _id: new mongoose.Types.ObjectId(decoded) }],
    }
  }
  return { userId: userObjectId, movieId: decoded }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { movieId } = await context.params
    const body = await req.json().catch(() => null)
    const parsed = patchHistorySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const filter = buildOwnerRecordFilter(auth.userId, movieId)
    const existing = await WatchHistory.findOne(filter).lean()
    if (!existing) {
      return NextResponse.json({ error: 'Watch history entry not found' }, { status: 404 })
    }

    const now = new Date()
    let nextStatus = parsed.data.status ?? existing.status
    let nextCompletion = parsed.data.completionPercent ?? existing.completionPercent
    const nextPos = parsed.data.playbackPositionSeconds ?? existing.playbackPositionSeconds

    if (
      typeof parsed.data.playbackPositionSeconds === 'number' &&
      existing.durationSeconds > 0
    ) {
      nextCompletion = Math.min(
        100,
        Math.round((nextPos / existing.durationSeconds) * 1000) / 10,
      )
    }

    if (nextCompletion >= WATCH_COMPLETION_THRESHOLD_PERCENT || nextStatus === 'watched') {
      nextStatus = 'watched'
      if (parsed.data.status === 'watched' && nextCompletion < WATCH_COMPLETION_THRESHOLD_PERCENT) {
        nextCompletion = 100
      }
    } else if (parsed.data.status && parsed.data.status !== 'watched' && existing.status === 'watched') {
      nextCompletion = Math.min(nextCompletion, 89)
    }

    const updated = await WatchHistory.findOneAndUpdate(
      { _id: existing._id, userId: existing.userId },
      {
        $set: {
          status: nextStatus,
          completionPercent: nextCompletion,
          playbackPositionSeconds: nextPos,
          lastWatchedAt: now,
          completedAt: nextStatus === 'watched' ? existing.completedAt ?? now : null,
        },
      },
      { returnDocument: 'after' },
    ).lean()

    if (!updated) {
      return NextResponse.json({ error: 'Watch history entry not found' }, { status: 404 })
    }

    return NextResponse.json({
      item: serializeWatchHistory(updated as unknown as Record<string, unknown>),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { movieId } = await context.params
    await connectDB()

    const deleted = await WatchHistory.findOneAndDelete(
      buildOwnerRecordFilter(auth.userId, movieId),
    ).lean()

    if (!deleted) {
      return NextResponse.json({ error: 'Watch history entry not found' }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
