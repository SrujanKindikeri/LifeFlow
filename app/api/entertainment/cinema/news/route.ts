import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import CinemaDataSourceStatus from '@/models/entertainment/CinemaDataSourceStatus'
import { refreshCinemaDataIfStale } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    void refreshCinemaDataIfStale()

    const now = new Date()
    await CinemaNewsArticle.updateMany(
      { status: 'scheduled', scheduledFor: { $lte: now } },
      { $set: { status: 'published', publishedAt: now } },
    )

    const sp = req.nextUrl.searchParams
    const category = sp.get('category')?.trim() ?? 'all'
    const q = sp.get('q')?.trim() ?? ''
    const page = Math.max(1, Number(sp.get('page') || 1))
    const limit = Math.min(40, Math.max(1, Number(sp.get('limit') || 20)))

    const filter: Record<string, unknown> = {
      moderationStatus: 'approved',
      $or: [{ status: 'published' }, { status: { $exists: false } }],
    }
    if (category && category !== 'all') filter.category = category
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$and = [
        { $or: [{ status: 'published' }, { status: { $exists: false } }] },
        {
          $or: [
            { title: { $regex: esc, $options: 'i' } },
            { summary: { $regex: esc, $options: 'i' } },
            { sourceName: { $regex: esc, $options: 'i' } },
          ],
        },
      ]
      delete filter.$or
    }

    const [articles, total, sourceStatus] = await Promise.all([
      CinemaNewsArticle.find(filter)
        .sort({ featured: -1, publishedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CinemaNewsArticle.countDocuments(filter),
      CinemaDataSourceStatus.findOne({ providerKey: 'cinema_news_rss' }).lean(),
    ])

    return NextResponse.json({
      items: articles.map((a) => ({
        ...a,
        _id: String(a._id),
        likedByMe: (a.likes ?? []).some((id) => String(id) === auth.userId),
      })),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      sourceStatus: sourceStatus
        ? {
            status: sourceStatus.status,
            lastSuccessAt: sourceStatus.lastSuccessAt,
            lastError: sourceStatus.lastError,
          }
        : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
