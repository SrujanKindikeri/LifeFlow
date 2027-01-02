import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import { upsertWatchHistory } from '@/lib/entertainment/history'
import { syncMovieInterestCounters } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const updateSchema = z.object({
  status: z.enum(['want_to_watch', 'watching', 'watched']).optional(),
  isFavorite: z.boolean().optional(),
  userRating: z.number().min(1).max(10).nullable().optional(),
  notes: z.string().max(500).optional(),
  progressSeconds: z.number().min(0).optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { movieId } = await context.params
    const body = await req.json().catch(() => null)
    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const updated = await WatchlistItem.findOneAndUpdate(
      {
        userId: new mongoose.Types.ObjectId(auth.userId),
        movieId,
      },
      { $set: parsed.data },
      { returnDocument: 'after' },
    ).lean()

    if (!updated) {
      return NextResponse.json({ error: 'Watchlist item not found' }, { status: 404 })
    }

    if (parsed.data.status === 'watching' || parsed.data.status === 'watched') {
      await upsertWatchHistory({
        userId: auth.userId,
        movieId: updated.movieId,
        title: updated.title,
        genres: updated.genres,
        releaseYear: updated.releaseYear,
        durationMinutes: updated.durationMinutes,
        rating: updated.rating,
        posterGradient: updated.posterGradient,
        streamUrl: updated.streamUrl,
        sourceType: 'watchlist',
        status: parsed.data.status,
        ...(typeof parsed.data.progressSeconds === 'number'
          ? { playbackPositionSeconds: parsed.data.progressSeconds }
          : {}),
        ...(parsed.data.status === 'watched' ? { completionPercent: 100 } : {}),
      })
    }

    return NextResponse.json({
      item: { ...updated, _id: String(updated._id), userId: String(updated.userId) },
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

    const deleted = await WatchlistItem.findOneAndDelete({
      userId: new mongoose.Types.ObjectId(auth.userId),
      movieId,
    }).lean()

    if (!deleted) {
      return NextResponse.json({ error: 'Watchlist item not found' }, { status: 404 })
    }

    const cinemaMovie = await CinemaMovie.findOne({ slug: movieId }).select('_id slug').lean()
    if (cinemaMovie) {
      await syncMovieInterestCounters(cinemaMovie._id, cinemaMovie.slug).catch(() => undefined)
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
