import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import Note from '@/models/Note'
import Task from '@/models/Task'
import Habit from '@/models/Habit'
import StudySession from '@/models/StudySession'
import Notification from '@/models/Notification'
import { sendPushToUser } from '@/lib/pushSender'

export const dynamic = 'force-dynamic'

type IntegrationAction =
  | 'save_note'
  | 'create_task'
  | 'create_habit'
  | 'schedule_revision'
  | 'create_reminder'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => ({}))) as {
      action?: IntegrationAction
      confirmed?: boolean
      title?: string
      content?: string
      topic?: string
      subject?: string
      dueDate?: string
      dueTime?: string
      durationMinutes?: number
      frequency?: 'daily' | 'weekly'
    }

    if (body.confirmed !== true) {
      return NextResponse.json(
        { error: 'Explicit user confirmation is required before saving tasks, notes, habits, or reminders.' },
        { status: 400 },
      )
    }

    await connectDB()
    const title = String(body.title ?? '').trim() || 'LifeFlow Study Item'
    const content = String(body.content ?? '').trim()

    switch (body.action) {
      case 'save_note': {
        if (!content) {
          return NextResponse.json({ error: 'Note content is required.' }, { status: 400 })
        }
        const note = await Note.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: title.slice(0, 200),
          content,
          noteType: 'study',
          folder: 'Study Notes',
          tags: ['lifeflow-ai', ...(body.subject ? [body.subject.toLowerCase().slice(0, 30)] : [])],
        })
        return NextResponse.json({
          ok: true,
          action: 'save_note',
          recordId: String(note._id),
          message: 'Saved to Notes.',
        })
      }

      case 'create_task': {
        const task = await Task.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: title.slice(0, 200),
          description: content.slice(0, 1000) || undefined,
          priority: 'medium',
          dueDate: body.dueDate || undefined,
          dueTime: body.dueTime || undefined,
          recurring: 'none',
        })
        return NextResponse.json({
          ok: true,
          action: 'create_task',
          recordId: String(task._id),
          message: 'Study task created.',
        })
      }

      case 'create_habit': {
        const habit = await Habit.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          name: title.slice(0, 100),
          icon: '📚',
          description: content.slice(0, 500) || undefined,
          frequency: body.frequency === 'weekly' ? 'weekly' : 'daily',
          target: 1,
          category: 'learning',
        })
        return NextResponse.json({
          ok: true,
          action: 'create_habit',
          recordId: String(habit._id),
          message: 'Study routine added to Habits.',
        })
      }

      case 'schedule_revision': {
        const date = body.dueDate || new Date().toISOString().slice(0, 10)
        const duration = Math.max(15, Math.min(240, Number(body.durationMinutes) || 45))
        const studySession = await StudySession.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          subjectName: body.subject?.slice(0, 140) || undefined,
          topic: (body.topic || title).slice(0, 180),
          date,
          startTime: body.dueTime || '18:00',
          durationMinutes: duration,
          plannedMinutes: duration,
          breakMinutes: 0,
          completed: false,
          interruptions: 0,
          mode: 'revision',
          notes: content.slice(0, 500) || 'Scheduled via LifeFlow AI Learning Assistant',
        })
        return NextResponse.json({
          ok: true,
          action: 'schedule_revision',
          recordId: String(studySession._id),
          message: `Revision session scheduled for ${date}.`,
        })
      }

      case 'create_reminder': {
        const notifTitle = title.slice(0, 100)
        const notifMsg = (content || `Study reminder for ${body.topic || title}`).slice(0, 500)
        const notif = await Notification.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: notifTitle,
          message: notifMsg,
          type: 'reminder',
          category: 'academic',
          target: { module: 'academic', action: 'open' },
          deepLink: '/app/academic',
          read: false,
        })
        void sendPushToUser(auth.userId, {
          notificationId: notif._id.toString(),
          type: 'reminder',
          title: notifTitle,
          body: notifMsg,
          target: { module: 'academic', action: 'open' },
          deepLink: '/app/academic',
          tag: `lifeflow-academic-${notif._id.toString()}`,
        }).catch(() => undefined)
        return NextResponse.json({
          ok: true,
          action: 'create_reminder',
          recordId: String(notif._id),
          message: 'Study reminder added to Notifications.',
        })
      }

      default:
        return NextResponse.json({ error: 'Unsupported integration action.' }, { status: 400 })
    }
  } catch (err) {
    return handleApiAuthError(err)
  }
}
