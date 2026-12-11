import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { academicAssignmentSchema } from '@/lib/academic/validations'
import {
  getTodayYmd,
  serializeDoc,
  syncAcademicCalendarEvent,
  syncAcademicTask,
  verifyOwnedVaultDocs,
} from '@/lib/academic/server'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicSemester from '@/models/AcademicSemester'
import CalendarEvent from '@/models/CalendarEvent'
import Task from '@/models/Task'
import User from '@/models/User'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const user = await User.findById(userId).select('timezone').lean()
    const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const query: Record<string, unknown> = { userId }
    if (semesterId && isValidObjectId(semesterId)) query.semesterId = semesterId

    const items = await AcademicAssignment.find(query).sort({ dueDate: 1, createdAt: -1 }).lean()
    const enriched = items.map((item) => {
      const s = serializeDoc(item)
      if (
        item.dueDate &&
        item.dueDate < todayYmd &&
        (item.status === 'pending' || item.status === 'in_progress')
      ) {
        s.effectiveStatus = 'overdue'
      } else {
        s.effectiveStatus = item.status
      }
      return s
    })

    return NextResponse.json({ items: enriched })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load assignments & projects' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = academicAssignmentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { syncToTasks, syncToCalendar, vaultDocumentIds, ...rest } = parsed.data
    if (!isValidObjectId(rest.semesterId)) {
      return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const sem = await AcademicSemester.findOne({ _id: rest.semesterId, userId })
    if (!sem) {
      return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
    }

    const verifiedVaultIds = await verifyOwnedVaultDocs(userId, vaultDocumentIds)
    const milestones = rest.milestones ?? []
    const progressPercent =
      milestones.length > 0
        ? Math.round((milestones.filter((m) => m.completed).length / milestones.length) * 100)
        : rest.progressPercent ?? 0

    let linkedTaskId: string | null = null
    if (syncToTasks) {
      linkedTaskId = await syncAcademicTask({
        userId,
        lifeFlowId,
        title: `[${rest.kind === 'project' ? 'Project' : 'Assignment'}] ${rest.title}`,
        description: rest.description,
        dueDate: rest.dueDate || undefined,
        priority: rest.priority,
        completed: rest.status === 'submitted' || rest.status === 'evaluated',
      })
    }

    let linkedCalendarEventId: string | null = null
    if (syncToCalendar && rest.dueDate) {
      linkedCalendarEventId = await syncAcademicCalendarEvent({
        userId,
        lifeFlowId,
        title: `${rest.kind === 'project' ? 'Project Due' : 'Assignment Due'}: ${rest.title}`,
        description: rest.description,
        category: 'deadline',
        date: rest.dueDate,
      })
    }

    const created = await AcademicAssignment.create({
      ...rest,
      subjectId: rest.subjectId && isValidObjectId(rest.subjectId) ? rest.subjectId : null,
      vaultDocumentIds: verifiedVaultIds,
      progressPercent,
      linkedTaskId,
      linkedCalendarEventId,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ item: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[academic assignments POST]', error)
    return NextResponse.json({ error: 'Failed to create assignment/project' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const parsed = academicAssignmentSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const existing = await AcademicAssignment.findOne({ _id: id, userId })
    if (!existing) {
      return NextResponse.json({ error: 'Record not found' }, { status: 404 })
    }

    const { syncToTasks: _st, syncToCalendar: _sc, vaultDocumentIds, ...rest } = parsed.data
    const updateSet: Record<string, unknown> = { ...rest }
    if (vaultDocumentIds) {
      updateSet.vaultDocumentIds = await verifyOwnedVaultDocs(userId, vaultDocumentIds)
    }
    if (Array.isArray(rest.milestones)) {
      updateSet.progressPercent =
        rest.milestones.length > 0
          ? Math.round((rest.milestones.filter((m) => m.completed).length / rest.milestones.length) * 100)
          : rest.progressPercent ?? existing.progressPercent
    }

    if (existing.linkedTaskId) {
      await syncAcademicTask({
        existingTaskId: existing.linkedTaskId,
        userId,
        lifeFlowId,
        title: `[${existing.kind === 'project' ? 'Project' : 'Assignment'}] ${rest.title ?? existing.title}`,
        description: rest.description ?? existing.description,
        dueDate: rest.dueDate ?? existing.dueDate,
        priority: rest.priority ?? existing.priority,
        completed:
          (rest.status ?? existing.status) === 'submitted' ||
          (rest.status ?? existing.status) === 'evaluated',
      })
    }

    if (existing.linkedCalendarEventId && (rest.dueDate || existing.dueDate)) {
      await syncAcademicCalendarEvent({
        existingEventId: existing.linkedCalendarEventId,
        userId,
        lifeFlowId,
        title: `${existing.kind === 'project' ? 'Project Due' : 'Assignment Due'}: ${rest.title ?? existing.title}`,
        description: rest.description ?? existing.description,
        category: 'deadline',
        date: rest.dueDate ?? existing.dueDate!,
      })
    }

    const updated = await AcademicAssignment.findOneAndUpdate(
      { _id: id, userId },
      { $set: updateSet, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )

    return NextResponse.json({ item: serializeDoc(updated!) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update assignment/project' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const removed = await AcademicAssignment.findOneAndDelete({ _id: id, userId })
    if (!removed) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'academicAssignment', entityId: id })
    if (removed.linkedTaskId && isValidObjectId(removed.linkedTaskId)) {
      await Task.findOneAndDelete({ _id: removed.linkedTaskId, userId }).catch(() => undefined)
      await recordTombstone({ userId, entityType: 'task', entityId: String(removed.linkedTaskId) }).catch(() => undefined)
    }
    if (removed.linkedCalendarEventId && isValidObjectId(removed.linkedCalendarEventId)) {
      await CalendarEvent.findOneAndDelete({ _id: removed.linkedCalendarEventId, userId }).catch(() => undefined)
      await recordTombstone({ userId, entityType: 'calendarEvent', entityId: String(removed.linkedCalendarEventId) }).catch(() => undefined)
    }
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete assignment/project' }, { status: 500 })
  }
}
