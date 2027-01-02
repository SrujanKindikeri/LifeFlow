import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'

export const dynamic = 'force-dynamic'

const patchNewsSchema = z.object({
  id: z.string().min(1),
  moderationStatus: z.enum(['approved', 'hidden']).optional(),
  featured: z.boolean().optional(),
  moderationNote: z.string().trim().max(1000).nullable().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status') ?? 'all'
    const filter: Record<string, unknown> = {}
    if (status === 'approved' || status === 'hidden') filter.moderationStatus = status

    const items = await CinemaNewsArticle.find(filter)
      .sort({ featured: -1, publishedAt: -1 })
      .limit(100)
      .lean()

    return apiSuccess({
      items: items.map((n) => ({ ...n, _id: String(n._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = patchNewsSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    await connectDB()
    const article = await CinemaNewsArticle.findById(parsed.data.id)
    if (!article) return notFound('Article not found')

    if (parsed.data.moderationStatus !== undefined) {
      article.moderationStatus = parsed.data.moderationStatus
    }
    if (parsed.data.featured !== undefined) article.featured = parsed.data.featured
    if (parsed.data.moderationNote !== undefined) {
      article.moderationNote = parsed.data.moderationNote
    }
    article.moderatedBy = admin.adminId
    await article.save()

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_updated',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_news', id: String(article._id) },
      metadata: { title: article.title, status: article.moderationStatus, featured: article.featured },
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
    if (!id) return badRequest('Article id is required')

    await connectDB()
    const deleted = await CinemaNewsArticle.findByIdAndDelete(id).lean()
    if (!deleted) return notFound('Article not found')

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_deleted',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_news', id },
      metadata: { title: deleted.title },
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
