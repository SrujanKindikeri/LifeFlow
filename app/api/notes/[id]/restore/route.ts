import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Note from '@/models/Note'
import { enforceFeatureEnabled } from '@/lib/features/server'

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
      note: {
        _id: note._id.toString(),
        userId: note.userId.toString(),
        title: note.title,
        content: note.content,
        tags: note.tags,
        color: note.color ?? 'default',
        folder: note.folder ?? '',
        noteType: note.noteType ?? 'plain',
        checklist: Array.isArray(note.checklist) ? note.checklist : [],
        boardOrder: note.boardOrder ?? 0,
        pinned: note.pinned,
        archived: note.archived,
        deleted: false,
        deletedAt: null,
        reminderAt: note.reminderAt ? note.reminderAt.toISOString() : null,
        reminderSent: note.reminderSent ?? false,
        createdAt: note.createdAt.toISOString(),
        updatedAt: note.updatedAt.toISOString(),
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to restore note' }, { status: 500 })
  }
}
