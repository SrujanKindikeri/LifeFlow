import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MovieReview from '@/models/entertainment/MovieReview'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

const interactSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('toggle_like') }),
  z.object({
    action: z.literal('add_comment'),
    body: z.string().trim().min(1).max(600),
  }),
  z.object({
    action: z.literal('report'),
    reason: z.string().trim().min(3).max(500),
  }),
])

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
    const parsed = interactSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const review = await MovieReview.findById(reviewId)
    if (!review) {
      return NextResponse.json({ error: 'Review not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)

    if (parsed.data.action === 'toggle_like') {
      const alreadyLiked = review.likes.some((id) => String(id) === auth.userId)
      if (alreadyLiked) {
        review.likes = review.likes.filter((id) => String(id) !== auth.userId)
      } else {
        review.likes.push(uid)
      }
      review.likeCount = review.likes.length
      await review.save()
      return NextResponse.json({
        likedByMe: !alreadyLiked,
        likeCount: review.likeCount,
      })
    }

    if (parsed.data.action === 'add_comment') {
      review.comments.push({
        _id: new mongoose.Types.ObjectId(),
        userId: uid,
        userName: auth.name,
        body: parsed.data.body,
        createdAt: new Date(),
      })
      await review.save()
      return NextResponse.json({
        comments: review.comments.map((c) => ({
          ...c,
          _id: String(c._id),
          userId: String(c.userId),
        })),
      })
    }

    // Report review
    const alreadyReported = review.reportedBy.some((id) => String(id) === auth.userId)
    if (!alreadyReported) {
      review.reportedBy.push(uid)
      review.reportCount = review.reportedBy.length
      if (review.moderationStatus === 'visible') {
        review.moderationStatus = 'flagged'
      }
      await review.save()

      await SupportTicket.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId ?? 'USER',
        userName: auth.name,
        module: 'entertainment',
        category: 'inappropriate_content',
        priority: review.reportCount >= 3 ? 'high' : 'normal',
        status: 'open',
        subject: `Reported movie review on "${review.movieTitle}"`,
        description: parsed.data.reason,
        targetType: 'content',
        targetId: String(review._id),
        targetLabel: `${review.movieTitle} — "${review.title}"`,
      })
    }

    return NextResponse.json({
      reported: true,
      reportCount: review.reportCount,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
