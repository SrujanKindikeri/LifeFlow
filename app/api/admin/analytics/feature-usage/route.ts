import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { buildFeatureUsageAnalytics, parseAnalyticsRange } from '@/lib/analytics/admin-aggregation'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const sp = req.nextUrl.searchParams
    const tzParam = sp.get('tzOffsetMinutes')
    const range = parseAnalyticsRange({
      preset: sp.get('preset'),
      from: sp.get('from'),
      to: sp.get('to'),
      tzOffsetMinutes: tzParam !== null ? Number(tzParam) : 0,
    })

    const data = await buildFeatureUsageAnalytics(range)
    return NextResponse.json(data)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
