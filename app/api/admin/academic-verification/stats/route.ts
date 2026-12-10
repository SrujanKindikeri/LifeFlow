/**
 * GET /api/admin/academic-verification/stats
 *
 * Returns the seven verification status counters for the dashboard.
 *
 * COUNTING LOGIC
 * ──────────────
 * Eligible population = all User records with accountStatus 'active'
 * that have a completed AcademicProfile (onboardingCompleted === true).
 *
 * Not Submitted = eligible students where verificationStatus is 'not_submitted'
 *                OR where onboardingCompleted is false (never submitted).
 * All other statuses = direct match against AcademicProfile.verificationStatus.
 *
 * Students without an AcademicProfile at all count toward Not Submitted.
 *
 * IMPORTANT: These are global totals — they never change with search/filter
 * parameters.  The student TABLE uses separate pagination parameters.
 *
 * Returns 503 (not 0) on database error so the UI can show an error state
 * rather than silently displaying zero.
 */

import { NextResponse }                         from 'next/server'
import { requireAdmin, handleAdminAuthError }    from '@/lib/admin-auth'
import { connectDB }                             from '@/lib/db'
import mongoose                                  from 'mongoose'
import User                                      from '@/models/User'
import AcademicProfile                           from '@/models/AcademicProfile'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    // All active user IDs
    const activeUserIds = await User.distinct('_id', { accountStatus: 'active' }) as mongoose.Types.ObjectId[]

    // Count profiles that exist and have verificationStatus set
    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUserIds } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])

    const profilesWithStatus: Record<string, number> = {}
    let totalWithProfile = 0
    for (const row of statusAgg) {
      profilesWithStatus[row._id ?? 'not_submitted'] = row.count
      totalWithProfile += row.count
    }

    // Students with no profile at all → all count as not_submitted
    const usersWithProfile = await AcademicProfile.distinct('userId', { userId: { $in: activeUserIds } })
    const studentsWithNoProfile = activeUserIds.length - usersWithProfile.length

    const notSubmitted = (profilesWithStatus['not_submitted'] ?? 0) + studentsWithNoProfile

    return NextResponse.json({
      stats: {
        not_submitted:     notSubmitted,
        pending:           profilesWithStatus['pending']           ?? 0,
        under_review:      profilesWithStatus['under_review']      ?? 0,
        changes_requested: profilesWithStatus['changes_requested'] ?? 0,
        resubmitted:       profilesWithStatus['resubmitted']       ?? 0,
        verified:          profilesWithStatus['verified']          ?? 0,
        rejected:          profilesWithStatus['rejected']          ?? 0,
      },
      total: activeUserIds.length,
      generatedAt: new Date().toISOString(),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
