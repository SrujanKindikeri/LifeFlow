import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { careerItemSchema } from '@/lib/academic/validations'
import { serializeDoc, syncAcademicCalendarEvent, verifyOwnedVaultDocs } from '@/lib/academic/server'
import CareerItem from '@/models/CareerItem'
import CalendarEvent from '@/models/CalendarEvent'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const kind = req.nextUrl.searchParams.get('kind')
    const query: Record<string, unknown> = { userId }
    if (kind && ['skill', 'certification', 'resume', 'application'].includes(kind)) {
      query.kind = kind
    }

    const items = await CareerItem.find(query).sort({ updatedAt: -1 }).lean()
    const apps = items.filter((i) => i.kind === 'application')
    const stats = {
      totalApplications: apps.length,
      interviewing: apps.filter((a) => a.status === 'interviewing').length,
      offers: apps.filter((a) => a.status === 'offer').length,
      rejected: apps.filter((a) => a.status === 'rejected').length,
      skillsCount: items.filter((i) => i.kind === 'skill').length,
      certificationsCount: items.filter((i) => i.kind === 'certification').length,
      resumesCount: items.filter((i) => i.kind === 'resume').length,
    }

    return NextResponse.json({ items: items.map(serializeDoc), stats })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load career data' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = careerItemSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { syncInterviewToCalendar, vaultDocumentId, ...rest } = parsed.data
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    let verifiedVaultId: string | null = null
    if (vaultDocumentId) {
      const owned = await verifyOwnedVaultDocs(userId, [vaultDocumentId])
      if (owned.length === 0) {
        return NextResponse.json({ error: 'Vault document not found' }, { status: 404 })
      }
      verifiedVaultId = owned[0]
    }

    let linkedCalendarEventId: string | null = null
    if (syncInterviewToCalendar && rest.kind === 'application' && rest.dateSecondary) {
      linkedCalendarEventId = await syncAcademicCalendarEvent({
        userId,
        lifeFlowId,
        title: `Interview: ${rest.title}${rest.issuerOrCompany ? ` @ ${rest.issuerOrCompany}` : ''}`,
        description: rest.description,
        category: 'appointment',
        date: rest.dateSecondary,
        startTime: '10:00',
      })
    }

    const created = await CareerItem.create({
      ...rest,
      vaultDocumentId: verifiedVaultId,
      linkedCalendarEventId,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ item: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to save career item' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    const parsed = careerItemSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const existing = await CareerItem.findOne({ _id: id, userId })
    if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const { syncInterviewToCalendar: _si, vaultDocumentId, ...rest } = parsed.data
    const updateSet: Record<string, unknown> = { ...rest }
    if (vaultDocumentId !== undefined) {
      if (vaultDocumentId) {
        const owned = await verifyOwnedVaultDocs(userId, [vaultDocumentId])
        if (owned.length === 0) return NextResponse.json({ error: 'Vault document not found' }, { status: 404 })
        updateSet.vaultDocumentId = owned[0]
      } else {
        updateSet.vaultDocumentId = null
      }
    }

    if (existing.linkedCalendarEventId && (rest.dateSecondary || rest.title)) {
      await syncAcademicCalendarEvent({
        existingEventId: existing.linkedCalendarEventId,
        userId,
        lifeFlowId,
        title: `Interview: ${rest.title ?? existing.title}`,
        category: 'appointment',
        date: rest.dateSecondary ?? existing.dateSecondary ?? '',
      })
    }

    const updated = await CareerItem.findOneAndUpdate(
      { _id: id, userId },
      { $set: updateSet, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    return NextResponse.json({ item: serializeDoc(updated!) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update career item' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const removed = await CareerItem.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (removed.linkedCalendarEventId && isValidObjectId(removed.linkedCalendarEventId)) {
      await CalendarEvent.findOneAndDelete({ _id: removed.linkedCalendarEventId, userId }).catch(() => undefined)
    }
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete career item' }, { status: 500 })
  }
}
