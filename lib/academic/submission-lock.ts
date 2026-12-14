import 'server-only'
import mongoose from 'mongoose'
import AcademicCorrectionToken from '@/models/AcademicCorrectionToken'
import VerificationRequest, { type VerificationRequestStatus } from '@/models/VerificationRequest'
import VerificationToken from '@/models/VerificationToken'

const ACTIVE_INVITATION_STATUSES: VerificationRequestStatus[] = [
  'request_sent',
  'email_delivery_unconfirmed',
  'email_delivered',
  'link_opened',
  'in_progress',
]

export function isProfileLocked(profile: {
  profileLocked?: boolean | null
  verificationStatus?: string | null
}): boolean {
  if (typeof profile.profileLocked === 'boolean') {
    return profile.profileLocked
  }
  return (profile.verificationStatus || 'not_submitted') !== 'not_submitted'
}

export async function assertStudentUploadAllowed(profile: {
  _id: mongoose.Types.ObjectId | string
  profileLocked?: boolean | null
  verificationStatus: string
  reuploadRequest?: { fulfilledAt?: Date | null } | null
}): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  if (!isProfileLocked(profile)) {
    return { allowed: true }
  }
  if (profile.reuploadRequest && !profile.reuploadRequest.fulfilledAt) {
    return { allowed: true }
  }

  const now = new Date()
  const profileId = new mongoose.Types.ObjectId(String(profile._id))

  const activeReq = await VerificationRequest.findOne({
    profileId,
    status: { $in: ACTIVE_INVITATION_STATUSES },
  })
    .select('_id')
    .lean<{ _id: mongoose.Types.ObjectId } | null>()

  if (activeReq) {
    const validToken = await VerificationToken.findOne({
      requestId: activeReq._id,
      consumed: false,
      revoked: false,
      expiresAt: { $gt: now },
    })
      .select('_id')
      .lean()

    if (validToken) {
      return { allowed: true }
    }
  }

  const activeCorrectionToken = await AcademicCorrectionToken.findOne({
    profileId,
    revoked: false,
    expiresAt: { $gt: now },
  })
    .select('_id')
    .lean()

  if (activeCorrectionToken) {
    return { allowed: true }
  }

  return {
    allowed: false,
    reason: 'Your academic profile is locked. Changes require administrator approval.',
  }
}
