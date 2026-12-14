import 'server-only'
import LegalConsent, {
  generateConsentRecordId,
  type ConsentAccountType,
  type ConsentEventType,
  type ConsentSignupSource,
} from '@/models/LegalConsent'
import AdminUser from '@/models/AdminUser'
import User from '@/models/User'
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  MINIMUM_REQUIRED_PRIVACY_VERSION,
  MINIMUM_REQUIRED_TERMS_VERSION,
} from './documents'

export function detectSignupSource(
  headers: Headers,
  explicitSource?: string | null,
): ConsentSignupSource {
  if (explicitSource === 'web' || explicitSource === 'windows' || explicitSource === 'android') {
    return explicitSource
  }
  const clientHeader = (headers.get('x-lifeflow-client') ?? '').toLowerCase()
  const ua = (headers.get('user-agent') ?? '').toLowerCase()
  if (clientHeader === 'mobile' || ua.includes('okhttp') || ua.includes('android')) {
    return 'android'
  }
  if (ua.includes('lifeflowdesktop/')) {
    return 'windows'
  }
  return 'web'
}

export async function recordUserConsent(params: {
  userId: string
  signupSource: ConsentSignupSource
  eventType: ConsentEventType
  accountType?: ConsentAccountType
  termsVersion?: string
  privacyVersion?: string
}) {
  const now = new Date()
  const accountType: ConsentAccountType = params.accountType ?? 'user'
  const termsVersion = params.termsVersion ?? CURRENT_TERMS_VERSION
  const privacyVersion = params.privacyVersion ?? CURRENT_PRIVACY_VERSION
  const consentRecordId = generateConsentRecordId()

  if (params.eventType === 'reacceptance') {
    await LegalConsent.updateMany(
      { userId: params.userId, accountType, consentStatus: 'accepted' },
      { $set: { consentStatus: 'superseded' } },
    )
  }

  const record = await LegalConsent.create({
    consentRecordId,
    userId: params.userId,
    accountType,
    termsVersion,
    privacyVersion,
    acceptedAt: now,
    consentStatus: 'accepted',
    signupSource: params.signupSource,
    eventType: params.eventType,
  })

  if (accountType === 'admin') {
    await AdminUser.findByIdAndUpdate(params.userId, {
      $set: {
        acceptedTermsVersion: termsVersion,
        acceptedPrivacyVersion: privacyVersion,
        latestConsentAt: now,
        latestConsentId: consentRecordId,
      },
    })
  } else {
    await User.findByIdAndUpdate(params.userId, {
      $set: {
        acceptedTermsVersion: termsVersion,
        acceptedPrivacyVersion: privacyVersion,
        latestConsentAt: now,
        latestConsentId: consentRecordId,
      },
    })
  }

  return record
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export function computeNeedsReacceptance(
  acceptedTermsVersion: string | null | undefined,
  acceptedPrivacyVersion: string | null | undefined,
  minTerms: string | null = MINIMUM_REQUIRED_TERMS_VERSION,
  minPrivacy: string | null = MINIMUM_REQUIRED_PRIVACY_VERSION,
): boolean {
  if (minTerms) {
    if (!acceptedTermsVersion || compareSemver(acceptedTermsVersion, minTerms) < 0) {
      return true
    }
  }
  if (minPrivacy) {
    if (!acceptedPrivacyVersion || compareSemver(acceptedPrivacyVersion, minPrivacy) < 0) {
      return true
    }
  }
  return false
}

export async function getUserConsentState(
  userId: string,
  accountType: ConsentAccountType = 'user',
) {
  const accountPromise =
    accountType === 'admin'
      ? AdminUser.findById(userId)
          .select('acceptedTermsVersion acceptedPrivacyVersion latestConsentAt latestConsentId')
          .lean()
      : User.findById(userId)
          .select('acceptedTermsVersion acceptedPrivacyVersion latestConsentAt latestConsentId')
          .lean()

  const [user, history] = await Promise.all([
    accountPromise,
    LegalConsent.find({
      userId,
      ...(accountType === 'admin'
        ? { accountType: 'admin' }
        : { $or: [{ accountType: 'user' }, { accountType: { $exists: false } }] }),
    })
      .sort({ acceptedAt: -1 })
      .limit(25)
      .lean(),
  ])

  const acceptedTermsVersion = user?.acceptedTermsVersion ?? null
  const acceptedPrivacyVersion = user?.acceptedPrivacyVersion ?? null
  const needsReacceptance = computeNeedsReacceptance(
    acceptedTermsVersion,
    acceptedPrivacyVersion,
  )

  return {
    currentTermsVersion: CURRENT_TERMS_VERSION,
    currentPrivacyVersion: CURRENT_PRIVACY_VERSION,
    acceptedTermsVersion,
    acceptedPrivacyVersion,
    latestConsentAt: user?.latestConsentAt ? new Date(user.latestConsentAt).toISOString() : null,
    latestConsentId: user?.latestConsentId ?? null,
    needsReacceptance,
    consentHistory: history.map((h) => ({
      consentRecordId: h.consentRecordId,
      termsVersion: h.termsVersion,
      privacyVersion: h.privacyVersion,
      acceptedAt: new Date(h.acceptedAt).toISOString(),
      consentStatus: h.consentStatus,
      signupSource: h.signupSource,
      eventType: h.eventType,
    })),
  }
}
