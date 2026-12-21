import 'server-only'
import crypto from 'crypto'
import AppSetting from '@/models/AppSetting'
import AcademicTimetableEntry, { type IAcademicTimetableEntry } from '@/models/AcademicTimetableEntry'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'
import AttendanceEmailToken, { type EmailAttendanceAction } from '@/models/AttendanceEmailToken'
import { localDateTimeToUtc, formatYmdInTimezone, isValidIanaTimezone } from '@/lib/calendar/engine'

export interface AttendanceDeadlineConfig {
  hour: number
  minute: number
  label: string
}

export function hashEmailAttendanceToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export async function getAttendanceDeadlineConfig(): Promise<AttendanceDeadlineConfig> {
  try {
    const row = await AppSetting.findOne({ key: 'attendance_deadline_hm' })
      .select('value')
      .lean<{ value?: unknown } | null>()
    const raw = typeof row?.value === 'string' ? row.value.trim() : ''
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw)
    if (m) {
      const hour = Math.min(23, Math.max(0, Number(m[1])))
      const minute = Math.min(59, Math.max(0, Number(m[2])))
      const ampm = hour >= 12 ? 'PM' : 'AM'
      const h12 = hour % 12 === 0 ? 12 : hour % 12
      return {
        hour,
        minute,
        label: `${h12}:${String(minute).padStart(2, '0')} ${ampm}`,
      }
    }
  } catch {
    // Fall back to default 5:30 PM on DB error
  }
  return { hour: 18, minute: 30, label: '6:30 PM' }
}

export function computeDeadlineForDate(
  dateYmd: string,
  timezone: string,
  config: AttendanceDeadlineConfig = { hour: 18, minute: 30, label: '6:30 PM' },
): Date {
  const safeTz = isValidIanaTimezone(timezone) ? timezone : 'Asia/Kolkata'
  const hm = `${String(config.hour).padStart(2, '0')}:${String(config.minute).padStart(2, '0')}`
  return localDateTimeToUtc(dateYmd, hm, safeTz)
}

export async function isBeforeAttendanceDeadline(
  dateYmd: string,
  timezone: string,
  now = new Date(),
  overrideConfig?: AttendanceDeadlineConfig,
): Promise<{ allowed: boolean; deadlineAt: Date; deadlineLabel: string }> {
  const config = overrideConfig ?? (await getAttendanceDeadlineConfig())
  const safeTz = isValidIanaTimezone(timezone) ? timezone : 'Asia/Kolkata'
  const deadlineAt = computeDeadlineForDate(dateYmd, safeTz, config)
  const todayInTz = formatYmdInTimezone(now, safeTz)
  const allowed = todayInTz === dateYmd && now.getTime() < deadlineAt.getTime()
  return { allowed, deadlineAt, deadlineLabel: config.label }
}

export async function createAttendanceEmailTokensForClass(params: {
  userId: string
  lifeFlowId: string
  entry: Pick<
    IAcademicTimetableEntry,
    '_id' | 'startTime' | 'endTime' | 'subjectCode' | 'subjectName' | 'facultyName' | 'roomNumber'
  >
  dateYmd: string
  timezone: string
  emailNotificationId?: string | null
  deadlineConfig?: AttendanceDeadlineConfig
}): Promise<{ presentToken: string; absentToken: string; expiresAt: Date }> {
  const config = params.deadlineConfig ?? (await getAttendanceDeadlineConfig())
  const safeTz = isValidIanaTimezone(params.timezone) ? params.timezone : 'Asia/Kolkata'
  const expiresAt = computeDeadlineForDate(params.dateYmd, safeTz, config)

  const presentToken = crypto.randomBytes(32).toString('hex')
  const absentToken = crypto.randomBytes(32).toString('hex')

  const baseDoc = {
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    timetableEntryId: params.entry._id,
    date: params.dateYmd,
    subjectCode: params.entry.subjectCode,
    subjectName: params.entry.subjectName,
    startTime: params.entry.startTime,
    endTime: params.entry.endTime,
    facultyName: params.entry.facultyName,
    roomNumber: params.entry.roomNumber,
    timezone: safeTz,
    emailNotificationId: params.emailNotificationId ?? null,
    expiresAt,
  }

  await AttendanceEmailToken.insertMany([
    {
      ...baseDoc,
      tokenHash: hashEmailAttendanceToken(presentToken),
      permittedAction: 'present' satisfies EmailAttendanceAction,
    },
    {
      ...baseDoc,
      tokenHash: hashEmailAttendanceToken(absentToken),
      permittedAction: 'absent' satisfies EmailAttendanceAction,
    },
  ])

  return { presentToken, absentToken, expiresAt }
}

export async function inspectAttendanceEmailToken(
  rawToken: string,
  now = new Date(),
  overrideConfig?: AttendanceDeadlineConfig,
) {
  const tokenHash = hashEmailAttendanceToken(rawToken)
  const tokenDoc = await AttendanceEmailToken.findOne({ tokenHash }).lean()
  if (!tokenDoc) {
    return { valid: false as const, reason: 'invalid' as const }
  }

  const deadline = await isBeforeAttendanceDeadline(
    tokenDoc.date,
    tokenDoc.timezone || 'Asia/Kolkata',
    now,
    overrideConfig,
  )

  const expired = now.getTime() >= deadline.deadlineAt.getTime() || !deadline.allowed
  const dayOfWeek = new Date(`${tokenDoc.date}T00:00:00Z`).getUTCDay()

  const [existingSession, dayEntries, daySessions] = await Promise.all([
    AttendanceSession.findOne({
      userId: tokenDoc.userId,
      timetableEntryId: tokenDoc.timetableEntryId,
      date: tokenDoc.date,
    })
      .select('status source updatedAt')
      .lean(),
    AcademicTimetableEntry.find({
      userId: tokenDoc.userId,
      dayOfWeek,
    })
      .sort({ startTime: 1 })
      .lean(),
    AttendanceSession.find({
      userId: tokenDoc.userId,
      date: tokenDoc.date,
    })
      .select('timetableEntryId status updatedAt')
      .lean(),
  ])

  const sessionByEntryId = new Map(
    daySessions
      .filter((s) => s.timetableEntryId)
      .map((s) => [s.timetableEntryId!.toString(), s]),
  )

  const dailyTimetable = dayEntries
    .filter((c) => {
      if (c.cancelledDates?.includes(tokenDoc.date)) return false
      if (c.activeStartDate && tokenDoc.date < c.activeStartDate) return false
      if (c.activeEndDate && tokenDoc.date > c.activeEndDate) return false
      return true
    })
    .map((c) => {
      const rec = sessionByEntryId.get(c._id.toString())
      const status: 'present' | 'absent' | 'not_marked' | 'expired' = rec
        ? (rec.status === 'absent' ? 'absent' : 'present')
        : expired
          ? 'expired'
          : 'not_marked'
      return {
        entryId: c._id.toString(),
        subjectCode: c.subjectCode,
        subjectName: c.subjectName ?? c.subjectCode,
        startTime: c.startTime,
        endTime: c.endTime,
        facultyName: c.facultyName ?? null,
        roomNumber: c.roomNumber ?? null,
        status,
        submittedAt: rec?.updatedAt ? new Date(rec.updatedAt).toISOString() : null,
        isSelected: c._id.toString() === tokenDoc.timetableEntryId.toString(),
      }
    })

  return {
    valid: true as const,
    subjectCode: tokenDoc.subjectCode,
    subjectName: tokenDoc.subjectName ?? tokenDoc.subjectCode,
    date: tokenDoc.date,
    startTime: tokenDoc.startTime,
    endTime: tokenDoc.endTime,
    facultyName: tokenDoc.facultyName ?? null,
    roomNumber: tokenDoc.roomNumber ?? null,
    permittedAction: tokenDoc.permittedAction,
    alreadyUsed: Boolean(tokenDoc.usedAt),
    usedStatus: tokenDoc.usedStatus ?? null,
    deadlinePassed: expired,
    deadlineLabel: deadline.deadlineLabel,
    currentStatus: existingSession?.status ?? null,
    submittedAt: existingSession?.updatedAt ? new Date(existingSession.updatedAt).toISOString() : null,
    dailyTimetable,
  }
}

export async function confirmAttendanceEmailToken(params: {
  rawToken: string
  chosenStatus: 'present' | 'absent'
  allowCorrection?: boolean
  ip?: string
  userAgent?: string
  now?: Date
  overrideConfig?: AttendanceDeadlineConfig
}) {
  const now = params.now ?? new Date()
  const tokenHash = hashEmailAttendanceToken(params.rawToken)
  const tokenDoc = await AttendanceEmailToken.findOne({ tokenHash }).lean()

  if (!tokenDoc) {
    return { ok: false as const, statusCode: 404, error: 'Invalid or unknown attendance link.' }
  }

  const deadline = await isBeforeAttendanceDeadline(
    tokenDoc.date,
    tokenDoc.timezone || 'Asia/Kolkata',
    now,
    params.overrideConfig,
  )

  if (now.getTime() >= deadline.deadlineAt.getTime() || !deadline.allowed) {
    return {
      ok: false as const,
      statusCode: 410,
      error: `Attendance submission is closed for today. The deadline was ${deadline.deadlineLabel}.`,
    }
  }

  if (tokenDoc.usedAt && !params.allowCorrection) {
    return {
      ok: false as const,
      statusCode: 409,
      error: 'This attendance link has already been used.',
    }
  }

  if (!params.allowCorrection && tokenDoc.permittedAction !== 'choose' && tokenDoc.permittedAction !== params.chosenStatus) {
    return {
      ok: false as const,
      statusCode: 403,
      error: `This link is only authorized for marking ${tokenDoc.permittedAction}.`,
    }
  }

  // Atomic claim on first use, or safe correction update before deadline
  if (!tokenDoc.usedAt) {
    const claimed = await AttendanceEmailToken.findOneAndUpdate(
      { _id: tokenDoc._id, usedAt: null },
      {
        $set: {
          usedAt: now,
          usedStatus: params.chosenStatus,
          usedIp: params.ip?.slice(0, 100),
          usedUserAgent: params.userAgent?.slice(0, 300),
        },
      },
      { returnDocument: 'after' },
    ).lean()

    if (!claimed) {
      return {
        ok: false as const,
        statusCode: 409,
        error: 'This attendance link has already been used.',
      }
    }
  } else {
    await AttendanceEmailToken.updateOne(
      { _id: tokenDoc._id },
      {
        $set: {
          usedStatus: params.chosenStatus,
          usedIp: params.ip?.slice(0, 100),
          usedUserAgent: params.userAgent?.slice(0, 300),
        },
      },
    )
  }

  // Resolve subjectId & semesterId for AttendanceSession
  const entry = await AcademicTimetableEntry.findOne({
    _id: tokenDoc.timetableEntryId,
    userId: tokenDoc.userId,
  }).lean()

  let semesterId = entry?.semesterId ? entry.semesterId.toString() : null
  let subjectId = entry?.subjectId ? entry.subjectId.toString() : null

  if (!semesterId) {
    const activeSem = await AcademicSemester.findOne({ userId: tokenDoc.userId, isActive: true })
      .select('_id')
      .lean()
    if (activeSem) {
      semesterId = activeSem._id.toString()
    } else {
      const yr = Number(tokenDoc.date.slice(0, 4)) || new Date().getFullYear()
      const createdSem = await AcademicSemester.create({
        userId: tokenDoc.userId,
        lifeFlowId: tokenDoc.lifeFlowId,
        name: 'Current Semester',
        academicYear: `${yr}-${yr + 1}`,
        isActive: true,
      })
      semesterId = createdSem._id.toString()
    }
  }

  if (!subjectId) {
    const existingSub = await AcademicSubject.findOne({
      userId: tokenDoc.userId,
      semesterId,
      code: tokenDoc.subjectCode.toUpperCase(),
    })
      .select('_id')
      .lean()

    if (existingSub) {
      subjectId = existingSub._id.toString()
    } else {
      const createdSub = await AcademicSubject.create({
        userId: tokenDoc.userId,
        lifeFlowId: tokenDoc.lifeFlowId,
        semesterId,
        name: tokenDoc.subjectName || tokenDoc.subjectCode,
        code: tokenDoc.subjectCode.toUpperCase(),
      })
      subjectId = createdSub._id.toString()
    }
  }

  const sessionLabel = `${tokenDoc.startTime}-${tokenDoc.endTime}`
  const existingSession = await AttendanceSession.findOne({
    userId: tokenDoc.userId,
    subjectId,
    date: tokenDoc.date,
    sessionLabel,
  })

  if (existingSession) {
    const prevStatus = existingSession.status
    existingSession.auditHistory.push({
      previousStatus: prevStatus,
      newStatus: params.chosenStatus,
      source: 'gmail_email_action',
      note: 'Confirmed via Gmail attendance action',
      changedAt: now,
    })
    existingSession.status = params.chosenStatus
    existingSession.source = 'gmail_email_action'
    existingSession.confirmedAt = now
    existingSession.emailNotificationId = tokenDoc.emailNotificationId ?? existingSession.emailNotificationId ?? null
    existingSession.timetableEntryId = tokenDoc.timetableEntryId
    existingSession.serverRevision = (existingSession.serverRevision ?? 0) + 1
    await existingSession.save()
  } else {
    await AttendanceSession.create({
      userId: tokenDoc.userId,
      lifeFlowId: tokenDoc.lifeFlowId,
      subjectId,
      semesterId,
      timetableEntryId: tokenDoc.timetableEntryId,
      date: tokenDoc.date,
      sessionLabel,
      startTime: tokenDoc.startTime,
      endTime: tokenDoc.endTime,
      classType: entry?.classType ?? 'L',
      roomNumber: tokenDoc.roomNumber,
      facultyName: tokenDoc.facultyName,
      source: 'gmail_email_action',
      status: params.chosenStatus,
      confirmedAt: now,
      emailNotificationId: tokenDoc.emailNotificationId ?? null,
      note: 'Confirmed via Gmail attendance action',
      auditHistory: [
        {
          newStatus: params.chosenStatus,
          source: 'gmail_email_action',
          note: 'Confirmed via Gmail attendance action',
          changedAt: now,
        },
      ],
      serverRevision: 1,
    })
  }

  return {
    ok: true as const,
    status: params.chosenStatus,
    subjectCode: tokenDoc.subjectCode,
    subjectName: tokenDoc.subjectName ?? tokenDoc.subjectCode,
    date: tokenDoc.date,
    startTime: tokenDoc.startTime,
    endTime: tokenDoc.endTime,
    submittedAt: now.toISOString(),
  }
}
