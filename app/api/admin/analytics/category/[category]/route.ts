import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import { buildCategoryAnalytics } from '@/lib/analytics/category-aggregation'
import type { FeatureUsageCategory } from '@/models/FeatureUsageEvent'

export const dynamic = 'force-dynamic'

const VALID_CATEGORIES = new Set<FeatureUsageCategory>(['personal', 'expenses', 'academic'])

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ category: string }> }
): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const { category } = await params
    if (!VALID_CATEGORIES.has(category as FeatureUsageCategory)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid category. Use personal, expenses, or academic.' } },
        { status: 400 }
      )
    }

    const { searchParams } = new URL(req.url)
    const tzRaw = searchParams.get('tzOffsetMinutes')
    const tzOffsetMinutes = tzRaw !== null ? Number(tzRaw) : 0

    const data = await buildCategoryAnalytics({
      category: category as FeatureUsageCategory,
      preset: searchParams.get('preset'),
      from: searchParams.get('from'),
      to: searchParams.get('to'),
      tzOffsetMinutes: Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 0,
      search: searchParams.get('search') || undefined,
      featureFilter: searchParams.get('feature') || undefined,
      issueOnly: searchParams.get('issueOnly') === 'true',
      issueType: searchParams.get('issueType') || undefined,
      issueStatus: searchParams.get('issueStatus') || undefined,
      page: parseInt(searchParams.get('page') || '1', 10) || 1,
      limit: parseInt(searchParams.get('limit') || '25', 10) || 25,
    })

    return NextResponse.json(data)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
