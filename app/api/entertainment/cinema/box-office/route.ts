import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const language = req.nextUrl.searchParams.get('language')?.trim() ?? ''
    const filter: Record<string, unknown> = {
      enabled: true,
      $or: [
        { 'boxOffice.worldwideCollection': { $gt: 0 } },
        { 'boxOffice.domesticCollection': { $gt: 0 } },
        { 'boxOffice.openingDayCollection': { $gt: 0 } },
        { 'boxOffice.budget': { $gt: 0 } },
      ],
    }
    if (language && language !== 'All') filter.language = language

    const movies = await CinemaMovie.find(filter)
      .sort({ 'boxOffice.worldwideCollection': -1, 'boxOffice.domesticCollection': -1, popularity: -1 })
      .limit(50)
      .lean()

    return NextResponse.json({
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
