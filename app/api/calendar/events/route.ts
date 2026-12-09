import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { calendarEventSchema } from '@/lib/validations'
import CalendarEvent from '@/models/CalendarEvent'
import User from '@/models/User'
import { buildValidatedEventFields, serializeCalendarEvent } from '@/lib/calendar/server'
import { expandCalendarEventOccurrences, isValidYmd } from '@/lib/calendar/engine'
import { enforceFeatureEnabled } from '@/lib/features/server'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const { userId } = auth
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId: auth.lifeFlowId, featureKey: 'calendar', headers: req.headers })
    if (blocked) return blocked

    const { searchParams } = req.nextUrl
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const category = searchParams.get('category')
    const q = (searchParams.get('q') ?? '').trim().toLowerCase()
    const expand = searchParams.get('expand') === 'true'

    const query: Record<string, unknown> = { userId }
    if (category && category !== 'all') {
      query.category = category
    }

    const docs = await CalendarEvent.find(query)
      .sort({ startDate: 1, startTime: 1, createdAt: -1 })
      .lean()

    const filteredDocs = q
      ? docs.filter((d) => {
          const hay = `${d.title} ${d.description ?? ''} ${d.location ?? ''}`.toLowerCase()
          return hay.includes(q)
        })
      : docs

    const serialized = filteredDocs.map(serializeCalendarEvent)

    if (expand && from && to && isValidYmd(from) && isValidYmd(to)) {
      const occurrences = filteredDocs.flatMap((d) =>
        expandCalendarEventOccurrences(
          {
            _id: d._id.toString(),
            userId: d.userId.toString(),
            title: d.title,
            description: d.description,
            category: d.category,
            color: d.color,
            location: d.location,
            startDate: d.startDate,
            endDate: d.endDate,
            startTime: d.startTime,
            endTime: d.endTime,
            allDay: d.allDay,
            timezone: d.timezone,
            attendees: d.attendees?.map((a) => ({
              name: a.name,
              email: a.email,
              personId: a.personId?.toString(),
              lifeFlowId: a.lifeFlowId,
            })),
            recurrence: d.recurrence,
            excludedDates: d.excludedDates,
            seriesMasterId: d.seriesMasterId?.toString() ?? null,
            occurrenceDate: d.occurrenceDate ?? null,
            reminderMinutesBefore: d.reminderMinutesBefore,
            remindersSent: d.remindersSent,
            lastReminderStatus: d.lastReminderStatus ?? null,
          },
          from,
          to,
        ),
      )
      return NextResponse.json({ events: serialized, occurrences })
    }

    return NextResponse.json({ events: serialized })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar/events GET]', error)
    return NextResponse.json({ error: 'Failed to load calendar events' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = calendarEventSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid event data' }, { status: 400 })
    }

    await connectDB()

    const idempotencyKey =
      typeof body?.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim().slice(0, 128)
        : undefined

    if (idempotencyKey) {
      const existing = await CalendarEvent.findOne({ userId, lastMutationId: idempotencyKey }).lean()
      if (existing) {
        return NextResponse.json({ event: serializeCalendarEvent(existing), deduplicated: true }, { status: 200 })
      }
    }

    const userDoc = await User.findById(userId).select('timezone').lean()
    const defaultTz = userDoc?.timezone || 'Asia/Kolkata'

    const validated = await buildValidatedEventFields(
      parsed.data,
      { timezone: parsed.data.timezone || defaultTz },
      userId,
    )
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: validated.status })
    }

    const created = await CalendarEvent.create({
      ...validated.fields,
      userId,
      lifeFlowId,
      serverRevision: 1,
      ...(idempotencyKey ? { lastMutationId: idempotencyKey } : {}),
    })

    return NextResponse.json({ event: serializeCalendarEvent(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar/events POST]', error)
    return NextResponse.json({ error: 'Failed to create calendar event' }, { status: 500 })
  }
}
