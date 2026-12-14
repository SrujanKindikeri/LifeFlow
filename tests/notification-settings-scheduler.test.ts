import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/pushSender', () => ({
  sendPushToUser: vi.fn().mockResolvedValue({ sent: 1, failed: 0 }),
}))
const mockEmailSend = vi.fn().mockResolvedValue({ ok: true, messageId: '<smtp-test@lifeflow.app>' })
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: mockEmailSend,
  })),
}))

let currentAuth: { userId: string; lifeFlowId: string; email: string } | null = null
vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuth) throw new Error('Unauthorized')
      return currentAuth
    }),
  }
})

import User from '@/models/User'
import Task from '@/models/Task'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { PATCH as patchMe } from '@/app/api/auth/me/route'
import { GET as getHistory } from '@/app/api/notifications/history/route'
import { processIncompleteTasks, processDailySummary } from '@/lib/notificationScheduler'

describe('LifeFlow Notification Settings, Custom Schedules & Delivery History', () => {
  let mongod: MongoMemoryServer

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  }, 60000)

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    mockEmailSend.mockClear()
    await Promise.all([
      User.deleteMany({}),
      Task.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])
  })

  it('saves master Push & In-app, master Email, Daily Summary Time, and EOD Task Reminder settings', async () => {
    const user = await User.create({
      name: 'Prefs User',
      email: 'prefs@example.com',
      passwordHash: 'hash',
      publicId: 'LF-PREF1234',
      emailVerified: true,
      accountStatus: 'active',
      timezone: 'Asia/Kolkata',
    })
    currentAuth = { userId: user._id.toString(), lifeFlowId: user.publicId, email: user.email }

    const res = await patchMe(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          timezone: 'America/New_York',
          notificationPreferences: {
            pushAndInAppEnabled: false,
            summaryDeliveryTime: '21:15',
            endOfDayTaskReminderEnabled: true,
            endOfDayTaskReminderTime: '19:45',
          },
          emailNotifications: {
            enabled: true,
          },
        }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.user.timezone).toBe('America/New_York')
    expect(json.user.notificationPreferences.pushAndInAppEnabled).toBe(false)
    expect(json.user.notificationPreferences.inAppEnabled).toBe(false)
    expect(json.user.notificationPreferences.browserPushEnabled).toBe(false)
    expect(json.user.notificationPreferences.desktopPushEnabled).toBe(false)
    expect(json.user.notificationPreferences.androidPushEnabled).toBe(false)
    expect(json.user.notificationPreferences.summaryDeliveryTime).toBe('21:15')
    expect(json.user.notificationPreferences.endOfDayTaskReminderTime).toBe('19:45')
    expect(json.user.emailNotifications.enabled).toBe(true)
  })

  it('runs EOD Task Reminder at custom time, skips when tasks are complete, and prevents duplicates', async () => {
    const user = await User.create({
      name: 'Task User',
      email: 'tasks@example.com',
      passwordHash: 'hash',
      publicId: 'LF-TASK1234',
      emailVerified: true,
      accountStatus: 'active',
      timezone: 'UTC',
      notificationPreferences: {
        taskReminders: true,
        habitReminders: true,
        spendingAlerts: true,
        dailySummary: true,
        pushAndInAppEnabled: true,
        endOfDayTaskReminderEnabled: true,
        endOfDayTaskReminderTime: '20:00',
        summaryDeliveryTime: '21:00',
      },
      emailNotifications: {
        enabled: true,
        taskReminders: true,
        habitReminders: true,
        spendingAlerts: true,
        dailySummary: true,
        weeklySummary: true,
      },
    })

    const userRecord = {
      _id: user._id,
      publicId: user.publicId,
      name: user.name,
      email: user.email,
      timezone: 'UTC',
      notificationPreferences: user.notificationPreferences,
      emailNotifications: user.emailNotifications,
    }

    const at2000 = new Date('2026-12-14T20:00:10.000Z')

    // No incomplete tasks -> does NOT send
    const noTasks = await processIncompleteTasks(userRecord, at2000, 'http://localhost:3000', 60)
    expect(noTasks.sent).toBe(false)
    expect(await Notification.countDocuments({})).toBe(0)

    // Create incomplete task for 2026-12-14 -> sends at 20:00 UTC
    await Task.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: 'Finish System Design Doc',
      completed: false,
      dueDate: '2026-12-14',
      priority: 'high',
      recurring: 'none',
    })

    const first = await processIncompleteTasks(userRecord, at2000, 'http://localhost:3000', 60)
    expect(first.sent).toBe(true)
    expect(await Notification.countDocuments({})).toBe(1)
    expect(mockEmailSend).toHaveBeenCalledTimes(1)

    // Re-run at 20:00:30 -> prevented by NotificationLog idempotency key
    const dup = await processIncompleteTasks(
      userRecord,
      new Date('2026-12-14T20:00:30.000Z'),
      'http://localhost:3000',
      60,
    )
    expect(dup.sent).toBe(false)
    expect(mockEmailSend).toHaveBeenCalledTimes(1)

    // Daily Summary at 21:00 UTC
    const summaryRes = await processDailySummary(
      userRecord,
      new Date('2026-12-14T21:00:15.000Z'),
      'http://localhost:3000',
      60,
    )
    expect(summaryRes.sent).toBe(true)
    expect(mockEmailSend).toHaveBeenCalledTimes(2)
  })

  it('expands separate channel outcomes and distinguishes SMTP acceptance from Delivered in history', async () => {
    const user = await User.create({
      name: 'Hist User',
      email: 'hist@example.com',
      passwordHash: 'hash',
      publicId: 'LF-HIST1234',
      emailVerified: true,
      accountStatus: 'active',
    })
    currentAuth = { userId: user._id.toString(), lifeFlowId: user.publicId, email: user.email }

    await NotificationLog.create({
      key: `${user._id}:DAILY_SUMMARY:2026-12-14`,
      userId: user._id,
      type: 'DAILY_SUMMARY',
      forDate: '2026-12-14',
      scheduledAt: new Date('2026-12-14T21:00:00.000Z'),
      sentAt: new Date('2026-12-14T21:00:02.000Z'),
      status: 'sent_to_smtp',
      contentPreview: 'Daily wrap-up',
      emailSubject: 'Your LifeFlow daily summary',
      channel: 'email',
      channelOutcomes: [
        { channel: 'push_in_app', status: 'sent', detail: 'In-app feed & push provider accepted' },
        { channel: 'email', status: 'sent', detail: 'SMTP accepted (<id@lifeflow>)' },
      ],
    })

    await NotificationLog.create({
      key: `${user._id}:TASK_INCOMPLETE_TODAY:2026-12-14`,
      userId: user._id,
      type: 'TASK_INCOMPLETE_TODAY',
      forDate: '2026-12-14',
      scheduledAt: new Date('2026-12-14T20:00:00.000Z'),
      sentAt: null,
      status: 'skipped',
      skipReason: 'All notification channels disabled or skipped',
      contentPreview: '2 incomplete tasks',
      channelOutcomes: [
        { channel: 'push_in_app', status: 'skipped', detail: 'Push & In-app notifications disabled by user' },
        { channel: 'email', status: 'skipped', detail: 'Email notifications disabled by user' },
      ],
    })

    const allRes = await getHistory(new NextRequest('http://localhost/api/notifications/history'))
    expect(allRes.status).toBe(200)
    const allJson = await allRes.json()
    expect(allJson.history).toHaveLength(4)

    const emailRes = await getHistory(new NextRequest('http://localhost/api/notifications/history?channel=email'))
    const emailJson = await emailRes.json()
    expect(emailJson.history).toHaveLength(2)
    expect(emailJson.history[0].deliveryStatus).toBe('sent')
    expect(emailJson.history[0].deliveryStatusLabel).toBe('Sent (SMTP accepted)')
    expect(emailJson.history[0].deliveryStatus).not.toBe('delivered')

    const skippedRes = await getHistory(new NextRequest('http://localhost/api/notifications/history?status=skipped'))
    const skippedJson = await skippedRes.json()
    expect(skippedJson.history).toHaveLength(2)
    expect(skippedJson.history[0].skipReason).toContain('disabled by user')
  })

  it('paginates 105 notifications with cursor-based pagination without duplicates even when new entries arrive', async () => {
    const user = await User.create({
      name: 'Scroll User',
      email: 'scroll@example.com',
      passwordHash: 'hash',
      publicId: 'LF-SCRL1234',
      emailVerified: true,
      accountStatus: 'active',
    })
    currentAuth = { userId: user._id.toString(), lifeFlowId: user.publicId, email: user.email }

    const baseTime = new Date('2026-12-14T10:00:00.000Z').getTime()
    const docs = Array.from({ length: 105 }, (_, i) => ({
      key: `${user._id}:TASK_DUE_SOON:2026-12-14:${i}`,
      userId: user._id,
      type: 'TASK_DUE_SOON',
      forDate: '2026-12-14',
      scheduledAt: new Date(baseTime - i * 60_000),
      sentAt: new Date(baseTime - i * 60_000),
      status: 'sent_to_smtp',
      contentPreview: `Reminder #${i}`,
      channel: 'push_in_app',
    }))
    await NotificationLog.insertMany(docs)

    const seenIds = new Set<string>()
    let cursor: string | null = null
    let pageCount = 0

    // Fetch page 1 (20 items)
    const firstRes = await getHistory(new NextRequest('http://localhost/api/notifications/history?limit=20'))
    expect(firstRes.status).toBe(200)
    const firstJson = await firstRes.json()
    expect(firstJson.history).toHaveLength(20)
    expect(firstJson.hasMore).toBe(true)
    expect(firstJson.nextCursor).toBeTruthy()
    for (const item of firstJson.history) seenIds.add(item._id)
    cursor = firstJson.nextCursor
    pageCount += 1

    // Insert a brand-new notification while user is scrolled down -> cursor pagination must not duplicate or shift older pages
    await NotificationLog.create({
      key: `${user._id}:TASK_DUE_SOON:2026-12-14:live-new`,
      userId: user._id,
      type: 'TASK_DUE_SOON',
      forDate: '2026-12-14',
      scheduledAt: new Date(baseTime + 60_000),
      sentAt: new Date(baseTime + 60_000),
      status: 'sent_to_smtp',
      contentPreview: 'Live arriving notification',
      channel: 'push_in_app',
    })

    while (cursor) {
      const res = await getHistory(
        new NextRequest(`http://localhost/api/notifications/history?limit=20&cursor=${encodeURIComponent(cursor)}`),
      )
      expect(res.status).toBe(200)
      const json = await res.json()
      for (const item of json.history) {
        expect(seenIds.has(item._id)).toBe(false)
        seenIds.add(item._id)
      }
      cursor = json.nextCursor ?? null
      pageCount += 1
      if (!json.hasMore) break
    }

    expect(pageCount).toBe(6) // 20 + 20 + 20 + 20 + 20 + 5 = 105
    expect(seenIds.size).toBe(105)
  })
})
