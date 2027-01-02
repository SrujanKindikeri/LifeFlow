import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import ArticleComment from '@/models/entertainment/ArticleComment'
import ContentReport from '@/models/entertainment/ContentReport'
import { checkUserCommentPrivilege } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const articleInteractSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('toggle_like') }),
  z.object({ action: z.literal('share') }),
  z.object({ action: z.literal('view') }),
  z.object({
    action: z.literal('add_comment'),
    body: z.string().trim().min(1).max(1200),
    parentCommentId: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal('edit_comment'),
    commentId: z.string().min(1),
    body: z.string().trim().min(1).max(1200),
  }),
  z.object({
    action: z.literal('delete_comment'),
    commentId: z.string().min(1),
  }),
  z.object({
    action: z.literal('report_article'),
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    action: z.literal('report_comment'),
    commentId: z.string().min(1),
    reason: z.string().trim().min(3).max(500),
  }),
])

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ articleId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { articleId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(articleId)) {
      return NextResponse.json({ error: 'Invalid article ID.' }, { status: 400 })
    }

    await connectDB()
    const article = await CinemaNewsArticle.findOne({
      _id: new mongoose.Types.ObjectId(articleId),
      moderationStatus: 'approved',
    }).lean()
    if (!article) {
      return NextResponse.json({ error: 'Article not found.' }, { status: 404 })
    }

    const comments = await ArticleComment.find({
      articleId: article._id,
      moderationStatus: 'visible',
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean()

    return NextResponse.json({
      article: {
        ...article,
        _id: String(article._id),
        likedByMe: (article.likes ?? []).some((id) => String(id) === auth.userId),
      },
      comments: comments.map((c) => ({
        ...c,
        _id: String(c._id),
        articleId: String(c.articleId),
        parentCommentId: c.parentCommentId ? String(c.parentCommentId) : null,
        userId: String(c.userId),
        isOwner: String(c.userId) === auth.userId,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ articleId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { articleId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(articleId)) {
      return NextResponse.json({ error: 'Invalid article ID.' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = articleInteractSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const article = await CinemaNewsArticle.findById(articleId)
    if (!article) {
      return NextResponse.json({ error: 'Article not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const d = parsed.data

    if (d.action === 'view') {
      article.viewCount = (article.viewCount ?? 0) + 1
      await article.save()
      return NextResponse.json({ viewCount: article.viewCount })
    }

    if (d.action === 'share') {
      article.shareCount = (article.shareCount ?? 0) + 1
      await article.save()
      return NextResponse.json({ shareCount: article.shareCount })
    }

    if (d.action === 'toggle_like') {
      const liked = article.likes.some((id) => String(id) === auth.userId)
      if (liked) article.likes = article.likes.filter((id) => String(id) !== auth.userId)
      else article.likes.push(uid)
      article.likeCount = article.likes.length
      await article.save()
      return NextResponse.json({ likedByMe: !liked, likeCount: article.likeCount })
    }

    if (d.action === 'add_comment') {
      const privilege = await checkUserCommentPrivilege(auth.userId)
      if (privilege.suspended) {
        return NextResponse.json(
          { error: `Commenting privileges suspended: ${privilege.reason || 'Policy violation'}` },
          { status: 403 },
        )
      }
      const recentCount = await ArticleComment.countDocuments({
        userId: uid,
        createdAt: { $gte: new Date(Date.now() - 60_000) },
      })
      if (recentCount >= 8) {
        return NextResponse.json({ error: 'Too many comments. Please wait a moment.' }, { status: 429 })
      }
      const parentOid =
        d.parentCommentId && mongoose.Types.ObjectId.isValid(d.parentCommentId)
          ? new mongoose.Types.ObjectId(d.parentCommentId)
          : null
      const comment = await ArticleComment.create({
        articleId: article._id,
        articleTitle: article.title,
        parentCommentId: parentOid,
        userId: uid,
        userName: auth.name,
        userPublicId: auth.lifeFlowId ?? '',
        body: d.body,
        moderationStatus: 'visible',
      })
      article.commentCount = (article.commentCount ?? 0) + 1
      await article.save()
      return NextResponse.json(
        {
          comment: {
            ...comment.toObject(),
            _id: String(comment._id),
            articleId: String(comment.articleId),
            parentCommentId: comment.parentCommentId ? String(comment.parentCommentId) : null,
            userId: String(comment.userId),
            isOwner: true,
          },
          commentCount: article.commentCount,
        },
        { status: 201 },
      )
    }

    if (d.action === 'edit_comment') {
      const comment = await ArticleComment.findOne({ _id: d.commentId, articleId: article._id })
      if (!comment) return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
      if (String(comment.userId) !== auth.userId) {
        return NextResponse.json({ error: 'Only the owner can edit this comment.' }, { status: 403 })
      }
      comment.body = d.body
      comment.editedAt = new Date()
      await comment.save()
      return NextResponse.json({
        comment: {
          ...comment.toObject(),
          _id: String(comment._id),
          articleId: String(comment.articleId),
          userId: String(comment.userId),
          isOwner: true,
        },
      })
    }

    if (d.action === 'delete_comment') {
      const comment = await ArticleComment.findOne({ _id: d.commentId, articleId: article._id })
      if (!comment) return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
      if (String(comment.userId) !== auth.userId) {
        return NextResponse.json({ error: 'Only the owner can delete this comment.' }, { status: 403 })
      }
      const delReplies = await ArticleComment.deleteMany({ parentCommentId: comment._id })
      await ArticleComment.deleteOne({ _id: comment._id })
      article.commentCount = Math.max(0, (article.commentCount ?? 0) - 1 - (delReplies.deletedCount ?? 0))
      await article.save()
      return NextResponse.json({ deleted: true, commentCount: article.commentCount })
    }

    if (d.action === 'report_article') {
      const alreadyReported = article.reportedBy.some((id) => String(id) === auth.userId)
      if (!alreadyReported) {
        article.reportedBy.push(uid)
        article.reportCount = article.reportedBy.length
        await article.save()
        await ContentReport.findOneAndUpdate(
          { targetType: 'industry_article', targetId: article._id, reporterUserId: uid },
          {
            $setOnInsert: {
              targetTitle: article.title,
              reporterName: auth.name,
              reason: d.reason,
              status: 'open',
            },
          },
          { upsert: true },
        )
      }
      return NextResponse.json({ reported: true, reportCount: article.reportCount })
    }

    // report_comment
    const comment = await ArticleComment.findOne({ _id: d.commentId, articleId: article._id })
    if (!comment) return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
    const alreadyReported = comment.reportedBy.some((id) => String(id) === auth.userId)
    if (!alreadyReported) {
      comment.reportedBy.push(uid)
      comment.reportCount = comment.reportedBy.length
      await comment.save()
      await ContentReport.findOneAndUpdate(
        { targetType: 'article_comment', targetId: comment._id, reporterUserId: uid },
        {
          $setOnInsert: {
            targetTitle: `${article.title} — Comment by ${comment.userName}`,
            reporterName: auth.name,
            reason: d.reason,
            status: 'open',
          },
        },
        { upsert: true },
      )
    }
    return NextResponse.json({ reported: true, reportCount: comment.reportCount })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
