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
import {
  isNoteAuthError,
  sanitizeNoteChecklist,
  sanitizeNoteTags,
  serializeNote,
} from '@/lib/notes/server'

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
    if (isNoteAuthError(error)) {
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
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 })
    }

    const parsed = noteSchema.partial().safeParse(body)
    if (!parsed.success) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'validation_failed', httpStatus: 400 },
        new Error(parsed.error.issues[0].message), 400)
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const { clientMutationId, ...restPatch } = parsed.data
    const updateData: Record<string, unknown> = { ...restPatch }
    if (clientMutationId) {
      updateData.lastMutationId = clientMutationId
    }
    if (parsed.data.tags !== undefined) {
      updateData.tags = sanitizeNoteTags(parsed.data.tags)
    }
    if (parsed.data.checklist !== undefined) {
      updateData.checklist = sanitizeNoteChecklist(parsed.data.checklist)
    }
    if (parsed.data.folder !== undefined) {
      updateData.folder = parsed.data.folder.trim()
    }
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
    if (isNoteAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (error instanceof mongoose.Error.ValidationError) {
      const firstErr = Object.values(error.errors)[0]?.message ?? 'Invalid note data'
      if (userId) trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'validation_failed', httpStatus: 400 }, error, 400)
      return NextResponse.json({ error: firstErr }, { status: 400 })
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
    if (isNoteAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (userId) trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 500 }, error, 500)
    console.error('[note DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete note' }, { status: 500 })
  }
}
