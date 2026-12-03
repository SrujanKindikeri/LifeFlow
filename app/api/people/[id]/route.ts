import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Person from '@/models/Person'
import { propagatePersonRename } from '@/lib/peopleResolver'
import { maskEmail } from '@/lib/auth/email-templates'
import { z } from 'zod'

const updateSchema = z.object({
  name:             z.string().trim().min(1, 'Name is required').max(100).optional(),
  phone:            z.string().trim().max(20).optional().or(z.literal('')),
  email:            z.string().trim().email('Invalid email address').max(200).optional().or(z.literal('')),
  /** Contact's LifeFlow ID — blocked from unauthorized reassignment. */
  linkedLifeFlowId: z.string().trim().max(20).optional(),
  notes:            z.string().trim().max(500).optional().or(z.literal('')),
  // NOTE: `lifeFlowId` (the document owner field), `userId`, `linkedUserId`,
  // and `source` are strictly omitted & rejected by .strict().
}).strict()

function serializePerson(person: {
  _id: mongoose.Types.ObjectId | string
  name: string
  phone?: string
  email?: string
  linkedLifeFlowId?: string
  source?: 'manual' | 'lifeflow'
  notes?: string
  createdAt?: Date
  updatedAt?: Date
}) {
  const src = person.source ?? 'manual'
  return {
    _id:              person._id.toString(),
    name:             person.name,
    phone:            person.phone ?? undefined,
    email:            src === 'lifeflow' && person.email ? maskEmail(person.email) : (person.email ?? undefined),
    linkedLifeFlowId: person.linkedLifeFlowId ?? undefined,
    source:           src,
    notes:            person.notes ?? undefined,
    ...(person.createdAt ? { createdAt: person.createdAt.toISOString() } : {}),
    ...(person.updatedAt ? { updatedAt: person.updatedAt.toISOString() } : {}),
  }
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid person ID' }, { status: 400 })
    }

    await connectDB()
    const person = await Person.findOne({ _id: id, userId })
      .select('_id name phone email linkedLifeFlowId source notes createdAt updatedAt')
      .lean()

    if (!person) {
      return NextResponse.json({ error: 'Person not found' }, { status: 404 })
    }

    return NextResponse.json({ person: serializePerson(person) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[person GET]', error)
    return NextResponse.json({ error: 'Failed to load person' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid person ID' }, { status: 400 })
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    if (Object.keys(parsed.data).length === 0) {
      return NextResponse.json({ error: 'No updatable fields provided' }, { status: 400 })
    }

    await connectDB()

    const existing = await Person.findOne({ _id: id, userId }).lean()
    if (!existing) {
      return NextResponse.json({ error: 'Person not found' }, { status: 404 })
    }

    const isLifeFlow = existing.source === 'lifeflow'

    // Prevent unauthorized email or linkedLifeFlowId changes on verified LifeFlow contacts
    if (isLifeFlow) {
      if (parsed.data.email !== undefined) {
        return NextResponse.json(
          { error: 'Email cannot be modified for verified LifeFlow contacts.' },
          { status: 403 }
        )
      }
      if (
        parsed.data.linkedLifeFlowId !== undefined &&
        parsed.data.linkedLifeFlowId.toUpperCase() !== (existing.linkedLifeFlowId ?? '').toUpperCase()
      ) {
        return NextResponse.json(
          { error: 'LifeFlow ID cannot be changed on an existing linked contact.' },
          { status: 403 }
        )
      }
    }

    const updateSet: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) updateSet.name = parsed.data.name
    if (parsed.data.phone !== undefined) updateSet.phone = parsed.data.phone
    if (parsed.data.notes !== undefined) updateSet.notes = parsed.data.notes
    if (!isLifeFlow && parsed.data.email !== undefined) {
      updateSet.email = parsed.data.email.toLowerCase()
    }
    if (!isLifeFlow && parsed.data.linkedLifeFlowId !== undefined) {
      if (parsed.data.linkedLifeFlowId === '') {
        updateSet.linkedLifeFlowId = ''
      } else if (!/^LF-[A-Z2-9]{8}$/.test(parsed.data.linkedLifeFlowId.toUpperCase())) {
        return NextResponse.json({ error: 'Invalid LifeFlow ID format' }, { status: 400 })
      } else {
        updateSet.linkedLifeFlowId = parsed.data.linkedLifeFlowId.toUpperCase()
      }
    }

    const person = await Person.findOneAndUpdate(
      { _id: id, userId },
      { $set: updateSet, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' }
    )

    if (!person) {
      return NextResponse.json({ error: 'Person not found' }, { status: 404 })
    }

    let propagation: { moneyRecordsUpdated: number; groupBillsUpdated: number; notificationsUpdated: number } | undefined
    if (parsed.data.name !== undefined && parsed.data.name !== existing.name) {
      propagation = await propagatePersonRename({
        userId,
        personId: id,
        oldName: existing.name,
        newName: person.name,
      })
    }

    return NextResponse.json({
      person: serializePerson(person),
      ...(propagation ? { propagation } : {}),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[person PATCH]', error)
    return NextResponse.json({ error: 'Failed to update person' }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid person ID' }, { status: 400 })
    }

    await connectDB()

    const person = await Person.findOneAndDelete({ _id: id, userId })
    if (!person) {
      return NextResponse.json({ error: 'Person not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'person', entityId: id })

    return NextResponse.json({ message: 'Person deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[person DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete person' }, { status: 500 })
  }
}
