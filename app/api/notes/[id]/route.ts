import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { noteSchema } from '@/lib/validations'
import Note from '@/models/Note'
import Project from '@/models/Project'
import { trackSuccess, trackFailure } from '@/lib/moduleEvents'
import { recordTombstone } from '@/lib/sync/tombstones'
import { enforceFeatureEnabled } from '@/lib/features/server'

function serializeNote(n: {
  _id: { toString(): string }
  userId: { toString(): string }
  title: string
  content: string
  tags: string[]
  color?: string
  folder?: string
  noteType?: string
  checklist?: Array<{ id: string; text: string; checked: boolean }>
  boardOrder?: number
  pinned: boolean
  archived: boolean
  deleted?: boolean
  deletedAt?: Date | string | null
  projectId?: { toString(): string } | null
  reminderAt?: Date | string | null
  reminderSent?: boolean
  createdAt: Date
  updatedAt: Date
}) {
  return {
    _id: n._id.toString(),
    userId: n.userId.toString(),
    title: n.title,
    content: n.content,
    tags: n.tags,
    color: n.color ?? 'default',
    folder: n.folder ?? '',
    noteType: n.noteType ?? 'plain',
    checklist: Array.isArray(n.checklist) ? n.checklist : [],
    boardOrder: n.boardOrder ?? 0,
    pinned: n.pinned,
    archived: n.archived,
    deleted: Boolean(n.deleted),
    deletedAt: n.deletedAt ? (n.deletedAt instanceof Date ? n.deletedAt.toISOString() : new Date(String(n.deletedAt)).toISOString()) : null,
    projectId: n.projectId ? n.projectId.toString() : null,
    reminderAt: n.reminderAt ? (n.reminderAt instanceof Date ? n.reminderAt.toISOString() : new Date(String(n.reminderAt)).toISOString()) : null,
    reminderSent: n.reminderSent ?? false,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuth()
    const { userId } = auth
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId: auth.lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const note = await Note.findOne({ _id: id, userId }).lean()
    if (!note) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }

    return NextResponse.json({ note: serializeNote(note) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[note GET]', error)
    return NextResponse.json({ error: 'Failed to fetch note' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const t0 = Date.now()
  let userId = '', lifeFlowId = ''
  try {
    ;({ userId, lifeFlowId } = await requireAuth())
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }
    const body = await req.json()

    const parsed = noteSchema.partial().safeParse(body)
    if (!parsed.success) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'validation_failed', httpStatus: 400 },
        new Error(parsed.error.issues[0].message), 400)
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const updateData: Record<string, unknown> = { ...parsed.data }
    if (typeof parsed.data.title === 'string' && !parsed.data.title.trim()) {
      const contentFallback = typeof parsed.data.content === 'string' ? parsed.data.content.split(/\r?\n/)[0]?.trim().slice(0, 80) : ''
      if (contentFallback) {
        updateData.title = contentFallback
      } else {
        delete updateData.title
      }
    }
    if (parsed.data.projectId !== undefined) {
      if (parsed.data.projectId) {
        if (!mongoose.Types.ObjectId.isValid(parsed.data.projectId)) {
          return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 })
        }
        const ownedProject = await Project.findOne({ _id: parsed.data.projectId, userId }).select('_id').lean()
        if (!ownedProject) {
          return NextResponse.json({ error: 'Project not found' }, { status: 404 })
        }
      } else {
        updateData.projectId = null
      }
    }
    if (parsed.data.reminderAt !== undefined) {
      if (parsed.data.reminderAt) {
        updateData.reminderAt = new Date(parsed.data.reminderAt)
        updateData.reminderSent = false
      } else {
        updateData.reminderAt = null
        updateData.reminderSent = false
      }
    }

    const note = await Note.findOneAndUpdate(
      { _id: id, userId },
      { $set: updateData, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' }
    )

    if (!note) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 404 },
        new Error('Note not found'), 404)
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }

    // Detect archive toggle vs regular update
    const operation = parsed.data.archived !== undefined ? 'archive' : 'update'
    trackSuccess({ userId, publicId: lifeFlowId, module: 'notes', operation, httpStatus: 200, durationMs: Date.now() - t0 })

    return NextResponse.json({ note: serializeNote(note) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (userId) trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 500 }, error, 500)
    console.error('[note PATCH]', error)
    return NextResponse.json({ error: 'Failed to update note' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const t0 = Date.now()
  let userId = '', lifeFlowId = ''
  try {
    ;({ userId, lifeFlowId } = await requireAuth())
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }
    const permanent = req.nextUrl.searchParams.get('permanent') === 'true'
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    if (permanent) {
      const note = await Note.findOneAndDelete({ _id: id, userId })
      if (!note) {
        trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 404 },
          new Error('Note not found'), 404)
        return NextResponse.json({ error: 'Note not found' }, { status: 404 })
      }
      await recordTombstone({ userId, entityType: 'note', entityId: id })
      trackSuccess({ userId, publicId: lifeFlowId, module: 'notes', operation: 'delete', httpStatus: 200, durationMs: Date.now() - t0 })
      return NextResponse.json({ message: 'Note permanently deleted' })
    }

    const note = await Note.findOneAndUpdate(
      { _id: id, userId, deleted: { $ne: true } },
      { $set: { deleted: true, deletedAt: new Date(), pinned: false }, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    if (!note) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 404 },
        new Error('Note not found'), 404)
      return NextResponse.json({ error: 'Note not found' }, { status: 404 })
    }

    trackSuccess({ userId, publicId: lifeFlowId, module: 'notes', operation: 'delete', httpStatus: 200, durationMs: Date.now() - t0 })
    return NextResponse.json({ message: 'Note moved to Recently Deleted', note: serializeNote(note) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (userId) trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 500 }, error, 500)
    console.error('[note DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete note' }, { status: 500 })
  }
}
