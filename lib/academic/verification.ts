import { NextResponse } from 'next/server'
import AcademicProfile from '@/models/AcademicProfile'

export async function requireVerifiedAcademicProfile(
  userId: string,
): Promise<NextResponse | null> {
  const profile = await AcademicProfile.findOne({ userId })
    .select('verificationStatus verificationReason correctionsRequired correctionItems submissionVersion')
    .lean()

  if (!profile || profile.verificationStatus !== 'verified') {
    const status = profile?.verificationStatus ?? 'not_submitted'
    return NextResponse.json(
      {
        error:
          status === 'pending_verification' || status === 'under_review' || status === 'resubmitted'
            ? 'Your Academic Profile is currently under admin review. Protected academic modules unlock once verified.'
            : status === 'changes_requested'
              ? 'Corrections were requested on your Academic Profile. Please update and resubmit for verification.'
              : status === 'rejected'
                ? 'Your Academic Profile verification was rejected. Please review the reason and resubmit.'
                : 'Complete and submit your Academic Profile for verification to access this feature.',
        code: 'ACADEMIC_VERIFICATION_REQUIRED',
        verificationStatus: status,
        submissionVersion: profile?.submissionVersion ?? 0,
        verificationReason: profile?.verificationReason ?? null,
        correctionsRequired: profile?.correctionsRequired ?? null,
        correctionItems: profile?.correctionItems ?? [],
      },
      { status: 403 },
    )
  }

  return null
}
