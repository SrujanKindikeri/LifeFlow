import 'server-only'
import mongoose from 'mongoose'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import CareerItem from '@/models/CareerItem'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PlacementOpportunity, { type IPlacementOpportunity } from '@/models/PlacementOpportunity'
import User from '@/models/User'
import { getNotificationService } from '@/lib/notifications'
import { getAppBaseUrl, renderLifeFlowEmail } from '@/lib/email/design-system'
import { buildPlacementClosedOrCancelledEmail } from '@/lib/email/templates/placement'
import { isPushAndInAppMasterEnabled } from '@/lib/notificationScheduler'
import { sendPushToUser } from '@/lib/pushSender'
import { calculateWeightedGpa } from '@/lib/academic/engine'
import {
  evaluatePlacementEligibility,
  type StudentEligibilityProfile,
} from '@/lib/academic/placement-eligibility'

export async function syncPlacementOpportunityLifecycle(): Promise<void> {
  const now = new Date()
  await Promise.all([
    PlacementOpportunity.updateMany(
      { status: 'scheduled', applicationOpenAt: { $lte: now } },
      { $set: { status: 'published', publishedAt: now } },
    ),
    PlacementOpportunity.updateMany(
      { status: 'published', applicationDeadline: { $lt: now } },
      { $set: { status: 'closed' } },
    ),
  ])
}

export async function buildStudentEligibilityProfile(userId: string): Promise<StudentEligibilityProfile | null> {
  const [profile, semesters, grades, skillItems] = await Promise.all([
    AcademicProfile.findOne({ userId }).lean(),
    AcademicSemester.find({ userId }).select('_id').lean(),
    AcademicGrade.find({ userId }).lean(),
    CareerItem.find({ userId, kind: 'skill' }).select('title').lean(),
  ])

  if (!profile) return null

  let cgpa: number | null = null
  if (grades.length > 0) {
    const gpaSummary = calculateWeightedGpa(
      grades.map((g) => ({
        semesterId: String(g.semesterId),
        subjectName: g.subjectName,
        credits: g.credits,
        gradePoints: g.gradePoints,
        gradeLetter: g.gradeLetter,
        includeInGpa: g.includeInGpa,
      })),
    )
    if (gpaSummary.totalCredits > 0) {
      cgpa = gpaSummary.gpa
    }
  }
  void semesters

  return {
    degree: profile.degree,
    department: profile.department,
    branch: profile.branch,
    specialization: profile.specialization,
    expectedGraduationYear: profile.expectedGraduationYear,
    cgpa,
    activeBacklogs: null,
    skills: skillItems.map((s) => s.title),
    onboardingCompleted: profile.onboardingCompleted,
  }
}

export async function notifyPlacementUsers(params: {
  opportunity: Pick<IPlacementOpportunity, '_id' | 'title' | 'companyName' | 'minCgpa' | 'maxCgpa' | 'eligibleDegrees' | 'eligibleBranches' | 'eligibleGraduationYears' | 'requiredSkills' | 'maxActiveBacklogs'>
  title: string
  message: string
  targetUserIds?: string[]
  onlyEligible?: boolean
  eventKey?: string
}): Promise<number> {
  const userFilter: Record<string, unknown> = { deleted: { $ne: true } }
  if (params.targetUserIds && params.targetUserIds.length > 0) {
    userFilter._id = { $in: params.targetUserIds.map((id) => new mongoose.Types.ObjectId(id)) }
  }

  const users = await User.find(userFilter)
    .select('_id email publicId notificationPreferences emailNotifications')
    .limit(500)
    .lean()

  let sent = 0
  const oppIdStr = String(params.opportunity._id)
  const eventTag = params.eventKey || 'published'
  const forDate = new Date().toISOString().slice(0, 10)

  for (const u of users) {
    const userDoc = u as {
      _id: mongoose.Types.ObjectId
      email?: string
      publicId?: string
      notificationPreferences?: {
        pushAndInAppEnabled?: boolean
        inAppEnabled?: boolean
        inApp?: boolean
        email?: boolean
      }
      emailNotifications?: { enabled?: boolean }
    }
    const pushInAppAllowed = isPushAndInAppMasterEnabled(
      (userDoc.notificationPreferences ?? {}) as unknown as Parameters<typeof isPushAndInAppMasterEnabled>[0],
    )
    const emailMasterAllowed = userDoc.emailNotifications?.enabled === true
    if (!pushInAppAllowed && !emailMasterAllowed) continue

    const uidStr = String(u._id)
    if (params.onlyEligible) {
      const profileDoc = await AcademicProfile.findOne({ userId: u._id }).select('verificationStatus').lean()
      if (!profileDoc || profileDoc.verificationStatus !== 'verified') continue
      const student = await buildStudentEligibilityProfile(uidStr)
      const evalRes = evaluatePlacementEligibility(student, params.opportunity)
      if (evalRes.status !== 'eligible') continue
    }

    const dedupKey = `${uidStr}:PLACEMENT_NEW_OPPORTUNITY:${oppIdStr}:${eventTag}:${forDate}`
    const existingLog = await NotificationLog.findOne({ key: dedupKey }).select('_id').lean()
    const dupInApp = await Notification.findOne({
      userId: u._id,
      relatedEntityId: oppIdStr,
      title: params.title.slice(0, 100),
    })
      .select('_id')
      .lean()
    if (existingLog || dupInApp) continue

    if (pushInAppAllowed) {
      await Notification.create({
        userId: u._id,
        lifeFlowId: userDoc.publicId || `LF-${uidStr.slice(-8).toUpperCase()}`,
        title: params.title.slice(0, 100),
        message: params.message.slice(0, 500),
        type: 'general',
        relatedEntityId: oppIdStr,
        read: false,
      })
    }

    const email = userDoc.email
    const emailAllowed = emailMasterAllowed && Boolean(email)
    if (emailAllowed && email) {
      const log = await NotificationLog.create({
        key: dedupKey,
        userId: u._id,
        type: 'PLACEMENT_NEW_OPPORTUNITY',
        channel: 'email',
        forDate,
        scheduledAt: new Date(),
        status: 'pending',
        emailSubject: `LifeFlow Placement — ${params.title}`,
        contentPreview: params.message.slice(0, 180),
        attempts: 0,
        maxAttempts: 3,
      })
      try {
        const svc = await getNotificationService()
        const rendered = renderLifeFlowEmail({
          subject: `LifeFlow Placement — ${params.title}`,
          preheader: params.message,
          badge: { text: 'Placement Update', tone: 'brand' },
          heading: params.title,
          greeting: 'Hello,',
          intro: params.message,
          cta: {
            label: 'View Placement Opportunity',
            url: `${getAppBaseUrl()}/app/academic/jobs`,
          },
          footerReason: 'You received this email because you are eligible for Campus Placement notifications in LifeFlow.',
        })
        const res = await svc.send({
          to: email,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        })
        log.status = res.ok ? 'sent_to_smtp' : 'failed'
        log.provider = res.provider ?? (process.env.EMAIL_PROVIDER ?? 'none').toLowerCase()
        if (res.messageId) log.providerMessageId = res.messageId
        if (res.ok) {
          log.sentAt = new Date()
        } else {
          log.errorCategory = res.errorCategory ?? 'transient'
          log.errorMessage = res.error?.slice(0, 300) || 'Email send failed'
        }
        log.attempts += 1
        log.lastAttemptAt = new Date()
        await log.save()
      } catch (err) {
        log.status = 'failed'
        log.attempts += 1
        log.lastAttemptAt = new Date()
        log.errorCategory = 'transient'
        log.errorMessage = err instanceof Error ? err.message.slice(0, 300) : 'Email send failed'
        await log.save()
      }
    }
    sent++
  }

  return sent
}

export interface PlacementRemovalNotificationSummary {
  totalRecipients: number
  inAppSent: number
  pushSent: number
  emailSentToSmtp: number
  emailSkipped: number
  emailFailed: number
  alreadyProcessed: number
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildPlacementRemovalEmail(params: {
  companyName: string
  jobTitle: string
  reason?: string
}): { subject: string; text: string; html: string } {
  return buildPlacementClosedOrCancelledEmail({
    studentName: 'Student',
    companyName: params.companyName,
    jobRole: params.jobTitle,
    reason: params.reason,
    actionLabel: 'removed',
  })
}

export async function notifyPlacementRemovalOutbox(params: {
  opportunity: Pick<IPlacementOpportunity, '_id' | 'companyName' | 'title'>
  recipientUserIds: string[]
  reason?: string
}): Promise<PlacementRemovalNotificationSummary> {
  const uniqueIds = Array.from(new Set(params.recipientUserIds.filter(Boolean)))
  const summary: PlacementRemovalNotificationSummary = {
    totalRecipients: uniqueIds.length,
    inAppSent: 0,
    pushSent: 0,
    emailSentToSmtp: 0,
    emailSkipped: 0,
    emailFailed: 0,
    alreadyProcessed: 0,
  }
  if (uniqueIds.length === 0) return summary

  const oppIdStr = String(params.opportunity._id)
  const forDate = new Date().toISOString().slice(0, 10)
  const cleanReason = params.reason?.trim() || undefined
  const emailContent = buildPlacementRemovalEmail({
    companyName: params.opportunity.companyName,
    jobTitle: params.opportunity.title,
    reason: cleanReason,
  })
  const inAppMessage = `The placement opportunity for ${params.opportunity.title} at ${params.opportunity.companyName} has been removed from the Placement Portal.${cleanReason ? ` Reason: ${cleanReason}` : ''} Check Drive Tracking for your application history.`

  for (const uidStr of uniqueIds) {
    if (!mongoose.Types.ObjectId.isValid(uidStr)) continue
    const dedupKey = `${uidStr}:PLACEMENT_OPPORTUNITY_REMOVED:${oppIdStr}`
    const existingLog = await NotificationLog.findOne({ key: dedupKey }).select('_id').lean()
    if (existingLog) {
      summary.alreadyProcessed++
      continue
    }

    const u = await User.findById(uidStr)
      .select('_id email publicId emailVerified notificationPreferences emailNotifications')
      .lean()
    if (!u) continue

    const userDoc = u as {
      _id: mongoose.Types.ObjectId
      email?: string
      publicId?: string
      emailVerified?: boolean
      notificationPreferences?: Record<string, unknown>
      emailNotifications?: { enabled?: boolean }
    }

    const pushInAppAllowed = isPushAndInAppMasterEnabled(
      (userDoc.notificationPreferences ?? {}) as unknown as Parameters<typeof isPushAndInAppMasterEnabled>[0],
    )
    const emailVerified = Boolean(userDoc.emailVerified)
    const emailEnabled = userDoc.emailNotifications?.enabled === true
    const emailAllowed = emailEnabled && emailVerified && Boolean(userDoc.email)

    const log = await NotificationLog.create({
      key: dedupKey,
      userId: userDoc._id,
      type: 'PLACEMENT_OPPORTUNITY_REMOVED',
      channel: 'email',
      forDate,
      scheduledAt: new Date(),
      status: 'pending',
      emailSubject: emailContent.subject,
      contentPreview: inAppMessage.slice(0, 180),
      channelOutcomes: [],
      attempts: 0,
      maxAttempts: 3,
    })

    log.channelOutcomes = log.channelOutcomes ?? []

    const now = new Date()
    if (pushInAppAllowed) {
      try {
        await Notification.create({
          userId: userDoc._id,
          lifeFlowId: userDoc.publicId || `LF-${uidStr.slice(-8).toUpperCase()}`,
          title: `Placement Removed: ${params.opportunity.companyName}`.slice(0, 100),
          message: inAppMessage.slice(0, 500),
          type: 'general',
          relatedEntityId: oppIdStr,
          read: false,
        })
        summary.inAppSent++

        const pushRes = await sendPushToUser(userDoc._id, {
          title: `Placement Update — ${params.opportunity.companyName}`,
          body: `${params.opportunity.title} has been removed from the Placement Portal.`,
          url: '/app/academic/drive-tracking',
          tag: `placement-removed-${oppIdStr}`,
        }).catch(() => ({ sent: 0, failed: 0 }))
        if (pushRes.sent > 0) summary.pushSent += pushRes.sent

        log.channelOutcomes.push({
          channel: 'push_in_app',
          status: 'sent',
          detail:
            pushRes.sent > 0
              ? `In-app created & push accepted (${pushRes.sent} device(s))`
              : 'In-app notification created (no push subscription)',
          timestamp: now,
        })
      } catch (inAppErr) {
        log.channelOutcomes.push({
          channel: 'push_in_app',
          status: 'failed',
          detail: inAppErr instanceof Error ? inAppErr.message.slice(0, 200) : 'In-app/push dispatch failed',
          timestamp: now,
        })
      }
    } else {
      log.channelOutcomes.push({
        channel: 'push_in_app',
        status: 'skipped',
        detail: 'Push & In-app notifications disabled by user',
        timestamp: now,
      })
    }

    if (emailAllowed && userDoc.email) {
      try {
        const svc = await getNotificationService()
        const res = await svc.send({
          to: userDoc.email,
          subject: emailContent.subject,
          text: emailContent.text,
          html: emailContent.html,
        })
        log.attempts += 1
        log.lastAttemptAt = new Date()
        if (res.ok) {
          log.status = 'sent_to_smtp'
          log.sentAt = new Date()
          summary.emailSentToSmtp++
          log.channelOutcomes.push({
            channel: 'email',
            status: 'sent',
            detail: 'Accepted by SMTP server (delivery unconfirmed)',
            timestamp: new Date(),
          })
        } else {
          log.status = 'failed'
          log.errorCategory = res.errorCategory ?? 'transient'
          log.errorMessage = res.error?.slice(0, 300) || 'Email send failed'
          log.nextRetryAt = new Date(Date.now() + 5 * 60_000)
          summary.emailFailed++
          log.channelOutcomes.push({
            channel: 'email',
            status: 'failed',
            detail: log.errorMessage,
            timestamp: new Date(),
          })
        }
      } catch (err) {
        log.status = 'failed'
        log.attempts += 1
        log.lastAttemptAt = new Date()
        log.errorCategory = 'transient'
        log.errorMessage = err instanceof Error ? err.message.slice(0, 300) : 'Email send failed'
        log.nextRetryAt = new Date(Date.now() + 5 * 60_000)
        summary.emailFailed++
        log.channelOutcomes.push({
          channel: 'email',
          status: 'failed',
          detail: log.errorMessage,
          timestamp: new Date(),
        })
      }
    } else {
      const skipDetail = !userDoc.email
        ? 'No email address on file'
        : !emailVerified
          ? 'Email address is unverified'
          : 'Email notifications disabled by user'
      log.status = pushInAppAllowed ? 'sent_to_smtp' : 'skipped'
      summary.emailSkipped++
      log.channelOutcomes.push({
        channel: 'email',
        status: 'skipped',
        detail: skipDetail,
        timestamp: new Date(),
      })
    }

    await log.save()
  }

  return summary
}

export async function retryPendingPlacementRemovalNotifications(): Promise<{
  retried: number
  succeeded: number
  failed: number
}> {
  const now = new Date()
  const logs = await NotificationLog.find({
    type: 'PLACEMENT_OPPORTUNITY_REMOVED',
    status: 'failed',
    attempts: { $lt: 3 },
    $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }],
  }).limit(50)

  let retried = 0
  let succeeded = 0
  let failed = 0

  for (const log of logs) {
    const oppIdFromKey = String(log.key || '').split(':')[2]
    const [u, opp] = await Promise.all([
      User.findById(log.userId).select('email emailVerified emailNotifications').lean(),
      oppIdFromKey && mongoose.Types.ObjectId.isValid(oppIdFromKey)
        ? PlacementOpportunity.findById(oppIdFromKey).select('companyName title deletionReason').lean()
        : Promise.resolve(null),
    ])
    const email = (u as { email?: string } | null)?.email
    if (!email || !(u as { emailVerified?: boolean } | null)?.emailVerified) {
      log.status = 'skipped'
      log.nextRetryAt = null
      await log.save()
      continue
    }

    retried++
    const content = buildPlacementRemovalEmail({
      companyName: opp?.companyName || 'Company',
      jobTitle: opp?.title || 'Placement Role',
      reason: opp?.deletionReason || undefined,
    })

    try {
      const svc = await getNotificationService()
      const res = await svc.send({
        to: email,
        subject: content.subject,
        text: content.text,
        html: content.html,
      })
      log.attempts += 1
      log.lastAttemptAt = new Date()
      if (res.ok) {
        log.status = 'sent_to_smtp'
        log.sentAt = new Date()
        log.nextRetryAt = null
        log.errorMessage = null
        ;(log.channelOutcomes ??= []).push({
          channel: 'email',
          status: 'sent',
          detail: `Retry #${log.attempts} accepted by SMTP server`,
          timestamp: new Date(),
        })
        succeeded++
      } else {
        log.status = log.attempts >= log.maxAttempts ? 'dead_letter' : 'failed'
        log.errorMessage = res.error?.slice(0, 300) || 'Retry email send failed'
        log.nextRetryAt = log.attempts >= log.maxAttempts ? null : new Date(Date.now() + 10 * 60_000)
        failed++
      }
    } catch (err) {
      log.attempts += 1
      log.lastAttemptAt = new Date()
      log.status = log.attempts >= log.maxAttempts ? 'dead_letter' : 'failed'
      log.errorMessage = err instanceof Error ? err.message.slice(0, 300) : 'Retry email send failed'
      log.nextRetryAt = log.attempts >= log.maxAttempts ? null : new Date(Date.now() + 10 * 60_000)
      failed++
    }
    await log.save()
  }

  return { retried, succeeded, failed }
}
