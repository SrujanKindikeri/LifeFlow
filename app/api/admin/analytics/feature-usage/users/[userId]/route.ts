import { NextRequest, NextResponse } from 'next/server'
import mongoose, { isValidObjectId } from 'mongoose'
import { requireAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import { parseAnalyticsRange } from '@/lib/analytics/admin-aggregation'
import { FEATURE_USAGE_MAP } from '@/lib/analytics/feature-usage'
import { ALL_FEATURE_KEYS } from '@/lib/features/catalog'
import { maskEmail } from '@/lib/auth/email-templates'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> }
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    const { userId } = await context.params

    if (!isValidObjectId(userId)) {
      return NextResponse.json({ error: { message: 'Invalid user ID.' } }, { status: 400 })
    }

    await connectDB()

    const sp = req.nextUrl.searchParams
    const range = parseAnalyticsRange({
      preset: sp.get('preset'),
      from: sp.get('from'),
      to: sp.get('to'),
    })

    const user = await User.findById(userId)
      .select('name email publicId accountStatus createdAt lastActiveAt enabledFeatures')
      .lean<{
        _id: unknown
        name: string
        email: string
        publicId: string
        accountStatus?: string
        createdAt: Date
        lastActiveAt?: Date | null
        enabledFeatures?: string[]
      } | null>()

    if (!user) {
      return NextResponse.json({ error: { message: 'User not found.' } }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(userId)

    const [featureBreakdownRaw, dailyTimelineRaw] = await Promise.all([
      FeatureUsageEvent.aggregate([
        {
          $match: {
            userId: uid,
            timestamp: { $gte: range.fromDate, $lte: range.toDate },
          },
        },
        {
          $group: {
            _id: '$featureKey',
            category: { $first: '$category' },
            interactions: { $sum: 1 },
            lastUsedAt: { $max: '$timestamp' },
          },
        },
        { $sort: { interactions: -1 } },
      ]),
      FeatureUsageEvent.aggregate([
        {
          $match: {
            userId: uid,
            timestamp: { $gte: range.fromDate, $lte: range.toDate },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$timestamp' } },
            interactions: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ])

    const canViewFullEmail = admin.role === 'super_admin' || admin.role === 'admin'
    const features = featureBreakdownRaw.map((f) => {
      const key = String(f._id)
      const meta = FEATURE_USAGE_MAP.get(key)
      return {
        featureKey: key,
        label: meta?.label ?? key,
        category: meta?.category ?? f.category,
        interactions: Number(f.interactions ?? 0),
        lastUsedAt: f.lastUsedAt ? new Date(f.lastUsedAt).toISOString() : null,
      }
    })

    const categoryTotals = { personal: 0, expenses: 0, academic: 0 }
    for (const f of features) {
      if (f.category === 'personal' || f.category === 'expenses' || f.category === 'academic') {
        categoryTotals[f.category as keyof typeof categoryTotals] += f.interactions
      }
    }

    await writeAuditLog({
      actor: admin,
      action: 'admin_analytics_user_profile_view',
      target: { type: 'user', id: user.publicId },
      result: 'success',
      metadata: { targetUserId: userId, preset: range.preset },
    })

    return NextResponse.json({
      user: {
        userId: String(user._id),
        name: user.name,
        email: canViewFullEmail ? user.email : maskEmail(user.email),
        lifeFlowId: user.publicId,
        accountStatus: user.accountStatus ?? 'active',
        registeredAt: user.createdAt.toISOString(),
        lastActiveAt: user.lastActiveAt ? new Date(user.lastActiveAt).toISOString() : null,
        enabledFeaturesCount: Array.isArray(user.enabledFeatures)
          ? user.enabledFeatures.length
          : ALL_FEATURE_KEYS.length,
      },
      totalInteractions: features.reduce((s, f) => s + f.interactions, 0),
      totalFeaturesUsed: features.length,
      categoryTotals,
      features,
      timeline: dailyTimelineRaw.map((d) => ({
        day: String(d._id),
        interactions: Number(d.interactions ?? 0),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
