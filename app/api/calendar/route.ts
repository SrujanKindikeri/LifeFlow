/**
 * GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&q=...&category=...&tz=...
 *
 * Returns unified timeline items from all sources for a given date range:
 *   CalendarEvents (with recurring series expansion + occurrence exclusions/overrides),
 *   Tasks (including virtual recurring instances without duplicating DB docs),
 *   Habits (completion status), MoneyRecords (due), GroupBills, Subscriptions,
 *   Goals (target date), Projects (due date), plus overdue/unscheduled tasks,
 *   upcoming items, and reminder delivery statuses.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import CalendarEvent from '@/models/CalendarEvent'
import Task from '@/models/Task'
import HabitLog from '@/models/HabitLog'
import Habit from '@/models/Habit'
import MoneyRecord from '@/models/MoneyRecord'
import GroupBill from '@/models/GroupBill'
import Subscription from '@/models/Subscription'
import Goal from '@/models/Goal'
import Project from '@/models/Project'
import User from '@/models/User'
import NotificationLog from '@/models/NotificationLog'
import {
  addDaysYmd,
  expandCalendarEventOccurrences,
  expandTaskOccurrenceDates,
  formatYmdInTimezone,
  isValidIanaTimezone,
  isValidYmd,
  SOURCE_COLORS,
  type UnifiedCalendarItem,
} from '@/lib/calendar/engine'

export interface CalendarEvent {
  occurrenceId: string
  date: string
  endDate?: string
  type: 'calendar_event' | 'task' | 'habit' | 'money' | 'group_bill' | 'subscription' | 'goal' | 'project'
  category?: string
  id: string
  title: string
  description?: string
  location?: string
  startTime?: string
  endTime?: string
  allDay?: boolean
  timezone?: string
  color?: string
  status?: string
  overdue?: boolean
  isRecurring?: boolean
  recurrence?: UnifiedCalendarItem['recurrence']
  occurrenceDate?: string
  seriesMasterId?: string | null
  reminderMinutesBefore?: number[]
  lastReminderStatus?: string | null
  attendees?: UnifiedCalendarItem['attendees']
  metadata?: Record<string, unknown>
}

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const userDoc = await User.findById(userId).select('timezone').lean()
    const requestedTz = req.nextUrl.searchParams.get('tz') ?? ''
    const userTz = isValidIanaTimezone(requestedTz)
      ? requestedTz
      : userDoc?.timezone && isValidIanaTimezone(userDoc.timezone)
        ? userDoc.timezone
        : 'Asia/Kolkata'

    const todayStr = formatYmdInTimezone(new Date(), userTz)
    const defaultFrom = `${todayStr.slice(0, 7)}-01`
    const { searchParams } = req.nextUrl

    const rawFrom = searchParams.get('from') ?? defaultFrom
    const from = isValidYmd(rawFrom) ? rawFrom : defaultFrom
    const rawTo = searchParams.get('to')
    const to =
      rawTo && isValidYmd(rawTo) && rawTo >= from
        ? rawTo
        : (() => {
            const [y, m] = from.split('-').map(Number)
            const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
            return `${from.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`
          })()

    const q = (searchParams.get('q') ?? '').trim().toLowerCase()
    const categoryFilter = (searchParams.get('category') ?? 'all').trim().toLowerCase()

    const [
      calendarEvents,
      tasks,
      overdueTasksRaw,
      unscheduledTasksRaw,
      habits,
      habitLogs,
      moneyRecords,
      groupBills,
      subscriptions,
      goals,
      projects,
      recentNotifLogs,
    ] = await Promise.all([
      CalendarEvent.find({
        userId,
        $or: [
          { 'recurrence.frequency': { $ne: 'none' }, startDate: { $lte: to } },
          { startDate: { $lte: to }, endDate: { $gte: from } },
        ],
      }).lean(),
      Task.find({
        userId,
        $or: [
          { dueDate: { $gte: from, $lte: to } },
          { recurring: { $in: ['daily', 'weekly', 'monthly'] }, completed: false, dueDate: { $lte: to, $ne: '' } },
        ],
      }).lean(),
      Task.find({
        userId,
        completed: false,
        dueDate: { $lt: todayStr, $nin: ['', null] },
      })
        .sort({ dueDate: 1, priority: -1 })
        .limit(50)
        .lean(),
      Task.find({
        userId,
        completed: false,
        $or: [{ dueDate: { $exists: false } }, { dueDate: null }, { dueDate: '' }],
      })
        .sort({ priority: -1, createdAt: -1 })
        .limit(50)
        .lean(),
      Habit.find({ userId }).lean(),
      HabitLog.find({ userId, date: { $gte: from, $lte: to } }).lean(),
      MoneyRecord.find({ userId, dueDate: { $gte: from, $lte: to } }).lean(),
      GroupBill.find({ userId, date: { $gte: from, $lte: to } }).lean(),
      Subscription.find({ userId, status: 'active', nextBillingDate: { $gte: from, $lte: to } }).lean(),
      Goal.find({ userId, targetDate: { $gte: from, $lte: to } }).lean(),
      Project.find({ userId, dueDate: { $gte: from, $lte: to } }).lean(),
      NotificationLog.find({
        userId,
        type: { $in: ['CALENDAR_REMINDER', 'TASK_DUE_SOON'] },
        relatedEntityId: { $ne: null },
      })
        .sort({ scheduledAt: -1 })
        .limit(100)
        .select('relatedEntityId status scheduledAt sentAt')
        .lean(),
    ])

    const deliveryStatusByEntity = new Map<string, { status: string; scheduledAt: string; sentAt: string | null }>()
    for (const log of recentNotifLogs) {
      const eid = log.relatedEntityId
      if (!eid || deliveryStatusByEntity.has(eid)) continue
      deliveryStatusByEntity.set(eid, {
        status: log.status,
        scheduledAt: log.scheduledAt.toISOString(),
        sentAt: log.sentAt ? log.sentAt.toISOString() : null,
      })
    }

    const events: CalendarEvent[] = []
    const seenOccurrenceIds = new Set<string>()
    const pushItem = (item: CalendarEvent) => {
      if (seenOccurrenceIds.has(item.occurrenceId)) return
      seenOccurrenceIds.add(item.occurrenceId)
      events.push(item)
    }

    // 1. Dedicated Calendar Events (with recurring expansion)
    for (const ev of calendarEvents) {
      const evId = ev._id.toString()
      const logDelivery = deliveryStatusByEntity.get(evId)
      const expanded = expandCalendarEventOccurrences(
        {
          _id: evId,
          userId: ev.userId.toString(),
          title: ev.title,
          description: ev.description,
          category: ev.category,
          color: ev.color,
          location: ev.location,
          startDate: ev.startDate,
          endDate: ev.endDate,
          startTime: ev.startTime,
          endTime: ev.endTime,
          allDay: ev.allDay,
          timezone: ev.timezone,
          attendees: ev.attendees?.map((a) => ({
            name: a.name,
            email: a.email,
            personId: a.personId?.toString(),
            lifeFlowId: a.lifeFlowId,
          })),
          recurrence: ev.recurrence,
          excludedDates: ev.excludedDates,
          seriesMasterId: ev.seriesMasterId?.toString() ?? null,
          occurrenceDate: ev.occurrenceDate ?? null,
          reminderMinutesBefore: ev.reminderMinutesBefore,
          remindersSent: ev.remindersSent,
          lastReminderStatus: ev.lastReminderStatus ?? logDelivery?.status ?? null,
        },
        from,
        to,
      )
      for (const occ of expanded) {
        pushItem({
          ...occ,
          status: ev.category === 'deadline' && occ.date < todayStr ? 'overdue' : undefined,
          overdue: ev.category === 'deadline' && occ.date < todayStr,
          metadata: {
            category: occ.category,
            location: occ.location,
            serverRevision: ev.serverRevision ?? 0,
            lastReminderAt: ev.lastReminderAt?.toISOString() ?? null,
          },
        })
      }
    }

    // 2. Tasks (direct dueDate + expanded incomplete recurring instances)
    for (const t of tasks) {
      const tid = t._id.toString()
      const occDates = expandTaskOccurrenceDates(
        { _id: tid, dueDate: t.dueDate, completed: t.completed, recurring: t.recurring },
        from,
        to,
      )
      for (const occDate of occDates) {
        const isOverdue = !t.completed && occDate < todayStr
        pushItem({
          occurrenceId: `task::${tid}::${occDate}`,
          date: occDate,
          endDate: occDate,
          type: 'task',
          category: 'task',
          id: tid,
          title: t.title,
          description: t.description,
          startTime: t.dueTime || undefined,
          allDay: !t.dueTime,
          timezone: userTz,
          color: isOverdue ? '#dc2626' : SOURCE_COLORS.task,
          status: t.completed ? 'completed' : isOverdue ? 'overdue' : 'pending',
          overdue: isOverdue,
          isRecurring: Boolean(t.recurring && t.recurring !== 'none'),
          lastReminderStatus: deliveryStatusByEntity.get(tid)?.status ?? null,
          metadata: {
            priority: t.priority,
            recurring: t.recurring,
            dueTime: t.dueTime ?? null,
            completed: t.completed,
            projectId: t.projectId?.toString() ?? null,
            serverRevision: t.serverRevision ?? 0,
          },
        })
      }
    }

    // 3. Habit completions
    const habitMap = new Map(habits.map((h) => [h._id.toString(), h]))
    const logMap = new Map<string, Set<string>>()
    for (const l of habitLogs) {
      if (!logMap.has(l.date)) logMap.set(l.date, new Set())
      if (l.completed) logMap.get(l.date)!.add(l.habitId.toString())
    }
    for (const [date, completed] of logMap.entries()) {
      for (const habitId of completed) {
        const habit = habitMap.get(habitId)
        if (habit) {
          pushItem({
            occurrenceId: `habit::${habitId}::${date}`,
            date,
            type: 'habit',
            category: 'habit',
            id: habitId,
            title: `${habit.icon} ${habit.name}`,
            allDay: true,
            color: SOURCE_COLORS.habit,
            status: 'completed',
          })
        }
      }
    }

    // 4. Money due dates
    for (const r of moneyRecords) {
      if (r.dueDate) {
        const isOverdue = r.status !== 'paid' && r.dueDate < todayStr
        pushItem({
          occurrenceId: `money::${r._id.toString()}::${r.dueDate}`,
          date: r.dueDate,
          type: 'money',
          category: 'money',
          id: r._id.toString(),
          title: r.direction === 'given' ? `${r.person.name} owes you` : `You owe ${r.person.name}`,
          allDay: true,
          color: isOverdue ? '#dc2626' : SOURCE_COLORS.money,
          status: r.status,
          overdue: isOverdue,
        })
      }
    }

    // 5. Group Bills
    for (const b of groupBills) {
      pushItem({
        occurrenceId: `group_bill::${b._id.toString()}::${b.date}`,
        date: b.date,
        type: 'group_bill',
        category: 'group_bill',
        id: b._id.toString(),
        title: b.name,
        allDay: true,
        color: SOURCE_COLORS.group_bill,
        metadata: { total: b.total, peopleCount: b.people.length },
      })
    }

    // 6. Subscriptions
    for (const s of subscriptions) {
      pushItem({
        occurrenceId: `subscription::${s._id.toString()}::${s.nextBillingDate}`,
        date: s.nextBillingDate,
        type: 'subscription',
        category: 'subscription',
        id: s._id.toString(),
        title: `${s.serviceName} renewal`,
        allDay: true,
        color: SOURCE_COLORS.subscription,
        metadata: { amountMinor: s.amountMinor, billingCycle: s.billingCycle },
      })
    }

    // 7. Goal deadlines
    for (const g of goals) {
      if (g.targetDate) {
        const isOverdue = g.status === 'active' && g.targetDate < todayStr
        pushItem({
          occurrenceId: `goal::${g._id.toString()}::${g.targetDate}`,
          date: g.targetDate,
          type: 'goal',
          category: 'goal',
          id: g._id.toString(),
          title: `Goal: ${g.title}`,
          allDay: true,
          color: SOURCE_COLORS.goal,
          status: g.status,
          overdue: isOverdue,
        })
      }
    }

    // 8. Project deadlines
    for (const p of projects) {
      if (p.dueDate) {
        const isOverdue = p.status !== 'completed' && p.status !== 'archived' && p.dueDate < todayStr
        pushItem({
          occurrenceId: `project::${p._id.toString()}::${p.dueDate}`,
          date: p.dueDate,
          type: 'project',
          category: 'project',
          id: p._id.toString(),
          title: `Project: ${p.title}`,
          allDay: true,
          color: p.color || SOURCE_COLORS.project,
          status: p.status,
          overdue: isOverdue,
        })
      }
    }

    // Apply search & category filtering consistently
    const filteredEvents = events.filter((e) => {
      if (categoryFilter && categoryFilter !== 'all') {
        if (categoryFilter === 'money_all') {
          if (!['money', 'group_bill', 'subscription'].includes(e.type)) return false
        } else if (categoryFilter === 'goals_projects') {
          if (!['goal', 'project'].includes(e.type)) return false
        } else if (e.type !== categoryFilter && (e.category ?? '').toLowerCase() !== categoryFilter) {
          return false
        }
      }
      if (q) {
        const hay = `${e.title} ${e.description ?? ''} ${e.location ?? ''} ${e.category ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    filteredEvents.sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date)
      if (dateCmp !== 0) return dateCmp
      if (a.allDay && !b.allDay) return -1
      if (!a.allDay && b.allDay) return 1
      return (a.startTime ?? '').localeCompare(b.startTime ?? '')
    })

    const byDate: Record<string, CalendarEvent[]> = {}
    for (const e of filteredEvents) {
      if (!byDate[e.date]) byDate[e.date] = []
      byDate[e.date].push(e)
    }

    const upcomingHorizon = addDaysYmd(todayStr, 14)
    const upcoming = filteredEvents
      .filter((e) => e.date >= todayStr && e.date <= upcomingHorizon && e.status !== 'completed')
      .slice(0, 20)

    const overdueTasks = overdueTasksRaw.map((t) => ({
      _id: t._id.toString(),
      title: t.title,
      priority: t.priority,
      dueDate: t.dueDate,
      dueTime: t.dueTime,
      recurring: t.recurring,
    }))

    const unscheduledTasks = unscheduledTasksRaw.map((t) => ({
      _id: t._id.toString(),
      title: t.title,
      priority: t.priority,
      dueDate: t.dueDate,
      dueTime: t.dueTime,
      recurring: t.recurring,
    }))

    return NextResponse.json({
      events: filteredEvents,
      byDate,
      from,
      to,
      today: todayStr,
      timezone: userTz,
      upcoming,
      overdueTasks,
      unscheduledTasks,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[calendar GET]', error)
    return NextResponse.json({ error: 'Failed to fetch calendar data' }, { status: 500 })
  }
}
