import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import { recalculateMovieCommunityRating } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(10),
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(10).max(4000),
  hasSpoilers: z.boolean().default(false),
})

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { movieId } = await context.params
    await connectDB()

    const query = mongoose.Types.ObjectId.isValid(movieId)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(movieId) }, { slug: movieId }] }
      : { slug: movieId }
    const movie = await CinemaMovie.findOne(query).select('_id').lean()
    if (!movie) {
      return NextResponse.json({ error: 'Movie not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const reviews = await MovieReview.find({
      movieId: movie._id,
      $and: [
        { $or: [{ status: 'published' }, { status: { $exists: false } }] },
        { $or: [{ moderationStatus: { $ne: 'hidden' } }, { userId: uid }] },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()

    return NextResponse.json({
      reviews: reviews.map((r) => ({
        ...r,
        _id: String(r._id),
        movieId: String(r.movieId),
        userId: String(r.userId),
        likedByMe: (r.likes ?? []).some((id) => String(id) === auth.userId),
        reportedByMe: (r.reportedBy ?? []).some((id) => String(id) === auth.userId),
        isOwner: String(r.userId) === auth.userId,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { movieId } = await context.params
    const body = await req.json().catch(() => null)
    const parsed = createReviewSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const query = mongoose.Types.ObjectId.isValid(movieId)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(movieId) }, { slug: movieId }], enabled: true }
      : { slug: movieId, enabled: true }
    const movie = await CinemaMovie.findOne(query).lean()
    if (!movie) {
      return NextResponse.json({ error: 'Movie not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const review = await MovieReview.findOneAndUpdate(
      { movieId: movie._id, userId: uid },
      {
        $set: {
          movieSlug: movie.slug,
          movieTitle: movie.title,
          userName: auth.name,
          userPublicId: auth.lifeFlowId ?? '',
          rating: parsed.data.rating,
          title: parsed.data.title,
          body: parsed.data.body,
          hasSpoilers: parsed.data.hasSpoilers,
        },
        $setOnInsert: {
          movieId: movie._id,
          userId: uid,
          moderationStatus: 'visible',
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean()

    const ratingSummary = await recalculateMovieCommunityRating(movie._id)

    return NextResponse.json(
      {
        review: {
          ...review,
          _id: String(review!._id),
          movieId: String(review!.movieId),
          userId: String(review!.userId),
          isOwner: true,
        },
        communityRatingAvg: ratingSummary.avg,
        communityRatingCount: ratingSummary.count,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
