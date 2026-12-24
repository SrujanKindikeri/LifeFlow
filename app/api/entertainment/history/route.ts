import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchHistory from '@/models/entertainment/WatchHistory'
import { serializeWatchHistory, upsertWatchHistory } from '@/lib/entertainment/history'

export const dynamic = 'force-dynamic'

const upsertSchema = z.object({
  movieId: z.string().min(1).max(120),
  title: z.string().min(1).max(200).optional(),
  genres: z.array(z.string().max(60)).optional(),
  releaseYear: z.number().int().min(1900).max(2100).optional(),
  durationMinutes: z.number().min(0).max(1000).optional(),
  durationSeconds: z.number().min(0).max(60000).optional(),
  rating: z.number().min(0).max(10).optional(),
  posterGradient: z.string().max(300).optional(),
  posterUrl: z.string().max(1000).optional(),
  streamUrl: z.string().max(1000).optional(),
  sourceType: z.enum(['catalog', 'watch_together', 'watchlist']).optional(),
  roomId: z.string().max(120).optional(),
  status: z.enum(['watching', 'paused', 'watched']).optional(),
  playbackPositionSeconds: z.number().min(0).max(60000).optional(),
  watchedDeltaSeconds: z.number().min(0).max(3600).optional(),
  completionPercent: z.number().min(0).max(100).optional(),
  clientUpdatedAt: z.number().min(0).optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const statusParam = req.nextUrl.searchParams.get('status')
    const queryParam = req.nextUrl.searchParams.get('q')?.trim()

    const filter: Record<string, unknown> = {
      userId: new mongoose.Types.ObjectId(auth.userId),
    }

    if (statusParam === 'currently_watching') {
      filter.status = { $in: ['watching', 'paused'] }
    } else if (statusParam && ['watching', 'paused', 'watched'].includes(statusParam)) {
      filter.status = statusParam
    }

    if (queryParam) {
      const escaped = queryParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.title = { $regex: escaped, $options: 'i' }
    }

    const docs = await WatchHistory.find(filter).sort({ lastWatchedAt: -1 }).lean()
    const items = docs.map((d) => serializeWatchHistory(d as unknown as Record<string, unknown>))
    const continueWatching = docs
      .filter((d) => d.status === 'watching' || d.status === 'paused')
      .map((d) => serializeWatchHistory(d as unknown as Record<string, unknown>))
    const recentlyWatched = docs
      .filter((d) => d.status === 'watched')
      .map((d) => serializeWatchHistory(d as unknown as Record<string, unknown>))

    return NextResponse.json({
      items,
      continueWatching,
      recentlyWatched,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = upsertSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const item = await upsertWatchHistory({
      userId: auth.userId,
      ...parsed.data,
    })

    return NextResponse.json({ item }, { status: 200 })
  } catch (err) {
    if (err instanceof Error && err.message.includes('Movie title is required')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const confirmQuery = req.nextUrl.searchParams.get('confirm')
    let confirmBody = false
    if (confirmQuery !== 'true') {
      const body = await req.json().catch(() => null)
      confirmBody = body?.confirm === true
    }

    if (confirmQuery !== 'true' && !confirmBody) {
      return NextResponse.json(
        { error: 'Confirmation required to clear watch history.' },
        { status: 400 },
      )
    }

    await connectDB()
    const result = await WatchHistory.deleteMany({
      userId: new mongoose.Types.ObjectId(auth.userId),
    })

    return NextResponse.json({
      ok: true,
      deletedCount: result.deletedCount ?? 0,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
