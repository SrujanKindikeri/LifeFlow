import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import WatchlistItem from '@/models/entertainment/WatchlistItem'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { movieId } = await context.params
    await connectDB()

    const query = mongoose.Types.ObjectId.isValid(movieId)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(movieId) }, { slug: movieId }], enabled: true }
      : { slug: movieId, enabled: true }

    const movie = await CinemaMovie.findOne(query).lean()
    if (!movie) {
      return NextResponse.json({ error: 'Movie not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const [reviews, watchlistEntry] = await Promise.all([
      MovieReview.find({
        movieId: movie._id,
        $or: [{ moderationStatus: { $ne: 'hidden' } }, { userId: uid }],
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      WatchlistItem.findOne({ userId: uid, movieId: movie.slug }).lean(),
    ])

    return NextResponse.json({
      movie: { ...movie, _id: String(movie._id) },
      reviews: reviews.map((r) => ({
        ...r,
        _id: String(r._id),
        movieId: String(r.movieId),
        userId: String(r.userId),
        likedByMe: (r.likes ?? []).some((id) => String(id) === auth.userId),
        reportedByMe: (r.reportedBy ?? []).some((id) => String(id) === auth.userId),
        isOwner: String(r.userId) === auth.userId,
        comments: (r.comments ?? []).map((c) => ({
          ...c,
          _id: String(c._id),
          userId: String(c.userId),
        })),
      })),
      watchlist: watchlistEntry
        ? {
            status: watchlistEntry.status,
            reminderEnabled: Boolean(watchlistEntry.reminderEnabled),
          }
        : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
