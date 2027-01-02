import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import CinemaDataSourceStatus from '@/models/entertainment/CinemaDataSourceStatus'
import { refreshCinemaDataIfStale } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    void refreshCinemaDataIfStale()

    const today = new Date().toISOString().slice(0, 10)

    const [trendingMovies, upcomingReleases, latestReviews, industryHeadlines, boxOfficeHighlights, sources] =
      await Promise.all([
        CinemaMovie.find({ enabled: true })
          .sort({ featured: -1, trendingScore: -1, popularity: -1 })
          .limit(10)
          .lean(),
        CinemaMovie.find({
          enabled: true,
          $or: [{ releaseStatus: 'upcoming' }, { releaseDate: { $gt: today } }],
        })
          .sort({ releaseDate: 1, popularity: -1 })
          .limit(10)
          .lean(),
        MovieReview.find({
          moderationStatus: { $ne: 'hidden' },
          $or: [{ status: 'published' }, { status: { $exists: false } }],
        })
          .sort({ createdAt: -1 })
          .limit(6)
          .lean(),
        CinemaNewsArticle.find({
          moderationStatus: 'approved',
          $or: [{ status: 'published' }, { status: { $exists: false } }],
        })
          .sort({ featured: -1, publishedAt: -1 })
          .limit(6)
          .lean(),
        CinemaMovie.find({
          enabled: true,
          $or: [
            { 'boxOffice.worldwideCollection': { $gt: 0 } },
            { 'boxOffice.domesticCollection': { $gt: 0 } },
          ],
        })
          .sort({ 'boxOffice.worldwideCollection': -1, popularity: -1 })
          .limit(6)
          .lean(),
        CinemaDataSourceStatus.find({}).lean(),
      ])

    return NextResponse.json({
      trendingMovies: trendingMovies.map((m) => ({ ...m, _id: String(m._id) })),
      upcomingReleases: upcomingReleases.map((m) => ({ ...m, _id: String(m._id) })),
      latestReviews: latestReviews.map((r) => ({
        ...r,
        _id: String(r._id),
        movieId: String(r.movieId),
        userId: String(r.userId),
      })),
      industryHeadlines: industryHeadlines.map((n) => ({ ...n, _id: String(n._id) })),
      boxOfficeHighlights: boxOfficeHighlights.map((m) => ({ ...m, _id: String(m._id) })),
      sources: sources.map((s) => ({
        providerKey: s.providerKey,
        name: s.name,
        status: s.status,
        lastSuccessAt: s.lastSuccessAt,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
