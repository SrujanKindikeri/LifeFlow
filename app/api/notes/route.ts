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
      notes: notes.map((n) => ({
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
      })),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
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
    const body = await req.json()

    const parsed = noteSchema.safeParse(body)
    if (!parsed.success) {
      trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'validation_failed', httpStatus: 400 },
        new Error(parsed.error.issues[0].message), 400)
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId, featureKey: 'notes', headers: req.headers })
    if (blocked) return blocked

    const rawTitle = (parsed.data.title ?? '').trim()
    const rawContent = (parsed.data.content ?? '').trim()
    const rawChecklist = parsed.data.checklist ?? []
    if (!rawTitle && !rawContent && rawChecklist.length === 0) {
      return NextResponse.json({ error: 'Add note content, a title, or a checklist item.' }, { status: 400 })
    }
    const derivedTitle =
      rawTitle ||
      rawContent.split(/\r?\n/)[0]?.trim().slice(0, 80) ||
      rawChecklist[0]?.text?.trim().slice(0, 80) ||
      'Untitled Note'

    const noteData: Record<string, unknown> = {
      ...parsed.data,
      title: derivedTitle,
      userId,
      lifeFlowId,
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

    trackSuccess({ userId, publicId: lifeFlowId, module: 'notes', operation: 'create', httpStatus: 201, durationMs: Date.now() - t0 })

    return NextResponse.json(
      {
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
          deleted: Boolean(note.deleted),
          deletedAt: note.deletedAt ? note.deletedAt.toISOString() : null,
          projectId: note.projectId ? note.projectId.toString() : null,
          reminderAt: note.reminderAt ? (note.reminderAt instanceof Date ? note.reminderAt.toISOString() : new Date(String(note.reminderAt)).toISOString()) : null,
          reminderSent: note.reminderSent ?? false,
          createdAt: note.createdAt.toISOString(),
          updatedAt: note.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    )
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (userId) trackFailure({ userId, publicId: lifeFlowId, module: 'notes', operation: 'save_failed', httpStatus: 500 }, error, 500)
    console.error('[notes POST]', error)
    return NextResponse.json({ error: 'Failed to create note' }, { status: 500 })
  }
}
