import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import { parseAnalyticsRange } from '@/lib/analytics/admin-aggregation'
import { FEATURE_USAGE_MAP } from '@/lib/analytics/feature-usage'
import { maskEmail } from '@/lib/auth/email-templates'

export const dynamic = 'force-dynamic'

type SortKey =
  | 'most_active'
  | 'least_active'
  | 'recently_active'
  | 'highest_features'
  | 'registration_date'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    await connectDB()

    const sp = req.nextUrl.searchParams
    const q = (sp.get('q') ?? '').trim()
    const sortParam = (sp.get('sort') ?? 'most_active') as SortKey
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1)
    const limit = Math.min(50, Math.max(5, Number(sp.get('limit') ?? 15) || 15))
    const range = parseAnalyticsRange({
      preset: sp.get('preset'),
      from: sp.get('from'),
      to: sp.get('to'),
    })

    const matchStage: Record<string, unknown> = {
      accountStatus: { $ne: 'deleted' },
    }
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escaped, 'i')
      matchStage.$or = [{ name: regex }, { email: regex }, { publicId: regex }]
    }

    const sortStage: Record<string, 1 | -1> =
      sortParam === 'least_active'
        ? { totalInteractions: 1, createdAt: -1 }
        : sortParam === 'recently_active'
        ? { lastActiveAt: -1, totalInteractions: -1 }
        : sortParam === 'highest_features'
        ? { totalFeaturesUsed: -1, totalInteractions: -1 }
        : sortParam === 'registration_date'
        ? { createdAt: -1 }
        : { totalInteractions: -1, lastActiveAt: -1 }

    const skip = (page - 1) * limit

    const [aggResult] = await User.aggregate([
      { $match: matchStage },
      {
        $lookup: {
          from: 'feature_usage_events',
          let: { uid: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$userId', '$$uid'] },
                timestamp: { $gte: range.fromDate, $lte: range.toDate },
              },
            },
            {
              $project: {
                featureKey: 1,
                category: 1,
                timestamp: 1,
              },
            },
          ],
          as: 'events',
        },
      },
      {
        $addFields: {
          totalInteractions: { $size: '$events' },
          totalFeaturesUsed: {
            $size: {
              $setUnion: [
                {
                  $map: {
                    input: '$events',
                    as: 'ev',
                    in: '$$ev.featureKey',
                  },
                },
                [],
              ],
            },
          },
          lastActiveAt: {
            $ifNull: [{ $max: '$events.timestamp' }, '$lastActiveAt'],
          },
        },
      },
      {
        $facet: {
          totalCount: [{ $count: 'count' }],
          rows: [
            { $sort: sortStage },
            { $skip: skip },
            { $limit: limit },
            {
              $project: {
                name: 1,
                email: 1,
                publicId: 1,
                createdAt: 1,
                lastActiveAt: 1,
                totalInteractions: 1,
                totalFeaturesUsed: 1,
                events: 1,
              },
            },
          ],
        },
      },
    ])

    const total = aggResult?.totalCount?.[0]?.count ?? 0
    const rawRows = (aggResult?.rows ?? []) as Array<{
      _id: unknown
      name: string
      email: string
      publicId: string
      createdAt: Date
      lastActiveAt?: Date | null
      totalInteractions: number
      totalFeaturesUsed: number
      events: Array<{ featureKey: string; category: string }>
    }>

    const canViewFullEmail = admin.role === 'super_admin' || admin.role === 'admin'
    const nowMs = Date.now()

    const users = rawRows.map((u) => {
      const catCounts: Record<string, number> = {}
      const featCounts: Record<string, number> = {}
      for (const ev of u.events ?? []) {
        catCounts[ev.category] = (catCounts[ev.category] ?? 0) + 1
        featCounts[ev.featureKey] = (featCounts[ev.featureKey] ?? 0) + 1
      }
      const topCat = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
      const topFeatKey = Object.entries(featCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
      const topFeatLabel = topFeatKey
        ? FEATURE_USAGE_MAP.get(topFeatKey)?.label ?? topFeatKey
        : null

      const lastMs = u.lastActiveAt ? new Date(u.lastActiveAt).getTime() : 0
      const daysSince = lastMs ? (nowMs - lastMs) / 86400_000 : Infinity
      const activityStatus =
        daysSince <= 1 ? 'Active' : daysSince <= 7 ? 'Recent' : 'Inactive'

      return {
        userId: String(u._id),
        name: u.name,
        email: canViewFullEmail ? u.email : maskEmail(u.email),
        lifeFlowId: u.publicId,
        registeredAt: u.createdAt.toISOString(),
        lastActiveAt: u.lastActiveAt ? new Date(u.lastActiveAt).toISOString() : null,
        totalFeaturesUsed: u.totalFeaturesUsed,
        totalInteractions: u.totalInteractions,
        mostUsedCategory: topCat,
        mostUsedFeature: topFeatLabel,
        activityStatus,
      }
    })

    await writeAuditLog({
      actor: admin,
      action: 'admin_analytics_users_view',
      result: 'success',
      metadata: { page, limit, sort: sortParam, hasQuery: Boolean(q) },
    })

    return NextResponse.json({
      users,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
