/**
 * GET /api/admin/academic-verification/students
 *
 * Paginated, filterable list of students with their verification status.
 * Used by the admin verification dashboard table.
 *
 * Query parameters:
 *   status   - filter by verificationStatus (or 'all')
 *   search   - search by student name or email (prefix match)
 *   page     - 1-indexed, default 1
 *   limit    - 1-100, default 25
 *   sort     - 'name'|'email'|'status'|'updatedAt', default 'updatedAt'
 *   order    - 'asc'|'desc', default 'desc'
 *
 * NOTE: search/filter/sort/pagination NEVER change the global stats counters.
 * This endpoint is strictly for the table view.
 */

import { NextRequest, NextResponse }            from 'next/server'
import mongoose                                  from 'mongoose'
import { requireAdmin, handleAdminAuthError }    from '@/lib/admin-auth'
import { connectDB }                             from '@/lib/db'
import User                                      from '@/models/User'
import AcademicProfile                           from '@/models/AcademicProfile'
import { VERIFICATION_STATUSES }                 from '@/lib/academic/verification-status'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const { searchParams } = req.nextUrl
    const statusFilter = searchParams.get('status') ?? 'all'
    const search       = (searchParams.get('search') ?? '').trim()
    const page         = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const limit        = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '25', 10)))
    const sort         = (['name', 'email', 'status', 'updatedAt'] as const).includes(searchParams.get('sort') as never)
      ? (searchParams.get('sort') as 'name' | 'email' | 'status' | 'updatedAt')
      : 'updatedAt'
    const order        = searchParams.get('order') === 'asc' ? 1 : -1
    const skip         = (page - 1) * limit

    // Build User filter
    const userFilter: Record<string, unknown> = { accountStatus: 'active' }
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      userFilter.$or = [{ name: regex }, { email: regex }, { publicId: regex }]
    }

    // Fetch matching active users
    const matchingUsers = await User.find(userFilter)
      .select('_id publicId name email')
      .lean<{ _id: mongoose.Types.ObjectId; publicId: string; name: string; email: string }[]>()

    const userIds = matchingUsers.map((u) => u._id)
    const userMap = new Map(matchingUsers.map((u) => [String(u._id), u]))

    // Build profile filter
    const profileFilter: Record<string, unknown> = { userId: { $in: userIds } }
    if (statusFilter !== 'all' && (VERIFICATION_STATUSES as readonly string[]).includes(statusFilter)) {
      profileFilter.verificationStatus = statusFilter
    }

    // Fetch profiles
    const profiles = await AcademicProfile.find(profileFilter)
      .select('userId verificationStatus verificationStatusUpdatedAt verificationNote submittedAt updatedAt fullName enrollmentNumber universityName degree')
      .sort({ updatedAt: -1 })
      .lean<Array<{
        _id: mongoose.Types.ObjectId
        userId: mongoose.Types.ObjectId
        verificationStatus: string
        verificationStatusUpdatedAt: Date | null
        verificationNote: string | null
        submittedAt: Date | null
        updatedAt: Date
        fullName: string
        enrollmentNumber: string
        universityName: string
        degree: string
      }>>()

    const profileUserIds = new Set(profiles.map((p) => String(p.userId)))

    // Students with no profile → not_submitted
    const usersWithNoProfile = matchingUsers.filter((u) => !profileUserIds.has(String(u._id)))
    const noProfileStudents = statusFilter === 'all' || statusFilter === 'not_submitted'
      ? usersWithNoProfile
      : []

    // Build combined result rows
    type Row = {
      profileId: string | null
      userId: string
      lifeFlowId: string
      name: string
      email: string
      verificationStatus: string
      verificationStatusUpdatedAt: string | null
      submittedAt: string | null
      fullName: string
      enrollmentNumber: string
      universityName: string
      degree: string
    }

    const rows: Row[] = [
      ...profiles.map((p) => {
        const user = userMap.get(String(p.userId))
        return {
          profileId:                   String(p._id),
          userId:                      String(p.userId),
          lifeFlowId:                  user?.publicId ?? '',
          name:                        user?.name ?? '',
          email:                       user?.email ?? '',
          verificationStatus:          p.verificationStatus ?? 'not_submitted',
          verificationStatusUpdatedAt: p.verificationStatusUpdatedAt?.toISOString() ?? null,
          submittedAt:                 p.submittedAt?.toISOString() ?? null,
          fullName:                    p.fullName ?? '',
          enrollmentNumber:            p.enrollmentNumber ?? '',
          universityName:              p.universityName ?? '',
          degree:                      p.degree ?? '',
        }
      }),
      ...noProfileStudents.map((u) => ({
        profileId:                   null,
        userId:                      String(u._id),
        lifeFlowId:                  u.publicId,
        name:                        u.name,
        email:                       u.email,
        verificationStatus:          'not_submitted',
        verificationStatusUpdatedAt: null,
        submittedAt:                 null,
        fullName:                    '',
        enrollmentNumber:            '',
        universityName:              '',
        degree:                      '',
      })),
    ]

    // Sort combined rows
    rows.sort((a, b) => {
      let va: string | number, vb: string | number
      if (sort === 'name')      { va = a.name.toLowerCase();              vb = b.name.toLowerCase() }
      else if (sort === 'email') { va = a.email.toLowerCase();             vb = b.email.toLowerCase() }
      else if (sort === 'status') { va = a.verificationStatus;              vb = b.verificationStatus }
      else                        { va = a.verificationStatusUpdatedAt ?? ''; vb = b.verificationStatusUpdatedAt ?? '' }
      if (va < vb) return -1 * order
      if (va > vb) return  1 * order
      return 0
    })

    const total = rows.length
    const paginated = rows.slice(skip, skip + limit)

    return NextResponse.json({
      students: paginated,
      total,
      page,
      limit,
      hasMore: skip + paginated.length < total,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
