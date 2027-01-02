import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import BoxOfficeRecord from '@/models/entertainment/BoxOfficeRecord'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const language = req.nextUrl.searchParams.get('language')?.trim() ?? ''
    const recordFilter: Record<string, unknown> = { archived: false }
    if (language && language !== 'All') recordFilter.language = language

    const movieFilter: Record<string, unknown> = {
      enabled: true,
      $or: [
        { 'boxOffice.worldwideCollection': { $gt: 0 } },
        { 'boxOffice.domesticCollection': { $gt: 0 } },
        { 'boxOffice.openingDayCollection': { $gt: 0 } },
        { 'boxOffice.budget': { $gt: 0 } },
      ],
    }
    if (language && language !== 'All') movieFilter.language = language

    const [
      records,
      todayUpdates,
      openingDayTop,
      firstWeek,
      highestWorldwide,
      highestDomestic,
      languageStats,
      movies,
    ] = await Promise.all([
      BoxOfficeRecord.find(recordFilter).sort({ reportingDate: -1, amount: -1 }).limit(60).lean(),
      BoxOfficeRecord.find({ ...recordFilter, period: 'today' }).sort({ reportingDate: -1, amount: -1 }).limit(10).lean(),
      BoxOfficeRecord.find({ ...recordFilter, period: 'opening_day' }).sort({ amount: -1 }).limit(10).lean(),
      BoxOfficeRecord.find({ ...recordFilter, period: 'first_week' }).sort({ amount: -1 }).limit(10).lean(),
      BoxOfficeRecord.find({ ...recordFilter, territory: 'worldwide' }).sort({ amount: -1 }).limit(10).lean(),
      BoxOfficeRecord.find({ ...recordFilter, territory: 'domestic' }).sort({ amount: -1 }).limit(10).lean(),
      BoxOfficeRecord.aggregate([
        { $match: recordFilter },
        {
          $group: {
            _id: { language: '$language', currency: '$currency' },
            domesticTotal: {
              $sum: { $cond: [{ $eq: ['$territory', 'domestic'] }, '$amount', 0] },
            },
            worldwideTotal: {
              $sum: { $cond: [{ $eq: ['$territory', 'worldwide'] }, '$amount', 0] },
            },
            recordCount: { $sum: 1 },
          },
        },
        { $sort: { worldwideTotal: -1, domesticTotal: -1 } },
      ]),
      CinemaMovie.find(movieFilter)
        .sort({ 'boxOffice.worldwideCollection': -1, 'boxOffice.domesticCollection': -1, popularity: -1 })
        .limit(50)
        .lean(),
    ])

    const serializeRec = (r: Record<string, unknown>) => ({
      ...r,
      _id: String(r._id),
      movieId: String(r.movieId),
    })

    return NextResponse.json({
      records: records.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
      dashboard: {
        todayUpdates: todayUpdates.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
        openingDayTop: openingDayTop.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
        firstWeek: firstWeek.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
        highestWorldwide: highestWorldwide.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
        highestDomestic: highestDomestic.map((r) => serializeRec(r as unknown as Record<string, unknown>)),
        languagePerformance: languageStats.map((s) => ({
          language: s._id.language,
          currency: s._id.currency,
          domesticTotal: s.domesticTotal,
          worldwideTotal: s.worldwideTotal,
          recordCount: s.recordCount,
        })),
      },
      items: movies.map((m) => ({
        _id: String(m._id),
        slug: m.slug,
        title: m.title,
        posterUrl: m.posterUrl,
        posterGradient: m.posterGradient,
        language: m.language,
        releaseDate: m.releaseDate,
        releaseStatus: m.releaseStatus,
        boxOffice: m.boxOffice,
        sourceAttribution: m.sourceAttribution,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
