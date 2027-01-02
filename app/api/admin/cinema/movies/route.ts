import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieInterest from '@/models/entertainment/MovieInterest'
import { slugifyMovie } from '@/lib/entertainment/cinema-sync'
import { isValidSafeUrl, recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const movieCreateSchema = z.object({
  title: z.string().trim().min(1).max(240),
  language: z
    .enum(['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'])
    .default('Telugu'),
  industry: z.string().trim().max(80).default(''),
  releaseDate: z.string().trim().max(20).default(''),
  releaseStatus: z
    .enum(['upcoming', 'in_theaters', 'ott', 'released', 'delayed', 'cancelled'])
    .default('upcoming'),
  ottPlatform: z.string().trim().max(80).default(''),
  director: z.string().trim().max(140).default('TBA'),
  cast: z.array(z.string().trim().max(120)).default([]),
  genres: z.array(z.string().trim().max(40)).default([]),
  overview: z.string().trim().max(4000).default(''),
  posterUrl: z.string().trim().max(1000).default(''),
  trailerUrl: z.string().trim().max(1000).default(''),
  featured: z.boolean().default(false),
})

const moviePatchSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(240).optional(),
  language: z
    .enum(['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'])
    .optional(),
  industry: z.string().trim().max(80).optional(),
  releaseDate: z.string().trim().max(20).optional(),
  releaseStatus: z
    .enum(['upcoming', 'in_theaters', 'ott', 'released', 'delayed', 'cancelled'])
    .optional(),
  ottPlatform: z.string().trim().max(80).optional(),
  director: z.string().trim().max(140).optional(),
  cast: z.array(z.string().trim().max(120)).optional(),
  genres: z.array(z.string().trim().max(40)).optional(),
  overview: z.string().trim().max(4000).optional(),
  posterUrl: z.string().trim().max(1000).optional(),
  trailerUrl: z.string().trim().max(1000).optional(),
  featured: z.boolean().optional(),
  enabled: z.boolean().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const sp = req.nextUrl.searchParams
    const movieId = sp.get('movieId')

    if (movieId && mongoose.Types.ObjectId.isValid(movieId)) {
      const oid = new mongoose.Types.ObjectId(movieId)
      const [movie, growthAgg] = await Promise.all([
        CinemaMovie.findById(oid).lean(),
        MovieInterest.aggregate([
          { $match: { movieId: oid } },
          {
            $group: {
              _id: {
                date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                type: '$interestType',
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { '_id.date': 1 } },
        ]),
      ])
      if (!movie) return notFound('Movie not found')
      return apiSuccess({
        movie: { ...movie, _id: String(movie._id) },
        interestGrowth: growthAgg.map((g) => ({
          date: g._id.date,
          type: g._id.type,
          count: g.count,
        })),
      })
    }

    const q = sp.get('q')?.trim() ?? ''
    const language = sp.get('language') ?? 'All'
    const status = sp.get('status') ?? 'all'
    const page = Math.max(1, Number(sp.get('page') || 1))
    const limit = Math.min(200, Math.max(1, Number(sp.get('limit') || 20)))

    const filter: Record<string, unknown> = {}
    if (language !== 'All') filter.language = language
    if (status !== 'all') filter.releaseStatus = status
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { title: { $regex: esc, $options: 'i' } },
        { director: { $regex: esc, $options: 'i' } },
        { industry: { $regex: esc, $options: 'i' } },
      ]
    }

    const [items, total] = await Promise.all([
      CinemaMovie.find(filter)
        .sort({ featured: -1, interestedCount: -1, releaseDate: 1, updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CinemaMovie.countDocuments(filter),
    ])

    return apiSuccess({
      items: items.map((m) => ({ ...m, _id: String(m._id) })),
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
    const parsed = movieCreateSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if (!isValidSafeUrl(d.posterUrl) || !isValidSafeUrl(d.trailerUrl)) {
      return badRequest('Invalid poster or trailer URL')
    }

    await connectDB()
    const region = ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada'].includes(d.language)
      ? 'Indian'
      : 'International'
    const releaseYear = Number(d.releaseDate.slice(0, 4)) || new Date().getFullYear()

    const created = await CinemaMovie.create({
      slug: slugifyMovie(d.title),
      title: d.title,
      originalTitle: d.title,
      language: d.language,
      industry: d.industry,
      region,
      releaseDate: d.releaseDate,
      releaseYear,
      releaseStatus: d.releaseStatus,
      ottPlatform: d.ottPlatform,
      director: d.director,
      cast: d.cast.map((name) => ({ name })),
      genres: d.genres,
      overview: d.overview,
      posterUrl: d.posterUrl,
      trailerUrl: d.trailerUrl,
      featured: d.featured,
      enabled: true,
      adminEditedReleaseDate: Boolean(d.releaseDate),
      sourceAttribution: 'Admin Curated',
      updatedBy: admin.adminId,
    })

    await recordCinemaAudit({
      admin,
      action: 'movie.created',
      entityType: 'CinemaMovie',
      entityId: String(created._id),
      entityLabel: created.title,
      details: { language: created.language, releaseStatus: created.releaseStatus },
    })

    return apiSuccess({ item: { ...created.toObject(), _id: String(created._id) } }, 201)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = moviePatchSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if ((d.posterUrl !== undefined && !isValidSafeUrl(d.posterUrl)) ||
        (d.trailerUrl !== undefined && !isValidSafeUrl(d.trailerUrl))) {
      return badRequest('Invalid poster or trailer URL')
    }

    await connectDB()
    const doc = await CinemaMovie.findById(d.id)
    if (!doc) return notFound('Movie not found')

    if (d.title !== undefined) doc.title = d.title
    if (d.language !== undefined) {
      doc.language = d.language
      doc.region = ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada'].includes(d.language)
        ? 'Indian'
        : 'International'
    }
    if (d.industry !== undefined) doc.industry = d.industry
    if (d.releaseDate !== undefined) {
      doc.releaseDate = d.releaseDate
      doc.adminEditedReleaseDate = true
      const yr = Number(d.releaseDate.slice(0, 4))
      if (yr >= 1900 && yr <= 2100) doc.releaseYear = yr
    }
    if (d.releaseStatus !== undefined) doc.releaseStatus = d.releaseStatus
    if (d.ottPlatform !== undefined) doc.ottPlatform = d.ottPlatform
    if (d.director !== undefined) doc.director = d.director
    if (d.cast !== undefined) doc.cast = d.cast.map((name) => ({ name }))
    if (d.genres !== undefined) doc.genres = d.genres
    if (d.overview !== undefined) doc.overview = d.overview
    if (d.posterUrl !== undefined) doc.posterUrl = d.posterUrl
    if (d.trailerUrl !== undefined) doc.trailerUrl = d.trailerUrl
    if (d.featured !== undefined) doc.featured = d.featured
    if (d.enabled !== undefined) doc.enabled = d.enabled
    doc.updatedBy = admin.adminId
    await doc.save()

    await recordCinemaAudit({
      admin,
      action: 'movie.updated',
      entityType: 'CinemaMovie',
      entityId: String(doc._id),
      entityLabel: doc.title,
      details: { releaseStatus: doc.releaseStatus, featured: doc.featured },
    })

    return apiSuccess({ item: { ...doc.toObject(), _id: String(doc._id) } })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return badRequest('Valid movie id is required')

    await connectDB()
    const deleted = await CinemaMovie.findByIdAndDelete(id).lean()
    if (!deleted) return notFound('Movie not found')

    await recordCinemaAudit({
      admin,
      action: 'movie.deleted',
      entityType: 'CinemaMovie',
      entityId: id,
      entityLabel: deleted.title,
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
