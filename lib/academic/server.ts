import 'server-only'
import { isValidObjectId } from 'mongoose'
import CalendarEvent from '@/models/CalendarEvent'
import Task from '@/models/Task'
import VaultDocument from '@/models/VaultDocument'
import { formatYmdInTimezone, localDateTimeToUtc } from '@/lib/calendar/engine'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeDoc(doc: Record<string, any>) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : doc
  const out: Record<string, unknown> = {
    ...plain,
    _id: plain._id?.toString?.() ?? String(plain._id),
    userId: plain.userId ? (plain.userId?.toString?.() ?? String(plain.userId)) : undefined,
  }
  if (plain.institutionId !== undefined && plain.institutionId !== null) {
    out.institutionId = plain.institutionId?.toString?.() ?? String(plain.institutionId)
  }
  if (plain.semesterId !== undefined && plain.semesterId !== null) {
    out.semesterId = plain.semesterId?.toString?.() ?? String(plain.semesterId)
  }
  if (plain.subjectId !== undefined && plain.subjectId !== null) {
    out.subjectId = plain.subjectId?.toString?.() ?? String(plain.subjectId)
  }
  if (plain.createdAt instanceof Date) out.createdAt = plain.createdAt.toISOString()
  if (plain.updatedAt instanceof Date) out.updatedAt = plain.updatedAt.toISOString()
  return out
}

export async function verifyOwnedVaultDocs(userId: string, docIds: string[]): Promise<string[]> {
  const validIds = docIds.filter((id) => isValidObjectId(id))
  if (validIds.length === 0) return []
  const owned = await VaultDocument.find({
    _id: { $in: validIds },
    userId,
    deleted: false,
  })
    .select('_id')
    .lean()
  return owned.map((d) => d._id.toString())
}

export async function syncAcademicCalendarEvent(params: {
  existingEventId?: string | null
  userId: string
  lifeFlowId: string
  title: string
  description?: string
  category: 'deadline' | 'appointment' | 'class' | 'work'
  date: string
  startTime?: string
  durationMinutes?: number
  location?: string
}): Promise<string | null> {
  const {
    existingEventId,
    userId,
    lifeFlowId,
    title,
    description,
    category,
    date,
    startTime,
    durationMinutes = 60,
    location,
  } = params

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return existingEventId ?? null

  const allDay = !startTime
  const startHm = startTime || '09:00'
  const startAt = localDateTimeToUtc(date, allDay ? '00:00' : startHm, 'Asia/Kolkata')
  const endAt = allDay
    ? localDateTimeToUtc(date, '23:59', 'Asia/Kolkata')
    : new Date(startAt.getTime() + durationMinutes * 60_000)

  const endHm = allDay
    ? undefined
    : `${String(endAt.getUTCHours()).padStart(2, '0')}:${String(endAt.getUTCMinutes()).padStart(2, '0')}`

  if (existingEventId && isValidObjectId(existingEventId)) {
    const updated = await CalendarEvent.findOneAndUpdate(
      { _id: existingEventId, userId },
      {
        $set: {
          title,
          description: description ?? '',
          category,
          location: location ?? '',
          startDate: date,
          endDate: date,
          startTime: allDay ? undefined : startHm,
          endTime: endHm,
          allDay,
          startAt,
          endAt,
        },
        $inc: { serverRevision: 1 },
      },
      { returnDocument: 'after' },
    )
    if (updated) return updated._id.toString()
  }

  const created = await CalendarEvent.create({
    userId,
    lifeFlowId,
    title,
    description: description ?? '',
    category,
    location: location ?? '',
    startDate: date,
    endDate: date,
    ...(allDay ? {} : { startTime: startHm, endTime: endHm }),
    allDay,
    timezone: 'Asia/Kolkata',
    startAt,
    endAt,
    reminderMinutesBefore: [60, 1440],
  })
  return created._id.toString()
}

export async function syncAcademicTask(params: {
  existingTaskId?: string | null
  userId: string
  lifeFlowId: string
  title: string
  description?: string
  dueDate?: string
  priority?: 'low' | 'medium' | 'high'
  completed?: boolean
}): Promise<string | null> {
  const { existingTaskId, userId, lifeFlowId, title, description, dueDate, priority = 'medium', completed = false } = params
  if (existingTaskId && isValidObjectId(existingTaskId)) {
    const updated = await Task.findOneAndUpdate(
      { _id: existingTaskId, userId },
      {
        $set: {
          title,
          description: description ?? '',
          ...(dueDate ? { dueDate } : {}),
          priority,
          completed,
        },
        $inc: { serverRevision: 1 },
      },
      { returnDocument: 'after' },
    )
    if (updated) return updated._id.toString()
  }

  const created = await Task.create({
    userId,
    lifeFlowId,
    title,
    description: description ?? '',
    dueDate: dueDate || undefined,
    priority,
    completed,
    recurring: 'none',
  })
  return created._id.toString()
}

export function getTodayYmd(tz = 'Asia/Kolkata'): string {
  return formatYmdInTimezone(new Date(), tz)
}
