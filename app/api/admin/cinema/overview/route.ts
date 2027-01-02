import { NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess } from '@/lib/api-response'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import MovieComment from '@/models/entertainment/MovieComment'
import MovieInterest from '@/models/entertainment/MovieInterest'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import ArticleComment from '@/models/entertainment/ArticleComment'
import BoxOfficeRecord from '@/models/entertainment/BoxOfficeRecord'
import ContentReport from '@/models/entertainment/ContentReport'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const now = new Date()
    const today = now.toISOString().slice(0, 10)
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 86_400_000)

    const [
      publishedAdminReviews,
      totalUserReviews,
      movieCommentsCount,
      articleCommentsCount,
      upcomingMoviesCount,
      totalInterestedUsers,
      industryArticlesCount,
      articleEngagementAgg,
      boxOfficeRecordsUpdated,
      pendingModerationReports,
      interestTrendsAgg,
      mostDiscussedMoviesAgg,
      mostReviewedMovies,
      mostEngagedArticles,
      boxOfficeTrends,
      interestByLanguage,
      mostAnticipatedUpcoming,
    ] = await Promise.all([
      MovieReview.countDocuments({ authorType: 'admin', status: 'published', moderationStatus: { $ne: 'hidden' } }),
      MovieReview.countDocuments({ authorType: { $ne: 'admin' } }),
      MovieComment.countDocuments({}),
      ArticleComment.countDocuments({}),
      CinemaMovie.countDocuments({
        enabled: true,
        $or: [{ releaseStatus: 'upcoming' }, { releaseDate: { $gt: today } }],
      }),
      MovieInterest.countDocuments({ interestType: 'interested' }),
      CinemaNewsArticle.countDocuments({}),
      CinemaNewsArticle.aggregate([
        {
          $group: {
            _id: null,
            total: {
              $sum: {
                $add: [
                  { $ifNull: ['$viewCount', 0] },
                  { $ifNull: ['$likeCount', 0] },
                  { $ifNull: ['$commentCount', 0] },
                  { $ifNull: ['$shareCount', 0] },
                ],
              },
            },
          },
        },
      ]),
      BoxOfficeRecord.countDocuments({ archived: false }),
      ContentReport.countDocuments({ status: 'open' }),
      MovieInterest.aggregate([
        { $match: { createdAt: { $gte: fourteenDaysAgo } } },
        {
          $group: {
            _id: {
              date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
              type: '$interestType',
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.date': 1 } },
      ]),
      MovieComment.aggregate([
        { $match: { moderationStatus: 'visible' } },
        {
          $group: {
            _id: '$movieId',
            title: { $first: '$movieTitle' },
            comments: { $sum: 1 },
          },
        },
        { $sort: { comments: -1 } },
        { $limit: 6 },
      ]),
      CinemaMovie.find({ enabled: true, communityRatingCount: { $gt: 0 } })
        .sort({ communityRatingCount: -1, communityRatingAvg: -1 })
        .limit(6)
        .select('title language communityRatingCount communityRatingAvg')
        .lean(),
      CinemaNewsArticle.find({ status: 'published', moderationStatus: 'approved' })
        .sort({ viewCount: -1, likeCount: -1, commentCount: -1 })
        .limit(6)
        .select('title sourceName viewCount likeCount commentCount shareCount')
        .lean(),
      BoxOfficeRecord.find({ archived: false })
        .sort({ reportingDate: -1, amount: -1 })
        .limit(8)
        .select('movieTitle territory period amount currency reportingDate verificationStatus')
        .lean(),
      CinemaMovie.aggregate([
        { $match: { enabled: true } },
        {
          $group: {
            _id: '$language',
            interested: { $sum: '$interestedCount' },
            watchlist: { $sum: '$watchlistCount' },
            movies: { $sum: 1 },
          },
        },
        { $sort: { interested: -1 } },
      ]),
      CinemaMovie.find({
        enabled: true,
        $or: [{ releaseStatus: 'upcoming' }, { releaseDate: { $gt: today } }],
      })
        .sort({ interestedCount: -1, watchlistCount: -1 })
        .limit(8)
        .select('title language releaseDate releaseStatus interestedCount watchlistCount notInterestedCount')
        .lean(),
    ])

    const trendMap = new Map<string, { date: string; interested: number; notInterested: number }>()
    for (const row of interestTrendsAgg) {
      const date = row._id.date as string
      const entry = trendMap.get(date) ?? { date, interested: 0, notInterested: 0 }
      if (row._id.type === 'interested') entry.interested += row.count
      else entry.notInterested += row.count
      trendMap.set(date, entry)
    }

    return apiSuccess({
      metrics: {
        publishedMovieReviews: publishedAdminReviews,
        totalUserReviews,
        totalComments: movieCommentsCount + articleCommentsCount,
        upcomingMovies: upcomingMoviesCount,
        totalInterestedUsers,
        industryArticles: industryArticlesCount,
        totalArticleEngagement: articleEngagementAgg[0]?.total ?? 0,
        boxOfficeRecordsUpdated,
        pendingModerationReports,
      },
      charts: {
        interestTrends: Array.from(trendMap.values()),
        mostDiscussedMovies: mostDiscussedMoviesAgg.map((m) => ({
          title: m.title || 'Movie',
          comments: m.comments,
        })),
        mostReviewedMovies: mostReviewedMovies.map((m) => ({
          title: m.title,
          reviews: m.communityRatingCount,
          avgRating: m.communityRatingAvg,
        })),
        mostEngagedArticles: mostEngagedArticles.map((a) => ({
          title: a.title,
          sourceName: a.sourceName,
          engagement: (a.viewCount ?? 0) + (a.likeCount ?? 0) + (a.commentCount ?? 0) + (a.shareCount ?? 0),
        })),
        boxOfficeTrends: boxOfficeTrends.map((b) => ({
          title: b.movieTitle,
          territory: b.territory,
          period: b.period,
          amount: b.amount,
          currency: b.currency,
          reportingDate: b.reportingDate,
        })),
        interestByLanguage: interestByLanguage.map((l) => ({
          language: l._id || 'Other',
          interested: l.interested,
          watchlist: l.watchlist,
          movies: l.movies,
        })),
        mostAnticipatedUpcoming: mostAnticipatedUpcoming.map((m) => ({
          ...m,
          _id: String(m._id),
        })),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
