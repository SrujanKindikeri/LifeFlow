import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import { slugifyMovie } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

const createMovieSchema = z.object({
  title: z.string().trim().min(1).max(240),
  language: z
    .enum(['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'])
    .default('Telugu'),
  releaseDate: z.string().trim().max(20).default(''),
  releaseStatus: z.enum(['upcoming', 'in_theaters', 'ott', 'released']).default('upcoming'),
  ottPlatform: z.string().trim().max(80).default(''),
  director: z.string().trim().max(140).default('TBA'),
  genres: z.array(z.string().trim().max(40)).default([]),
  overview: z.string().trim().max(4000).default(''),
  posterUrl: z.string().trim().max(1000).default(''),
  trailerUrl: z.string().trim().max(1000).default(''),
  featured: z.boolean().default(false),
})

const patchMovieSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(240).optional(),
  releaseDate: z.string().trim().max(20).optional(),
  releaseStatus: z.enum(['upcoming', 'in_theaters', 'ott', 'released']).optional(),
  ottPlatform: z.string().trim().max(80).optional(),
  director: z.string().trim().max(140).optional(),
  posterUrl: z.string().trim().max(1000).optional(),
  trailerUrl: z.string().trim().max(1000).optional(),
  featured: z.boolean().optional(),
  enabled: z.boolean().optional(),
  boxOffice: z
    .object({
      domesticCollection: z.number().nullable().optional(),
      worldwideCollection: z.number().nullable().optional(),
      openingDayCollection: z.number().nullable().optional(),
      budget: z.number().nullable().optional(),
      currency: z.string().trim().max(12).optional(),
      isEstimate: z.boolean().optional(),
      sourceName: z.string().trim().max(120).optional(),
    })
    .optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const language = req.nextUrl.searchParams.get('language')?.trim() ?? 'All'
    const filter: Record<string, unknown> = {}
    if (language && language !== 'All') filter.language = language
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { title: { $regex: esc, $options: 'i' } },
        { director: { $regex: esc, $options: 'i' } },
      ]
    }

    const items = await CinemaMovie.find(filter)
      .sort({ featured: -1, updatedAt: -1 })
      .limit(100)
      .lean()

    return apiSuccess({
      items: items.map((m) => ({ ...m, _id: String(m._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'create')
    const body = await req.json().catch(() => null)
    const parsed = createMovieSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    await connectDB()
    const d = parsed.data
    const region = ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada'].includes(d.language)
      ? 'Indian'
      : 'International'
    const releaseYear = Number(d.releaseDate.slice(0, 4)) || new Date().getFullYear()

    const created = await CinemaMovie.create({
      slug: slugifyMovie(d.title),
      title: d.title,
      originalTitle: d.title,
      overview: d.overview,
      posterUrl: d.posterUrl,
      trailerUrl: d.trailerUrl,
      releaseDate: d.releaseDate,
      releaseYear,
      language: d.language,
      region,
      genres: d.genres,
      director: d.director,
      releaseStatus: d.releaseStatus,
      ottPlatform: d.ottPlatform,
      featured: d.featured,
      enabled: true,
      adminEditedReleaseDate: Boolean(d.releaseDate),
      sourceAttribution: 'Admin Curated',
      updatedBy: admin.adminId,
    })

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_created',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_movie', id: String(created._id) },
      metadata: { title: created.title, language: created.language },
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
    const parsed = patchMovieSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    await connectDB()
    const doc = await CinemaMovie.findById(parsed.data.id)
    if (!doc) return notFound('Cinema movie not found')

    if (parsed.data.title !== undefined) doc.title = parsed.data.title
    if (parsed.data.releaseDate !== undefined) {
      doc.releaseDate = parsed.data.releaseDate
      doc.adminEditedReleaseDate = true
      const yr = Number(parsed.data.releaseDate.slice(0, 4))
      if (yr >= 1900 && yr <= 2100) doc.releaseYear = yr
    }
    if (parsed.data.releaseStatus !== undefined) doc.releaseStatus = parsed.data.releaseStatus
    if (parsed.data.ottPlatform !== undefined) doc.ottPlatform = parsed.data.ottPlatform
    if (parsed.data.director !== undefined) doc.director = parsed.data.director
    if (parsed.data.posterUrl !== undefined) doc.posterUrl = parsed.data.posterUrl
    if (parsed.data.trailerUrl !== undefined) doc.trailerUrl = parsed.data.trailerUrl
    if (parsed.data.featured !== undefined) doc.featured = parsed.data.featured
    if (parsed.data.enabled !== undefined) doc.enabled = parsed.data.enabled
    if (parsed.data.boxOffice) {
      doc.boxOfficeOverride = true
      doc.boxOffice = {
        domesticCollection:
          parsed.data.boxOffice.domesticCollection ?? doc.boxOffice?.domesticCollection ?? null,
        worldwideCollection:
          parsed.data.boxOffice.worldwideCollection ?? doc.boxOffice?.worldwideCollection ?? null,
        openingDayCollection:
          parsed.data.boxOffice.openingDayCollection ?? doc.boxOffice?.openingDayCollection ?? null,
        budget: parsed.data.boxOffice.budget ?? doc.boxOffice?.budget ?? null,
        currency: parsed.data.boxOffice.currency ?? doc.boxOffice?.currency ?? 'USD',
        isEstimate: parsed.data.boxOffice.isEstimate ?? doc.boxOffice?.isEstimate ?? true,
        sourceName: parsed.data.boxOffice.sourceName ?? doc.boxOffice?.sourceName ?? 'Admin Verified',
        reportedAt: new Date(),
      }
    }
    doc.updatedBy = admin.adminId
    await doc.save()

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_updated',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_movie', id: String(doc._id) },
      metadata: { title: doc.title, featured: doc.featured, enabled: doc.enabled },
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
    if (!id) return badRequest('Movie id is required')

    await connectDB()
    const deleted = await CinemaMovie.findByIdAndDelete(id).lean()
    if (!deleted) return notFound('Cinema movie not found')

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_deleted',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_movie', id },
      metadata: { title: deleted.title },
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
