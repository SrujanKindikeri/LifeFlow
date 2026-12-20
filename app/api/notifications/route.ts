import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Notification from '@/models/Notification'
import { resolveNotificationWebPath } from '@/lib/notifications/deep-link'
import { sendPushToUser } from '@/lib/pushSender'

function serialize(n: {
  _id: { toString(): string }
  userId: { toString(): string }
  title: string
  message: string
  type: string
  priority?: string
  category?: string
  read: boolean
  relatedEntityId?: string
  target?: { module?: string; entityType?: string; entityId?: string; action?: string }
  deepLink?: string
  metadata?: Record<string, unknown>
  createdAt: Date
}) {
  return {
    _id: n._id.toString(),
    userId: n.userId.toString(),
    title: n.title,
    message: n.message,
    type: n.type,
    priority: n.priority ?? 'normal',
    category: n.category ?? n.target?.module ?? n.type,
    read: n.read,
    relatedEntityId: n.relatedEntityId,
    target: n.target,
    deepLink: n.deepLink,
    metadata: n.metadata,
    createdAt: n.createdAt.toISOString(),
  }
}

// GET /api/notifications
export async function GET(req: NextRequest) {
  try {
    // skipActivityUpdate=true: notification polling is a background request.
    // It must NOT reset the inactivity timer — an idle user whose browser tab
    // is open with the notification badge polling every 60 s should still be
    // logged out after 1 hour of not actually using the application.
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const { searchParams } = new URL(req.url)
    const unreadOnly = searchParams.get('unread') === 'true'
    const type = searchParams.get('type')
    const rawLimit = parseInt(searchParams.get('limit') ?? '25', 10)
    const limit = Math.min(100, Math.max(1, isNaN(rawLimit) ? 25 : rawLimit))
    const rawOffset = parseInt(searchParams.get('offset') ?? '0', 10)
    const offset = Math.max(0, isNaN(rawOffset) ? 0 : rawOffset)

    const query: Record<string, unknown> = { userId }
    if (unreadOnly) query.read = false
    if (type) query.type = type

    const [notifications, unreadCount, totalCount] = await Promise.all([
      Notification.find(query)
        .select('_id userId title message type priority category read relatedEntityId target deepLink metadata createdAt')
        .sort({ createdAt: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      Notification.countDocuments({ userId, read: false }),
      Notification.countDocuments(query),
    ])

    return NextResponse.json({
      notifications: notifications.map(serialize),
      unreadCount,
      totalCount,
      hasMore: offset + notifications.length < totalCount,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications GET]', error)
    return NextResponse.json({ error: 'Failed to fetch notifications' }, { status: 500 })
  }
}

// POST /api/notifications — internal use (create a notification)
export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const {
      title,
      message,
      type = 'general',
      priority = 'normal',
      target,
      deepLink,
      relatedEntityId,
      metadata,
    } = body

    if (!title || !message) {
      return NextResponse.json({ error: 'title and message are required' }, { status: 400 })
    }

    await connectDB()
    const resolvedDeepLink = resolveNotificationWebPath({
      type,
      target,
      deepLink,
      relatedEntityId,
    })
    const notification = await Notification.create({
      userId,
      lifeFlowId,
      title,
      message,
      type,
      priority,
      category: target?.module ?? type,
      relatedEntityId: relatedEntityId ?? target?.entityId,
      target,
      deepLink: resolvedDeepLink,
      metadata,
    })

    void sendPushToUser(userId, {
      notificationId: notification._id.toString(),
      type,
      priority,
      title,
      body: message,
      target,
      deepLink: resolvedDeepLink,
      metadata,
      tag: type === 'security' ? 'SECURITY_ALERT' : `lifeflow-${type}`,
    }).catch(() => undefined)

    return NextResponse.json({ notification: serialize(notification) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications POST]', error)
    return NextResponse.json({ error: 'Failed to create notification' }, { status: 500 })
  }
}

// PATCH /api/notifications — mark all as read
export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    await connectDB()

    if (body.action === 'markAllRead') {
      await Notification.updateMany({ userId, read: false }, { $set: { read: true } })
      return NextResponse.json({ message: 'All notifications marked as read' })
    }

    if (body.id) {
      const notification = await Notification.findOneAndUpdate(
        { _id: body.id, userId },
        { $set: { read: body.read ?? true } },
        { returnDocument: 'after' }
      )
      if (!notification) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      return NextResponse.json({ notification: serialize(notification) })
    }

    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications PATCH]', error)
    return NextResponse.json({ error: 'Failed to update notification' }, { status: 500 })
  }
}

// DELETE /api/notifications — delete one or all
export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    const all = searchParams.get('all') === 'true'
    await connectDB()

    if (all) {
      await Notification.deleteMany({ userId })
      return NextResponse.json({ message: 'All notifications deleted' })
    }

    if (id) {
      const notification = await Notification.findOneAndDelete({ _id: id, userId })
      if (!notification) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      return NextResponse.json({ message: 'Notification deleted' })
    }

    return NextResponse.json({ error: 'id or all=true required' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[notifications DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete notification' }, { status: 500 })
  }
}
