/**
 * app/api/academic/profile/submit/route.ts
 *
 * POST — Submit academic profile for admin verification.
 * Transitions submissionStatus from 'not_submitted' or 'changes_requested'
 * to 'pending_verification'.
 */
import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { serializeDoc } from '@/lib/academic/server'
import AcademicProfile from '@/models/AcademicProfile'

export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId })
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found' }, { status: 404 })
    }

    if (!profile.onboardingCompleted) {
      return NextResponse.json(
        { error: 'Complete your academic profile before submitting for verification.' },
        { status: 400 },
      )
    }

    const allowedFromStatuses = ['not_submitted', 'changes_requested', 'rejected']
    if (!allowedFromStatuses.includes(profile.submissionStatus ?? 'not_submitted')) {
      return NextResponse.json(
        {
          error: `Profile is already ${profile.submissionStatus}. No resubmission needed.`,
        },
        { status: 409 },
      )
    }

    profile.submissionStatus = 'pending_verification'
    profile.verificationNotes = ''
    profile.serverRevision += 1
    await profile.save()

    return NextResponse.json({ profile: serializeDoc(profile) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to submit academic profile' }, { status: 500 })
  }
}
