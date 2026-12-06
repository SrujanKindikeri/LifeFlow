import 'server-only'
import mongoose from 'mongoose'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import CareerItem from '@/models/CareerItem'
import Notification from '@/models/Notification'
import PlacementOpportunity, { type IPlacementOpportunity } from '@/models/PlacementOpportunity'
import User from '@/models/User'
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
}): Promise<number> {
  const userFilter: Record<string, unknown> = { deleted: { $ne: true } }
  if (params.targetUserIds && params.targetUserIds.length > 0) {
    userFilter._id = { $in: params.targetUserIds.map((id) => new mongoose.Types.ObjectId(id)) }
  }

  const users = await User.find(userFilter)
    .select('_id publicId notificationPreferences')
    .limit(500)
    .lean()

  let sent = 0
  const oppIdStr = String(params.opportunity._id)

  for (const u of users) {
    const prefs = (u as { notificationPreferences?: { inApp?: boolean } }).notificationPreferences
    if (prefs && prefs.inApp === false) continue

    const uidStr = String(u._id)
    if (params.onlyEligible) {
      const student = await buildStudentEligibilityProfile(uidStr)
      const evalRes = evaluatePlacementEligibility(student, params.opportunity)
      if (evalRes.status !== 'eligible') continue
    }

    const dup = await Notification.findOne({
      userId: u._id,
      relatedEntityId: oppIdStr,
      title: params.title.slice(0, 100),
    })
      .select('_id')
      .lean()
    if (dup) continue

    await Notification.create({
      userId: u._id,
      lifeFlowId: u.publicId || `LF-${uidStr.slice(-8).toUpperCase()}`,
      title: params.title.slice(0, 100),
      message: params.message.slice(0, 500),
      type: 'general',
      relatedEntityId: oppIdStr,
      read: false,
    })
    sent++
  }

  return sent
}
