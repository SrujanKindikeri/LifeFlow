import 'server-only'
import User from '@/models/User'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import Notification from '@/models/Notification'
import { formatYmdInTimezone, isValidIanaTimezone } from '@/lib/calendar/engine'
import { escapeEmailHtml, getAppBaseUrl } from '@/lib/email/design-system'
import { isEmailSuppressed } from '@/lib/email/suppression'
import { SmtpProvider } from '@/lib/notifications/smtp.provider'
import {
  createAttendanceEmailTokensForClass,
  getAttendanceDeadlineConfig,
  type AttendanceDeadlineConfig,
} from './email-attendance'
import logger from '@/lib/logger'

export interface MorningEmailSendPayload {
  to: string
  subject: string
  html: string
  text: string
}

export type MorningEmailSender = (payload: MorningEmailSendPayload) => Promise<{ ok: boolean; error?: string }>

export async function defaultMorningEmailSender(payload: MorningEmailSendPayload) {
  const suppressed = await isEmailSuppressed(payload.to)
  if (suppressed.suppressed) {
    return { ok: false, error: `suppressed:${suppressed.reason ?? 'unknown'}` }
  }
  const smtp = new SmtpProvider()
  let lastError: string | undefined
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await smtp.send({
      to: payload.to,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    })
    if (res.ok) {
      logger.info('[morning-attendance-email] Email accepted by SMTP', { attempt })
      return { ok: true }
    }
    lastError = (res as { error?: string }).error ?? 'smtp_error'
    logger.warn('[morning-attendance-email] SMTP send attempt failed', { attempt, error: lastError })
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 600))
    }
  }
  return { ok: false, error: lastError }
}

export function renderMorningTimetableEmail(params: {
  studentName?: string
  dateYmd: string
  deadlineLabel: string
  classes: Array<{
    subjectCode: string
    subjectName?: string
    startTime: string
    endTime: string
    facultyName?: string
    roomNumber?: string
    attendanceStatus?: string
    presentUrl: string
    absentUrl: string
  }>
}): { subject: string; html: string; text: string } {
  const subject = 'Good Morning! Your LifeFlow Class Timetable for Today'
  const baseUrl = getAppBaseUrl()

  const rowsHtml = params.classes
    .map((c) => {
      const title = c.subjectName ? `${escapeEmailHtml(c.subjectName)} (${escapeEmailHtml(c.subjectCode)})` : escapeEmailHtml(c.subjectCode)
      const meta = [
        `${escapeEmailHtml(c.startTime)} – ${escapeEmailHtml(c.endTime)}`,
        c.facultyName ? `Faculty: ${escapeEmailHtml(c.facultyName)}` : null,
        c.roomNumber ? `Room: ${escapeEmailHtml(c.roomNumber)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
      const statusText = c.attendanceStatus || 'Not Marked'

      return `
        <tr>
          <td style="padding:16px 20px;border-bottom:1px solid #e5e7eb;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
              <span style="font-size:15px;font-weight:700;color:#111827;">${title}</span>
              <span style="font-size:11px;font-weight:600;color:#4b5563;background:#f3f4f6;padding:2px 8px;border-radius:999px;">${escapeEmailHtml(statusText)}</span>
            </div>
            <div style="font-size:13px;color:#4b5563;margin-bottom:12px;">${meta}</div>
            <div>
              <a href="${escapeEmailHtml(c.presentUrl)}" style="display:inline-block;padding:10px 16px;margin-right:8px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-size:13px;font-weight:600;">✓ Present</a>
              <a href="${escapeEmailHtml(c.absentUrl)}" style="display:inline-block;padding:10px 16px;background:#dc2626;color:#ffffff;text-decoration:none;border-radius:10px;font-size:13px;font-weight:600;">✕ Absent</a>
            </div>
          </td>
        </tr>
      `
    })
    .join('')

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
    <tr>
      <td style="padding:24px;background:#111827;color:#ffffff;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#93c5fd;margin-bottom:6px;">LifeFlow Academic Attendance</div>
        <h1 style="margin:0;font-size:20px;font-weight:700;">Good morning${params.studentName ? `, ${escapeEmailHtml(params.studentName)}` : ''}!</h1>
        <p style="margin:6px 0 0;font-size:14px;color:#d1d5db;">Here is your timetable for today (${escapeEmailHtml(params.dateYmd)}). Submit attendance before ${escapeEmailHtml(params.deadlineLabel)}.</p>
      </td>
    </tr>
    ${rowsHtml}
    <tr>
      <td style="padding:18px 24px;background:#f9fafb;font-size:12px;color:#6b7280;">
        Clicking Present or Absent opens a confirmation page — no LifeFlow login required. Links expire at ${escapeEmailHtml(params.deadlineLabel)}.
        <div style="margin-top:8px;"><a href="${escapeEmailHtml(baseUrl)}/app/academic" style="color:#2563eb;text-decoration:none;">Open Academic Manager in LifeFlow</a></div>
      </td>
    </tr>
  </table>
</body>
</html>`

  const textLines = [
    `Good morning${params.studentName ? `, ${params.studentName}` : ''}!`,
    `Here is your timetable for ${params.dateYmd} (deadline: ${params.deadlineLabel}):`,
    '',
    ...params.classes.flatMap((c) => [
      `${c.subjectName ? `${c.subjectName} (${c.subjectCode})` : c.subjectCode} | ${c.startTime}-${c.endTime}${c.facultyName ? ` | Faculty: ${c.facultyName}` : ''}${c.roomNumber ? ` | Room: ${c.roomNumber}` : ''}`,
      `  Present: ${c.presentUrl}`,
      `  Absent:  ${c.absentUrl}`,
      '',
    ]),
  ]

  return { subject, html, text: textLines.join('\n') }
}

export function buildOneHourTimetableReminderEmail(params: {
  studentName?: string
  subjectCode: string
  subjectName?: string
  facultyName?: string
  roomNumber?: string
  dateYmd: string
  startTime: string
  endTime: string
  minsUntil: number
  deadlineLabel: string
  presentUrl: string
  absentUrl: string
  appUrl?: string
  unsubscribeUrl?: string
}): { subject: string; html: string; text: string } {
  const subjectTitle = params.subjectName?.trim() || params.subjectCode
  const subject = `LifeFlow | Attendance Reminder — ${subjectTitle}`
  const baseUrl = (params.appUrl || getAppBaseUrl()).replace(/\/$/, '')
  const countdownText =
    params.minsUntil === 60
      ? 'Starts in 1 hour'
      : params.minsUntil > 60
        ? `Starts in ${params.minsUntil} minutes`
        : `Starts in ${params.minsUntil} minute${params.minsUntil === 1 ? '' : 's'}`

  const metaRows = [
    { label: 'Subject', value: params.subjectName ? `${params.subjectName} (${params.subjectCode})` : params.subjectCode },
    { label: 'Date', value: params.dateYmd },
    { label: 'Time', value: `${params.startTime} – ${params.endTime}` },
    params.facultyName ? { label: 'Faculty', value: params.facultyName } : null,
    params.roomNumber ? { label: 'Classroom', value: params.roomNumber } : null,
  ].filter((r): r is { label: string; value: string } => Boolean(r))

  const detailsHtml = metaRows
    .map(
      (r) => `
      <tr>
        <td style="padding:8px 0;font-size:13px;color:#6b7280;width:110px;vertical-align:top;">${escapeEmailHtml(r.label)}</td>
        <td style="padding:8px 0;font-size:13px;font-weight:600;color:#111827;">${escapeEmailHtml(r.value)}</td>
      </tr>`,
    )
    .join('')

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e7eb;">
    <tr>
      <td style="padding:24px;background:#0f172a;color:#ffffff;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#93c5fd;margin-bottom:6px;">LifeFlow · Class Attendance Reminder</div>
        <h1 style="margin:0;font-size:20px;font-weight:700;">${escapeEmailHtml(subjectTitle)}</h1>
        <p style="margin:8px 0 0;font-size:13px;color:#cbd5e1;">Hi ${escapeEmailHtml(params.studentName?.trim() || 'Student')}, your class <strong>${escapeEmailHtml(countdownText)}</strong>.</p>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
          ${detailsHtml}
        </table>
        <div style="margin-top:20px;padding-top:16px;border-top:1px solid #e5e7eb;">
          <p style="margin:0 0 12px;font-size:13px;color:#374151;">Confirm your attendance directly from Gmail before <strong>${escapeEmailHtml(params.deadlineLabel)}</strong>:</p>
          <a href="${escapeEmailHtml(params.presentUrl)}" style="display:inline-block;padding:11px 20px;margin-right:10px;margin-bottom:8px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-size:13px;font-weight:700;">✓ Present</a>
          <a href="${escapeEmailHtml(params.absentUrl)}" style="display:inline-block;padding:11px 20px;margin-bottom:8px;background:#dc2626;color:#ffffff;text-decoration:none;border-radius:10px;font-size:13px;font-weight:700;">✕ Absent</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;background:#f9fafb;font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb;">
        Clicking Present or Absent opens a secure confirmation page — no LifeFlow login required. If you do not respond, attendance remains pending.
        <div style="margin-top:8px;">
          <a href="${escapeEmailHtml(baseUrl)}/app/academic" style="color:#2563eb;text-decoration:none;">Open Academic Hub</a>
          ${params.unsubscribeUrl ? ` · <a href="${escapeEmailHtml(params.unsubscribeUrl)}" style="color:#6b7280;text-decoration:none;">Unsubscribe</a>` : ''}
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`

  const text = [
    `LifeFlow | Attendance Reminder — ${subjectTitle}`,
    `Hi ${params.studentName?.trim() || 'Student'}, ${countdownText}.`,
    ...metaRows.map((r) => `${r.label}: ${r.value}`),
    '',
    `Confirm attendance before ${params.deadlineLabel} (if you do not respond, attendance remains pending):`,
    `Present: ${params.presentUrl}`,
    `Absent:  ${params.absentUrl}`,
  ].join('\n')

  return { subject, html, text }
}

export async function sendMorningTimetableEmailForUser(params: {
  userId: string
  now?: Date
  emailSender?: MorningEmailSender
  deadlineConfig?: AttendanceDeadlineConfig
}): Promise<{ sent: boolean; reason?: string; classCount: number }> {
  const now = params.now ?? new Date()
  const user = await User.findById(params.userId)
    .select('publicId name email accountStatus timezone notificationPreferences')
    .lean<{
      publicId: string
      name?: string
      email?: string
      accountStatus?: string
      timezone?: string
      notificationPreferences?: { email?: boolean; academic?: boolean }
    } | null>()

  if (!user || (user.accountStatus ?? 'active') !== 'active' || !user.email) {
    return { sent: false, reason: 'inactive_or_missing_email', classCount: 0 }
  }

  if (user.notificationPreferences?.email === false || user.notificationPreferences?.academic === false) {
    return { sent: false, reason: 'preferences_disabled', classCount: 0 }
  }

  const tz = user.timezone && isValidIanaTimezone(user.timezone) ? user.timezone : 'Asia/Kolkata'
  const dateYmd = formatYmdInTimezone(now, tz)
  const dayOfWeek = new Date(`${dateYmd}T00:00:00Z`).getUTCDay()

  // Prevent duplicate morning email for the same student + date
  const idempotencyKey = `morning-timetable:${params.userId}:${dateYmd}`
  const alreadySent = await Notification.findOne({ userId: params.userId, idempotencyKey })
    .select('_id')
    .lean()
  if (alreadySent) {
    return { sent: false, reason: 'already_sent_today', classCount: 0 }
  }

  const rawClasses = await AcademicTimetableEntry.find({
    userId: params.userId,
    dayOfWeek,
  })
    .sort({ startTime: 1 })
    .lean()

  const activeClasses = rawClasses.filter((c) => {
    if (c.cancelledDates?.includes(dateYmd)) return false
    if (c.activeStartDate && dateYmd < c.activeStartDate) return false
    if (c.activeEndDate && dateYmd > c.activeEndDate) return false
    return true
  })

  if (activeClasses.length === 0) {
    return { sent: false, reason: 'no_classes_today', classCount: 0 }
  }

  const deadlineConfig = params.deadlineConfig ?? (await getAttendanceDeadlineConfig())
  const baseUrl = getAppBaseUrl()

  const emailClasses = []
  for (const c of activeClasses) {
    const { presentToken, absentToken } = await createAttendanceEmailTokensForClass({
      userId: params.userId,
      lifeFlowId: user.publicId,
      entry: c,
      dateYmd,
      timezone: tz,
      deadlineConfig,
    })
    emailClasses.push({
      subjectCode: c.subjectCode,
      subjectName: c.subjectName,
      startTime: c.startTime,
      endTime: c.endTime,
      facultyName: c.facultyName,
      roomNumber: c.roomNumber,
      presentUrl: `${baseUrl}/academic/attendance/confirm?token=${encodeURIComponent(presentToken)}`,
      absentUrl: `${baseUrl}/academic/attendance/confirm?token=${encodeURIComponent(absentToken)}`,
    })
  }

  const { subject, html, text } = renderMorningTimetableEmail({
    studentName: user.name,
    dateYmd,
    deadlineLabel: deadlineConfig.label,
    classes: emailClasses,
  })

  const sender = params.emailSender ?? defaultMorningEmailSender
  const sendRes = await sender({
    to: user.email,
    subject,
    html,
    text,
  })

  if (!sendRes.ok) {
    logger.warn('[morning-attendance-email] Failed to send morning timetable email', {
      userId: params.userId,
      error: sendRes.error ?? 'unknown',
    })
    return { sent: false, reason: sendRes.error ?? 'send_failed', classCount: activeClasses.length }
  }

  // Record idempotency notification so retrying the job never sends a second email today
  await Notification.create({
    userId: params.userId,
    lifeFlowId: user.publicId,
    title: "Today's Timetable & Attendance Sent",
    message: `Morning timetable email sent for ${activeClasses.length} class${activeClasses.length === 1 ? '' : 'es'} on ${dateYmd}.`,
    type: 'reminder',
    priority: 'normal',
    category: 'academic',
    idempotencyKey,
    deepLink: '/app/academic',
    metadata: { dateYmd, classCount: activeClasses.length },
  }).catch(() => undefined)

  return { sent: true, classCount: activeClasses.length }
}
