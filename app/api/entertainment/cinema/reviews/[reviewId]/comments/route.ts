import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MovieReview from '@/models/entertainment/MovieReview'
import MovieComment from '@/models/entertainment/MovieComment'
import ContentReport from '@/models/entertainment/ContentReport'
import { checkUserCommentPrivilege } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const createCommentSchema = z.object({
  body: z.string().trim().min(1).max(1200),
  parentCommentId: z.string().optional().nullable(),
})

const patchCommentSchema = z.object({
  commentId: z.string().min(1),
  body: z.string().trim().min(1).max(1200),
})

const interactCommentSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('toggle_like'), commentId: z.string().min(1) }),
  z.object({
    action: z.literal('report'),
    commentId: z.string().min(1),
    reason: z.string().trim().min(3).max(500),
  }),
])

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { reviewId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return NextResponse.json({ error: 'Invalid review ID.' }, { status: 400 })
    }

    await connectDB()
    const comments = await MovieComment.find({
      reviewId: new mongoose.Types.ObjectId(reviewId),
      moderationStatus: 'visible',
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean()

    return NextResponse.json({
      comments: comments.map((c) => ({
        ...c,
        _id: String(c._id),
        reviewId: String(c.reviewId),
        movieId: String(c.movieId),
        parentCommentId: c.parentCommentId ? String(c.parentCommentId) : null,
        userId: String(c.userId),
        likedByMe: (c.likes ?? []).some((id) => String(id) === auth.userId),
        isOwner: String(c.userId) === auth.userId,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { reviewId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(reviewId)) {
      return NextResponse.json({ error: 'Invalid review ID.' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = createCommentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const privilege = await checkUserCommentPrivilege(auth.userId)
    if (privilege.suspended) {
      return NextResponse.json(
        { error: `Commenting privileges suspended: ${privilege.reason || 'Policy violation'}` },
        { status: 403 },
      )
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    // Basic anti-spam rate limit: max 8 comments in 60 seconds
    const recentCount = await MovieComment.countDocuments({
      userId: uid,
      createdAt: { $gte: new Date(Date.now() - 60_000) },
    })
    if (recentCount >= 8) {
      return NextResponse.json({ error: 'Too many comments. Please wait a moment.' }, { status: 429 })
    }

    const review = await MovieReview.findById(reviewId).select('_id movieId movieTitle').lean()
    if (!review) {
      return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
    }

    const parentOid =
      parsed.data.parentCommentId && mongoose.Types.ObjectId.isValid(parsed.data.parentCommentId)
        ? new mongoose.Types.ObjectId(parsed.data.parentCommentId)
        : null

    const created = await MovieComment.create({
      reviewId: review._id,
      movieId: review.movieId,
      movieTitle: review.movieTitle,
      parentCommentId: parentOid,
      userId: uid,
      userName: auth.name,
      userPublicId: auth.lifeFlowId ?? '',
      body: parsed.data.body,
      moderationStatus: 'visible',
    })

    await MovieReview.updateOne({ _id: review._id }, { $inc: { commentCount: 1 } })

    return NextResponse.json(
      {
        comment: {
          ...created.toObject(),
          _id: String(created._id),
          reviewId: String(created.reviewId),
          movieId: String(created.movieId),
          parentCommentId: created.parentCommentId ? String(created.parentCommentId) : null,
          userId: String(created.userId),
          likedByMe: false,
          isOwner: true,
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { reviewId } = await context.params
    const body = await req.json().catch(() => null)
    const parsed = patchCommentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const comment = await MovieComment.findOne({
      _id: parsed.data.commentId,
      reviewId: new mongoose.Types.ObjectId(reviewId),
    })
    if (!comment) {
      return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
    }
    if (String(comment.userId) !== auth.userId) {
      return NextResponse.json({ error: 'Only the comment owner can edit this comment.' }, { status: 403 })
    }

    comment.body = parsed.data.body
    comment.editedAt = new Date()
    await comment.save()

    return NextResponse.json({
      comment: {
        ...comment.toObject(),
        _id: String(comment._id),
        reviewId: String(comment.reviewId),
        movieId: String(comment.movieId),
        parentCommentId: comment.parentCommentId ? String(comment.parentCommentId) : null,
        userId: String(comment.userId),
        isOwner: true,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ reviewId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { reviewId } = await context.params
    const commentId = req.nextUrl.searchParams.get('commentId')
    if (!commentId || !mongoose.Types.ObjectId.isValid(commentId)) {
      return NextResponse.json({ error: 'Valid commentId is required.' }, { status: 400 })
    }

    await connectDB()
    const comment = await MovieComment.findOne({
      _id: new mongoose.Types.ObjectId(commentId),
      reviewId: new mongoose.Types.ObjectId(reviewId),
    })
    if (!comment) {
      return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
    }
    if (String(comment.userId) !== auth.userId) {
      return NextResponse.json({ error: 'Only the comment owner can delete this comment.' }, { status: 403 })
    }

    const delReplies = await MovieComment.deleteMany({ parentCommentId: comment._id })
    await MovieComment.deleteOne({ _id: comment._id })
    const decCount = 1 + (delReplies.deletedCount ?? 0)
    await MovieReview.updateOne(
      { _id: comment.reviewId },
      { $inc: { commentCount: -decCount } },
    )

    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = interactCommentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const comment = await MovieComment.findById(parsed.data.commentId)
    if (!comment) {
      return NextResponse.json({ error: 'Comment not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    if (parsed.data.action === 'toggle_like') {
      const liked = comment.likes.some((id) => String(id) === auth.userId)
      if (liked) comment.likes = comment.likes.filter((id) => String(id) !== auth.userId)
      else comment.likes.push(uid)
      comment.likeCount = comment.likes.length
      await comment.save()
      return NextResponse.json({ likedByMe: !liked, likeCount: comment.likeCount })
    }

    const alreadyReported = comment.reportedBy.some((id) => String(id) === auth.userId)
    if (!alreadyReported) {
      comment.reportedBy.push(uid)
      comment.reportCount = comment.reportedBy.length
      await comment.save()
      await ContentReport.findOneAndUpdate(
        { targetType: 'movie_comment', targetId: comment._id, reporterUserId: uid },
        {
          $setOnInsert: {
            targetTitle: `${comment.movieTitle} — Comment by ${comment.userName}`,
            reporterName: auth.name,
            reason: parsed.data.reason,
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
