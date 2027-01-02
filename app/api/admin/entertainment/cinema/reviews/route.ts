import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import MovieReview from '@/models/entertainment/MovieReview'
import { recalculateMovieCommunityRating } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

const patchReviewSchema = z.object({
  id: z.string().min(1),
  moderationStatus: z.enum(['visible', 'flagged', 'hidden']),
  moderationNote: z.string().trim().max(1000).nullable().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status') ?? 'all'
    const filter: Record<string, unknown> = {}
    if (status === 'flagged') {
      filter.$or = [{ moderationStatus: 'flagged' }, { reportCount: { $gt: 0 } }]
    } else if (status === 'hidden') {
      filter.moderationStatus = 'hidden'
    } else if (status === 'visible') {
      filter.moderationStatus = 'visible'
    }

    const items = await MovieReview.find(filter)
      .sort({ reportCount: -1, createdAt: -1 })
      .limit(100)
      .lean()

    return apiSuccess({
      items: items.map((r) => ({
        ...r,
        _id: String(r._id),
        movieId: String(r.movieId),
        userId: String(r.userId),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = patchReviewSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    await connectDB()
    const review = await MovieReview.findById(parsed.data.id)
    if (!review) return notFound('Review not found')

    review.moderationStatus = parsed.data.moderationStatus
    if (parsed.data.moderationNote !== undefined) {
      review.moderationNote = parsed.data.moderationNote
    }
    review.moderatedBy = admin.adminId
    await review.save()

    await recalculateMovieCommunityRating(review.movieId)

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_updated',
      module: 'entertainment',
      result: 'success',
      target: { type: 'movie_review', id: String(review._id) },
      metadata: { status: review.moderationStatus, movieTitle: review.movieTitle },
    })

    return apiSuccess({
      item: {
        ...review.toObject(),
        _id: String(review._id),
        movieId: String(review.movieId),
        userId: String(review.userId),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    if (!id) return badRequest('Review id is required')

    await connectDB()
    const review = await MovieReview.findByIdAndDelete(id).lean()
    if (!review) return notFound('Review not found')

    await recalculateMovieCommunityRating(review.movieId)

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_deleted',
      module: 'entertainment',
      result: 'success',
      target: { type: 'movie_review', id },
      metadata: { movieTitle: review.movieTitle, userName: review.userName },
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
