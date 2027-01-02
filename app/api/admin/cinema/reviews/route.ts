import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import MovieComment from '@/models/entertainment/MovieComment'
import { recalculateMovieCommunityRating, slugifyMovie } from '@/lib/entertainment/cinema-sync'
import { isValidSafeUrl, recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const createAdminReviewSchema = z.object({
  movieId: z.string().trim().optional(),
  newMovie: z
    .object({
      title: z.string().trim().min(1).max(240),
      language: z
        .enum(['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'])
        .default('Telugu'),
      releaseDate: z.string().trim().max(20).default(''),
      posterUrl: z.string().trim().max(1000).default(''),
      director: z.string().trim().max(140).default('TBA'),
      genres: z.array(z.string().trim().max(40)).default([]),
      cast: z.array(z.string().trim().max(120)).default([]),
    })
    .optional(),
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(10).max(12000),
  rating: z.number().min(1).max(10),
  hasSpoilers: z.boolean().default(false),
  posterUrl: z.string().trim().max(1000).default(''),
  language: z.string().trim().max(40).default(''),
  genres: z.array(z.string().trim().max(40)).default([]),
  cast: z.array(z.string().trim().max(120)).default([]),
  director: z.string().trim().max(140).default(''),
  status: z.enum(['draft', 'scheduled', 'published', 'unpublished', 'archived']).default('published'),
  scheduledFor: z.string().datetime().nullable().optional(),
})

const patchAdminReviewSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(2).max(160).optional(),
  body: z.string().trim().min(10).max(12000).optional(),
  rating: z.number().min(1).max(10).optional(),
  hasSpoilers: z.boolean().optional(),
  posterUrl: z.string().trim().max(1000).optional(),
  language: z.string().trim().max(40).optional(),
  genres: z.array(z.string().trim().max(40)).optional(),
  cast: z.array(z.string().trim().max(120)).optional(),
  director: z.string().trim().max(140).optional(),
  status: z.enum(['draft', 'scheduled', 'published', 'unpublished', 'archived']).optional(),
  scheduledFor: z.string().datetime().nullable().optional(),
  moderationStatus: z.enum(['visible', 'flagged', 'hidden']).optional(),
  moderationNote: z.string().trim().max(1000).nullable().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    // Auto-publish scheduled reviews whose time has arrived
    const now = new Date()
    const dueScheduled = await MovieReview.find({
      status: 'scheduled',
      scheduledFor: { $lte: now },
    })
      .select('_id movieId')
      .lean()
    if (dueScheduled.length > 0) {
      await MovieReview.updateMany(
        { _id: { $in: dueScheduled.map((d) => d._id) } },
        { $set: { status: 'published', publishedAt: now } },
      )
      await Promise.all(dueScheduled.map((d) => recalculateMovieCommunityRating(d.movieId)))
    }

    const sp = req.nextUrl.searchParams
    const q = sp.get('q')?.trim() ?? ''
    const status = sp.get('status') ?? 'all'
    const authorType = sp.get('authorType') ?? 'all'
    const page = Math.max(1, Number(sp.get('page') || 1))
    const limit = Math.min(50, Math.max(1, Number(sp.get('limit') || 20)))

    const filter: Record<string, unknown> = {}
    if (status !== 'all') filter.status = status
    if (authorType === 'admin' || authorType === 'user') filter.authorType = authorType
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { movieTitle: { $regex: esc, $options: 'i' } },
        { title: { $regex: esc, $options: 'i' } },
        { userName: { $regex: esc, $options: 'i' } },
      ]
    }

    const [items, total] = await Promise.all([
      MovieReview.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      MovieReview.countDocuments(filter),
    ])

    return apiSuccess({
      items: items.map((r) => ({
        ...r,
        _id: String(r._id),
        movieId: String(r.movieId),
        userId: r.userId ? String(r.userId) : null,
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'create')
    const body = await req.json().catch(() => null)
    const parsed = createAdminReviewSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if (!isValidSafeUrl(d.posterUrl) || (d.newMovie && !isValidSafeUrl(d.newMovie.posterUrl))) {
      return badRequest('Invalid poster URL')
    }

    await connectDB()
    let movie = d.movieId && mongoose.Types.ObjectId.isValid(d.movieId)
      ? await CinemaMovie.findById(d.movieId)
      : null

    if (!movie && d.newMovie) {
      const region = ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada'].includes(d.newMovie.language)
        ? 'Indian'
        : 'International'
      const releaseYear = Number(d.newMovie.releaseDate.slice(0, 4)) || new Date().getFullYear()
      movie = await CinemaMovie.create({
        slug: slugifyMovie(d.newMovie.title),
        title: d.newMovie.title,
        originalTitle: d.newMovie.title,
        language: d.newMovie.language,
        region,
        releaseDate: d.newMovie.releaseDate,
        releaseYear,
        posterUrl: d.newMovie.posterUrl || d.posterUrl,
        director: d.newMovie.director || d.director || 'TBA',
        genres: d.newMovie.genres.length > 0 ? d.newMovie.genres : d.genres,
        cast: (d.newMovie.cast.length > 0 ? d.newMovie.cast : d.cast).map((name) => ({ name })),
        releaseStatus: 'released',
        enabled: true,
        sourceAttribution: 'Admin Curated',
        updatedBy: admin.adminId,
      })
    }

    if (!movie) {
      return badRequest('Select an existing movie or provide newMovie details.')
    }

    const scheduledDate = d.scheduledFor ? new Date(d.scheduledFor) : null
    if (d.status === 'scheduled' && (!scheduledDate || Number.isNaN(scheduledDate.getTime()))) {
      return badRequest('Valid scheduledFor timestamp is required for scheduled reviews.')
    }

    const review = await MovieReview.create({
      movieId: movie._id,
      movieSlug: movie.slug,
      movieTitle: movie.title,
      authorType: 'admin',
      adminAuthorId: admin.adminId,
      userId: null,
      userName: `${admin.name} (Editorial)`,
      userPublicId: 'ADMIN',
      rating: d.rating,
      title: d.title,
      body: d.body,
      hasSpoilers: d.hasSpoilers,
      posterUrl: d.posterUrl || movie.posterUrl,
      language: d.language || movie.language,
      genres: d.genres.length > 0 ? d.genres : movie.genres,
      cast: d.cast.length > 0 ? d.cast : movie.cast.map((c) => c.name),
      director: d.director || movie.director,
      status: d.status,
      publishedAt: d.status === 'published' ? new Date() : null,
      scheduledFor: d.status === 'scheduled' ? scheduledDate : null,
      moderationStatus: 'visible',
    })

    await recalculateMovieCommunityRating(movie._id)

    await recordCinemaAudit({
      admin,
      action: `review.${d.status}`,
      entityType: 'MovieReview',
      entityId: String(review._id),
      entityLabel: `${movie.title} — ${review.title}`,
      details: { rating: review.rating, status: review.status },
    })

    return apiSuccess(
      {
        item: {
          ...review.toObject(),
          _id: String(review._id),
          movieId: String(review.movieId),
        },
      },
      201,
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = patchAdminReviewSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if (d.posterUrl !== undefined && !isValidSafeUrl(d.posterUrl)) {
      return badRequest('Invalid poster URL')
    }

    await connectDB()
    const review = await MovieReview.findById(d.id)
    if (!review) return notFound('Review not found')

    if (d.title !== undefined) review.title = d.title
    if (d.body !== undefined) review.body = d.body
    if (d.rating !== undefined) review.rating = d.rating
    if (d.hasSpoilers !== undefined) review.hasSpoilers = d.hasSpoilers
    if (d.posterUrl !== undefined) review.posterUrl = d.posterUrl
    if (d.language !== undefined) review.language = d.language
    if (d.genres !== undefined) review.genres = d.genres
    if (d.cast !== undefined) review.cast = d.cast
    if (d.director !== undefined) review.director = d.director
    if (d.status !== undefined) {
      review.status = d.status
      if (d.status === 'published' && !review.publishedAt) {
        review.publishedAt = new Date()
      }
      if (d.status === 'scheduled' && d.scheduledFor) {
        review.scheduledFor = new Date(d.scheduledFor)
      }
    }
    if (d.moderationStatus !== undefined) {
      review.moderationStatus = d.moderationStatus
      review.moderatedBy = admin.adminId
    }
    if (d.moderationNote !== undefined) review.moderationNote = d.moderationNote

    await review.save()
    await recalculateMovieCommunityRating(review.movieId)

    await recordCinemaAudit({
      admin,
      action: 'review.updated',
      entityType: 'MovieReview',
      entityId: String(review._id),
      entityLabel: `${review.movieTitle} — ${review.title}`,
      details: { status: review.status, moderationStatus: review.moderationStatus },
    })

    return apiSuccess({
      item: {
        ...review.toObject(),
        _id: String(review._id),
        movieId: String(review.movieId),
        userId: review.userId ? String(review.userId) : null,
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
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return badRequest('Valid review id is required')

    await connectDB()
    const review = await MovieReview.findByIdAndDelete(id).lean()
    if (!review) return notFound('Review not found')

    await MovieComment.deleteMany({ reviewId: review._id })
    await recalculateMovieCommunityRating(review.movieId)

    await recordCinemaAudit({
      admin,
      action: 'review.deleted',
      entityType: 'MovieReview',
      entityId: id,
      entityLabel: `${review.movieTitle} — ${review.title}`,
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
