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
      totalOpportunities,
      totalPublished,
      activeOpportunities,
      upcomingDrives,
      upcomingDeadlines,
      expiredOpportunities,
      draftOpportunities,
      totalApplications,
      eligibleStudentsBaseline,
      statusAgg,
      companyAgg,
      engagementAgg,
      topEngagement,
    ] = await Promise.all([
      PlacementOpportunity.countDocuments({ status: { $nin: ['archived', 'deleted'] } }),
      PlacementOpportunity.countDocuments({ status: { $in: ['published', 'closed'] } }),
      PlacementOpportunity.countDocuments({ status: 'published' }),
      PlacementOpportunity.countDocuments({ status: 'scheduled' }),
      PlacementOpportunity.countDocuments({
        status: 'published',
        applicationDeadline: { $gte: now, $lte: inSevenDays },
      }),
      PlacementOpportunity.countDocuments({ status: 'closed' }),
      PlacementOpportunity.countDocuments({ status: 'draft' }),
      PlacementApplication.countDocuments({ status: { $nin: ['not_applied', 'withdrawn'] } }),
      AcademicProfile.countDocuments({ onboardingCompleted: true }),
      PlacementApplication.aggregate([
        { $match: { status: { $ne: 'not_applied' } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      PlacementOpportunity.aggregate([
        { $match: { status: { $nin: ['archived', 'deleted'] } } },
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
      PlacementOpportunity.aggregate([
        { $match: { status: { $nin: ['archived', 'deleted'] } } },
        {
          $group: {
            _id: null,
            totalViews: { $sum: { $ifNull: ['$viewCount', 0] } },
            totalApplyClicks: { $sum: { $ifNull: ['$applyClickCount', 0] } },
          },
        },
      ]),
      PlacementOpportunity.find({ status: { $in: ['published', 'closed'] } })
        .select('companyName title status viewCount applyClickCount applicationMethod')
        .sort({ applyClickCount: -1, viewCount: -1 })
        .limit(10)
        .lean(),
    ])

    const statusDistribution: Record<string, number> = {}
    for (const row of statusAgg) {
      statusDistribution[String(row._id)] = Number(row.count)
    }

    const totalViews = Number(engagementAgg[0]?.totalViews ?? 0)
    const totalApplyClicks = Number(engagementAgg[0]?.totalApplyClicks ?? 0)
    const ctrPct = totalViews > 0 ? Math.round((totalApplyClicks / totalViews) * 1000) / 10 : 0

    return NextResponse.json({
      analytics: {
        totalOpportunities,
        totalPublished,
        activeOpportunities,
        upcomingDrives,
        upcomingDeadlines,
        expiredOpportunities,
        draftOpportunities,
        totalApplications,
        totalViews,
        totalApplyClicks,
        ctrPct,
        eligibleStudentsBaseline,
        statusDistribution,
        companyActivity: companyAgg.map((c) => ({
          companyName: String(c._id),
          drivesCount: Number(c.drivesCount),
          publishedCount: Number(c.publishedCount),
        })),
        opportunityEngagement: topEngagement.map((o) => {
          const views = Number(o.viewCount ?? 0)
          const clicks = Number(o.applyClickCount ?? 0)
          return {
            id: String(o._id),
            companyName: o.companyName,
            title: o.title,
            status: o.status,
            applicationMethod: o.applicationMethod || 'internal',
            views,
            applyClicks: clicks,
            ctrPct: views > 0 ? Math.round((clicks / views) * 1000) / 10 : 0,
          }
        }),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
