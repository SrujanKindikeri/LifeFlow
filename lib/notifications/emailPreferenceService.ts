import mongoose from 'mongoose'
import User, { type IUser } from '@/models/User'
import EmailPreferenceLog, { type EmailPreferenceSource } from '@/models/EmailPreferenceLog'
import { getNotificationService } from '@/lib/notifications'
import { getAppUrl } from '@/lib/env'
import { logger } from '@/lib/logger'

function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
}

export class ExplicitConsentRequiredError extends Error {
  readonly statusCode = 400
  constructor(message = 'Explicit user consent is required before enabling email notifications.') {
    super(message)
    this.name = 'ExplicitConsentRequiredError'
  }
}

export class PreferenceUserNotFoundError extends Error {
  readonly statusCode = 404
  constructor(message = 'User not found.') {
    super(message)
    this.name = 'PreferenceUserNotFoundError'
  }
}

export class PreferenceAccountInactiveError extends Error {
  readonly statusCode = 403
  constructor(message = 'Email preferences cannot be modified for inactive accounts.') {
    super(message)
    this.name = 'PreferenceAccountInactiveError'
  }
}

export const DEFAULT_CONSENT_TEXT =
  'I explicitly consent to receive LifeFlow email notifications, reminders, and community updates at my registered email address. I understand I can withdraw consent at any time.'

export interface EmailCategoryFlags {
  taskReminders?: boolean
  habitReminders?: boolean
  spendingAlerts?: boolean
  dailySummary?: boolean
  weeklySummary?: boolean
  monthlySummary?: boolean
}

export async function getUserEmailPreferenceState(userId: string) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new PreferenceUserNotFoundError()
  }

  const user = await User.findById(userId)
    .select(
      'name email publicId accountStatus emailVerified emailNotifications emailConsentStatus emailConsentAt emailConsentVersion emailPreferenceUpdatedAt'
    )
    .lean<
      Pick<
        IUser,
        | '_id'
        | 'name'
        | 'email'
        | 'publicId'
        | 'accountStatus'
        | 'emailVerified'
        | 'emailNotifications'
        | 'emailConsentStatus'
        | 'emailConsentAt'
        | 'emailConsentVersion'
        | 'emailPreferenceUpdatedAt'
      >
    >()

  if (!user) {
    throw new PreferenceUserNotFoundError()
  }

  const history = await EmailPreferenceLog.find({ userId: user._id })
    .sort({ createdAt: -1 })
    .limit(25)
    .lean()

  const enabled = user.emailNotifications?.enabled === true
  const consentStatus =
    user.emailConsentStatus ?? (enabled ? 'granted' : 'not_set')

  return {
    user: {
      userId: String(user._id),
      publicId: user.publicId,
      name: user.name,
      email: user.email,
      accountStatus: user.accountStatus ?? 'active',
      emailVerified: Boolean(user.emailVerified),
      emailNotifications: {
        enabled,
        taskReminders: user.emailNotifications?.taskReminders ?? true,
        habitReminders: user.emailNotifications?.habitReminders ?? true,
        spendingAlerts: user.emailNotifications?.spendingAlerts ?? true,
        dailySummary: user.emailNotifications?.dailySummary ?? true,
        weeklySummary: user.emailNotifications?.weeklySummary ?? true,
        monthlySummary: user.emailNotifications?.monthlySummary ?? true,
      },
      emailConsentStatus: consentStatus,
      emailConsentAt: user.emailConsentAt ? new Date(user.emailConsentAt).toISOString() : null,
      emailConsentVersion: user.emailConsentVersion ?? null,
      emailPreferenceUpdatedAt: user.emailPreferenceUpdatedAt
        ? new Date(user.emailPreferenceUpdatedAt).toISOString()
        : null,
      campaignEligible:
        (user.accountStatus ?? 'active') === 'active' &&
        Boolean(user.emailVerified) &&
        isValidEmailAddress(user.email ?? '') &&
        enabled,
    },
    history: history.map((h) => ({
      id: String(h._id),
      previousEnabled: h.previousEnabled,
      newEnabled: h.newEnabled,
      consentStatus: h.consentStatus,
      explicitConsent: h.explicitConsent,
      consentVersion: h.consentVersion,
      source: h.source,
      createdAt: h.createdAt ? new Date(h.createdAt).toISOString() : null,
    })),
  }
}

export async function updateUserEmailPreference(params: {
  userId: string
  enabled: boolean
  explicitConsent?: boolean
  consentText?: string
  categories?: EmailCategoryFlags
  source?: EmailPreferenceSource
  actorUserId?: string | null
  ipAddress?: string | null
  userAgent?: string | null
}) {
  if (!mongoose.Types.ObjectId.isValid(params.userId)) {
    throw new PreferenceUserNotFoundError()
  }

  const user = await User.findById(params.userId)
    .select(
      '_id email accountStatus emailVerified emailNotifications emailConsentStatus emailConsentAt emailConsentVersion emailPreferenceUpdatedAt'
    )
    .lean<
      Pick<
        IUser,
        | '_id'
        | 'email'
        | 'accountStatus'
        | 'emailVerified'
        | 'emailNotifications'
        | 'emailConsentStatus'
        | 'emailConsentAt'
        | 'emailConsentVersion'
        | 'emailPreferenceUpdatedAt'
      >
    >()

  if (!user) {
    throw new PreferenceUserNotFoundError()
  }

  const status = user.accountStatus ?? 'active'
  if (status !== 'active') {
    throw new PreferenceAccountInactiveError()
  }

  const previousEnabled = user.emailNotifications?.enabled === true
  const newEnabled = Boolean(params.enabled)

  // Requirement 5: Require explicit user consent before changing OFF -> ON
  if (!previousEnabled && newEnabled && params.explicitConsent !== true) {
    throw new ExplicitConsentRequiredError()
  }

  const now = new Date()
  const consentStatus: 'granted' | 'revoked' = newEnabled ? 'granted' : 'revoked'

  const setPayload: Record<string, unknown> = {
    'emailNotifications.enabled': newEnabled,
    emailConsentStatus: consentStatus,
    emailConsentAt: now,
    emailConsentVersion: 'v1',
    emailPreferenceUpdatedAt: now,
  }

  if (params.categories) {
    const allowed: Array<keyof EmailCategoryFlags> = [
      'taskReminders',
      'habitReminders',
      'spendingAlerts',
      'dailySummary',
      'weeklySummary',
      'monthlySummary',
    ]
    for (const key of allowed) {
      const val = params.categories[key]
      if (typeof val === 'boolean') {
        setPayload[`emailNotifications.${key}`] = val
      }
    }
  }

  await User.updateOne({ _id: user._id }, { $set: setPayload })

  if (previousEnabled !== newEnabled || params.explicitConsent === true) {
    await EmailPreferenceLog.create({
      userId: user._id,
      userEmail: (user.email ?? '').trim().toLowerCase(),
      previousEnabled,
      newEnabled,
      consentStatus,
      explicitConsent: newEnabled ? params.explicitConsent === true : false,
      consentVersion: 'v1',
      consentText: newEnabled ? (params.consentText?.trim() || DEFAULT_CONSENT_TEXT) : null,
      source: params.source ?? 'email_preferences_page',
      actorUserId:
        params.actorUserId && mongoose.Types.ObjectId.isValid(params.actorUserId)
          ? new mongoose.Types.ObjectId(params.actorUserId)
          : user._id,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    })
  }

  logger.info('[email-preference] Updated user email preference', {
    userId: String(user._id),
    previousEnabled,
    newEnabled,
    consentStatus,
    source: params.source ?? 'email_preferences_page',
  })

  return getUserEmailPreferenceState(String(user._id))
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function sendEmailPreferenceInvitations(params: {
  userIds: string[]
  customMessage?: string
}): Promise<{
  requested: number
  sent: number
  skipped: number
  failed: number
  results: Array<{ userId: string; email: string; status: 'sent' | 'skipped' | 'failed'; reason?: string }>
}> {
  const validIds = params.userIds
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id))

  if (validIds.length === 0) {
    return { requested: 0, sent: 0, skipped: 0, failed: 0, results: [] }
  }

  const users = await User.find({ _id: { $in: validIds } })
    .select('_id name email accountStatus emailVerified emailNotifications')
    .lean<
      Array<{
        _id: mongoose.Types.ObjectId
        name?: string
        email?: string
        accountStatus?: string
        emailVerified?: boolean
        emailNotifications?: { enabled?: boolean }
      }>
    >()

  const notifier = await getNotificationService()
  const appUrl = getAppUrl().replace(/\/+$/, '')
  const preferencesUrl = `${appUrl}/app/settings/email-preferences`

  let sent = 0
  let skipped = 0
  let failed = 0
  const results: Array<{
    userId: string
    email: string
    status: 'sent' | 'skipped' | 'failed'
    reason?: string
  }> = []

  for (const user of users) {
    const userId = String(user._id)
    const email = (user.email ?? '').trim().toLowerCase()
    const name = (user.name ?? '').trim() || 'LifeFlow Member'
    const accountStatus = user.accountStatus ?? 'active'

    if (accountStatus !== 'active') {
      skipped += 1
      results.push({ userId, email, status: 'skipped', reason: `Account is ${accountStatus}` })
      continue
    }
    if (!user.emailVerified) {
      skipped += 1
      results.push({ userId, email, status: 'skipped', reason: 'Email not verified' })
      continue
    }
    if (!isValidEmailAddress(email)) {
      skipped += 1
      results.push({ userId, email, status: 'skipped', reason: 'Invalid email address' })
      continue
    }
    if (user.emailNotifications?.enabled === true) {
      skipped += 1
      results.push({ userId, email, status: 'skipped', reason: 'Email notifications already enabled' })
      continue
    }

    const customBlock = params.customMessage?.trim()
      ? `\n\n${params.customMessage.trim()}\n`
      : ''

    const text = [
      `Hi ${name},`,
      '',
      'Your email notifications on LifeFlow are currently turned off.',
      'If you would like to receive helpful reminders, summaries, and community updates, you can review and explicitly enable your email preferences at any time:',
      customBlock,
      `Manage Email Preferences: ${preferencesUrl}`,
      '',
      'Nothing changes unless you review and confirm your preference yourself.',
      '',
      'Warm regards,',
      'Team LifeFlow',
    ].join('\n')

    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;">
    <p style="margin:0 0 12px;font-size:15px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
      Email notifications for your LifeFlow account are currently <strong>OFF</strong>.
    </p>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
      If you would like to receive reminders, summaries, and important LifeFlow updates, you can review your settings and explicitly opt in at any time.
    </p>
    ${
      params.customMessage?.trim()
        ? `<div style="margin:0 0 18px;padding:12px 14px;border-radius:10px;background:#f1f5f9;font-size:13px;color:#334155;">${escapeHtml(params.customMessage.trim())}</div>`
        : ''
    }
    <a href="${escapeHtml(preferencesUrl)}" style="display:inline-block;padding:11px 20px;border-radius:10px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">
      Review &amp; Enable Email Notifications
    </a>
    <p style="margin:18px 0 0;font-size:12px;color:#64748b;">
      No preferences are changed automatically. You stay in full control.
    </p>
  </div>
</body>
</html>`

    const sendRes = await notifier.send({
      to: email,
      subject: 'Manage your LifeFlow email notification preferences',
      text,
      html,
      category: 'email_preference_invitation',
    })

    if (sendRes.ok) {
      sent += 1
      results.push({ userId, email, status: 'sent' })
    } else {
      failed += 1
      results.push({ userId, email, status: 'failed', reason: sendRes.error ?? 'Delivery failed' })
    }
  }

  return {
    requested: validIds.length,
    sent,
    skipped,
    failed,
    results,
  }
}
