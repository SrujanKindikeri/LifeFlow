import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { taskSchema } from '@/lib/validations'
import Task from '@/models/Task'
import Project from '@/models/Project'

const taskPatchSchema = taskSchema.partial().extend({
  completed: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }
    const body = await req.json()

    const parsed = taskPatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    const update: Record<string, unknown> = { ...parsed.data }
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
        update.projectId = null
      }
    }

    // Always filter by userId to prevent unauthorized access
    const task = await Task.findOneAndUpdate(
      { _id: id, userId },
      { $set: update, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' }
    )

    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }

    return NextResponse.json({
      task: {
        _id: task._id.toString(),
        userId: task.userId.toString(),
        title: task.title,
        description: task.description,
        completed: task.completed,
        priority: task.priority,
        dueDate: task.dueDate,
        dueTime: task.dueTime,
        recurring: task.recurring,
        projectId: task.projectId?.toString() ?? null,
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[task PATCH]', error)
    return NextResponse.json({ error: 'Failed to update task' }, { status: 500 })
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
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }

    await connectDB()

    const task = await Task.findOneAndDelete({ _id: id, userId })
    if (!task) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'task', entityId: id })

    return NextResponse.json({ message: 'Task deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[task DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete task' }, { status: 500 })
  }
}
