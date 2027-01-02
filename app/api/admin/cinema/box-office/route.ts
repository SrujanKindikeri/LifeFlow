import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, conflict, notFound } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import BoxOfficeRecord from '@/models/entertainment/BoxOfficeRecord'
import { recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const createBoxOfficeSchema = z.object({
  movieId: z.string().min(1),
  amount: z.number().min(0),
  currency: z.string().trim().min(1).max(12).default('INR'),
  territory: z.enum(['domestic', 'worldwide', 'overseas']),
  period: z.enum(['today', 'opening_day', 'first_week', 'weekend', 'total']),
  budget: z.number().min(0).nullable().optional(),
  reportingDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceName: z.string().trim().min(2).max(140),
  verificationStatus: z.enum(['verified', 'estimate']).default('estimate'),
  notes: z.string().trim().max(600).default(''),
})

const patchBoxOfficeSchema = z.object({
  id: z.string().min(1),
  amount: z.number().min(0).optional(),
  currency: z.string().trim().min(1).max(12).optional(),
  territory: z.enum(['domestic', 'worldwide', 'overseas']).optional(),
  period: z.enum(['today', 'opening_day', 'first_week', 'weekend', 'total']).optional(),
  budget: z.number().min(0).nullable().optional(),
  reportingDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sourceName: z.string().trim().min(2).max(140).optional(),
  verificationStatus: z.enum(['verified', 'estimate']).optional(),
  archived: z.boolean().optional(),
  notes: z.string().trim().max(600).optional(),
})

async function syncMovieSummaryFromBoxOffice(movieId: mongoose.Types.ObjectId) {
  const activeRecords = await BoxOfficeRecord.find({ movieId, archived: false })
    .sort({ reportingDate: -1, updatedAt: -1 })
    .lean()
  if (activeRecords.length === 0) return

  // Pick latest record per territory/period without ever summing domestic + worldwide
  const latestDomestic = activeRecords.find(
    (r) => r.territory === 'domestic' && (r.period === 'total' || r.period === 'first_week' || r.period === 'weekend' || r.period === 'today'),
  )
  const latestWorldwide = activeRecords.find((r) => r.territory === 'worldwide')
  const latestOpening = activeRecords.find((r) => r.period === 'opening_day')
  const latestBudget = activeRecords.find((r) => r.budget !== null && r.budget > 0)
  const primary = latestWorldwide || latestDomestic || activeRecords[0]

  await CinemaMovie.updateOne(
    { _id: movieId },
    {
      $set: {
        boxOfficeOverride: true,
        boxOffice: {
          domesticCollection: latestDomestic?.amount ?? null,
          worldwideCollection: latestWorldwide?.amount ?? null,
          openingDayCollection: latestOpening?.amount ?? null,
          budget: latestBudget?.budget ?? null,
          currency: primary.currency,
          isEstimate: primary.verificationStatus !== 'verified',
          sourceName: primary.sourceName,
          reportedAt: new Date(primary.reportingDate),
        },
      },
    },
  )
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const sp = req.nextUrl.searchParams
    const includeArchived = sp.get('includeArchived') === 'true'
    const territory = sp.get('territory') ?? 'all'
    const language = sp.get('language') ?? 'All'
    const movieId = sp.get('movieId')
    const page = Math.max(1, Number(sp.get('page') || 1))
    const limit = Math.min(50, Math.max(1, Number(sp.get('limit') || 25)))

    const filter: Record<string, unknown> = {}
    if (!includeArchived) filter.archived = false
    if (territory !== 'all') filter.territory = territory
    if (language !== 'All') filter.language = language
    if (movieId && mongoose.Types.ObjectId.isValid(movieId)) {
      filter.movieId = new mongoose.Types.ObjectId(movieId)
    }

    const [items, total] = await Promise.all([
      BoxOfficeRecord.find(filter)
        .sort({ reportingDate: -1, amount: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      BoxOfficeRecord.countDocuments(filter),
    ])

    return apiSuccess({
      items: items.map((r) => ({ ...r, _id: String(r._id), movieId: String(r.movieId) })),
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
    const parsed = createBoxOfficeSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if (!mongoose.Types.ObjectId.isValid(d.movieId)) return badRequest('Valid movieId is required')

    await connectDB()
    const movie = await CinemaMovie.findById(d.movieId).lean()
    if (!movie) return notFound('Movie not found')

    const existingDuplicate = await BoxOfficeRecord.findOne({
      movieId: movie._id,
      territory: d.territory,
      period: d.period,
      reportingDate: d.reportingDate,
      archived: false,
    })
      .select('_id')
      .lean()
    if (existingDuplicate) {
      return conflict(
        `A ${d.territory} ${d.period.replace(/_/g, ' ')} record already exists for ${movie.title} on ${d.reportingDate}. Edit the existing record or choose a different reporting date.`,
      )
    }

    const created = await BoxOfficeRecord.create({
      movieId: movie._id,
      movieSlug: movie.slug,
      movieTitle: movie.title,
      industry: movie.industry || movie.region,
      language: movie.language,
      amount: d.amount,
      currency: d.currency,
      territory: d.territory,
      period: d.period,
      budget: d.budget ?? null,
      reportingDate: d.reportingDate,
      sourceName: d.sourceName,
      verificationStatus: d.verificationStatus,
      archived: false,
      notes: d.notes,
      updatedBy: admin.adminId,
    })

    await syncMovieSummaryFromBoxOffice(movie._id)

    await recordCinemaAudit({
      admin,
      action: 'boxoffice.created',
      entityType: 'BoxOfficeRecord',
      entityId: String(created._id),
      entityLabel: `${movie.title} (${d.territory}/${d.period})`,
      details: { amount: d.amount, currency: d.currency, verificationStatus: d.verificationStatus },
    })

    return apiSuccess(
      { item: { ...created.toObject(), _id: String(created._id), movieId: String(created.movieId) } },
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
    const parsed = patchBoxOfficeSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    await connectDB()
    const rec = await BoxOfficeRecord.findById(d.id)
    if (!rec) return notFound('Box office record not found')

    if (d.amount !== undefined) rec.amount = d.amount
    if (d.currency !== undefined) rec.currency = d.currency
    if (d.territory !== undefined) rec.territory = d.territory
    if (d.period !== undefined) rec.period = d.period
    if (d.budget !== undefined) rec.budget = d.budget
    if (d.reportingDate !== undefined) rec.reportingDate = d.reportingDate
    if (d.sourceName !== undefined) rec.sourceName = d.sourceName
    if (d.verificationStatus !== undefined) rec.verificationStatus = d.verificationStatus
    if (d.archived !== undefined) rec.archived = d.archived
    if (d.notes !== undefined) rec.notes = d.notes
    rec.updatedBy = admin.adminId
    await rec.save()

    await syncMovieSummaryFromBoxOffice(rec.movieId)

    await recordCinemaAudit({
      admin,
      action: 'boxoffice.updated',
      entityType: 'BoxOfficeRecord',
      entityId: String(rec._id),
      entityLabel: `${rec.movieTitle} (${rec.territory}/${rec.period})`,
      details: { verificationStatus: rec.verificationStatus, archived: rec.archived },
    })

    return apiSuccess({
      item: { ...rec.toObject(), _id: String(rec._id), movieId: String(rec.movieId) },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return badRequest('Valid record id is required')

    await connectDB()
    const rec = await BoxOfficeRecord.findByIdAndUpdate(
      id,
      { $set: { archived: true, updatedBy: admin.adminId } },
      { returnDocument: 'after' },
    ).lean()
    if (!rec) return notFound('Box office record not found')

    await syncMovieSummaryFromBoxOffice(rec.movieId)

    await recordCinemaAudit({
      admin,
      action: 'boxoffice.archived',
      entityType: 'BoxOfficeRecord',
      entityId: id,
      entityLabel: `${rec.movieTitle} (${rec.territory}/${rec.period})`,
    })

    return apiSuccess({ archived: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
