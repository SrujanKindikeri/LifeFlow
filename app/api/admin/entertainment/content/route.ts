import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import EntertainmentContent from '@/models/entertainment/EntertainmentContent'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

const createContentSchema = z.object({
  movieId: z.string().trim().min(2).max(120).optional(),
  title: z.string().trim().min(2).max(200),
  tagline: z.string().trim().max(300).optional(),
  overview: z.string().trim().max(2000).optional(),
  genres: z.array(z.string().trim().min(1).max(40)).min(1).max(8),
  releaseYear: z.number().int().min(1900).max(2100).default(2025),
  durationMinutes: z.number().int().min(1).max(1000).default(90),
  rating: z.number().min(0).max(10).default(8.0),
  director: z.string().trim().max(120).default('Unknown'),
  cast: z.array(z.string().trim().max(80)).max(20).optional(),
  streamUrl: z.string().url().max(1000),
  posterUrl: z.string().max(1000).optional(),
  posterGradient: z.string().max(300).optional(),
  accentColor: z.string().max(32).optional(),
  featured: z.boolean().default(false),
  enabled: z.boolean().default(true),
  provider: z.string().trim().max(80).default('licensed_catalog'),
  licenseRegion: z.string().trim().max(40).default('GLOBAL'),
})

const patchContentSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  featured: z.boolean().optional(),
  genres: z.array(z.string().trim().min(1).max(40)).min(1).max(8).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  tagline: z.string().trim().max(300).optional(),
  overview: z.string().trim().max(2000).optional(),
  moderationNotes: z.string().trim().max(1000).nullable().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const genre = req.nextUrl.searchParams.get('genre')?.trim() ?? ''
    const status = req.nextUrl.searchParams.get('status') ?? 'all'

    const filter: Record<string, unknown> = {}
    if (status === 'enabled') filter.enabled = true
    if (status === 'disabled') filter.enabled = false
    if (status === 'featured') filter.featured = true
    if (genre && genre !== 'All') filter.genres = genre
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { title: { $regex: esc, $options: 'i' } },
        { movieId: { $regex: esc, $options: 'i' } },
        { director: { $regex: esc, $options: 'i' } },
      ]
    }

    const [items, contentReports] = await Promise.all([
      EntertainmentContent.find(filter).sort({ featured: -1, updatedAt: -1 }).limit(100).lean(),
      SupportTicket.aggregate([
        {
          $match: {
            module: 'entertainment',
            targetType: 'content',
            status: { $in: ['open', 'under_review', 'waiting_for_admin', 'escalated'] },
          },
        },
        { $group: { _id: '$targetId', count: { $sum: 1 } } },
      ]),
    ])

    const reportMap = new Map<string, number>()
    for (const r of contentReports) {
      if (r._id) reportMap.set(String(r._id), r.count)
    }

    return apiSuccess({
      items: items.map((item) => ({
        ...item,
        _id: String(item._id),
        openReportCount: reportMap.get(item.movieId) ?? 0,
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'create')
    const body = await req.json().catch(() => null)
    const parsed = createContentSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid content payload')
    }

    await connectDB()
    const movieId = parsed.data.movieId || `ent-${crypto.randomBytes(4).toString('hex')}`

    const created = await EntertainmentContent.create({
      ...parsed.data,
      movieId,
      updatedBy: admin.adminId,
    })

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_created',
      module: 'entertainment',
      result: 'success',
      target: { type: 'content', id: movieId },
      metadata: { title: created.title, provider: created.provider },
    })

    return apiSuccess({ item: { ...created.toObject(), _id: created._id.toString() } }, 201)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = patchContentSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid update payload')
    }

    await connectDB()
    const existing = await EntertainmentContent.findById(parsed.data.id)
    if (!existing) return notFound('Content listing not found')

    const prevEnabled = existing.enabled
    const updates: Record<string, unknown> = { updatedBy: admin.adminId }
    if (typeof parsed.data.enabled === 'boolean') updates.enabled = parsed.data.enabled
    if (typeof parsed.data.featured === 'boolean') updates.featured = parsed.data.featured
    if (parsed.data.genres) updates.genres = parsed.data.genres
    if (parsed.data.title) updates.title = parsed.data.title
    if (parsed.data.tagline !== undefined) updates.tagline = parsed.data.tagline
    if (parsed.data.overview !== undefined) updates.overview = parsed.data.overview
    if (parsed.data.moderationNotes !== undefined) updates.moderationNotes = parsed.data.moderationNotes

    const updated = await EntertainmentContent.findByIdAndUpdate(
      existing._id,
      { $set: updates },
      { new: true },
    ).lean()

    const action =
      typeof parsed.data.enabled === 'boolean' && parsed.data.enabled !== prevEnabled
        ? 'entertainment_content_toggled'
        : 'entertainment_content_updated'

    await writeAuditLog({
      actor: admin,
      action,
      module: 'entertainment',
      result: 'success',
      target: { type: 'content', id: existing.movieId },
      metadata: {
        previousEnabled: prevEnabled,
        newEnabled: updates.enabled ?? prevEnabled,
        featured: updates.featured ?? existing.featured,
      },
    })

    return apiSuccess({ item: updated ? { ...updated, _id: String(updated._id) } : null })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
