import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import EntertainmentContent from '@/models/entertainment/EntertainmentContent'
import {
  ALL_ENTERTAINMENT_GENRES,
  ENTERTAINMENT_CATALOG,
  searchCatalog,
  type EntertainmentMovie,
} from '@/lib/entertainment/catalog'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAuth({ skipActivityUpdate: true })
    const q = req.nextUrl.searchParams.get('q') ?? ''
    const genre = req.nextUrl.searchParams.get('genre') ?? ''

    await connectDB()
    const dbItems = await EntertainmentContent.find({ enabled: true })
      .sort({ featured: -1, updatedAt: -1 })
      .lean()

    const mappedDb: EntertainmentMovie[] = dbItems.map((m) => ({
      id: m.movieId,
      title: m.title,
      tagline: m.tagline ?? '',
      overview: m.overview ?? '',
      genres: m.genres ?? [],
      releaseYear: m.releaseYear ?? 2025,
      durationMinutes: m.durationMinutes ?? 90,
      rating: m.rating ?? 8.0,
      director: m.director ?? 'Unknown',
      cast: m.cast ?? [],
      streamUrl: m.streamUrl,
      accentColor: m.accentColor ?? '#2563eb',
      posterGradient: m.posterGradient ?? 'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)',
      featured: Boolean(m.featured),
    }))

    const staticItems = searchCatalog({ q, genre })
    const qLower = q.trim().toLowerCase()
    const filteredDb = mappedDb.filter((m) => {
      const matchesGenre = !genre || genre === 'All' || m.genres.includes(genre)
      const matchesQuery =
        !qLower ||
        m.title.toLowerCase().includes(qLower) ||
        m.tagline.toLowerCase().includes(qLower) ||
        m.overview.toLowerCase().includes(qLower) ||
        m.director.toLowerCase().includes(qLower) ||
        m.genres.some((g) => g.toLowerCase().includes(qLower))
      return matchesGenre && matchesQuery
    })

    const combined = [...filteredDb, ...staticItems]
    const allFeatured = [
      ...mappedDb.filter((m) => m.featured),
      ...ENTERTAINMENT_CATALOG.filter((m) => m.featured),
    ]

    return NextResponse.json({
      items: combined,
      featured: allFeatured,
      genres: ['All', ...ALL_ENTERTAINMENT_GENRES],
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
