import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import { getMovieById } from '@/lib/entertainment/catalog'
import { upsertWatchHistory } from '@/lib/entertainment/history'
import { syncMovieInterestCounters } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const addWatchlistSchema = z.object({
  movieId: z.string().min(1).max(120),
  title: z.string().min(1).max(200).optional(),
  genres: z.array(z.string()).optional(),
  releaseYear: z.number().int().min(1900).max(2100).optional(),
  durationMinutes: z.number().min(1).max(600).optional(),
  rating: z.number().min(0).max(10).optional(),
  posterGradient: z.string().max(300).optional(),
  posterUrl: z.string().max(1000).optional(),
  language: z.string().max(40).optional(),
  releaseDate: z.string().max(20).optional(),
  releaseStatus: z.string().max(30).optional(),
  streamUrl: z.string().max(1000).optional(),
  status: z.enum(['want_to_watch', 'watching', 'watched']).optional(),
  isFavorite: z.boolean().optional(),
  reminderEnabled: z.boolean().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status')
    const filter: Record<string, unknown> = {
      userId: new mongoose.Types.ObjectId(auth.userId),
    }
    if (status && ['want_to_watch', 'watching', 'watched'].includes(status)) {
      filter.status = status
    }

    const items = await WatchlistItem.find(filter).sort({ updatedAt: -1 }).lean()
    return NextResponse.json({
      items: items.map((item) => ({
        ...item,
        _id: String(item._id),
        userId: String(item.userId),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = addWatchlistSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const catalogMovie = getMovieById(parsed.data.movieId)
    const title = parsed.data.title ?? catalogMovie?.title
    const streamUrl = parsed.data.streamUrl ?? catalogMovie?.streamUrl ?? ''

    if (!title) {
      return NextResponse.json(
        { error: 'Movie title is required.' },
        { status: 400 },
      )
    }

    const doc = await WatchlistItem.findOneAndUpdate(
      {
        userId: new mongoose.Types.ObjectId(auth.userId),
        movieId: parsed.data.movieId,
      },
      {
        $set: {
          title,
          genres: parsed.data.genres ?? catalogMovie?.genres ?? [],
          releaseYear: parsed.data.releaseYear ?? catalogMovie?.releaseYear ?? 2024,
          durationMinutes: parsed.data.durationMinutes ?? catalogMovie?.durationMinutes ?? 10,
          rating: parsed.data.rating ?? catalogMovie?.rating ?? 8.0,
          posterGradient:
            parsed.data.posterGradient ??
            catalogMovie?.posterGradient ??
            'linear-gradient(135deg, #1e1b4b 0%, #881337 100%)',
          ...(parsed.data.posterUrl !== undefined ? { posterUrl: parsed.data.posterUrl } : {}),
          ...(parsed.data.language !== undefined ? { language: parsed.data.language } : {}),
          ...(parsed.data.releaseDate !== undefined ? { releaseDate: parsed.data.releaseDate } : {}),
          ...(parsed.data.releaseStatus !== undefined ? { releaseStatus: parsed.data.releaseStatus } : {}),
          streamUrl,
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
          ...(typeof parsed.data.isFavorite === 'boolean'
            ? { isFavorite: parsed.data.isFavorite }
            : {}),
          ...(typeof parsed.data.reminderEnabled === 'boolean'
            ? { reminderEnabled: parsed.data.reminderEnabled }
            : {}),
        },
        $setOnInsert: {
          userId: new mongoose.Types.ObjectId(auth.userId),
          movieId: parsed.data.movieId,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean()

    if (doc) {
      const cinemaMovie = await CinemaMovie.findOne({ slug: parsed.data.movieId }).select('_id slug').lean()
      if (cinemaMovie) {
        await syncMovieInterestCounters(cinemaMovie._id, cinemaMovie.slug).catch(() => undefined)
      }
    }

    if (doc && (parsed.data.status === 'watching' || parsed.data.status === 'watched')) {
      await upsertWatchHistory({
        userId: auth.userId,
        movieId: parsed.data.movieId,
        title: doc.title,
        genres: doc.genres,
        releaseYear: doc.releaseYear,
        durationMinutes: doc.durationMinutes,
        rating: doc.rating,
        posterGradient: doc.posterGradient,
        streamUrl: doc.streamUrl,
        sourceType: 'watchlist',
        status: parsed.data.status,
        ...(parsed.data.status === 'watched' ? { completionPercent: 100 } : {}),
      })
    }

    return NextResponse.json(
      {
        item: doc ? { ...doc, _id: String(doc._id), userId: String(doc.userId) } : null,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
