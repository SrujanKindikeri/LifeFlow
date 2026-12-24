import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import {
  ALL_ENTERTAINMENT_GENRES,
  ENTERTAINMENT_CATALOG,
  searchCatalog,
} from '@/lib/entertainment/catalog'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAuth({ skipActivityUpdate: true })
    const q = req.nextUrl.searchParams.get('q') ?? ''
    const genre = req.nextUrl.searchParams.get('genre') ?? ''
    const items = searchCatalog({ q, genre })
    return NextResponse.json({
      items,
      featured: ENTERTAINMENT_CATALOG.filter((m) => m.featured),
      genres: ['All', ...ALL_ENTERTAINMENT_GENRES],
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
