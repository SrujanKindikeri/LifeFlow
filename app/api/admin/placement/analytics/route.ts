import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import AcademicProfile from '@/models/AcademicProfile'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePlacementAdmin({ skipActivityUpdate: true })
    await connectDB()

    const now = new Date()
    const inSevenDays = new Date(now.getTime() + 7 * 86400_000)

    const [
      totalPublished,
      activeOpportunities,
      upcomingDeadlines,
      totalApplications,
      eligibleStudentsBaseline,
      statusAgg,
      companyAgg,
    ] = await Promise.all([
      PlacementOpportunity.countDocuments({ status: { $in: ['published', 'closed'] } }),
      PlacementOpportunity.countDocuments({ status: 'published' }),
      PlacementOpportunity.countDocuments({
        status: 'published',
        applicationDeadline: { $gte: now, $lte: inSevenDays },
      }),
      PlacementApplication.countDocuments({ status: { $nin: ['not_applied', 'interested'] } }),
      AcademicProfile.countDocuments({ onboardingCompleted: true }),
      PlacementApplication.aggregate([
        { $match: { status: { $ne: 'not_applied' } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      PlacementOpportunity.aggregate([
        { $match: { status: { $ne: 'archived' } } },
        {
          $group: {
            _id: '$companyName',
            drivesCount: { $sum: 1 },
            publishedCount: { $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] } },
          },
        },
        { $sort: { drivesCount: -1 } },
        { $limit: 15 },
      ]),
    ])

    const statusDistribution: Record<string, number> = {}
    for (const row of statusAgg) {
      statusDistribution[String(row._id)] = Number(row.count)
    }

    return NextResponse.json({
      analytics: {
        totalPublished,
        activeOpportunities,
        upcomingDeadlines,
        totalApplications,
        eligibleStudentsBaseline,
        statusDistribution,
        companyActivity: companyAgg.map((c) => ({
          companyName: String(c._id),
          drivesCount: Number(c.drivesCount),
          publishedCount: Number(c.publishedCount),
        })),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
