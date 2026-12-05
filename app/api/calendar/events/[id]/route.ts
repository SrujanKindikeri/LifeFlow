import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { calendarEventPatchSchema } from '@/lib/validations'
import CalendarEvent from '@/models/CalendarEvent'
import {
  applyScopedEventDelete,
  applyScopedEventUpdate,
  serializeCalendarEvent,
} from '@/lib/calendar/server'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    await connectDB()
    const ev = await CalendarEvent.findOne({ _id: id, userId }).lean()
    if (!ev) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    return NextResponse.json({ event: serializeCalendarEvent(ev) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar/events/[id] GET]', error)
    return NextResponse.json({ error: 'Failed to load event' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const body = await req.json()
    const parsed = calendarEventPatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload' }, { status: 400 })
    }

    await connectDB()
    const result = await applyScopedEventUpdate({
      id,
      userId,
      lifeFlowId,
      data: parsed.data,
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json({
      event: serializeCalendarEvent(result.event),
      overrideCreated: Boolean(result.overrideCreated),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar/events/[id] PATCH]', error)
    return NextResponse.json({ error: 'Failed to update event' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    const scopeParam = req.nextUrl.searchParams.get('scope')
    const scope = scopeParam === 'occurrence' ? 'occurrence' : 'series'
    const occurrenceDate = req.nextUrl.searchParams.get('occurrenceDate')

    await connectDB()
    const result = await applyScopedEventDelete({
      id,
      userId,
      scope,
      occurrenceDate,
    })

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json({ message: 'Event deleted', deletedMode: result.deletedMode })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar/events/[id] DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete event' }, { status: 500 })
  }
}
