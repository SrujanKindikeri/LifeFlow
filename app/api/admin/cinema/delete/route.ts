import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, forbidden, notFound } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import MovieComment from '@/models/entertainment/MovieComment'
import MovieInterest from '@/models/entertainment/MovieInterest'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import ArticleComment from '@/models/entertainment/ArticleComment'
import BoxOfficeRecord from '@/models/entertainment/BoxOfficeRecord'
import ContentReport from '@/models/entertainment/ContentReport'
import { recalculateMovieCommunityRating } from '@/lib/entertainment/cinema-sync'
import { recordCinemaAudit } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const ENTITY_TYPES = [
  'movie_review',
  'movie',
  'industry_article',
  'box_office',
  'movie_comment',
  'article_comment',
  'content_report',
] as const

type DeletableEntityType = (typeof ENTITY_TYPES)[number]

const deleteBodySchema = z.object({
  entityType: z.enum(ENTITY_TYPES),
  ids: z.array(z.string().min(1)).min(1).max(50),
  mode: z.enum(['delete', 'archive']).default('delete'),
  confirmed: z.literal(true),
})

async function runWithOptionalTransaction<T>(fn: () => Promise<T>): Promise<T> {
  // Use MongoDB transactions when supported (replica set), fall back cleanly on standalone MongoDB
  let session: mongoose.ClientSession | null = null
  try {
    session = await mongoose.startSession()
    let result!: T
    await session.withTransaction(async () => {
      result = await fn()
    })
    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg.includes('Transaction numbers are only allowed on a replica set')) {
      return await fn()
    }
    throw err
  } finally {
    if (session) await session.endSession().catch(() => undefined)
  }
}

async function recalculateBoxOfficeForMovie(movieId: mongoose.Types.ObjectId) {
  const remaining = await BoxOfficeRecord.find({ movieId, archived: false })
    .sort({ reportingDate: -1, updatedAt: -1 })
    .lean()
  if (remaining.length === 0) {
    await CinemaMovie.updateOne(
      { _id: movieId },
      {
        $set: {
          boxOffice: {
            domesticCollection: null,
            worldwideCollection: null,
            openingDayCollection: null,
            budget: null,
            currency: 'INR',
            isEstimate: true,
            sourceName: '',
            reportedAt: null,
          },
        },
      },
    )
    return
  }
  const latestDomestic = remaining.find((r) => r.territory === 'domestic')
  const latestWorldwide = remaining.find((r) => r.territory === 'worldwide')
  const latestOpening = remaining.find((r) => r.period === 'opening_day')
  const latestBudget = remaining.find((r) => r.budget !== null && r.budget > 0)
  const primary = latestWorldwide || latestDomestic || remaining[0]

  await CinemaMovie.updateOne(
    { _id: movieId },
    {
      $set: {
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
    await requirePermission('entertainment', 'delete', { skipActivityUpdate: true })
    await connectDB()

    const entityType = req.nextUrl.searchParams.get('entityType') as DeletableEntityType | null
    const rawIds = req.nextUrl.searchParams.get('ids') ?? ''
    const ids = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter((id) => mongoose.Types.ObjectId.isValid(id))

    if (!entityType || !ENTITY_TYPES.includes(entityType) || ids.length === 0) {
      return badRequest('Valid entityType and ids are required')
    }

    const oids = ids.map((id) => new mongoose.Types.ObjectId(id))
    const impact: Record<string, number> = {}

    if (entityType === 'movie_review') {
      impact.comments = await MovieComment.countDocuments({ reviewId: { $in: oids } })
      impact.reports = await ContentReport.countDocuments({ targetType: 'movie_review', targetId: { $in: oids } })
    } else if (entityType === 'movie') {
      const movies = await CinemaMovie.find({ _id: { $in: oids } }).select('slug').lean()
      const slugs = movies.map((m) => m.slug)
      impact.reviews = await MovieReview.countDocuments({ movieId: { $in: oids } })
      impact.comments = await MovieComment.countDocuments({ movieId: { $in: oids } })
      impact.interests = await MovieInterest.countDocuments({ movieId: { $in: oids } })
      impact.watchlists = slugs.length > 0 ? await WatchlistItem.countDocuments({ movieId: { $in: slugs } }) : 0
      impact.boxOfficeRecords = await BoxOfficeRecord.countDocuments({ movieId: { $in: oids } })
    } else if (entityType === 'industry_article') {
      impact.comments = await ArticleComment.countDocuments({ articleId: { $in: oids } })
      impact.reports = await ContentReport.countDocuments({ targetType: 'industry_article', targetId: { $in: oids } })
    } else if (entityType === 'movie_comment') {
      impact.replies = await MovieComment.countDocuments({ parentCommentId: { $in: oids } })
      impact.reports = await ContentReport.countDocuments({ targetType: 'movie_comment', targetId: { $in: oids } })
    } else if (entityType === 'article_comment') {
      impact.replies = await ArticleComment.countDocuments({ parentCommentId: { $in: oids } })
      impact.reports = await ContentReport.countDocuments({ targetType: 'article_comment', targetId: { $in: oids } })
    }

    return apiSuccess({ entityType, count: oids.length, impact })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'delete')
    const body = await req.json().catch(() => null)
    const parsed = deleteBodySchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Explicit confirmation and valid ids required')
    }

    const { entityType, ids, mode } = parsed.data
    const validIds = ids.filter((id) => mongoose.Types.ObjectId.isValid(id))
    if (validIds.length !== ids.length) {
      return badRequest('One or more invalid IDs supplied')
    }

    await connectDB()
    const oids = validIds.map((id) => new mongoose.Types.ObjectId(id))
    const canOverrideOwnership = admin.role === 'super_admin' || admin.role === 'admin'

    // Ownership guard for official admin-authored content
    if (entityType === 'movie_review') {
      const reviews = await MovieReview.find({ _id: { $in: oids } }).lean()
      if (reviews.length === 0) return notFound('Review(s) not found')
      for (const r of reviews) {
        if (
          r.authorType === 'admin' &&
          r.adminAuthorId &&
          r.adminAuthorId !== admin.adminId &&
          !canOverrideOwnership
        ) {
          return forbidden('Only super_admin or admin can delete official reviews authored by another admin.')
        }
      }
    } else if (entityType === 'industry_article') {
      const articles = await CinemaNewsArticle.find({ _id: { $in: oids } }).lean()
      if (articles.length === 0) return notFound('Article(s) not found')
      for (const a of articles) {
        if (
          a.authorType === 'admin' &&
          a.adminAuthorId &&
          a.adminAuthorId !== admin.adminId &&
          !canOverrideOwnership
        ) {
          return forbidden('Only super_admin or admin can delete official articles authored by another admin.')
        }
      }
    }

    const resultSummary = await runWithOptionalTransaction(async () => {
      let affectedCount = 0

      if (entityType === 'movie_review') {
        const reviews = await MovieReview.find({ _id: { $in: oids } }).select('_id movieId movieTitle title').lean()
        const commentDocs = await MovieComment.find({ reviewId: { $in: oids } }).select('_id').lean()
        const commentIds = commentDocs.map((c) => c._id)

        await MovieComment.deleteMany({ reviewId: { $in: oids } })
        await ContentReport.deleteMany({
          $or: [
            { targetType: 'movie_review' as const, targetId: { $in: oids } },
            ...(commentIds.length > 0
              ? [{ targetType: 'movie_comment' as const, targetId: { $in: commentIds } }]
              : []),
          ],
        })
        const del = await MovieReview.deleteMany({ _id: { $in: oids } })
        affectedCount = del.deletedCount ?? 0

        const uniqueMovieIds = Array.from(new Set(reviews.map((r) => String(r.movieId))))
        await Promise.all(uniqueMovieIds.map((mid) => recalculateMovieCommunityRating(mid)))
      } else if (entityType === 'movie') {
        const movies = await CinemaMovie.find({ _id: { $in: oids } }).select('_id slug title').lean()
        if (movies.length === 0) throw new Error('NOT_FOUND')

        if (mode === 'archive') {
          const upd = await CinemaMovie.updateMany(
            { _id: { $in: oids } },
            { $set: { enabled: false, featured: false, updatedBy: admin.adminId } },
          )
          affectedCount = upd.modifiedCount ?? 0
        } else {
          const slugs = movies.map((m) => m.slug)
          const reviewDocs = await MovieReview.find({ movieId: { $in: oids } }).select('_id').lean()
          const reviewIds = reviewDocs.map((r) => r._id)
          const commentDocs = await MovieComment.find({ movieId: { $in: oids } }).select('_id').lean()
          const commentIds = commentDocs.map((c) => c._id)

          await Promise.all([
            MovieComment.deleteMany({ movieId: { $in: oids } }),
            MovieReview.deleteMany({ movieId: { $in: oids } }),
            MovieInterest.deleteMany({ movieId: { $in: oids } }),
            BoxOfficeRecord.deleteMany({ movieId: { $in: oids } }),
            slugs.length > 0 ? WatchlistItem.deleteMany({ movieId: { $in: slugs } }) : Promise.resolve(),
            ContentReport.deleteMany({
              $or: [
                ...(reviewIds.length > 0
                  ? [{ targetType: 'movie_review' as const, targetId: { $in: reviewIds } }]
                  : []),
                ...(commentIds.length > 0
                  ? [{ targetType: 'movie_comment' as const, targetId: { $in: commentIds } }]
                  : []),
              ],
            }),
          ])
          const del = await CinemaMovie.deleteMany({ _id: { $in: oids } })
          affectedCount = del.deletedCount ?? 0
        }
      } else if (entityType === 'industry_article') {
        const commentDocs = await ArticleComment.find({ articleId: { $in: oids } }).select('_id').lean()
        const commentIds = commentDocs.map((c) => c._id)

        await ArticleComment.deleteMany({ articleId: { $in: oids } })
        await ContentReport.deleteMany({
          $or: [
            { targetType: 'industry_article' as const, targetId: { $in: oids } },
            ...(commentIds.length > 0
              ? [{ targetType: 'article_comment' as const, targetId: { $in: commentIds } }]
              : []),
          ],
        })
        const del = await CinemaNewsArticle.deleteMany({ _id: { $in: oids } })
        affectedCount = del.deletedCount ?? 0
      } else if (entityType === 'box_office') {
        const recs = await BoxOfficeRecord.find({ _id: { $in: oids } }).select('_id movieId').lean()
        if (recs.length === 0) throw new Error('NOT_FOUND')

        if (mode === 'archive') {
          const upd = await BoxOfficeRecord.updateMany(
            { _id: { $in: oids } },
            { $set: { archived: true, updatedBy: admin.adminId } },
          )
          affectedCount = upd.modifiedCount ?? 0
        } else {
          const del = await BoxOfficeRecord.deleteMany({ _id: { $in: oids } })
          affectedCount = del.deletedCount ?? 0
        }

        const movieIds = Array.from(new Set(recs.map((r) => String(r.movieId)))).map(
          (id) => new mongoose.Types.ObjectId(id),
        )
        await Promise.all(movieIds.map((mid) => recalculateBoxOfficeForMovie(mid)))
      } else if (entityType === 'movie_comment') {
        const comments = await MovieComment.find({ _id: { $in: oids } }).select('_id reviewId').lean()
        const replyDocs = await MovieComment.find({ parentCommentId: { $in: oids } }).select('_id reviewId').lean()
        const allIds = [...oids, ...replyDocs.map((r) => r._id)]

        await ContentReport.deleteMany({ targetType: 'movie_comment', targetId: { $in: allIds } })
        const del = await MovieComment.deleteMany({ _id: { $in: allIds } })
        affectedCount = del.deletedCount ?? 0

        // Recount comments per affected review
        const reviewIds = Array.from(new Set([...comments, ...replyDocs].map((c) => String(c.reviewId))))
        await Promise.all(
          reviewIds.map(async (rid) => {
            const count = await MovieComment.countDocuments({
              reviewId: new mongoose.Types.ObjectId(rid),
              moderationStatus: 'visible',
            })
            await MovieReview.updateOne({ _id: rid }, { $set: { commentCount: count } })
          }),
        )
      } else if (entityType === 'article_comment') {
        const comments = await ArticleComment.find({ _id: { $in: oids } }).select('_id articleId').lean()
        const replyDocs = await ArticleComment.find({ parentCommentId: { $in: oids } }).select('_id articleId').lean()
        const allIds = [...oids, ...replyDocs.map((r) => r._id)]

        await ContentReport.deleteMany({ targetType: 'article_comment', targetId: { $in: allIds } })
        const del = await ArticleComment.deleteMany({ _id: { $in: allIds } })
        affectedCount = del.deletedCount ?? 0

        const articleIds = Array.from(new Set([...comments, ...replyDocs].map((c) => String(c.articleId))))
        await Promise.all(
          articleIds.map(async (aid) => {
            const count = await ArticleComment.countDocuments({
              articleId: new mongoose.Types.ObjectId(aid),
              moderationStatus: 'visible',
            })
            await CinemaNewsArticle.updateOne({ _id: aid }, { $set: { commentCount: count } })
          }),
        )
      } else if (entityType === 'content_report') {
        const del = await ContentReport.deleteMany({ _id: { $in: oids } })
        affectedCount = del.deletedCount ?? 0
      }

      return { affectedCount }
    })

    await recordCinemaAudit({
      admin,
      action: `${entityType}.${mode === 'archive' ? 'archived' : 'deleted'}`,
      entityType,
      entityId: validIds.join(',').slice(0, 110),
      entityLabel: `${validIds.length} ${entityType.replace(/_/g, ' ')}(s)`,
      details: {
        ids: validIds,
        mode,
        affectedCount: resultSummary.affectedCount,
        deletedAt: new Date().toISOString(),
      },
    })

    return apiSuccess({
      ok: true,
      mode,
      entityType,
      affectedCount: resultSummary.affectedCount,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return notFound('Requested record(s) not found')
    }
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  return POST(req)
}
