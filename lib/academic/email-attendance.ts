import 'server-only'
import crypto from 'crypto'
import mongoose from 'mongoose'
import { sealData, unsealData } from 'iron-session'
import { getSessionSecret } from '@/lib/env'
import AppSetting from '@/models/AppSetting'
import AcademicTimetableEntry, { type IAcademicTimetableEntry } from '@/models/AcademicTimetableEntry'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'
import AttendanceEmailToken, { type EmailAttendanceAction } from '@/models/AttendanceEmailToken'
import User from '@/models/User'
import { localDateTimeToUtc, formatYmdInTimezone, isValidIanaTimezone } from '@/lib/calendar/engine'

export type AttendanceConfirmationStatus =
  | 'present'
  | 'absent'
  | 'excused'
  | 'cancelled'
  | 'holiday'
  | 'duty_leave'

function normalizeAttendanceStatus(
  raw: string | null | undefined,
): AttendanceConfirmationStatus | null {
  if (
    raw === 'present' ||
    raw === 'absent' ||
    raw === 'excused' ||
    raw === 'cancelled' ||
    raw === 'holiday' ||
    raw === 'duty_leave'
  ) {
    return raw
  }
  return null
}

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
      const normalized = normalizeAttendanceStatus(rec?.status)
      const status: AttendanceConfirmationStatus | 'not_marked' | 'expired' = normalized
        ? normalized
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
        isSelected: Boolean(tokenDoc.timetableEntryId) && c._id.toString() === String(tokenDoc.timetableEntryId),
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
  chosenStatus: AttendanceConfirmationStatus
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

// ── Website-Based Daily Timetable Attendance Access (Scoped, No Login) ───────

export const DAILY_ATTENDANCE_COOKIE_NAME = 'lifeflow_daily_att_session'
const DAILY_ATTENDANCE_TZ = 'Asia/Kolkata'

interface DailyAttendanceCookiePayload {
  tokenHash: string
  userId: string
  date: string
  expiresAtMs: number
}

export async function sealDailyAttendanceCookie(payload: DailyAttendanceCookiePayload): Promise<string> {
  const ttlSec = Math.max(60, Math.ceil((payload.expiresAtMs - Date.now()) / 1000))
  return sealData(payload, {
    password: getSessionSecret(),
    ttl: ttlSec,
  })
}

export async function unsealDailyAttendanceCookie(
  cookieValue?: string | null,
): Promise<DailyAttendanceCookiePayload | null> {
  if (!cookieValue || typeof cookieValue !== 'string') return null
  try {
    const data = await unsealData<DailyAttendanceCookiePayload>(cookieValue, {
      password: getSessionSecret(),
    })
    if (!data?.tokenHash || !data?.userId || !data?.date) return null
    return data
  } catch {
    return null
  }
}

export async function createDailyTimetableAccessToken(params: {
  userId: string
  lifeFlowId: string
  dateYmd: string
  timezone?: string
  entry?: Partial<
    Pick<
      IAcademicTimetableEntry,
      '_id' | 'startTime' | 'endTime' | 'subjectCode' | 'subjectName' | 'facultyName' | 'roomNumber'
    >
  >
  emailNotificationId?: string | null
  deadlineConfig?: AttendanceDeadlineConfig
}): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
  const config = params.deadlineConfig ?? { hour: 18, minute: 30, label: '6:30 PM' }
  const safeTz = DAILY_ATTENDANCE_TZ
  const expiresAt = computeDeadlineForDate(params.dateYmd, safeTz, config)
  const rawToken = crypto.randomBytes(32).toString('hex')
  const tokenHash = hashEmailAttendanceToken(rawToken)

  await AttendanceEmailToken.create({
    tokenHash,
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    timetableEntryId: params.entry?._id ?? null,
    date: params.dateYmd,
    subjectCode: params.entry?.subjectCode ?? 'DAILY',
    subjectName: params.entry?.subjectName ?? 'Daily Timetable',
    startTime: params.entry?.startTime ?? '00:00',
    endTime: params.entry?.endTime ?? '23:59',
    facultyName: params.entry?.facultyName,
    roomNumber: params.entry?.roomNumber,
    permittedAction: 'daily_timetable',
    timezone: safeTz,
    emailNotificationId: params.emailNotificationId ?? null,
    expiresAt,
  })

  return { token: rawToken, tokenHash, expiresAt }
}

async function resolveDailyTokenDoc(params: {
  rawToken?: string | null
  cookieValue?: string | null
}) {
  if (params.rawToken && params.rawToken.trim().length >= 32) {
    const tokenHash = hashEmailAttendanceToken(params.rawToken.trim())
    const doc = await AttendanceEmailToken.findOne({ tokenHash }).lean()
    if (doc && doc.permittedAction === 'daily_timetable') {
      return doc
    }
    if (doc) return doc
  }

  const cookieData = await unsealDailyAttendanceCookie(params.cookieValue)
  if (cookieData) {
    const doc = await AttendanceEmailToken.findOne({
      tokenHash: cookieData.tokenHash,
      userId: cookieData.userId,
      date: cookieData.date,
    }).lean()
    if (doc) return doc
  }

  return null
}

export async function inspectDailyTimetableAccess(params: {
  rawToken?: string | null
  cookieValue?: string | null
  now?: Date
  overrideConfig?: AttendanceDeadlineConfig
}) {
  const now = params.now ?? new Date()
  const tokenDoc = await resolveDailyTokenDoc({
    rawToken: params.rawToken,
    cookieValue: params.cookieValue,
  })

  if (!tokenDoc) {
    return { valid: false as const, reason: 'invalid' as const }
  }

  const config = params.overrideConfig ?? { hour: 18, minute: 30, label: '6:30 PM' }
  const tz = DAILY_ATTENDANCE_TZ
  const deadline = await isBeforeAttendanceDeadline(tokenDoc.date, tz, now, config)
  const deadlinePassed = now.getTime() >= deadline.deadlineAt.getTime() || !deadline.allowed
  const remainingMs = Math.max(0, deadline.deadlineAt.getTime() - now.getTime())

  const dayOfWeek = new Date(`${tokenDoc.date}T00:00:00Z`).getUTCDay()
  const [user, rawEntries, daySessions] = await Promise.all([
    User.findById(tokenDoc.userId).select('name').lean(),
    AcademicTimetableEntry.find({ userId: tokenDoc.userId, dayOfWeek }).sort({ startTime: 1 }).lean(),
    AttendanceSession.find({ userId: tokenDoc.userId, date: tokenDoc.date }).lean(),
  ])

  const activeEntries = rawEntries.filter((e) => {
    if (e.cancelledDates?.includes(tokenDoc.date)) return false
    if (e.activeStartDate && tokenDoc.date < e.activeStartDate) return false
    if (e.activeEndDate && tokenDoc.date > e.activeEndDate) return false
    return true
  })

  const classes = activeEntries.map((e) => {
    const label = `${e.startTime}-${e.endTime}`
    const matched = daySessions.find(
      (s) =>
        (s.timetableEntryId && String(s.timetableEntryId) === String(e._id)) ||
        (s.sessionLabel === label &&
          (!e.subjectId || String(s.subjectId) === String(e.subjectId))),
    )
    const status: AttendanceConfirmationStatus | 'pending' =
      normalizeAttendanceStatus(matched?.status) ?? 'pending'
    return {
      entryId: String(e._id),
      subjectCode: e.subjectCode,
      subjectName: e.subjectName ?? e.subjectCode,
      facultyName: e.facultyName ?? null,
      roomNumber: e.roomNumber ?? null,
      startTime: e.startTime,
      endTime: e.endTime,
      status,
      confirmedAt: matched?.confirmedAt
        ? new Date(matched.confirmedAt).toISOString()
        : matched?.updatedAt
          ? new Date(matched.updatedAt).toISOString()
          : null,
      source: matched?.source ?? null,
    }
  })

  const confirmedCount = classes.filter((c) => c.status !== 'pending').length
  const allConfirmed = classes.length > 0 && confirmedCount === classes.length

  return {
    valid: true as const,
    tokenHash: tokenDoc.tokenHash,
    userId: String(tokenDoc.userId),
    studentName: user?.name ?? 'Student',
    date: tokenDoc.date,
    timezone: tz,
    deadlineAt: deadline.deadlineAt.toISOString(),
    deadlineLabel: `${config.label} IST`,
    deadlinePassed,
    remainingMs,
    expiresAtMs: deadline.deadlineAt.getTime(),
    confirmedCount,
    totalCount: classes.length,
    allConfirmed,
    classes,
  }
}

export async function markDailyTimetableAttendance(params: {
  rawToken?: string | null
  cookieValue?: string | null
  timetableEntryId: string
  chosenStatus: AttendanceConfirmationStatus
  ip?: string
  userAgent?: string
  now?: Date
  overrideConfig?: AttendanceDeadlineConfig
}) {
  const now = params.now ?? new Date()
  if (!mongoose.isValidObjectId(params.timetableEntryId)) {
    return { ok: false as const, statusCode: 400, error: 'Invalid timetableEntryId' }
  }

  const tokenDoc = await resolveDailyTokenDoc({
    rawToken: params.rawToken,
    cookieValue: params.cookieValue,
  })
  if (!tokenDoc) {
    return { ok: false as const, statusCode: 401, error: 'Invalid or expired attendance access link.' }
  }

  const config = params.overrideConfig ?? { hour: 18, minute: 30, label: '6:30 PM' }
  const deadline = await isBeforeAttendanceDeadline(tokenDoc.date, DAILY_ATTENDANCE_TZ, now, config)
  if (!deadline.allowed || now.getTime() >= deadline.deadlineAt.getTime()) {
    return {
      ok: false as const,
      statusCode: 410,
      error: `Attendance confirmation closed at ${config.label} IST for ${tokenDoc.date}.`,
    }
  }

  const dayOfWeek = new Date(`${tokenDoc.date}T00:00:00Z`).getUTCDay()
  const entry = await AcademicTimetableEntry.findOne({
    _id: params.timetableEntryId,
    userId: tokenDoc.userId,
    dayOfWeek,
  }).lean()

  if (!entry) {
    return {
      ok: false as const,
      statusCode: 404,
      error: 'Timetable class not found for your account on this date.',
    }
  }

  if (entry.cancelledDates?.includes(tokenDoc.date)) {
    return { ok: false as const, statusCode: 409, error: 'This class is marked cancelled for today.' }
  }

  let semesterId = entry.semesterId ? entry.semesterId.toString() : null
  let subjectId = entry.subjectId ? entry.subjectId.toString() : null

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
      code: entry.subjectCode.toUpperCase(),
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
        name: entry.subjectName || entry.subjectCode,
        code: entry.subjectCode.toUpperCase(),
      })
      subjectId = createdSub._id.toString()
    }
  }

  const sessionLabel = `${entry.startTime}-${entry.endTime}`
  const existingSession = await AttendanceSession.findOne({
    userId: tokenDoc.userId,
    subjectId,
    date: tokenDoc.date,
    sessionLabel,
  })

  if (existingSession && existingSession.status === params.chosenStatus) {
    return {
      ok: false as const,
      statusCode: 409,
      error: `Attendance for ${entry.subjectName || entry.subjectCode} is already marked ${params.chosenStatus}.`,
    }
  }

  const auditNote = existingSession
    ? `Updated from ${existingSession.status} to ${params.chosenStatus} via daily attendance page`
    : `Confirmed ${params.chosenStatus} via daily attendance page`

  if (existingSession) {
    existingSession.auditHistory.push({
      previousStatus: existingSession.status,
      newStatus: params.chosenStatus,
      source: 'gmail_daily_attendance_page',
      note: auditNote,
      changedAt: now,
    })
    existingSession.status = params.chosenStatus
    existingSession.source = 'gmail_daily_attendance_page'
    existingSession.confirmedAt = now
    existingSession.emailNotificationId =
      tokenDoc.emailNotificationId ?? existingSession.emailNotificationId ?? tokenDoc._id.toString()
    existingSession.timetableEntryId = entry._id
    existingSession.serverRevision = (existingSession.serverRevision ?? 0) + 1
    await existingSession.save()
  } else {
    await AttendanceSession.create({
      userId: tokenDoc.userId,
      lifeFlowId: tokenDoc.lifeFlowId,
      subjectId,
      semesterId,
      timetableEntryId: entry._id,
      date: tokenDoc.date,
      sessionLabel,
      startTime: entry.startTime,
      endTime: entry.endTime,
      classType: entry.classType ?? 'L',
      roomNumber: entry.roomNumber,
      facultyName: entry.facultyName,
      source: 'gmail_daily_attendance_page',
      status: params.chosenStatus,
      confirmedAt: now,
      emailNotificationId: tokenDoc.emailNotificationId ?? tokenDoc._id.toString(),
      note: auditNote,
      auditHistory: [
        {
          newStatus: params.chosenStatus,
          source: 'gmail_daily_attendance_page',
          note: auditNote,
          changedAt: now,
        },
      ],
      serverRevision: 1,
    })
  }

  await AttendanceEmailToken.updateOne(
    { _id: tokenDoc._id },
    {
      $set: {
        usedAt: now,
        usedStatus: params.chosenStatus,
        usedIp: params.ip?.slice(0, 100),
        usedUserAgent: params.userAgent?.slice(0, 300),
      },
    },
  )

  return {
    ok: true as const,
    entryId: String(entry._id),
    subjectCode: entry.subjectCode,
    subjectName: entry.subjectName ?? entry.subjectCode,
    status: params.chosenStatus,
    date: tokenDoc.date,
    confirmedAt: now.toISOString(),
  }
}
