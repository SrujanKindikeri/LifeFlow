import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import ArticleComment from '@/models/entertainment/ArticleComment'
import { isValidSafeUrl, recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const NEWS_CATEGORIES = [
  'announcements',
  'casting',
  'celebrities',
  'production',
  'release_dates',
  'ott',
  'box_office',
  'awards',
  'industry',
] as const

const createArticleSchema = z.object({
  title: z.string().trim().min(3).max(400),
  summary: z.string().trim().max(2000).default(''),
  body: z.string().trim().max(15000).default(''),
  category: z.enum(NEWS_CATEGORIES).default('announcements'),
  sourceName: z.string().trim().min(2).max(140),
  url: z.string().trim().url().max(1000),
  imageUrl: z.string().trim().max(1000).default(''),
  status: z.enum(['draft', 'scheduled', 'published', 'archived']).default('published'),
  scheduledFor: z.string().datetime().nullable().optional(),
  featured: z.boolean().default(false),
})

const patchArticleSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(3).max(400).optional(),
  summary: z.string().trim().max(2000).optional(),
  body: z.string().trim().max(15000).optional(),
  category: z.enum(NEWS_CATEGORIES).optional(),
  sourceName: z.string().trim().min(2).max(140).optional(),
  url: z.string().trim().url().max(1000).optional(),
  imageUrl: z.string().trim().max(1000).optional(),
  status: z.enum(['draft', 'scheduled', 'published', 'archived']).optional(),
  scheduledFor: z.string().datetime().nullable().optional(),
  moderationStatus: z.enum(['approved', 'hidden']).optional(),
  featured: z.boolean().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const now = new Date()
    await CinemaNewsArticle.updateMany(
      { status: 'scheduled', scheduledFor: { $lte: now } },
      { $set: { status: 'published', publishedAt: now } },
    )

    const sp = req.nextUrl.searchParams
    const q = sp.get('q')?.trim() ?? ''
    const category = sp.get('category') ?? 'all'
    const status = sp.get('status') ?? 'all'
    const page = Math.max(1, Number(sp.get('page') || 1))
    const limit = Math.min(50, Math.max(1, Number(sp.get('limit') || 20)))

    const filter: Record<string, unknown> = {}
    if (category !== 'all') filter.category = category
    if (status !== 'all') filter.status = status
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { title: { $regex: esc, $options: 'i' } },
        { sourceName: { $regex: esc, $options: 'i' } },
      ]
    }

    const [items, total] = await Promise.all([
      CinemaNewsArticle.find(filter)
        .sort({ featured: -1, publishedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CinemaNewsArticle.countDocuments(filter),
    ])

    return apiSuccess({
      items: items.map((a) => ({ ...a, _id: String(a._id) })),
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
    const parsed = createArticleSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if (!isValidSafeUrl(d.url) || !isValidSafeUrl(d.imageUrl)) {
      return badRequest('Invalid article or image URL')
    }

    const scheduledDate = d.scheduledFor ? new Date(d.scheduledFor) : null
    if (d.status === 'scheduled' && (!scheduledDate || Number.isNaN(scheduledDate.getTime()))) {
      return badRequest('Valid scheduledFor timestamp is required for scheduled articles.')
    }

    await connectDB()
    const externalId = crypto.createHash('sha256').update(d.url).digest('hex').slice(0, 40)

    const created = await CinemaNewsArticle.create({
      externalId,
      title: d.title,
      summary: d.summary,
      body: d.body,
      url: d.url,
      sourceName: d.sourceName,
      category: d.category,
      imageUrl: d.imageUrl,
      authorType: 'admin',
      adminAuthorId: admin.adminId,
      status: d.status,
      scheduledFor: d.status === 'scheduled' ? scheduledDate : null,
      publishedAt: d.status === 'scheduled' && scheduledDate ? scheduledDate : new Date(),
      moderationStatus: 'approved',
      featured: d.featured,
      syncedAt: new Date(),
    })

    await recordCinemaAudit({
      admin,
      action: `article.${d.status}`,
      entityType: 'CinemaNewsArticle',
      entityId: String(created._id),
      entityLabel: created.title,
      details: { sourceName: created.sourceName, category: created.category },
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
    const parsed = patchArticleSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    const d = parsed.data
    if ((d.url !== undefined && !isValidSafeUrl(d.url)) ||
        (d.imageUrl !== undefined && !isValidSafeUrl(d.imageUrl))) {
      return badRequest('Invalid article or image URL')
    }

    await connectDB()
    const article = await CinemaNewsArticle.findById(d.id)
    if (!article) return notFound('Article not found')

    if (d.title !== undefined) article.title = d.title
    if (d.summary !== undefined) article.summary = d.summary
    if (d.body !== undefined) article.body = d.body
    if (d.category !== undefined) article.category = d.category
    if (d.sourceName !== undefined) article.sourceName = d.sourceName
    if (d.url !== undefined) article.url = d.url
    if (d.imageUrl !== undefined) article.imageUrl = d.imageUrl
    if (d.status !== undefined) {
      article.status = d.status
      if (d.status === 'published') article.publishedAt = new Date()
      if (d.status === 'scheduled' && d.scheduledFor) article.scheduledFor = new Date(d.scheduledFor)
    }
    if (d.moderationStatus !== undefined) {
      article.moderationStatus = d.moderationStatus
      article.moderatedBy = admin.adminId
    }
    if (d.featured !== undefined) article.featured = d.featured
    await article.save()

    await recordCinemaAudit({
      admin,
      action: 'article.updated',
      entityType: 'CinemaNewsArticle',
      entityId: String(article._id),
      entityLabel: article.title,
      details: { status: article.status, moderationStatus: article.moderationStatus },
    })

    return apiSuccess({ item: { ...article.toObject(), _id: String(article._id) } })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return badRequest('Valid article id is required')

    await connectDB()
    const deleted = await CinemaNewsArticle.findByIdAndDelete(id).lean()
    if (!deleted) return notFound('Article not found')

    await ArticleComment.deleteMany({ articleId: deleted._id })

    await recordCinemaAudit({
      admin,
      action: 'article.deleted',
      entityType: 'CinemaNewsArticle',
      entityId: id,
      entityLabel: deleted.title,
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
