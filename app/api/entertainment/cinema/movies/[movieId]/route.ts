import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import MovieComment from '@/models/entertainment/MovieComment'
import MovieInterest from '@/models/entertainment/MovieInterest'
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
    const [reviews, comments, watchlistEntry, interestEntry] = await Promise.all([
      MovieReview.find({
        movieId: movie._id,
        $and: [
          { $or: [{ status: 'published' }, { status: { $exists: false } }] },
          { $or: [{ moderationStatus: { $ne: 'hidden' } }, { userId: uid }] },
        ],
      })
        .sort({ authorType: 1, createdAt: -1 })
        .limit(50)
        .lean(),
      MovieComment.find({ movieId: movie._id, moderationStatus: 'visible' })
        .sort({ createdAt: 1 })
        .limit(300)
        .lean(),
      WatchlistItem.findOne({ userId: uid, movieId: movie.slug }).lean(),
      MovieInterest.findOne({ userId: uid, movieId: movie._id }).lean(),
    ])

    const commentsByReview = new Map<string, Array<Record<string, unknown>>>()
    for (const c of comments) {
      const key = String(c.reviewId)
      const list = commentsByReview.get(key) ?? []
      list.push({
        ...c,
        _id: String(c._id),
        reviewId: key,
        movieId: String(c.movieId),
        parentCommentId: c.parentCommentId ? String(c.parentCommentId) : null,
        userId: String(c.userId),
        likedByMe: (c.likes ?? []).some((id) => String(id) === auth.userId),
        isOwner: String(c.userId) === auth.userId,
      })
      commentsByReview.set(key, list)
    }

    return NextResponse.json({
      movie: { ...movie, _id: String(movie._id) },
      reviews: reviews.map((r) => {
        const rid = String(r._id)
        const threadComments = commentsByReview.get(rid) ?? []
        return {
          ...r,
          _id: rid,
          movieId: String(r.movieId),
          userId: r.userId ? String(r.userId) : null,
          likedByMe: (r.likes ?? []).some((id) => String(id) === auth.userId),
          reportedByMe: (r.reportedBy ?? []).some((id) => String(id) === auth.userId),
          isOwner: r.userId ? String(r.userId) === auth.userId : false,
          threadComments,
          comments: (r.comments ?? []).map((c) => ({
            ...c,
            _id: String(c._id),
            userId: String(c.userId),
          })),
        }
      }),
      watchlist: watchlistEntry
        ? {
            status: watchlistEntry.status,
            reminderEnabled: Boolean(watchlistEntry.reminderEnabled),
          }
        : null,
      interest: interestEntry
        ? {
            interestType: interestEntry.interestType,
            notifyOnRelease: Boolean(interestEntry.notifyOnRelease),
          }
        : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
