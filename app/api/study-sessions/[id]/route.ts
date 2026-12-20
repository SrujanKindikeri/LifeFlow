/**
 * app/api/study-sessions/[id]/route.ts — Single study session operations.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { studySessionSchema } from '@/lib/academic/validations'
import { serializeDoc } from '@/lib/academic/server'
import StudySession from '@/models/StudySession'

export const dynamic = 'force-dynamic'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const body = await req.json()
    const parsed = studySessionSchema.partial().safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const updated = await StudySession.findOneAndUpdate(
      { _id: id, userId },
      { $set: parsed.data, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    if (!updated) return NextResponse.json({ error: 'Session not found' }, { status: 404 })
    return NextResponse.json({ session: serializeDoc(updated) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update study session' }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    const removed = await StudySession.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'studySession', entityId: id })
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete study session' }, { status: 500 })
  }
}
