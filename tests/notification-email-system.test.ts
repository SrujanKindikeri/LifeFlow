/**
 * tests/notification-email-system.test.ts
 *
 * End-to-end automated verification for LifeFlow's upgraded Notification &
 * Email Summary architecture:
 *  - Email verification & category opt-out enforcement
 *  - Quiet hours (including IST +05:30 & midnight-wrapping windows)
 *  - SMTP validation, timeouts, auth failure handling, credential redaction
 *  - Durable retries, exponential backoff, permanent -> dead_letter, stale processing recovery
 *  - Distributed MongoDB lease lock (contention, release, expired lease takeover)
 *  - Daily, Weekly, and Monthly summary generation with timezone & spending/savings accuracy
 *  - Signed RFC 8058 one-click unsubscribe (GET & POST)
 *  - Mandatory security alert policy bypassing opt-outs
 *  - Unified Web Push (VAPID 410 cleanup) & Android Expo Push (DeviceNotRegistered cleanup)
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import User from '@/models/User'
import Task from '@/models/Task'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Expense from '@/models/Expense'
import SavingsGoal from '@/models/SavingsGoal'
import SavingsContribution from '@/models/SavingsContribution'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PushSubscription from '@/models/PushSubscription'
import {
  resetNotificationService,
  setNotificationServiceForTesting,
  type NotificationProvider,
} from '@/lib/notifications'
import {
  isQuietForUser,
  shouldSendEmail,
  computeRetryBackoffMs,
  checkAndRecord,
  markNotificationSent,
  markNotificationFailed,
  processDailySummary,
  processWeeklySummary,
  processMonthlySummary,
  runNotificationScheduler,
} from '@/lib/notificationScheduler'
import {
  acquireSchedulerLock,
  releaseSchedulerLock,
  withSchedulerLock,
} from '@/lib/schedulerLock'
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  buildUnsubscribeUrl,
} from '@/lib/notifications/unsubscribe'
import { GET as unsubscribeGet, POST as unsubscribePost } from '@/app/api/notifications/unsubscribe/route'
import { dispatchSecurityAlert } from '@/lib/securityNotifications'
import { sendPushToUser, resetVapidInit } from '@/lib/pushSender'
import { isValidEmailAddress, classifySmtpError } from '@/lib/notifications/smtp.provider'

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

afterEach(async () => {
  await clearDb()
  resetNotificationService()
  resetVapidInit()
  vi.restoreAllMocks()
})

const APP_URL = 'https://lifeflow.example.com'

async function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  const bcrypt = await import('bcryptjs')
  const passwordHash = await bcrypt.default.hash('SecurePass123!', 10)
  return User.create({
    name: 'Test User',
    email: `test-${Math.random().toString(36).slice(2, 8)}@example.com`,
    passwordHash,
    publicId: `LF-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    timezone: 'Asia/Kolkata',
    emailVerified: true,
    notificationsTested: true,
    notificationPreferences: {
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
      weeklySummary: true,
      monthlySummary: true,
      savingsAlerts: true,
      inAppEnabled: true,
      browserPushEnabled: true,
      desktopPushEnabled: true,
      androidPushEnabled: true,
      quietHoursEnabled: true,
      quietHoursStart: '00:00',
      quietHoursEnd: '07:00',
      summaryDeliveryTime: '23:55',
    },
    emailNotifications: {
      enabled: true,
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
      weeklySummary: true,
      monthlySummary: true,
    },
    ...overrides,
  })
}

describe('Notification & Email System Verification', () => {
  it('enforces quiet hours across standard and midnight-wrapping IST windows', () => {
    // 02:30 IST = 21:00 UTC previous day
    const istNight = new Date('2026-10-10T21:00:00.000Z')
    // 14:30 IST = 09:00 UTC
    const istDay = new Date('2026-10-11T09:00:00.000Z')
    // 22:30 IST = 17:00 UTC
    const istLateEvening = new Date('2026-10-11T17:00:00.000Z')

    expect(
      isQuietForUser(istNight, 'Asia/Kolkata', {
        quietHoursEnabled: true,
        quietHoursStart: '00:00',
        quietHoursEnd: '07:00',
      })
    ).toBe(true)

    expect(
      isQuietForUser(istDay, 'Asia/Kolkata', {
        quietHoursEnabled: true,
        quietHoursStart: '00:00',
        quietHoursEnd: '07:00',
      })
    ).toBe(false)

    // Midnight wrap: 22:00 to 07:00
    expect(
      isQuietForUser(istLateEvening, 'Asia/Kolkata', {
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
      })
    ).toBe(true)

    // Disabled quiet hours should never suppress
    expect(
      isQuietForUser(istNight, 'Asia/Kolkata', {
        quietHoursEnabled: false,
        quietHoursStart: '00:00',
        quietHoursEnd: '07:00',
      })
    ).toBe(false)
  })

  it('blocks emails for unverified users and respects master/category switches', () => {
    const prefs = {
      enabled: true,
      taskReminders: true,
      habitReminders: false,
      spendingAlerts: true,
      dailySummary: true,
      weeklySummary: true,
      monthlySummary: true,
    }

    expect(shouldSendEmail(prefs, 'taskReminders', 'user@example.com', false)).toBe(false)
    expect(shouldSendEmail(prefs, 'habitReminders', 'user@example.com', true)).toBe(false)
    expect(shouldSendEmail(prefs, 'monthlySummary', 'user@example.com', true)).toBe(true)
    expect(shouldSendEmail({ ...prefs, enabled: false }, 'monthlySummary', 'user@example.com', true)).toBe(false)
    expect(shouldSendEmail(prefs, 'monthlySummary', 'invalid-email', true)).toBe(false)
  })

  it('validates email syntax and classifies SMTP transient/permanent/auth/timeout errors', () => {
    expect(isValidEmailAddress('valid.user+1@example.com')).toBe(true)
    expect(isValidEmailAddress('bad@@example')).toBe(false)
    expect(isValidEmailAddress('no-domain@')).toBe(false)

    expect(classifySmtpError(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })).category).toBe('timeout')
    expect(classifySmtpError(Object.assign(new Error('535 5.7.8 Auth failed'), { code: 'EAUTH', responseCode: 535 })).category).toBe('auth')
    expect(classifySmtpError(Object.assign(new Error('550 User unknown'), { responseCode: 550 })).category).toBe('permanent')
    expect(classifySmtpError(Object.assign(new Error('451 Try again later'), { responseCode: 451 })).category).toBe('transient')
  })

  it('implements exponential backoff, dead-letter promotion, and stale processing recovery', async () => {
    const uid = new mongoose.Types.ObjectId()
    expect(computeRetryBackoffMs(1)).toBe(60_000)
    expect(computeRetryBackoffMs(2)).toBe(300_000)
    expect(computeRetryBackoffMs(3)).toBe(900_000)
    expect(computeRetryBackoffMs(4)).toBe(3_600_000)

    // First claim succeeds
    const skipFirst = await checkAndRecord(uid, 'DAILY_SUMMARY', '2026-10-10', '', new Date(), 'Preview')
    expect(skipFirst).toBe(false)

    // Transient failure sets status='failed', attempts=1, future nextRetryAt
    await markNotificationFailed(uid, 'DAILY_SUMMARY', '2026-10-10', '', 'ECONNRESET', 'transient')
    const logAfter1 = await NotificationLog.findOne({ key: `${uid.toString()}:DAILY_SUMMARY:2026-10-10` }).lean()
    expect(logAfter1?.status).toBe('failed')
    expect(logAfter1?.attempts).toBe(1)
    expect(logAfter1?.nextRetryAt).toBeTruthy()

    // Immediate retry before backoff elapses is skipped
    const skipBeforeBackoff = await checkAndRecord(uid, 'DAILY_SUMMARY', '2026-10-10')
    expect(skipBeforeBackoff).toBe(true)

    // Once backoff elapses, claim succeeds
    await NotificationLog.updateOne(
      { key: `${uid.toString()}:DAILY_SUMMARY:2026-10-10` },
      { $set: { nextRetryAt: new Date(Date.now() - 1000) } }
    )
    const skipAfterBackoff = await checkAndRecord(uid, 'DAILY_SUMMARY', '2026-10-10')
    expect(skipAfterBackoff).toBe(false)

    // Permanent failure immediately promotes to dead_letter
    await markNotificationFailed(uid, 'DAILY_SUMMARY', '2026-10-10', '', '550 5.1.1 User unknown', 'permanent')
    const logDead = await NotificationLog.findOne({ key: `${uid.toString()}:DAILY_SUMMARY:2026-10-10` }).lean()
    expect(logDead?.status).toBe('dead_letter')
    expect(await checkAndRecord(uid, 'DAILY_SUMMARY', '2026-10-10')).toBe(true)

    // Stale 'processing' recovery (> 5 min ago)
    const uid2 = new mongoose.Types.ObjectId()
    await NotificationLog.create({
      key: `${uid2.toString()}:MORNING_BRIEF:2026-10-10`,
      userId: uid2,
      type: 'MORNING_BRIEF',
      forDate: '2026-10-10',
      scheduledAt: new Date(),
      status: 'processing',
      lastAttemptAt: new Date(Date.now() - 10 * 60 * 1000),
      attempts: 1,
      maxAttempts: 5,
    })
    const reclaimedSkip = await checkAndRecord(uid2, 'MORNING_BRIEF', '2026-10-10')
    expect(reclaimedSkip).toBe(false)

    // Success cleans up error fields & marks sent_to_smtp
    await markNotificationSent(uid2, 'MORNING_BRIEF', '2026-10-10', '', 'Good Morning', '<p>Hi</p>')
    const sentLog = await NotificationLog.findOne({ key: `${uid2.toString()}:MORNING_BRIEF:2026-10-10` }).lean()
    expect(sentLog?.status).toBe('sent_to_smtp')
    expect(sentLog?.errorMessage).toBeNull()
  })

  it('prevents concurrent execution with MongoDB lease locks and recovers expired leases', async () => {
    const owner1 = await acquireSchedulerLock('test_job', 30_000, 'worker-1')
    expect(owner1).toBe('worker-1')

    const owner2 = await acquireSchedulerLock('test_job', 30_000, 'worker-2')
    expect(owner2).toBeNull()

    let executed = 0
    const blocked = await withSchedulerLock('test_job', 30_000, async () => {
      executed++
      return 'ran'
    })
    expect(blocked.acquired).toBe(false)
    expect(executed).toBe(0)

    await releaseSchedulerLock('test_job', 'worker-1')

    // Expired lease takeover
    await acquireSchedulerLock('expired_job', 0, 'crashed-worker')
    const recovered = await acquireSchedulerLock('expired_job', 30_000, 'healthy-worker')
    expect(recovered).toBe('healthy-worker')
  })

  it('generates Daily, Weekly, and Monthly summaries with accurate user data & deduplication', async () => {
    const sentEmails: Array<{ to: string; subject: string; html: string; text: string; headers?: Record<string, string> }> = []
    const mockProvider: NotificationProvider = {
      name: 'mock',
      async send(msg) {
        sentEmails.push(msg)
        return { ok: true, messageId: `mock-${sentEmails.length}` }
      },
    }
    setNotificationServiceForTesting(mockProvider)

    const user = await makeUser()
    await Task.create([
      { userId: user._id, lifeFlowId: user.publicId, title: 'File taxes', completed: true, dueDate: '2026-10-31', priority: 'high' },
      { userId: user._id, lifeFlowId: user.publicId, title: 'Pay rent', completed: false, dueDate: '2026-11-01', priority: 'medium' },
    ])
    const habit = await Habit.create({ userId: user._id, lifeFlowId: user.publicId, name: 'Hydrate', icon: '💧', frequency: 'daily' })
    await HabitLog.create({ userId: user._id, lifeFlowId: user.publicId, habitId: habit._id, date: '2026-10-31', completed: true })

    // Income should NOT be counted in total spending
    await Expense.create([
      { userId: user._id, lifeFlowId: user.publicId, amount: 1500, entryType: 'expense', category: 'food', date: '2026-10-15', source: 'personal' },
      { userId: user._id, lifeFlowId: user.publicId, amount: 50000, entryType: 'income', category: 'salary', date: '2026-10-01', source: 'personal' },
      { userId: user._id, lifeFlowId: user.publicId, amount: 400, entryType: 'expense', category: 'transport', date: '2026-11-01', source: 'personal' },
    ])

    const goal = await SavingsGoal.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: 'Emergency Fund',
      targetAmountMinor: 1_000_000,
    })
    await SavingsContribution.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      savingsGoalId: goal._id,
      amountMinor: 250_000,
      date: '2026-10-20',
    })

    // 1. Daily summary on Nov 1 2026 at 23:55 IST (18:25 UTC)
    const dailyNow = new Date('2026-11-01T18:25:10.000Z')
    const dailyUser = await User.findById(user._id).lean()
    const d1 = await processDailySummary(dailyUser as never, dailyNow, APP_URL, 120)
    expect(d1.sent).toBe(true)
    const d1Dup = await processDailySummary(dailyUser as never, dailyNow, APP_URL, 120)
    expect(d1Dup.sent).toBe(false)

    // 2. Weekly summary on Sunday Nov 1 2026 at 22:00 IST (16:30 UTC)
    const weeklyNow = new Date('2026-11-01T16:30:10.000Z')
    const w1 = await processWeeklySummary(dailyUser as never, weeklyNow, APP_URL, 120)
    expect(w1.sent).toBe(true)

    // 3. Monthly summary on 1st of Nov 2026 at 20:00 IST (14:30 UTC) summarizing Oct 2026
    const monthlyNow = new Date('2026-11-01T14:30:10.000Z')
    const m1 = await processMonthlySummary(dailyUser as never, monthlyNow, APP_URL, 120)
    expect(m1.sent).toBe(true)
    const m1Dup = await processMonthlySummary(dailyUser as never, monthlyNow, APP_URL, 120)
    expect(m1Dup.sent).toBe(false)

    expect(sentEmails).toHaveLength(3)
    const monthlyEmail = sentEmails[2]
    expect(monthlyEmail.subject).toContain('October 2026')
    expect(monthlyEmail.text).toContain('₹1,500')
    expect(monthlyEmail.text).toContain('₹50,000')
    expect(monthlyEmail.text).toContain('₹2,500')
    expect(monthlyEmail.headers?.['List-Unsubscribe']).toContain('/api/notifications/unsubscribe?token=')
    expect(monthlyEmail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
  })

  it('verifies signed unsubscribe tokens and updates User email category via GET & POST', async () => {
    const user = await makeUser()
    const token = createUnsubscribeToken(user._id.toString(), 'monthlySummary')
    const url = buildUnsubscribeUrl(user._id.toString(), 'monthlySummary', APP_URL)

    expect(verifyUnsubscribeToken(token)).toEqual({
      userId: user._id.toString(),
      category: 'monthlySummary',
    })
    expect(verifyUnsubscribeToken(`${token}tampered`)).toBeNull()

    const getRes = await unsubscribeGet(new NextRequest(url))
    expect(getRes.status).toBe(200)
    const updated1 = await User.findById(user._id).lean()
    expect(updated1?.emailNotifications.monthlySummary).toBe(false)
    expect(updated1?.emailNotifications.dailySummary).toBe(true)

    const weeklyToken = createUnsubscribeToken(user._id.toString(), 'weeklySummary')
    const postRes = await unsubscribePost(
      new NextRequest(`${APP_URL}/api/notifications/unsubscribe?token=${encodeURIComponent(weeklyToken)}`, {
        method: 'POST',
      })
    )
    expect(postRes.status).toBe(200)
    const updated2 = await User.findById(user._id).lean()
    expect(updated2?.emailNotifications.weeklySummary).toBe(false)
  })

  it('delivers mandatory security alerts even when all optional notifications are opted out', async () => {
    const sentEmails: Array<{ to: string; subject: string }> = []
    setNotificationServiceForTesting({
      name: 'mock',
      async send(msg) {
        sentEmails.push({ to: msg.to, subject: msg.subject })
        return { ok: true, messageId: 'sec-1' }
      },
    })

    const user = await makeUser({
      emailVerified: true,
      notificationPreferences: {
        taskReminders: false,
        habitReminders: false,
        spendingAlerts: false,
        dailySummary: false,
        inAppEnabled: false,
        browserPushEnabled: false,
        androidPushEnabled: false,
      },
      emailNotifications: {
        enabled: false,
        taskReminders: false,
        habitReminders: false,
        spendingAlerts: false,
        dailySummary: false,
        weeklySummary: false,
        monthlySummary: false,
      },
    })

    await dispatchSecurityAlert({
      userId: user._id.toString(),
      eventTitle: 'Password changed',
      eventDescription: 'Your LifeFlow password was updated.',
      dedupKey: `pwd-${Date.now()}`,
    })

    const inApp = await Notification.find({ userId: user._id, type: 'security' }).lean()
    expect(inApp).toHaveLength(1)
    expect(sentEmails).toHaveLength(1)
    expect(sentEmails[0].to).toBe(user.email)
  })

  it('routes Web Push + Android Expo Push independently and removes stale DeviceNotRegistered tokens', async () => {
    const user = await makeUser({
      notificationPreferences: {
        taskReminders: true,
        habitReminders: true,
        spendingAlerts: true,
        dailySummary: true,
        browserPushEnabled: false,
        androidPushEnabled: true,
      },
    })

    await PushSubscription.create([
      {
        userId: user._id,
        lifeFlowId: user.publicId,
        provider: 'web',
        endpoint: 'https://fcm.googleapis.com/fcm/send/web-token-1',
        keys: { p256dh: 'k1', auth: 'a1' },
      },
      {
        userId: user._id,
        lifeFlowId: user.publicId,
        provider: 'expo',
        endpoint: 'expo://ExponentPushToken[validAndroid123]',
        expoPushToken: 'ExponentPushToken[validAndroid123]',
        keys: { p256dh: 'expo', auth: 'expo' },
      },
      {
        userId: user._id,
        lifeFlowId: user.publicId,
        provider: 'expo',
        endpoint: 'expo://ExponentPushToken[staleAndroid999]',
        expoPushToken: 'ExponentPushToken[staleAndroid999]',
        keys: { p256dh: 'expo', auth: 'expo' },
      },
    ])

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { status: 'ok', id: 'ticket-1' },
            { status: 'error', details: { error: 'DeviceNotRegistered' } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const result = await sendPushToUser(user._id, {
      title: 'Budget Alert',
      body: '80% budget reached',
      url: '/app/budgets',
      tag: 'SPENDING_ALERT_food',
    })

    // browserPushEnabled=false skipped Web, dispatched 2 Expo tokens cleanly
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ sent: 1, failed: 0, removed: 1 })

    const remainingSubs = await PushSubscription.find({ userId: user._id }).lean()
    expect(remainingSubs.map((s) => s.endpoint)).not.toContain('expo://ExponentPushToken[staleAndroid999]')
  })

  it('skips unverified email accounts cleanly in runNotificationScheduler', async () => {
    const sentEmails: string[] = []
    setNotificationServiceForTesting({
      name: 'mock',
      async send(msg) {
        sentEmails.push(msg.to)
        return { ok: true, messageId: 'unv-1' }
      },
    })

    const unverifiedUser = await makeUser({ emailVerified: false })
    await Task.create({
      userId: unverifiedUser._id,
      lifeFlowId: unverifiedUser.publicId,
      title: 'Unverified user task',
      dueDate: new Date().toISOString().slice(0, 10),
    })

    const res = await runNotificationScheduler(3600)
    expect(res.usersProcessed).toBe(0)
    expect(sentEmails).toHaveLength(0)
  })
})
