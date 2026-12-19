import { NextRequest, NextResponse } from 'next/server'
// GET now accepts ?all=true (return everything), ?archived=true (archived only), or ?projectId=...
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { noteSchema } from '@/lib/validations'
import Note from '@/models/Note'
import Project from '@/models/Project'
import { trackSuccess, trackFailure } from '@/lib/moduleEvents'
import { enforceFeatureEnabled } from '@/lib/features/server'
import {
  deriveNoteTitle,
  isNoteAuthError,
  sanitizeNoteChecklist,
  sanitizeNoteTags,
  serializeNote,
} from '@/lib/notes/server'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const { userId } = auth
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId: auth.lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const { searchParams } = new URL(req.url)
    const all = searchParams.get('all') === 'true'
    const archivedOnly = searchParams.get('archived') === 'true'
    const deletedOnly = searchParams.get('deleted') === 'true'
    const includeDeleted = searchParams.get('includeDeleted') === 'true'
    const projectId = searchParams.get('projectId')

    const query: Record<string, unknown> = { userId }
    if (deletedOnly) {
      query.deleted = true
    } else if (!includeDeleted) {
      query.deleted = { $ne: true }
      if (!all) {
        query.archived = archivedOnly ? true : false
      }
    }
    if (projectId) {
      if (!mongoose.Types.ObjectId.isValid(projectId)) {
        return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 })
      }
      query.projectId = projectId
    }

    const notes = await Note.find(query)
      .sort({ pinned: -1, boardOrder: 1, updatedAt: -1 })
      .lean()

    return NextResponse.json({
      notes: notes.map((n) => serializeNote(n)),
    })
  } catch (error) {
    if (isNoteAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notes GET]', error)
    return NextResponse.json({ error: 'Failed to fetch notes' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const t0 = Date.now()
  let userId = '', lifeFlowId = ''
  try {
    ;({ userId, lifeFlowId } = await requireAuth())
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 })
    }

    const parsed = noteSchema.safeParse(body)
    if (!parsed.success) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'validation_failed', httpStatus: 400 },
        new Error(parsed.error.issues[0].message), 400)
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const cleanChecklist = sanitizeNoteChecklist(parsed.data.checklist)
    const cleanTags = sanitizeNoteTags(parsed.data.tags)
    const rawTitle = (parsed.data.title ?? '').trim()
    const rawContent = (parsed.data.content ?? '').trim()
    if (!rawTitle && !rawContent && cleanChecklist.length === 0) {
      return NextResponse.json({ error: 'Add note content, a title, or a checklist item.' }, { status: 400 })
    }

    const clientMutationId = parsed.data.clientMutationId?.trim() || undefined
    if (clientMutationId) {
      const existing = await Note.findOne({ userId, lastMutationId: clientMutationId }).lean()
      if (existing) {
        return NextResponse.json({ note: serializeNote(existing) }, { status: 200 })
      }
    }

    const derivedTitle = deriveNoteTitle(rawTitle, parsed.data.content, cleanChecklist)
    const { clientMutationId: _ignoredMutationId, ...restData } = parsed.data
    void _ignoredMutationId

    const resolvedLifeFlowId = lifeFlowId?.trim() || 'LEGACY'
    const noteData: Record<string, unknown> = {
      ...restData,
      title: derivedTitle,
      tags: cleanTags,
      checklist: cleanChecklist,
      folder: (parsed.data.folder ?? '').trim(),
      userId,
      lifeFlowId: resolvedLifeFlowId,
      serverRevision: 1,
      ...(clientMutationId ? { lastMutationId: clientMutationId } : {}),
    }
    if (parsed.data.projectId) {
      if (!mongoose.Types.ObjectId.isValid(parsed.data.projectId)) {
        return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 })
      }
      const ownedProject = await Project.findOne({ _id: parsed.data.projectId, userId }).select('_id').lean()
      if (!ownedProject) {
        return NextResponse.json({ error: 'Project not found' }, { status: 404 })
      }
    } else if (parsed.data.projectId === '' || parsed.data.projectId === null) {
      noteData.projectId = null
    }
    if (parsed.data.reminderAt) {
      noteData.reminderAt = new Date(parsed.data.reminderAt)
      noteData.reminderSent = false
    } else if (parsed.data.reminderAt === null) {
      noteData.reminderAt = null
      noteData.reminderSent = false
    }

    const note = await Note.create(noteData)

    trackSuccess({ userId, publicId: resolvedLifeFlowId, module: 'notes', operation: 'create', httpStatus: 201, durationMs: Date.now() - t0 })

    return NextResponse.json(
      { note: serializeNote(note) },
      { status: 201 }
    )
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
    console.error('[notes POST]', error)
    return NextResponse.json({ error: 'Failed to create note' }, { status: 500 })
  }
}
