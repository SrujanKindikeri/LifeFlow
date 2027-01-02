import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import MovieComment from '@/models/entertainment/MovieComment'
import ArticleComment from '@/models/entertainment/ArticleComment'
import ContentReport from '@/models/entertainment/ContentReport'
import CinemaCommentBan from '@/models/entertainment/CinemaCommentBan'
import CinemaAuditLog from '@/models/entertainment/CinemaAuditLog'
import { recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const moderationPatchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('moderate_comment'),
    commentType: z.enum(['movie_comment', 'article_comment']),
    id: z.string().min(1),
    moderationStatus: z.enum(['visible', 'hidden']),
    moderationNote: z.string().trim().max(1000).optional(),
  }),
  z.object({
    action: z.literal('resolve_report'),
    id: z.string().min(1),
    status: z.enum(['resolved', 'dismissed']),
    resolutionNote: z.string().trim().max(1000).optional(),
  }),
  z.object({
    action: z.literal('suspend_user_comments'),
    userId: z.string().min(1),
    userName: z.string().trim().max(140).default('User'),
    reason: z.string().trim().min(3).max(600),
    durationHours: z.number().min(1).max(24 * 365).nullable().optional(),
  }),
  z.object({
    action: z.literal('unsuspend_user_comments'),
    userId: z.string().min(1),
  }),
])

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const status = req.nextUrl.searchParams.get('status') ?? 'all'
    const commentFilter: Record<string, unknown> = {}
    if (status === 'reported') commentFilter.reportCount = { $gt: 0 }
    else if (status === 'hidden') commentFilter.moderationStatus = 'hidden'
    else if (status === 'visible') commentFilter.moderationStatus = 'visible'

    const [movieComments, articleComments, reports, bans, auditLogs] = await Promise.all([
      MovieComment.find(commentFilter).sort({ reportCount: -1, createdAt: -1 }).limit(60).lean(),
      ArticleComment.find(commentFilter).sort({ reportCount: -1, createdAt: -1 }).limit(60).lean(),
      ContentReport.find({}).sort({ status: 1, createdAt: -1 }).limit(60).lean(),
      CinemaCommentBan.find({ active: true }).sort({ updatedAt: -1 }).limit(40).lean(),
      CinemaAuditLog.find({}).sort({ createdAt: -1 }).limit(50).lean(),
    ])

    return apiSuccess({
      movieComments: movieComments.map((c) => ({
        ...c,
        _id: String(c._id),
        reviewId: String(c.reviewId),
        movieId: String(c.movieId),
        userId: String(c.userId),
      })),
      articleComments: articleComments.map((c) => ({
        ...c,
        _id: String(c._id),
        articleId: String(c.articleId),
        userId: String(c.userId),
      })),
      reports: reports.map((r) => ({
        ...r,
        _id: String(r._id),
        targetId: String(r.targetId),
        reporterUserId: String(r.reporterUserId),
      })),
      bans: bans.map((b) => ({
        ...b,
        _id: String(b._id),
        userId: String(b.userId),
      })),
      auditLogs: auditLogs.map((a) => ({ ...a, _id: String(a._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = moderationPatchSchema.safeParse(body)
    if (!parsed.success) return badRequest(parsed.error.issues[0].message)

    await connectDB()
    const d = parsed.data

    if (d.action === 'moderate_comment') {
      if (!mongoose.Types.ObjectId.isValid(d.id)) return badRequest('Invalid comment id')
      if (d.commentType === 'movie_comment') {
        const doc = await MovieComment.findByIdAndUpdate(
          d.id,
          {
            $set: {
              moderationStatus: d.moderationStatus,
              moderationNote: d.moderationNote ?? null,
              moderatedBy: admin.adminId,
            },
          },
          { returnDocument: 'after' },
        ).lean()
        if (!doc) return notFound('Comment not found')
      } else {
        const doc = await ArticleComment.findByIdAndUpdate(
          d.id,
          {
            $set: {
              moderationStatus: d.moderationStatus,
              moderationNote: d.moderationNote ?? null,
              moderatedBy: admin.adminId,
            },
          },
          { returnDocument: 'after' },
        ).lean()
        if (!doc) return notFound('Comment not found')
      }

      await recordCinemaAudit({
        admin,
        action: `comment.${d.moderationStatus}`,
        entityType: d.commentType,
        entityId: d.id,
      })
      return apiSuccess({ updated: true })
    }

    if (d.action === 'resolve_report') {
      const report = await ContentReport.findByIdAndUpdate(
        d.id,
        {
          $set: {
            status: d.status,
            resolutionNote: d.resolutionNote ?? null,
            resolvedBy: admin.adminId,
            resolvedAt: new Date(),
          },
        },
        { returnDocument: 'after' },
      ).lean()
      if (!report) return notFound('Report not found')

      await recordCinemaAudit({
        admin,
        action: `report.${d.status}`,
        entityType: 'ContentReport',
        entityId: d.id,
        entityLabel: report.targetTitle,
      })
      return apiSuccess({ updated: true })
    }

    if (d.action === 'suspend_user_comments') {
      if (!mongoose.Types.ObjectId.isValid(d.userId)) return badRequest('Invalid userId')
      const suspendedUntil = d.durationHours
        ? new Date(Date.now() + d.durationHours * 3_600_000)
        : null
      await CinemaCommentBan.findOneAndUpdate(
        { userId: new mongoose.Types.ObjectId(d.userId) },
        {
          $set: {
            userName: d.userName,
            reason: d.reason,
            suspendedUntil,
            active: true,
            bannedBy: admin.adminId,
          },
        },
        { upsert: true },
      )
      await recordCinemaAudit({
        admin,
        action: 'comment_privilege.suspended',
        entityType: 'User',
        entityId: d.userId,
        entityLabel: d.userName,
        details: { reason: d.reason, durationHours: d.durationHours ?? 'indefinite' },
      })
      return apiSuccess({ suspended: true })
    }

    if (!mongoose.Types.ObjectId.isValid(d.userId)) return badRequest('Invalid userId')
    await CinemaCommentBan.updateOne(
      { userId: new mongoose.Types.ObjectId(d.userId) },
      { $set: { active: false } },
    )
    await recordCinemaAudit({
      admin,
      action: 'comment_privilege.restored',
      entityType: 'User',
      entityId: d.userId,
    })
    return apiSuccess({ suspended: false })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const id = req.nextUrl.searchParams.get('id')
    const type = req.nextUrl.searchParams.get('type') ?? 'movie_comment'
    if (!id || !mongoose.Types.ObjectId.isValid(id)) return badRequest('Valid comment id is required')

    await connectDB()
    if (type === 'article_comment') {
      const deleted = await ArticleComment.findByIdAndDelete(id).lean()
      if (!deleted) return notFound('Comment not found')
    } else {
      const deleted = await MovieComment.findByIdAndDelete(id).lean()
      if (!deleted) return notFound('Comment not found')
    }

    await recordCinemaAudit({
      admin,
      action: 'comment.deleted',
      entityType: type,
      entityId: id,
    })

    return apiSuccess({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
