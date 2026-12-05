import mongoose from 'mongoose'
import CalendarEvent, { type ICalendarEvent } from '@/models/CalendarEvent'
import Person from '@/models/Person'
import { recordTombstone } from '@/lib/sync/tombstones'
import {
  addDaysYmd,
  diffDaysYmd,
  isValidHm,
  isValidIanaTimezone,
  isValidYmd,
  localDateTimeToUtc,
  resolveEventColor,
} from '@/lib/calendar/engine'
import type { CalendarEventInput, CalendarEventPatchInput } from '@/lib/validations'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeCalendarEvent(e: any) {
  return {
    _id: e._id.toString(),
    userId: e.userId.toString(),
    title: e.title,
    description: e.description ?? '',
    category: e.category ?? 'personal',
    color: resolveEventColor(e.category ?? 'personal', e.color),
    location: e.location ?? '',
    startAt: e.startAt instanceof Date ? e.startAt.toISOString() : String(e.startAt),
    endAt: e.endAt instanceof Date ? e.endAt.toISOString() : String(e.endAt),
    startDate: e.startDate,
    endDate: e.endDate,
    startTime: e.allDay ? undefined : e.startTime,
    endTime: e.allDay ? undefined : e.endTime,
    allDay: Boolean(e.allDay),
    timezone: e.timezone ?? 'Asia/Kolkata',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    attendees: (e.attendees ?? []).map((a: any) => ({
      name: a.name,
      ...(a.email ? { email: a.email } : {}),
      ...(a.personId ? { personId: a.personId.toString() } : {}),
      ...(a.lifeFlowId ? { lifeFlowId: a.lifeFlowId } : {}),
    })),
    recurrence: {
      frequency: e.recurrence?.frequency ?? 'none',
      interval: e.recurrence?.interval ?? 1,
      daysOfWeek: Array.isArray(e.recurrence?.daysOfWeek) ? e.recurrence.daysOfWeek : [],
      endDate: e.recurrence?.endDate ?? null,
      count: e.recurrence?.count ?? null,
    },
    excludedDates: Array.isArray(e.excludedDates) ? e.excludedDates : [],
    seriesMasterId: e.seriesMasterId ? e.seriesMasterId.toString() : null,
    occurrenceDate: e.occurrenceDate ?? null,
    reminderMinutesBefore: Array.isArray(e.reminderMinutesBefore) ? e.reminderMinutesBefore : [],
    remindersSent: Array.isArray(e.remindersSent) ? e.remindersSent : [],
    lastReminderStatus: e.lastReminderStatus ?? null,
    lastReminderAt: e.lastReminderAt
      ? e.lastReminderAt instanceof Date
        ? e.lastReminderAt.toISOString()
        : String(e.lastReminderAt)
      : null,
    serverRevision: e.serverRevision ?? 0,
    createdAt: e.createdAt instanceof Date ? e.createdAt.toISOString() : String(e.createdAt),
    updatedAt: e.updatedAt instanceof Date ? e.updatedAt.toISOString() : String(e.updatedAt),
  }
}

export async function normalizeAttendeesForUser(
  attendees: Array<{ name: string; email?: string; personId?: string; lifeFlowId?: string }> | undefined,
  userId: string,
): Promise<{
  ok: true
  attendees: Array<{ name: string; email?: string; personId?: mongoose.Types.ObjectId; lifeFlowId?: string }>
} | { ok: false; error: string }> {
  if (!attendees || attendees.length === 0) {
    return { ok: true, attendees: [] }
  }
  const normalized: Array<{
    name: string
    email?: string
    personId?: mongoose.Types.ObjectId
    lifeFlowId?: string
  }> = []

  for (const item of attendees) {
    if (item.personId) {
      if (!mongoose.Types.ObjectId.isValid(item.personId)) {
        return { ok: false, error: 'Invalid attendee personId' }
      }
      const ownedPerson = await Person.findOne({ _id: item.personId, userId })
        .select('_id name email linkedLifeFlowId')
        .lean()
      if (!ownedPerson) {
        return { ok: false, error: 'Attendee contact not found' }
      }
      normalized.push({
        name: ownedPerson.name || item.name.trim(),
        ...(ownedPerson.email || item.email ? { email: ownedPerson.email || item.email } : {}),
        personId: ownedPerson._id,
        ...(ownedPerson.linkedLifeFlowId ? { lifeFlowId: ownedPerson.linkedLifeFlowId } : {}),
      })
    } else {
      normalized.push({
        name: item.name.trim(),
        ...(item.email ? { email: item.email.trim() } : {}),
        ...(item.lifeFlowId ? { lifeFlowId: item.lifeFlowId.trim() } : {}),
      })
    }
  }
  return { ok: true, attendees: normalized }
}

export async function buildValidatedEventFields(
  input: Partial<CalendarEventInput>,
  base: {
    startDate?: string
    endDate?: string
    startTime?: string
    endTime?: string
    allDay?: boolean
    timezone?: string
    category?: CalendarEventInput['category']
  },
  userId: string,
): Promise<
  | {
      ok: true
      fields: Record<string, unknown>
    }
  | { ok: false; error: string; status: number }
> {
  const startDate = input.startDate ?? base.startDate ?? ''
  const endDate = input.endDate ?? input.startDate ?? base.endDate ?? startDate
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) {
    return { ok: false, error: 'Invalid calendar date format or value', status: 400 }
  }
  if (endDate < startDate) {
    return { ok: false, error: 'End date cannot be earlier than start date', status: 400 }
  }

  const timezone = input.timezone ?? base.timezone ?? 'Asia/Kolkata'
  if (!isValidIanaTimezone(timezone)) {
    return { ok: false, error: 'Invalid IANA timezone', status: 400 }
  }

  const allDay = input.allDay ?? base.allDay ?? false
  const rawStartTime = input.startTime !== undefined ? input.startTime : base.startTime
  const rawEndTime = input.endTime !== undefined ? input.endTime : base.endTime

  let startTime: string | undefined
  let endTime: string | undefined
  let startAt: Date
  let endAt: Date

  if (allDay) {
    startTime = undefined
    endTime = undefined
    startAt = localDateTimeToUtc(startDate, '00:00', timezone)
    endAt = localDateTimeToUtc(endDate, '23:59', timezone)
  } else {
    startTime = rawStartTime && rawStartTime.trim() ? rawStartTime.trim() : '09:00'
    endTime = rawEndTime && rawEndTime.trim() ? rawEndTime.trim() : startTime
    if (!isValidHm(startTime) || !isValidHm(endTime)) {
      return { ok: false, error: 'Invalid time format; expected HH:MM', status: 400 }
    }
    startAt = localDateTimeToUtc(startDate, startTime, timezone)
    endAt = localDateTimeToUtc(endDate, endTime, timezone)
    if (endAt.getTime() < startAt.getTime()) {
      return { ok: false, error: 'End time cannot be earlier than start time', status: 400 }
    }
  }

  const fields: Record<string, unknown> = {
    startDate,
    endDate,
    startTime,
    endTime,
    allDay,
    timezone,
    startAt,
    endAt,
  }

  if (input.title !== undefined) fields.title = input.title.trim()
  if (input.description !== undefined) fields.description = input.description.trim()
  if (input.category !== undefined) {
    fields.category = input.category
    fields.color = resolveEventColor(input.category, input.color)
  } else if (input.color !== undefined) {
    fields.color = resolveEventColor(base.category ?? 'personal', input.color)
  }
  if (input.location !== undefined) fields.location = input.location.trim()

  if (input.attendees !== undefined) {
    const norm = await normalizeAttendeesForUser(input.attendees, userId)
    if (!norm.ok) return { ok: false, error: norm.error, status: 400 }
    fields.attendees = norm.attendees
  }

  if (input.recurrence !== undefined) {
    if (input.recurrence.endDate && !isValidYmd(input.recurrence.endDate)) {
      return { ok: false, error: 'Invalid recurrence end date', status: 400 }
    }
    if (input.recurrence.endDate && input.recurrence.endDate < startDate) {
      return { ok: false, error: 'Recurrence end date cannot precede start date', status: 400 }
    }
    fields.recurrence = {
      frequency: input.recurrence.frequency ?? 'none',
      interval: Math.max(1, Math.min(365, input.recurrence.interval ?? 1)),
      daysOfWeek: Array.from(new Set(input.recurrence.daysOfWeek ?? [])).sort((a, b) => a - b),
      endDate: input.recurrence.endDate ?? null,
      count: input.recurrence.count ?? null,
    }
  }

  if (input.excludedDates !== undefined) {
    fields.excludedDates = Array.from(new Set(input.excludedDates.filter(isValidYmd)))
  }

  if (input.reminderMinutesBefore !== undefined) {
    fields.reminderMinutesBefore = Array.from(
      new Set(input.reminderMinutesBefore.map((m) => Math.max(0, Math.min(10080, Math.round(m))))),
    ).sort((a, b) => a - b)
  }

  return { ok: true, fields }
}

export async function applyScopedEventUpdate(params: {
  id: string
  userId: string
  lifeFlowId: string
  data: CalendarEventPatchInput
}): Promise<
  | { ok: true; event: ICalendarEvent; overrideCreated?: boolean }
  | { ok: false; error: string; status: number }
> {
  const existing = await CalendarEvent.findOne({ _id: params.id, userId: params.userId })
  if (!existing) {
    return { ok: false, error: 'Event not found', status: 404 }
  }

  const scope = params.data.scope ?? 'series'
  const occDate = params.data.occurrenceDate

  if (scope === 'occurrence' && existing.recurrence?.frequency && existing.recurrence.frequency !== 'none') {
    if (!occDate || !isValidYmd(occDate)) {
      return { ok: false, error: 'Valid occurrenceDate is required to edit a single occurrence', status: 400 }
    }

    const durationDays = Math.max(0, diffDaysYmd(existing.startDate, existing.endDate))
    const newStartDate = params.data.startDate ?? occDate
    const newEndDate =
      params.data.endDate ?? (durationDays > 0 ? addDaysYmd(newStartDate, durationDays) : newStartDate)

    const validated = await buildValidatedEventFields(
      {
        title: params.data.title ?? existing.title,
        description: params.data.description ?? existing.description,
        category: (params.data.category ?? existing.category) as CalendarEventInput['category'],
        color: params.data.color ?? existing.color,
        location: params.data.location ?? existing.location,
        startDate: newStartDate,
        endDate: newEndDate,
        startTime: params.data.startTime !== undefined ? params.data.startTime : existing.startTime,
        endTime: params.data.endTime !== undefined ? params.data.endTime : existing.endTime,
        allDay: params.data.allDay ?? existing.allDay,
        timezone: params.data.timezone ?? existing.timezone,
        attendees:
          params.data.attendees ??
          (existing.attendees ?? []).map((a) => ({
            name: a.name,
            ...(a.email ? { email: a.email } : {}),
            ...(a.personId ? { personId: a.personId.toString() } : {}),
            ...(a.lifeFlowId ? { lifeFlowId: a.lifeFlowId } : {}),
          })),
        recurrence: { frequency: 'none', interval: 1, daysOfWeek: [], endDate: null, count: null },
        reminderMinutesBefore: params.data.reminderMinutesBefore ?? existing.reminderMinutesBefore ?? [15],
      },
      existing,
      params.userId,
    )
    if (!validated.ok) return validated

    // Exclude occurrenceDate from recurring master safely
    await CalendarEvent.updateOne(
      { _id: existing._id, userId: params.userId },
      { $addToSet: { excludedDates: occDate }, $inc: { serverRevision: 1 } },
    )

    // Upsert detached occurrence override (unique index on userId + seriesMasterId + occurrenceDate guarantees no duplicate)
    const override = await CalendarEvent.findOneAndUpdate(
      {
        userId: params.userId,
        seriesMasterId: existing._id,
        occurrenceDate: occDate,
      },
      {
        $set: {
          ...validated.fields,
          userId: params.userId,
          lifeFlowId: params.lifeFlowId,
          seriesMasterId: existing._id,
          occurrenceDate: occDate,
          remindersSent: [],
          lastReminderStatus: null,
          lastReminderAt: null,
        },
        $inc: { serverRevision: 1 },
      },
      { upsert: true, returnDocument: 'after' },
    )

    return { ok: true, event: override, overrideCreated: true }
  }

  // Series update (or standalone event)
  const validated = await buildValidatedEventFields(
    params.data,
    {
      startDate: existing.startDate,
      endDate: existing.endDate,
      startTime: existing.startTime,
      endTime: existing.endTime,
      allDay: existing.allDay,
      timezone: existing.timezone,
      category: existing.category,
    },
    params.userId,
  )
  if (!validated.ok) return validated

  const resetReminderHistory =
    params.data.startDate !== undefined ||
    params.data.startTime !== undefined ||
    params.data.allDay !== undefined ||
    params.data.reminderMinutesBefore !== undefined

  const updated = await CalendarEvent.findOneAndUpdate(
    { _id: params.id, userId: params.userId },
    {
      $set: {
        ...validated.fields,
        ...(resetReminderHistory ? { remindersSent: [], lastReminderStatus: null, lastReminderAt: null } : {}),
      },
      $inc: { serverRevision: 1 },
    },
    { returnDocument: 'after' },
  )
  if (!updated) {
    return { ok: false, error: 'Event not found', status: 404 }
  }
  return { ok: true, event: updated }
}

export async function applyScopedEventDelete(params: {
  id: string
  userId: string
  scope?: 'series' | 'occurrence'
  occurrenceDate?: string | null
}): Promise<
  | { ok: true; deletedMode: 'occurrence' | 'series' }
  | { ok: false; error: string; status: number }
> {
  const existing = await CalendarEvent.findOne({ _id: params.id, userId: params.userId })
  if (!existing) {
    return { ok: false, error: 'Event not found', status: 404 }
  }

  if (
    params.scope === 'occurrence' &&
    existing.recurrence?.frequency &&
    existing.recurrence.frequency !== 'none'
  ) {
    if (!params.occurrenceDate || !isValidYmd(params.occurrenceDate)) {
      return { ok: false, error: 'Valid occurrenceDate is required to delete a single occurrence', status: 400 }
    }
    await CalendarEvent.updateOne(
      { _id: existing._id, userId: params.userId },
      { $addToSet: { excludedDates: params.occurrenceDate }, $inc: { serverRevision: 1 } },
    )
    return { ok: true, deletedMode: 'occurrence' }
  }

  // Delete master and any detached occurrence overrides linked to it, recording tombstones for sync
  const overrides = await CalendarEvent.find({
    userId: params.userId,
    seriesMasterId: existing._id,
  })
    .select('_id')
    .lean()

  await CalendarEvent.deleteMany({
    userId: params.userId,
    $or: [{ _id: existing._id }, { seriesMasterId: existing._id }],
  })

  await recordTombstone({ userId: params.userId, entityType: 'calendarEvent', entityId: existing._id.toString() })
  for (const ov of overrides) {
    await recordTombstone({ userId: params.userId, entityType: 'calendarEvent', entityId: ov._id.toString() })
  }

  return { ok: true, deletedMode: 'series' }
}
