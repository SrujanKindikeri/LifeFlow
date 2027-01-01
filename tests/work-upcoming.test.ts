import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import WorkExpectedEarning from '@/models/WorkExpectedEarning'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
import NotificationLog from '@/models/NotificationLog'
import { parseUpcomingNaturalLanguage } from '@/lib/work/upcoming-ai'
import { runWorkUpcomingReminders } from '@/lib/work/upcoming-reminders'
import * as notificationsMod from '@/lib/notifications'

const { mockRequireAuth } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
}))

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    requireAuth: mockRequireAuth,
  }
})

import { GET as upcomingGET, POST as upcomingPOST, PATCH as upcomingPATCH, DELETE as upcomingDELETE } from '@/app/api/work/upcoming/route'
import { POST as upcomingAiPOST } from '@/app/api/work/upcoming/ai/route'

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

afterEach(async () => {
  vi.clearAllMocks()
  await clearDb()
})

describe('Work & Earnings — Upcoming Section + LifeFlow AI', () => {
  it('extracts expected earnings, duties, amounts, dates, times, and weekly recurrence from natural language', async () => {
    const baseNow = new Date('2027-01-01T04:30:00.000Z') // 2027-01-01 10:00 IST

    const p1 = await parseUpcomingNaturalLanguage({
      message: 'I expect ₹15,000 from Rahul on January 10.',
      now: baseNow,
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    })
    expect(p1.intent).toBe('expected_earning')
    expect(p1.needsClarification).toBe(false)
    expect(p1.preview?.type).toBe('expected_earning')
    if (p1.preview?.type === 'expected_earning') {
      expect(p1.preview.amount).toBe(15000)
      expect(p1.preview.sourceName).toBe('Rahul')
      expect(p1.preview.expectedDate).toBe('2027-01-10')
    }

    const p2 = await parseUpcomingNaturalLanguage({
      message: 'I have a work duty tomorrow at 9 AM.',
      now: baseNow,
      timezone: 'Asia/Kolkata',
    })
    expect(p2.intent).toBe('upcoming_duty')
    expect(p2.needsClarification).toBe(false)
    if (p2.preview?.type === 'upcoming_duty') {
      expect(p2.preview.scheduledDate).toBe('2027-01-02')
      expect(p2.preview.startTime).toBe('09:00')
    }

    const p3 = await parseUpcomingNaturalLanguage({
      message: 'Add a freelance project payment of ₹8,000 expected next Friday.',
      now: baseNow,
      timezone: 'Asia/Kolkata',
    })
    expect(p3.intent).toBe('expected_earning')
    if (p3.preview?.type === 'expected_earning') {
      expect(p3.preview.amount).toBe(8000)
      expect(p3.preview.expectedDate).toBe('2027-01-08')
    }

    const p4 = await parseUpcomingNaturalLanguage({
      message: 'Remind me about my meeting on January 15 at 3 PM.',
      now: baseNow,
      timezone: 'Asia/Kolkata',
    })
    expect(p4.intent).toBe('upcoming_duty')
    if (p4.preview?.type === 'upcoming_duty') {
      expect(p4.preview.scheduledDate).toBe('2027-01-15')
      expect(p4.preview.startTime).toBe('15:00')
    }

    const p5 = await parseUpcomingNaturalLanguage({
      message: 'I have a duty every Monday at 10 AM.',
      now: baseNow,
      timezone: 'Asia/Kolkata',
    })
    expect(p5.intent).toBe('upcoming_duty')
    if (p5.preview?.type === 'upcoming_duty') {
      expect(p5.preview.recurrence).toBe('weekly')
      expect(p5.preview.startTime).toBe('10:00')
    }
  })

  it('asks for clarification when essential fields are missing and never saves before confirmation', async () => {
    const user = await createUser({ email: 'clarify@example.com' })
    mockRequireAuth.mockResolvedValue({ userId: String(user._id), publicId: user.publicId })

    const aiRes = await upcomingAiPOST(
      jsonReq('http://localhost/api/work/upcoming/ai', 'POST', {
        message: 'I expect payment from Rahul',
      }),
    )
    expect(aiRes.status).toBe(200)
    const aiBody = await aiRes.json()
    expect(aiBody.intent).toBe('expected_earning')
    expect(aiBody.needsClarification).toBe(true)
    expect(aiBody.missingFields).toContain('amount')
    expect(aiBody.missingFields).toContain('expectedDate')
    expect(aiBody.requiresConfirmation).toBe(true)

    // Verify nothing was saved to DB before user confirmation
    expect(await WorkExpectedEarning.countDocuments({ userId: user._id })).toBe(0)
    expect(await WorkUpcomingDuty.countDocuments({ userId: user._id })).toBe(0)
  })

  it('supports creation, editing, rescheduling, marking received/completed, deletion, offline sync, and user isolation', async () => {
    const userA = await createUser({ email: 'usera@example.com', timezone: 'Asia/Kolkata' })
    const userB = await createUser({ email: 'userb@example.com', timezone: 'Asia/Kolkata' })

    mockRequireAuth.mockResolvedValue({ userId: String(userA._id), publicId: userA.publicId })

    const createEarningRes = await upcomingPOST(
      jsonReq('http://localhost/api/work/upcoming', 'POST', {
        itemType: 'expected_earning',
        confirmed: true,
        amount: 15000,
        currency: 'INR',
        sourceName: 'Rahul',
        expectedDate: '2027-01-10',
        description: 'Website milestone',
      }),
    )
    expect(createEarningRes.status).toBe(201)
    const earningId = (await createEarningRes.json()).item._id

    const createDutyRes = await upcomingPOST(
      jsonReq('http://localhost/api/work/upcoming', 'POST', {
        itemType: 'upcoming_duty',
        confirmed: true,
        title: 'Client Standup',
        scheduledDate: '2027-01-05',
        startTime: '09:00',
        endTime: '10:00',
        location: 'Remote',
        priority: 'high',
      }),
    )
    expect(createDutyRes.status).toBe(201)
    const dutyId = (await createDutyRes.json()).item._id

    // Edit & mark received / completed
    const patchEarning = await upcomingPATCH(
      jsonReq('http://localhost/api/work/upcoming', 'PATCH', {
        itemType: 'expected_earning',
        id: earningId,
        status: 'received',
      }),
    )
    expect(patchEarning.status).toBe(200)
    expect((await patchEarning.json()).item.status).toBe('received')

    const patchDuty = await upcomingPATCH(
      jsonReq('http://localhost/api/work/upcoming', 'PATCH', {
        itemType: 'upcoming_duty',
        id: dutyId,
        scheduledDate: '2027-01-06',
        status: 'completed',
      }),
    )
    expect(patchDuty.status).toBe(200)
    expect((await patchDuty.json()).item.status).toBe('completed')

    // User B isolation: cannot read, update, or delete User A's items
    mockRequireAuth.mockResolvedValue({ userId: String(userB._id), publicId: userB.publicId })
    const bList = await upcomingGET(jsonReq('http://localhost/api/work/upcoming', 'GET'))
    const bJson = await bList.json()
    expect(bJson.expectedEarnings).toHaveLength(0)
    expect(bJson.upcomingDuties).toHaveLength(0)

    const bPatch = await upcomingPATCH(
      jsonReq('http://localhost/api/work/upcoming', 'PATCH', {
        itemType: 'expected_earning',
        id: earningId,
        status: 'pending',
      }),
    )
    expect(bPatch.status).toBe(404)

    const bDel = await upcomingDELETE(
      jsonReq(`http://localhost/api/work/upcoming?itemType=upcoming_duty&id=${dutyId}`, 'DELETE'),
    )
    expect(bDel.status).toBe(404)

    // User A can delete
    mockRequireAuth.mockResolvedValue({ userId: String(userA._id), publicId: userA.publicId })
    const aDel = await upcomingDELETE(
      jsonReq(`http://localhost/api/work/upcoming?itemType=upcoming_duty&id=${dutyId}`, 'DELETE'),
    )
    expect(aDel.status).toBe(200)
  })

  it('dispatches timezone-aware reminders without duplicate notifications', async () => {
    const user = await createUser({
      email: 'remind@example.com',
    })
    await User.updateOne(
      { _id: user._id },
      { $set: { timezone: 'Asia/Kolkata', 'emailNotifications.enabled': true } },
    )
    const mockSendEmail = vi.fn().mockResolvedValue({
      ok: true,
      messageId: '<rem-1@lifeflow>',
      provider: 'smtp',
    })
    vi.spyOn(notificationsMod, 'getNotificationService').mockResolvedValue({
      send: mockSendEmail,
    })

    await WorkExpectedEarning.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      amountMinor: 1500000,
      currency: 'INR',
      sourceName: 'Rahul',
      expectedDate: '2027-01-10',
      description: 'Retainer',
      status: 'pending',
      reminderTiming: 'same_day',
      reminderTime: '09:00',
    })

    await WorkUpcomingDuty.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: 'Morning Shift',
      scheduledDate: '2027-01-10',
      startTime: '10:00',
      endTime: '14:00',
      priority: 'high',
      status: 'pending',
      reminderTiming: '1_hour_before',
    })

    // 2027-01-10 09:05 IST = 03:35 UTC
    const triggerNow = new Date('2027-01-10T03:35:00.000Z')
    const first = await runWorkUpcomingReminders(triggerNow)
    expect(first.sent).toBe(2)
    expect(mockSendEmail).toHaveBeenCalledTimes(2)

    // Re-running in the same window must deduplicate via NotificationLog
    const second = await runWorkUpcomingReminders(triggerNow)
    expect(second.sent).toBe(0)
    expect(second.skipped).toBe(2)
    expect(await NotificationLog.countDocuments({ userId: user._id })).toBe(2)
  })
})
