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
    .select('_id email publicId notificationPreferences')
    .limit(500)
    .lean()

  let sent = 0
  const oppIdStr = String(params.opportunity._id)
  const eventTag = params.eventKey || 'published'
  const forDate = new Date().toISOString().slice(0, 10)

  for (const u of users) {
    const prefs = (u as { notificationPreferences?: { inApp?: boolean; email?: boolean; academicReminders?: boolean } }).notificationPreferences
    if (prefs && prefs.academicReminders === false) continue

    const uidStr = String(u._id)
    if (params.onlyEligible) {
      const profileDoc = await AcademicProfile.findOne({ userId: u._id }).select('verificationStatus').lean()
      if (!profileDoc || profileDoc.verificationStatus !== 'verified') continue
      const student = await buildStudentEligibilityProfile(uidStr)
      const evalRes = evaluatePlacementEligibility(student, params.opportunity)
      if (evalRes.status !== 'eligible') continue
    }

    const dedupKey = `${uidStr}:PLACEMENT_NEW_OPPORTUNITY:${oppIdStr}:${eventTag}`
    const existingLog = await NotificationLog.findOne({ key: dedupKey }).select('_id').lean()
    const dupInApp = await Notification.findOne({
      userId: u._id,
      relatedEntityId: oppIdStr,
      title: params.title.slice(0, 100),
    })
      .select('_id')
      .lean()
    if (existingLog || dupInApp) continue

    if (prefs?.inApp !== false) {
      await Notification.create({
        userId: u._id,
        lifeFlowId: u.publicId || `LF-${uidStr.slice(-8).toUpperCase()}`,
        title: params.title.slice(0, 100),
        message: params.message.slice(0, 500),
        type: 'general',
        relatedEntityId: oppIdStr,
        read: false,
      })
    }

    const email = (u as { email?: string }).email
    const emailAllowed = prefs?.email !== false && Boolean(email)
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
        const res = await svc.send({
          to: email,
          subject: `LifeFlow Placement — ${params.title}`,
          text: `${params.title}\n\n${params.message}\n\nOpen LifeFlow Career & Placement to view full details.`,
          html: `<div style="font-family:sans-serif;line-height:1.5"><h2>${params.title}</h2><p>${params.message}</p><p style="color:#64748b;font-size:12px">Sign in to LifeFlow Career & Placement to view full details.</p></div>`,
        })
        log.status = res.ok ? 'sent_to_smtp' : 'failed'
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
