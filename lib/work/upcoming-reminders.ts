import User from '@/models/User'
import NotificationLog from '@/models/NotificationLog'
import WorkExpectedEarning from '@/models/WorkExpectedEarning'
import WorkUpcomingDuty from '@/models/WorkUpcomingDuty'
import { createNotificationForUser } from '@/lib/createNotification'
import { getNotificationService } from '@/lib/notifications'
import { addDaysToYmd, getTodayDateInTimezone } from '@/lib/work/timetable-duty-parser'
import logger from '@/lib/logger'

function getLocalHourMinute(now: Date, timezone: string): { ymd: string; minutesOfDay: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const map: Record<string, string> = {}
    for (const p of parts) map[p.type] = p.value
    const h = Number(map.hour ?? '0') % 24
    const m = Number(map.minute ?? '0')
    return {
      ymd: `${map.year}-${map.month}-${map.day}`,
      minutesOfDay: h * 60 + m,
    }
  } catch {
    const ymd = getTodayDateInTimezone(now, 'UTC')
    return { ymd, minutesOfDay: now.getUTCHours() * 60 + now.getUTCMinutes() }
  }
}

function parseHhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

async function claimUpcomingNotificationKey(params: {
  userId: string
  key: string
  forDate: string
  preview: string
}): Promise<boolean> {
  try {
    await NotificationLog.create({
      key: params.key,
      userId: params.userId,
      type: 'WORK_UPCOMING_REMINDER',
      forDate: params.forDate,
      scheduledAt: new Date(),
      status: 'pending',
      contentPreview: params.preview.slice(0, 120),
    })
    return true
  } catch (err) {
    const code = (err as { code?: number })?.code
    if (code === 11000) return false
    throw err
  }
}

export async function runWorkUpcomingReminders(now = new Date()): Promise<{
  sent: number
  skipped: number
}> {
  const [earnings, duties] = await Promise.all([
    WorkExpectedEarning.find({ status: { $in: ['pending', 'overdue'] } }).lean(),
    WorkUpcomingDuty.find({ status: 'pending' }).lean(),
  ])

  if (earnings.length === 0 && duties.length === 0) {
    return { sent: 0, skipped: 0 }
  }

  const userIds = Array.from(
    new Set([
      ...earnings.map((e) => String(e.userId)),
      ...duties.map((d) => String(d.userId)),
    ]),
  )

  const users = await User.find({ _id: { $in: userIds }, accountStatus: 'active' })
    .select('_id name email emailVerified timezone notificationPreferences emailNotifications')
    .lean()
  const userMap = new Map(users.map((u) => [String(u._id), u]))

  const notifier = await getNotificationService()
  let sent = 0
  let skipped = 0

  for (const earning of earnings) {
    const user = userMap.get(String(earning.userId))
    if (!user) {
      skipped += 1
      continue
    }
    const tz = (user.timezone as string | undefined) || 'UTC'
    const { ymd, minutesOfDay } = getLocalHourMinute(now, tz)

    const isOverdue = earning.expectedDate < ymd
    if (isOverdue && earning.status === 'pending') {
      await WorkExpectedEarning.updateOne({ _id: earning._id }, { $set: { status: 'overdue' } })
    }

    if (earning.reminderTiming === 'none' && !isOverdue) continue

    let shouldTrigger = false
    let triggerTag = ''
    let title = ''
    let body = ''

    if (isOverdue) {
      if (minutesOfDay >= 9 * 60) {
        shouldTrigger = true
        triggerTag = `overdue:${ymd}`
        title = `Overdue Expected Earning: ${earning.sourceName}`
        body = `${earning.currency} ${(earning.amountMinor / 100).toLocaleString('en-IN')} from ${earning.sourceName} was expected on ${earning.expectedDate}.`
      }
    } else {
      const reminderDate =
        earning.reminderTiming === '1_day_before'
          ? addDaysToYmd(earning.expectedDate, -1)
          : earning.expectedDate
      const targetMin = parseHhMmToMinutes(earning.reminderTime || '09:00')
      const customOffset =
        earning.reminderTiming === 'custom' && typeof earning.customReminderMinutesBefore === 'number'
          ? earning.customReminderMinutesBefore
          : 0
      const effectiveMin = Math.max(0, targetMin - customOffset)

      if (ymd === reminderDate && minutesOfDay >= effectiveMin && minutesOfDay <= effectiveMin + 15) {
        shouldTrigger = true
        triggerTag = `due:${ymd}`
        title = `Expected Earning Reminder: ${earning.sourceName}`
        body = `${earning.currency} ${(earning.amountMinor / 100).toLocaleString('en-IN')} expected from ${earning.sourceName} on ${earning.expectedDate}.`
      }
    }

    if (!shouldTrigger) continue

    const key = `${user._id}:WORK_UPCOMING_REMINDER:earning:${earning._id}:${triggerTag}`
    const claimed = await claimUpcomingNotificationKey({
      userId: String(user._id),
      key,
      forDate: ymd,
      preview: body,
    })
    if (!claimed) {
      skipped += 1
      continue
    }

    await createNotificationForUser({
      userId: String(user._id),
      type: 'reminder',
      title,
      message: body,
      deepLink: '/app/work-earnings?tab=upcoming',
    }).catch(() => undefined)

    if (user.emailVerified && user.emailNotifications?.enabled !== false && user.email) {
      await notifier
        .send({
          to: user.email,
          subject: title,
          text: `${body}\n\nManage your Upcoming Earnings in LifeFlow Work & Earnings.`,
          category: 'work_upcoming',
        })
        .catch(() => undefined)
    }

    await NotificationLog.updateOne({ key }, { $set: { status: 'sent_to_smtp', sentAt: new Date() } })
    await WorkExpectedEarning.updateOne({ _id: earning._id }, { $set: { lastNotifiedKey: key } })
    sent += 1
  }

  for (const duty of duties) {
    if (duty.reminderTiming === 'none') continue
    const user = userMap.get(String(duty.userId))
    if (!user) {
      skipped += 1
      continue
    }
    const tz = (user.timezone as string | undefined) || 'UTC'
    const { ymd, minutesOfDay } = getLocalHourMinute(now, tz)

    const startMin = parseHhMmToMinutes(duty.startTime || '09:00')
    const offsetMin =
      duty.reminderTiming === '15_min_before'
        ? 15
        : duty.reminderTiming === '1_hour_before'
          ? 60
          : duty.reminderTiming === '1_day_before'
            ? 24 * 60
            : duty.customReminderMinutesBefore ?? 60

    let reminderYmd = duty.scheduledDate
    let reminderMin = startMin - offsetMin
    while (reminderMin < 0) {
      reminderMin += 24 * 60
      reminderYmd = addDaysToYmd(reminderYmd, -1)
    }

    if (ymd !== reminderYmd || minutesOfDay < reminderMin || minutesOfDay > reminderMin + 15) {
      continue
    }

    const key = `${user._id}:WORK_UPCOMING_REMINDER:duty:${duty._id}:${reminderYmd}`
    const title = `Upcoming Duty Reminder: ${duty.title}`
    const body = `${duty.title} is scheduled on ${duty.scheduledDate} at ${duty.startTime}${duty.location ? ` (${duty.location})` : ''}.`

    const claimed = await claimUpcomingNotificationKey({
      userId: String(user._id),
      key,
      forDate: ymd,
      preview: body,
    })
    if (!claimed) {
      skipped += 1
      continue
    }

    await createNotificationForUser({
      userId: String(user._id),
      type: 'reminder',
      title,
      message: body,
      deepLink: '/app/work-earnings?tab=upcoming',
    }).catch(() => undefined)

    if (user.emailVerified && user.emailNotifications?.enabled !== false && user.email) {
      await notifier
        .send({
          to: user.email,
          subject: title,
          text: `${body}\n\nView your schedule in LifeFlow Work & Earnings.`,
          category: 'work_upcoming',
        })
        .catch(() => undefined)
    }

    await NotificationLog.updateOne({ key }, { $set: { status: 'sent_to_smtp', sentAt: new Date() } })
    await WorkUpcomingDuty.updateOne({ _id: duty._id }, { $set: { lastNotifiedKey: key } })
    sent += 1
  }

  if (sent > 0) {
    logger.info('[work-upcoming-reminders] Dispatched reminders', { sent, skipped })
  }

  return { sent, skipped }
}
