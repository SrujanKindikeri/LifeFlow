import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MovieReview from '@/models/entertainment/MovieReview'
import { recalculateMovieCommunityRating } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

const updateReviewSchema = z.object({
  rating: z.number().int().min(1).max(10).optional(),
  title: z.string().trim().min(2).max(160).optional(),
  body: z.string().trim().min(10).max(4000).optional(),
  hasSpoilers: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { reviewId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return NextResponse.json({ error: 'Invalid review ID.' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = updateReviewSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const existing = await MovieReview.findById(reviewId)
    if (!existing) {
      return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
    }
    if (String(existing.userId) !== auth.userId) {
      return NextResponse.json({ error: 'Only the review owner can edit this review.' }, { status: 403 })
    }

    if (parsed.data.rating !== undefined) existing.rating = parsed.data.rating
    if (parsed.data.title !== undefined) existing.title = parsed.data.title
    if (parsed.data.body !== undefined) existing.body = parsed.data.body
    if (parsed.data.hasSpoilers !== undefined) existing.hasSpoilers = parsed.data.hasSpoilers
    await existing.save()

    const ratingSummary = await recalculateMovieCommunityRating(existing.movieId)

    return NextResponse.json({
      review: {
        ...existing.toObject(),
        _id: String(existing._id),
        movieId: String(existing.movieId),
        userId: String(existing.userId),
        isOwner: true,
      },
      communityRatingAvg: ratingSummary.avg,
      communityRatingCount: ratingSummary.count,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { reviewId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return NextResponse.json({ error: 'Invalid review ID.' }, { status: 400 })
    }

    await connectDB()
    const existing = await MovieReview.findById(reviewId)
    if (!existing) {
      return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
    }
    if (String(existing.userId) !== auth.userId) {
      return NextResponse.json({ error: 'Only the review owner can delete this review.' }, { status: 403 })
    }

    const movieId = existing.movieId
    await MovieReview.deleteOne({ _id: existing._id })
    const ratingSummary = await recalculateMovieCommunityRating(movieId)

    return NextResponse.json({
      deleted: true,
      communityRatingAvg: ratingSummary.avg,
      communityRatingCount: ratingSummary.count,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
