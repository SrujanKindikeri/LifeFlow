import crypto from 'node:crypto'
import { getNotificationService } from '@/lib/notifications'
import type { ICorrectionItem } from '@/models/AcademicProfile'
import AcademicCorrectionToken from '@/models/AcademicCorrectionToken'
import AdminUser from '@/models/AdminUser'
import Notification from '@/models/Notification'
import NotificationLog, { type ScheduledNotificationType } from '@/models/NotificationLog'
import RoleDefinition from '@/models/RoleDefinition'
import User from '@/models/User'

function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '')
}

export async function dispatchVerificationEmailAndInApp(params: {
  userId: string
  lifeFlowId: string
  logType: ScheduledNotificationType
  eventKey: string
  title: string
  message: string
  emailHtml: string
  emailText: string
}): Promise<{ inAppSent: boolean; emailSent: boolean; emailError?: string }> {
  const now = new Date()
  const forDate = now.toISOString().slice(0, 10)
  const dedupKey = `${params.userId}:${params.logType}:${params.eventKey}`

  const existing = await NotificationLog.findOne({ key: dedupKey }).select('_id').lean()
  if (existing) {
    return { inAppSent: false, emailSent: false }
  }

  let inAppSent = false
  try {
    await Notification.create({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId || 'LF-USER',
      type: 'general',
      title: params.title.slice(0, 100),
      message: params.message.slice(0, 500),
      read: false,
    })
    inAppSent = true
  } catch {
    inAppSent = false
  }

  const user = await User.findById(params.userId).select('email name notificationPreferences').lean()
  if (!user?.email) {
    return { inAppSent, emailSent: false, emailError: 'No registered email address on account' }
  }

  const emailSubject = params.title === 'Action Required: Update Your LifeFlow Academic Profile'
    ? params.title
    : `LifeFlow — ${params.title}`

  let log
  try {
    log = await NotificationLog.create({
      key: dedupKey,
      userId: params.userId,
      type: params.logType,
      channel: 'email',
      forDate,
      scheduledAt: now,
      status: 'pending',
      emailSubject,
      contentPreview: params.message.slice(0, 180),
      attempts: 0,
      maxAttempts: 3,
    })
  } catch (err) {
    return { inAppSent, emailSent: false, emailError: err instanceof Error ? err.message : 'Notification log error' }
  }

  try {
    const svc = await getNotificationService()
    const res = await svc.send({
      to: user.email,
      subject: emailSubject,
      text: params.emailText,
      html: params.emailHtml,
    })
    log.attempts += 1
    log.lastAttemptAt = new Date()
    if (res.ok) {
      log.status = 'sent_to_smtp'
      log.sentAt = new Date()
    } else {
      log.status = 'failed'
      log.errorCategory = res.errorCategory ?? 'transient'
      log.errorMessage = res.error?.slice(0, 300) || 'Email delivery failed'
    }
    await log.save()
    return { inAppSent, emailSent: res.ok, emailError: res.error }
  } catch (err) {
    log.attempts += 1
    log.lastAttemptAt = new Date()
    log.status = 'failed'
    log.errorCategory = 'transient'
    log.errorMessage = err instanceof Error ? err.message.slice(0, 300) : 'Email delivery error'
    await log.save()
    return { inAppSent, emailSent: false, emailError: log.errorMessage }
  }
}

export function hashCorrectionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export async function createCorrectionAccessToken(params: {
  userId: string
  profileId: string
  submissionVersion: number
}): Promise<string> {
  await AcademicCorrectionToken.updateMany(
    { profileId: params.profileId, revoked: false },
    { $set: { revoked: true } },
  )
  const rawToken = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashCorrectionToken(rawToken)
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000)

  await AcademicCorrectionToken.create({
    tokenHash,
    userId: params.userId,
    profileId: params.profileId,
    submissionVersion: params.submissionVersion,
    expiresAt,
    revoked: false,
  })

  const base = getAppBaseUrl()
  return `${base}/academic/fix?token=${encodeURIComponent(rawToken)}`
}

export function buildSecureCorrectionLoginLink(): string {
  const base = getAppBaseUrl()
  return `${base}/login?from=${encodeURIComponent('/app/academic?tab=profile')}`
}

export function buildChangesRequestedEmail(params: {
  studentName: string
  correctionItems: ICorrectionItem[]
  correctionUrl?: string
  summaryNote?: string
}): { subject: string; text: string; html: string } {
  const loginLink = params.correctionUrl || buildSecureCorrectionLoginLink()
  const itemsText = params.correctionItems
    .map(
      (c, i) =>
        `${i + 1}. ${c.label}\n   Reason: ${c.reason}\n   Instructions: ${c.instruction}${c.additionalNotes ? `\n   Note: ${c.additionalNotes}` : ''}`,
    )
    .join('\n\n')

  const itemsHtml = params.correctionItems
    .map(
      (c) => `
        <li style="margin-bottom:12px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px">
          <div style="font-weight:600;color:#92400e">${c.label}</div>
          <div style="font-size:13px;color:#78350f;margin-top:4px"><strong>Reason:</strong> ${c.reason}</div>
          <div style="font-size:13px;color:#0f172a;margin-top:2px"><strong>Instructions:</strong> ${c.instruction}</div>
          ${c.additionalNotes ? `<div style="font-size:12px;color:#475569;margin-top:2px">Note: ${c.additionalNotes}</div>` : ''}
        </li>
      `,
    )
    .join('')

  const text = [
    `Hello ${params.studentName},`,
    '',
    'Verification Status: Changes Requested',
    'Your LifeFlow Academic Profile requires updates before verification can be completed.',
    params.summaryNote ? `Summary: ${params.summaryNote}` : '',
    '',
    'Items Requiring Correction:',
    itemsText,
    '',
    'Click the link below to sign in and fix your Academic Profile:',
    loginLink,
  ]
    .filter(Boolean)
    .join('\n')

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 10px;font-size:20px">Action Required: Update Your LifeFlow Academic Profile</h2>
      <p style="font-size:14px;color:#334155">Hello <strong>${params.studentName}</strong>,</p>
      <p style="font-size:13px;color:#475569"><strong>Verification Status:</strong> Changes Requested</p>
      ${params.summaryNote ? `<p style="font-size:13px;color:#475569">${params.summaryNote}</p>` : ''}
      <ul style="list-style:none;padding:0;margin:16px 0">${itemsHtml}</ul>
      <a href="${loginLink}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px">
        Review and Fix Academic Profile
      </a>
      <p style="margin-top:16px;font-size:12px;color:#64748b">You will be asked to sign in to your LifeFlow account before viewing or updating your Academic Profile.</p>
    </div>
  `

  return { subject: 'Action Required: Update Your LifeFlow Academic Profile', text, html }
}

export async function notifyAcademicReviewersOfSubmission(params: {
  studentLifeFlowId: string
  studentName: string
  version: number
  isResubmission: boolean
  assignedReviewerId?: string | null
}): Promise<number> {
  // Find roles that grant academic_verification:approve or manage or super_admin
  const roles = await RoleDefinition.find({
    $or: [
      { slug: 'super_admin' },
      { permissions: { $in: ['*', 'academic_verification:approve', 'academic_verification:manage', 'academic_verification:view'] } },
    ],
  })
    .select('slug')
    .lean()
  const roleSlugs = Array.from(new Set(['super_admin', 'admin', 'academic_reviewer', ...roles.map((r) => r.slug)]))

  const reviewerFilter: Record<string, unknown> = {
    isActive: true,
    status: { $ne: 'suspended' },
    role: { $in: roleSlugs },
  }
  if (params.assignedReviewerId) {
    reviewerFilter._id = params.assignedReviewerId
  }

  const reviewers = await AdminUser.find(reviewerFilter).select('email name').limit(20).lean()
  if (reviewers.length === 0) return 0

  const svc = await getNotificationService()
  let notified = 0
  const base = getAppBaseUrl()
  const reviewUrl = `${base}/admin/academic-verification`

  for (const r of reviewers) {
    if (!r.email) continue
    try {
      const res = await svc.send({
        to: r.email,
        subject: params.isResubmission
          ? `LifeFlow — Academic Profile Resubmitted (${params.studentLifeFlowId})`
          : `LifeFlow — New Academic Profile Submission (${params.studentLifeFlowId})`,
        text: `Hello ${r.name},\n\nStudent ${params.studentName} (${params.studentLifeFlowId}) ${
          params.isResubmission ? `resubmitted` : `submitted`
        } Academic Profile v${params.version} for verification.\n\nReview queue: ${reviewUrl}`,
        html: `<div style="font-family:sans-serif;line-height:1.5"><h3>${
          params.isResubmission ? 'Academic Profile Resubmitted' : 'New Academic Profile Submission'
        }</h3><p>Student <strong>${params.studentName}</strong> (${params.studentLifeFlowId}) submitted version <strong>v${params.version}</strong> for verification.</p><p><a href="${reviewUrl}">Open Academic Verification Queue</a></p></div>`,
      })
      if (res.ok) notified++
    } catch {
      // non-fatal
    }
  }
  return notified
}
