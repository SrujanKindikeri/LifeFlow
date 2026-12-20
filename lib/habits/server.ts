import { formatYmdInTimezone, isValidIanaTimezone } from '@/lib/calendar/engine'
import User from '@/models/User'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeHabit(h: Record<string, any>) {
  return {
    _id: h._id.toString(),
    userId: h.userId.toString(),
    name: h.name,
    icon: h.icon ?? '⭐',
    description: h.description,
    frequency: h.frequency ?? 'daily',
    target: h.target ?? 1,
    category: h.category ?? 'other',
    scheduleType: h.scheduleType ?? (h.frequency === 'weekly' ? 'custom' : 'daily'),
    scheduledDays: Array.isArray(h.scheduledDays) ? h.scheduledDays : [],
    intervalDays: typeof h.intervalDays === 'number' ? h.intervalDays : undefined,
    startDate: h.startDate ?? undefined,
    paused: Boolean(h.paused),
    preferredTime: h.preferredTime ?? undefined,
    reminderEnabled: Boolean(h.reminderEnabled),
    reminderTime: h.reminderTime ?? undefined,
    routineId: h.routineId ?? null,
    serverRevision: h.serverRevision ?? 0,
    createdAt: h.createdAt instanceof Date ? h.createdAt.toISOString() : String(h.createdAt ?? ''),
    updatedAt: h.updatedAt instanceof Date ? h.updatedAt.toISOString() : String(h.updatedAt ?? ''),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeHabitLog(l: Record<string, any>) {
  return {
    _id: l._id.toString(),
    userId: l.userId.toString(),
    habitId: l.habitId.toString(),
    date: l.date,
    completed: Boolean(l.completed),
    status: l.status ?? (l.completed ? 'completed' : 'skipped'),
    value: typeof l.value === 'number' ? l.value : undefined,
    note: l.note ?? undefined,
    serverRevision: l.serverRevision ?? 0,
    createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt ?? ''),
    updatedAt: l.updatedAt instanceof Date ? l.updatedAt.toISOString() : String(l.updatedAt ?? ''),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeRoutine(r: Record<string, any>) {
  return {
    _id: r._id.toString(),
    userId: r.userId.toString(),
    name: r.name,
    type: r.type ?? 'morning',
    description: r.description ?? '',
    icon: r.icon ?? (r.type === 'evening' ? '🌙' : r.type === 'morning' ? '🌅' : '✨'),
    preferredTime: r.preferredTime ?? undefined,
    reminderEnabled: Boolean(r.reminderEnabled),
    reminderTime: r.reminderTime ?? undefined,
    scheduledDays: Array.isArray(r.scheduledDays) ? r.scheduledDays : [],
    paused: Boolean(r.paused),
    activities: Array.isArray(r.activities)
      ? [...r.activities].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : [],
    serverRevision: r.serverRevision ?? 0,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt ?? ''),
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt ?? ''),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeRoutineLog(l: Record<string, any>) {
  return {
    _id: l._id.toString(),
    userId: l.userId.toString(),
    routineId: l.routineId.toString(),
    date: l.date,
    entries: Array.isArray(l.entries) ? l.entries : [],
    serverRevision: l.serverRevision ?? 0,
    createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt ?? ''),
    updatedAt: l.updatedAt instanceof Date ? l.updatedAt.toISOString() : String(l.updatedAt ?? ''),
  }
}

export async function resolveUserTimezoneAndToday(userId: string, requestedTz?: string | null) {
  if (requestedTz && isValidIanaTimezone(requestedTz)) {
    return {
      timezone: requestedTz,
      todayYmd: formatYmdInTimezone(new Date(), requestedTz),
    }
  }
  const user = await User.findById(userId).select('timezone').lean()
  const rawTz = user?.timezone && isValidIanaTimezone(user.timezone)
    ? user.timezone
    : 'Asia/Kolkata'
  return {
    timezone: rawTz,
    todayYmd: formatYmdInTimezone(new Date(), rawTz),
  }
}
