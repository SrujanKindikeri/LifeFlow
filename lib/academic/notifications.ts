import { getTodayYmd } from '@/lib/academic/server'
import { getNotificationService } from '@/lib/notifications'
import logger from '@/lib/logger'
import AcademicExam from '@/models/AcademicExam'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'
import User from '@/models/User'

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

async function dispatchIdempotentAcademicEmailAndInApp(params: {
  key: string
  userId: string
  lifeFlowId: string
  email: string | null
  emailEnabled: boolean
  type: 'EXAM_ADVANCE_REMINDER' | 'EXAM_DAY_REMINDER' | 'STUDY_PLAN_REMINDER' | 'PLACEMENT_FOLLOWUP'
  forDate: string
  title: string
  message: string
}): Promise<boolean> {
  const existing = await NotificationLog.findOne({ key: params.key }).select('_id').lean()
  if (existing) return false

  await Notification.create({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    type: 'general',
    title: params.title,
    message: params.message,
    read: false,
  })

  if (!params.email || !params.emailEnabled) return true

  const now = new Date()
  const log = await NotificationLog.create({
    key: params.key,
    userId: params.userId,
    type: params.type,
    channel: 'email',
    forDate: params.forDate,
    scheduledAt: now,
    status: 'pending',
    emailSubject: `LifeFlow — ${params.title}`,
    contentPreview: params.message.slice(0, 180),
    attempts: 0,
    maxAttempts: 3,
  })

  try {
    const svc = await getNotificationService()
    const res = await svc.send({
      to: params.email,
      subject: `LifeFlow — ${params.title}`,
      text: `${params.title}\n\n${params.message}\n\nSign in to LifeFlow to view details.`,
      html: `<div style="font-family:sans-serif;line-height:1.5"><h2>${params.title}</h2><p>${params.message}</p><p style="color:#64748b;font-size:12px">Sign in to LifeFlow to view details.</p></div>`,
    })
    if (res.ok) {
      log.status = 'sent_to_smtp'
      log.sentAt = new Date()
    } else {
      log.status = 'failed'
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

  return true
}

export async function processAcademicAndPlacementNotifications(now = new Date()): Promise<{
  sent: number
  errors: string[]
}> {
  let sent = 0
  const errors: string[] = []

  try {
    const [exams, drives] = await Promise.all([
      AcademicExam.find({
        reminderEnabled: true,
        preparationStatus: { $ne: 'cancelled' },
      }).lean(),
      PersonalPlacementDrive.find({
        followUpStopped: false,
        status: { $nin: ['selected', 'rejected', 'withdrawn'] },
        followUpNextMorningDate: { $ne: null },
      }).lean(),
    ])

    const userIds = Array.from(
      new Set([
        ...exams.map((e) => String(e.userId)),
        ...drives.map((d) => String(d.userId)),
      ]),
    )

    if (userIds.length === 0) return { sent: 0, errors: [] }

    const users = await User.find({ _id: { $in: userIds } })
      .select('email publicId timezone emailNotifications')
      .lean()
    const userMap = new Map(users.map((u) => [String(u._id), u]))

    for (const exam of exams) {
      const uid = String(exam.userId)
      const user = userMap.get(uid)
      if (!user) continue
      const lifeFlowId = exam.lifeFlowId || user.publicId || 'LF-SYSTEM'
      const tz = user.timezone || 'Asia/Kolkata'
      const todayYmd = getTodayYmd(tz)
      const emailEnabled = user.emailNotifications?.dailySummary !== false
      const email = user.email || null

      // 1. Exam day reminder
      if (exam.date === todayYmd) {
        const dispatched = await dispatchIdempotentAcademicEmailAndInApp({
          key: `${uid}:EXAM_DAY_REMINDER:${String(exam._id)}:${exam.date}`,
          userId: uid,
          lifeFlowId,
          email,
          emailEnabled,
          type: 'EXAM_DAY_REMINDER',
          forDate: todayYmd,
          title: `Exam Today: ${exam.examName}`,
          message: `${exam.examName} is scheduled for today${exam.startTime ? ` at ${exam.startTime}` : ''}${exam.location ? ` (${exam.location})` : ''}.`,
        })
        if (dispatched) sent++
      }

      // 2. Advance reminder
      const advDays = Math.min(30, Math.max(1, Number(exam.advanceReminderDays) || 3))
      const advTargetYmd = addDaysYmd(todayYmd, advDays)
      if (exam.date === advTargetYmd) {
        const dispatched = await dispatchIdempotentAcademicEmailAndInApp({
          key: `${uid}:EXAM_ADVANCE_REMINDER:${String(exam._id)}:${exam.date}`,
          userId: uid,
          lifeFlowId,
          email,
          emailEnabled,
          type: 'EXAM_ADVANCE_REMINDER',
          forDate: todayYmd,
          title: `Upcoming Exam in ${advDays} Days: ${exam.examName}`,
          message: `Your ${exam.examType} exam "${exam.examName}" is on ${exam.date}. Review your study plan and syllabus topics.`,
        })
        if (dispatched) sent++
      }

      // 3. Study plan reminder for today's sessions
      const todaySessions = (exam.studyPlanSessions || []).filter((s) => !s.completed && s.date === todayYmd)
      if (todaySessions.length > 0) {
        const dispatched = await dispatchIdempotentAcademicEmailAndInApp({
          key: `${uid}:STUDY_PLAN_REMINDER:${String(exam._id)}:${todayYmd}`,
          userId: uid,
          lifeFlowId,
          email,
          emailEnabled,
          type: 'STUDY_PLAN_REMINDER',
          forDate: todayYmd,
          title: `Study Plan Today: ${exam.examName}`,
          message: `You have ${todaySessions.length} planned study session(s) today for ${exam.examName}: ${todaySessions.map((s) => s.topicTitle).slice(0, 3).join(', ')}.`,
        })
        if (dispatched) sent++
      }
    }

    for (const drive of drives) {
      const uid = String(drive.userId)
      const user = userMap.get(uid)
      if (!user) continue
      const lifeFlowId = drive.lifeFlowId || user.publicId || 'LF-SYSTEM'
      const tz = user.timezone || 'Asia/Kolkata'
      const todayYmd = getTodayYmd(tz)
      const emailEnabled = user.emailNotifications?.dailySummary !== false
      const email = user.email || null

      if (
        drive.followUpNextMorningDate &&
        drive.followUpNextMorningDate <= todayYmd &&
        drive.lastFollowUpSentDate !== todayYmd
      ) {
        const dispatched = await dispatchIdempotentAcademicEmailAndInApp({
          key: `${uid}:PLACEMENT_FOLLOWUP:${String(drive._id)}:${todayYmd}`,
          userId: uid,
          lifeFlowId,
          email,
          emailEnabled,
          type: 'PLACEMENT_FOLLOWUP',
          forDate: todayYmd,
          title: `Placement Follow-Up: ${drive.companyName}`,
          message: `Have you updated your application status for ${drive.roleTitle} at ${drive.companyName}? Open LifeFlow Placement Tracker to update or stop reminders.`,
        })
        if (dispatched) {
          sent++
          await PersonalPlacementDrive.updateOne(
            { _id: drive._id },
            { $set: { lastFollowUpSentDate: todayYmd, followUpStopped: true } },
          )
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    errors.push(msg)
    logger.warn('[academic-notifications] Failed', { errorMessage: msg })
  }

  void now
  return { sent, errors }
}
