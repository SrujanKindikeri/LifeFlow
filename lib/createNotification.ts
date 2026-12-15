/**
 * lib/createNotification.ts — Server-side helper for creating in-app notifications
 * for any user (not just the authenticated caller).
 *
 * Use this in Route Handlers when you need to notify a DIFFERENT user
 * (e.g. notify the project owner when a member accepts an invitation).
 *
 * SERVER-ONLY. Never import from client components.
 */

import { connectDB } from '@/lib/db'
import Notification from '@/models/Notification'
import User from '@/models/User'
import type { NotificationPriority, NotificationType } from '@/models/Notification'
import { resolveNotificationWebPath, type NotificationTarget } from '@/lib/notifications/deep-link'
import { sendPushToUser } from '@/lib/pushSender'
import logger from '@/lib/logger'

export interface CreateNotificationInput {
  /** MongoDB ObjectId string of the recipient */
  userId: string
  title: string
  message: string
  type?: NotificationType
  priority?: NotificationPriority
  category?: string
  idempotencyKey?: string
  relatedEntityId?: string
  relatedPersonId?: string
  target?: NotificationTarget
  deepLink?: string
  metadata?: Record<string, string | number | boolean>
  skipPush?: boolean
}

/**
 * Create an in-app notification for any user by their userId.
 * Resolves the user's lifeFlowId from the DB so it is always server-derived.
 * Silently returns null on failure — notification creation must never block
 * the primary business action (invitation send, chat message, etc.).
 */
export async function createNotificationForUser(
  input: CreateNotificationInput,
): Promise<boolean> {
  try {
    await connectDB()

    const user = await User.findById(input.userId)
      .select('publicId accountStatus')
      .lean<{ publicId: string; accountStatus?: string } | null>()

    if (!user || (user.accountStatus ?? 'active') !== 'active') {
      return false
    }

    const resolvedDeepLink = resolveNotificationWebPath({
      type: input.type ?? 'project',
      target: input.target,
      deepLink: input.deepLink,
      relatedEntityId: input.relatedEntityId,
    })

    const created = await Notification.create({
      userId:          input.userId,
      lifeFlowId:      user.publicId,
      title:           input.title,
      message:         input.message,
      type:            input.type ?? 'project',
      priority:        input.priority ?? (input.type === 'security' ? 'urgent' : 'normal'),
      category:        input.category ?? input.target?.module ?? input.type ?? 'general',
      idempotencyKey:  input.idempotencyKey,
      relatedEntityId: input.relatedEntityId ?? input.target?.entityId,
      ...(input.relatedPersonId ? { relatedPersonId: input.relatedPersonId } : {}),
      target:          input.target,
      deepLink:        resolvedDeepLink,
      metadata:        input.metadata,
    })

    if (!input.skipPush) {
      void sendPushToUser(input.userId, {
        notificationId: created._id.toString(),
        type: input.type ?? 'project',
        priority: input.priority ?? (input.type === 'security' ? 'urgent' : 'normal'),
        title: input.title,
        body: input.message,
        target: input.target,
        deepLink: resolvedDeepLink,
        metadata: input.metadata,
        tag: input.type === 'security' ? 'SECURITY_ALERT' : `lifeflow-${input.type ?? 'general'}`,
      }).catch(() => undefined)
    }

    return true
  } catch (err) {
    // Idempotency: duplicate idempotencyKey returns cleanly without double-pushing
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: number }).code === 11000
    ) {
      return true
    }
    // Non-fatal: log but never throw — the caller's primary action should
    // not fail because a notification could not be created.
    logger.error('[createNotification] Failed to create notification', {
      userId:       input.userId,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}
