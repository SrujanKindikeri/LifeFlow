import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieInterest from '@/models/entertainment/MovieInterest'
import { refreshCinemaDataIfStale } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    void refreshCinemaDataIfStale()

    const sp = req.nextUrl.searchParams
    const q = sp.get('q')?.trim() ?? ''
    const language = sp.get('language')?.trim() ?? ''
    const genre = sp.get('genre')?.trim() ?? ''
    const status = sp.get('status')?.trim() ?? ''
    const sort = sp.get('sort')?.trim() ?? 'trending'
    const limit = Math.min(60, Math.max(1, Number(sp.get('limit') || 30)))

    const filter: Record<string, unknown> = { enabled: true }
    if (language && language !== 'All') filter.language = language
    if (genre && genre !== 'All') filter.genres = genre
    if (status && status !== 'all') {
      if (status === 'upcoming') {
        const today = new Date().toISOString().slice(0, 10)
        filter.$or = [{ releaseStatus: 'upcoming' }, { releaseDate: { $gt: today } }]
      } else {
        filter.releaseStatus = status
      }
    }
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const searchOr = [
        { title: { $regex: esc, $options: 'i' } },
        { originalTitle: { $regex: esc, $options: 'i' } },
        { director: { $regex: esc, $options: 'i' } },
        { 'cast.name': { $regex: esc, $options: 'i' } },
      ]
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchOr }]
        delete filter.$or
      } else {
        filter.$or = searchOr
      }
    }

    const sortSpec: Record<string, 1 | -1> =
      sort === 'release_asc'
        ? { releaseDate: 1, popularity: -1 }
        : sort === 'rating'
          ? { communityRatingAvg: -1, tmdbRating: -1 }
          : sort === 'newest'
            ? { releaseDate: -1, popularity: -1 }
            : { featured: -1, trendingScore: -1, popularity: -1 }

    const items = await CinemaMovie.find(filter).sort(sortSpec).limit(limit).lean()
    const movieIds = items.map((m) => m._id)
    const myInterestsDocs =
      movieIds.length > 0
        ? await MovieInterest.find({
            userId: new mongoose.Types.ObjectId(auth.userId),
            movieId: { $in: movieIds },
          })
            .select('movieId interestType notifyOnRelease')
            .lean()
        : []
    const myInterests: Record<string, { interestType: string; notifyOnRelease: boolean }> = {}
    for (const row of myInterestsDocs) {
      myInterests[String(row.movieId)] = {
        interestType: row.interestType,
        notifyOnRelease: Boolean(row.notifyOnRelease),
      }
    }

    return NextResponse.json({
      items: items.map((m) => ({ ...m, _id: String(m._id) })),
      myInterests,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
