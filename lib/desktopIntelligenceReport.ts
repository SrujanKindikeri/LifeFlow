import { connectDB } from '@/lib/db'
import { summarizeStudyAnalytics, type StudySessionLike } from '@/lib/academic/engine'
import { getTodayYmd } from '@/lib/academic/server'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { getUniversalDownloadUrl } from '@/lib/auth/email-templates'
import { getAiProviderStatus } from '@/lib/ai/provider'
import { SmtpProvider } from '@/lib/notifications/smtp.provider'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicSubject from '@/models/AcademicSubject'
import DesktopAgentDevice from '@/models/DesktopAgentDevice'
import DesktopDailyReportConfig from '@/models/DesktopDailyReportConfig'
import DesktopDailyReportLog from '@/models/DesktopDailyReportLog'
import DesktopFocusSummary from '@/models/DesktopFocusSummary'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import StudySession from '@/models/StudySession'
import Task from '@/models/Task'
import User from '@/models/User'

function escapeHtml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function getLocalHmInTz(now: Date, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00'
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00'
    return `${hh}:${mm}`
  } catch {
    return `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`
  }
}

function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}

export async function sendDesktopIntelligenceReportForUser(
  userId: string,
  options: { manual?: boolean; reportDate?: string } = {},
): Promise<{ ok: boolean; status?: string; reportDate?: string; smtpMessageId?: string; error?: string }> {
  if (!(await isDesktopIntelligenceEnabled())) {
    return { ok: false, status: 'skipped', error: 'Desktop Intelligence has been disabled by your administrator.' }
  }
  await connectDB()
  const [user, config] = await Promise.all([
    User.findById(userId).select('name email lifeFlowId timezone').lean(),
    DesktopDailyReportConfig.findOne({ userId }).lean(),
  ])

  if (!user) return { ok: false, error: 'User not found.' }
  const tz = config?.timezone || user.timezone || 'Asia/Kolkata'
  const deliveryEmail = (config?.deliveryEmail || user.email || '').trim()
  if (!deliveryEmail) return { ok: false, error: 'No delivery email configured.' }

  const todayYmd = getTodayYmd(tz)
  const reportDate = options.reportDate || shiftYmd(todayYmd, -1)

  if (!options.manual) {
    const existing = await DesktopDailyReportLog.findOne({ userId, reportDate }).lean()
    if (existing && (existing.status === 'smtp_accepted' || existing.status === 'skipped')) {
      return { ok: true, status: 'already_sent', reportDate }
    }
  }

  const sections = config?.sections ?? {
    desktopUsage: true,
    studyAnalytics: true,
    tasksAndHabits: true,
    academicPerformance: true,
    aiRecommendations: true,
    systemHealthWarnings: false,
  }

  const [
    studySessions,
    focusSummary,
    subjects,
    assignments,
    exams,
    tasks,
    habits,
    habitLogs,
    devices,
  ] = await Promise.all([
    StudySession.find({ userId, date: reportDate }).lean(),
    DesktopFocusSummary.findOne({ userId, date: reportDate }).lean(),
    AcademicSubject.find({ userId }).lean(),
    AcademicAssignment.find({ userId }).lean(),
    AcademicExam.find({ userId, date: { $gte: reportDate } }).sort({ date: 1 }).limit(5).lean(),
    Task.find({ userId }).lean(),
    Habit.find({ userId, paused: { $ne: true } }).lean(),
    HabitLog.find({ userId, date: reportDate }).lean(),
    DesktopAgentDevice.find({ userId, revoked: false }).lean(),
  ])

  const studyAnalytics = summarizeStudyAnalytics(
    studySessions.map((s) => ({
      subjectId: s.subjectId ? s.subjectId.toString() : null,
      subjectName: s.subjectName,
      date: s.date,
      durationMinutes: s.durationMinutes,
      mode: s.mode,
    })) as StudySessionLike[],
    subjects.map((s) => ({ _id: s._id.toString(), name: s.name, code: s.code })),
    reportDate,
  )

  const completedTasks = tasks.filter(
    (t) => t.completed && t.updatedAt && t.updatedAt.toISOString().slice(0, 10) === reportDate,
  )
  const overdueTasks = tasks.filter((t) => !t.completed && t.dueDate && t.dueDate < todayYmd)
  const completedHabits = habitLogs.filter((l) => l.completed || l.status === 'completed').length
  const pendingAssignments = assignments.filter(
    (a) => a.status === 'pending' || a.status === 'in_progress',
  )

  let aiSummaryText: string | null = null
  const aiStatus = getAiProviderStatus()
  if (sections.aiRecommendations && aiStatus.configured) {
    try {
      const aiRes = await runCentralAiCompletion({
        userId,
        operation: 'study_planning',
        systemPrompt:
          'Write a concise 3-4 sentence daily report summary using ONLY the provided facts. State achievements, weak areas, and 2 actionable priorities for tomorrow. Never invent numbers.',
        userPrompt: JSON.stringify({
          reportDate,
          studyMinutes: studyAnalytics.todayMinutes,
          studySessions: studySessions.length,
          desktopActiveMinutes: focusSummary ? Math.round(focusSummary.totalActiveSeconds / 60) : 'Unavailable',
          desktopStudyMinutes: focusSummary ? Math.round(focusSummary.studySeconds / 60) : 'Unavailable',
          desktopDistractedMinutes: focusSummary ? Math.round(focusSummary.distractedSeconds / 60) : 'Unavailable',
          completedTasks: completedTasks.length,
          overdueTasks: overdueTasks.length,
          habitsCompleted: `${completedHabits}/${habits.length}`,
          pendingAssignments: pendingAssignments.length,
          upcomingExams: exams.map((e) => `${e.examName} (${e.date})`),
        }),
        maxTokens: 320,
        temperature: 0.2,
      })
      aiSummaryText = aiRes.text?.trim() || null
    } catch {
      aiSummaryText = null
    }
  }

  const healthWarnings: string[] = []
  if (sections.systemHealthWarnings) {
    for (const d of devices) {
      if (d.systemHealth) {
        if (d.systemHealth.cpuPercent >= 90) healthWarnings.push(`${d.deviceName}: High CPU (${d.systemHealth.cpuPercent}%)`)
        if (d.systemHealth.ramPercent >= 90) healthWarnings.push(`${d.deviceName}: High RAM (${d.systemHealth.ramPercent}%)`)
        if (d.systemHealth.diskFreeGb !== null && d.systemHealth.diskFreeGb < 10) {
          healthWarnings.push(`${d.deviceName}: Low Disk (${d.systemHealth.diskFreeGb} GB free)`)
        }
      }
    }
  }

  const htmlSections: string[] = []
  if (sections.studyAnalytics) {
    htmlSections.push(`
      <h3 style="margin:16px 0 6px;color:#111318;">Study Summary (${escapeHtml(reportDate)})</h3>
      <p style="margin:0;color:#4A4E5A;">Recorded Study: <strong>${studyAnalytics.todayMinutes}m</strong> across <strong>${studySessions.length}</strong> session(s).</p>
    `)
  }
  if (sections.desktopUsage) {
    if (focusSummary) {
      htmlSections.push(`
        <h3 style="margin:16px 0 6px;color:#111318;">Desktop Activity</h3>
        <p style="margin:0;color:#4A4E5A;">
          Active: <strong>${Math.round(focusSummary.totalActiveSeconds / 60)}m</strong> ·
          Study Apps: <strong>${Math.round(focusSummary.studySeconds / 60)}m</strong> ·
          Productive: <strong>${Math.round(focusSummary.productiveSeconds / 60)}m</strong> ·
          Distracted: <strong>${Math.round(focusSummary.distractedSeconds / 60)}m</strong> ·
          Idle: <strong>${Math.round(focusSummary.idleSeconds / 60)}m</strong>
        </p>
      `)
    } else {
      htmlSections.push(`
        <h3 style="margin:16px 0 6px;color:#111318;">Desktop Activity</h3>
        <p style="margin:0;color:#8A8E9A;">Unavailable — Desktop focus monitoring was disabled or had no recorded activity on ${escapeHtml(reportDate)}.</p>
      `)
    }
  }
  if (sections.tasksAndHabits) {
    htmlSections.push(`
      <h3 style="margin:16px 0 6px;color:#111318;">LifeFlow Productivity</h3>
      <p style="margin:0;color:#4A4E5A;">
        Tasks Completed: <strong>${completedTasks.length}</strong> ·
        Overdue Tasks: <strong>${overdueTasks.length}</strong> ·
        Habits: <strong>${completedHabits}/${habits.length}</strong>
      </p>
    `)
  }
  if (sections.academicPerformance) {
    htmlSections.push(`
      <h3 style="margin:16px 0 6px;color:#111318;">Academic Hub</h3>
      <p style="margin:0;color:#4A4E5A;">
        Pending Assignments: <strong>${pendingAssignments.length}</strong> ·
        Upcoming Exams: <strong>${exams.length}</strong>
      </p>
    `)
  }
  if (sections.aiRecommendations && aiSummaryText) {
    htmlSections.push(`
      <h3 style="margin:16px 0 6px;color:#111318;">AI Study Analyst</h3>
      <p style="margin:0;color:#4A4E5A;white-space:pre-line;">${escapeHtml(aiSummaryText)}</p>
    `)
  }
  if (sections.systemHealthWarnings && healthWarnings.length > 0) {
    htmlSections.push(`
      <h3 style="margin:16px 0 6px;color:#DC2626;">System Health Warnings</h3>
      <ul style="margin:0;padding-left:18px;color:#4A4E5A;">${healthWarnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
    `)
  }

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;">
      <h2 style="margin:0 0 4px;color:#2563EB;">LifeFlow Desktop Intelligence Report</h2>
      <p style="margin:0 0 16px;font-size:13px;color:#6B7280;">Summary for ${escapeHtml(user.name)} · ${escapeHtml(reportDate)} (${escapeHtml(tz)})</p>
      ${htmlSections.join('')}
      <div style="margin:20px 0 8px;text-align:center;">
        <a href="${getUniversalDownloadUrl()}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;background:#2563EB;color:#ffffff;font-size:13px;font-weight:600;text-decoration:none;border-radius:10px;">Download LifeFlow</a>
      </div>
      <p style="margin:16px 0 0;font-size:11px;color:#9CA3AF;">Manage or disable this report in LifeFlow → Settings → Desktop Intelligence.</p>
    </div>
  `
  const text = `LifeFlow Desktop Intelligence Report (${reportDate})\nStudy: ${studyAnalytics.todayMinutes}m\nTasks Completed: ${completedTasks.length}\nOverdue: ${overdueTasks.length}\nHabits: ${completedHabits}/${habits.length}`

  const logDoc = await DesktopDailyReportLog.findOneAndUpdate(
    { userId, reportDate },
    {
      $setOnInsert: { lifeFlowId: user.lifeFlowId, deliveryEmail, status: 'pending', attempts: 0 },
    },
    { upsert: true, new: true },
  )

  const smtp = new SmtpProvider()
  const sendRes = await smtp.send({
    to: deliveryEmail,
    subject: `LifeFlow Daily Report — ${reportDate}`,
    text,
    html,
  })

  logDoc.attempts += 1
  if (sendRes.ok) {
    logDoc.status = 'smtp_accepted'
    logDoc.smtpAcceptedAt = new Date()
    logDoc.smtpMessageId = sendRes.messageId ?? null
    logDoc.lastError = null
    await logDoc.save()
    return { ok: true, status: 'smtp_accepted', reportDate, smtpMessageId: sendRes.messageId }
  }

  logDoc.status = 'failed'
  logDoc.lastError = sendRes.error || 'SMTP send failed'
  await logDoc.save()
  return { ok: false, status: 'failed', reportDate, error: logDoc.lastError }
}

export async function runDesktopIntelligenceDailyReports(now = new Date()): Promise<{
  checked: number
  sent: number
  failed: number
  skippedReason?: string
}> {
  if (!(await isDesktopIntelligenceEnabled())) {
    return { checked: 0, sent: 0, failed: 0, skippedReason: 'disabled_by_admin' }
  }
  await connectDB()
  const configs = await DesktopDailyReportConfig.find({ enabled: true }).lean()
  let sent = 0
  let failed = 0

  for (const cfg of configs) {
    const tz = cfg.timezone || 'Asia/Kolkata'
    const currentHm = getLocalHmInTz(now, tz)
    const diff = hmToMinutes(currentHm) - hmToMinutes(cfg.deliveryTime || '08:00')
    if (diff >= 0 && diff <= 5) {
      const res = await sendDesktopIntelligenceReportForUser(cfg.userId.toString())
      if (res.ok && res.status === 'smtp_accepted') sent++
      else if (!res.ok) failed++
    }
  }

  return { checked: configs.length, sent, failed }
}
