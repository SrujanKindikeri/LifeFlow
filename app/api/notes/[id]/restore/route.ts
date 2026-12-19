import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Note from '@/models/Note'
import { enforceFeatureEnabled } from '@/lib/features/server'
import { isNoteAuthError, serializeNote } from '@/lib/notes/server'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }

    await connectDB()
    const blocked = await enforceFeatureEnabled({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      featureKey: 'notes',
      headers: req.headers,
    })
    if (blocked) return blocked

    const note = await Note.findOneAndUpdate(
      { _id: id, userId: auth.userId, deleted: true },
      { $set: { deleted: false, deletedAt: null }, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    if (!note) {
      return NextResponse.json({ error: 'Deleted note not found' }, { status: 404 })
    }

    return NextResponse.json({
      note: serializeNote(note),
    })
  } catch (error) {
    if (isNoteAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to restore note' }, { status: 500 })
  }
}
