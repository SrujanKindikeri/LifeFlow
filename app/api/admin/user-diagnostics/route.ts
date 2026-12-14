import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import UserSession, { HEARTBEAT_ACTIVE_MINUTES, HEARTBEAT_RECENT_MINUTES } from '@/models/UserSession'
import NotificationLog from '@/models/NotificationLog'
import SystemIssue from '@/models/SystemIssue'
import PushSubscription from '@/models/PushSubscription'
import { resolveSessionStatus } from '@/lib/session-tracking'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin({ skipActivityUpdate: true })
    await connectDB()

    const { searchParams } = req.nextUrl
    const q = searchParams.get('q')?.trim() ?? ''
    const statusFilter = searchParams.get('status') ?? 'all'
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '25', 10) || 25))
    const skip = (page - 1) * limit

    const now = new Date()
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const activeCutoff = new Date(now.getTime() - HEARTBEAT_ACTIVE_MINUTES * 60 * 1000)
    const idleCutoff = new Date(now.getTime() - HEARTBEAT_RECENT_MINUTES * 60 * 1000)

    const userFilter: Record<string, unknown> = {}
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      userFilter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } },
        { publicId: { $regex: escaped, $options: 'i' } },
      ]
    }

    // If filtering by live presence or issues, narrow candidate userIds first using indexed aggregations
    if (statusFilter === 'active') {
      const activeUserIds = await UserSession.distinct('userId', {
        status: { $nin: ['revoked', 'logged_out'] },
        lastSeenAt: { $gte: activeCutoff },
      })
      userFilter._id = { $in: activeUserIds }
    } else if (statusFilter === 'idle') {
      const [activeUserIds, recentUserIds] = await Promise.all([
        UserSession.distinct('userId', {
          status: { $nin: ['revoked', 'logged_out'] },
          lastSeenAt: { $gte: activeCutoff },
        }),
        UserSession.distinct('userId', {
          status: { $nin: ['revoked', 'logged_out'] },
          lastSeenAt: { $gte: idleCutoff },
        }),
      ])
      const activeSet = new Set(activeUserIds.map(String))
      const idleOnly = recentUserIds.filter((id) => !activeSet.has(String(id)))
      userFilter._id = { $in: idleOnly }
    } else if (statusFilter === 'issues') {
      const [issueUserIds, failedNotifUserIds] = await Promise.all([
        SystemIssue.distinct('userId', { status: 'open' }),
        NotificationLog.distinct('userId', {
          status: { $in: ['failed', 'dead_letter'] },
          createdAt: { $gte: since24h },
        }),
      ])
      userFilter._id = { $in: [...issueUserIds, ...failedNotifUserIds] }
    }

    const [users, total, totalUsersAll, activeUsersAll, idleUsersAll, openIssuesAll, failedNotifs24h, latestSchedLog] =
      await Promise.all([
        User.find(userFilter)
          .select('publicId name email accountStatus emailVerified createdAt')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean<Array<{
            _id: mongoose.Types.ObjectId
            publicId: string
            name: string
            email: string
            accountStatus?: string
            emailVerified?: boolean
            createdAt: Date
          }>>(),
        User.countDocuments(userFilter),
        User.countDocuments({}),
        UserSession.distinct('userId', {
          status: { $nin: ['revoked', 'logged_out'] },
          lastSeenAt: { $gte: activeCutoff },
        }).then((arr) => arr.length),
        UserSession.distinct('userId', {
          status: { $nin: ['revoked', 'logged_out'] },
          lastSeenAt: { $gte: idleCutoff, $lt: activeCutoff },
        }).then((arr) => arr.length),
        SystemIssue.countDocuments({ status: 'open' }).catch(() => 0),
        NotificationLog.countDocuments({
          status: { $in: ['failed', 'dead_letter'] },
          createdAt: { $gte: since24h },
        }).catch(() => 0),
        NotificationLog.findOne({})
          .sort({ updatedAt: -1 })
          .select('updatedAt')
          .lean<{ updatedAt?: Date } | null>()
          .catch(() => null),
      ])

    const userIds = users.map((u) => u._id)

    const [sessions, notifAgg, issueAgg, pushAgg] =
      userIds.length === 0
        ? [[], [], [], []]
        : await Promise.all([
            UserSession.find({ userId: { $in: userIds } })
              .sort({ lastSeenAt: -1 })
              .select('userId status lastSeenAt platform browser os deviceCategory appVersion syncStatus')
              .lean(),
            NotificationLog.aggregate<{
              _id: mongoose.Types.ObjectId
              failed24h: number
              sent24h: number
            }>([
              { $match: { userId: { $in: userIds }, createdAt: { $gte: since24h } } },
              {
                $group: {
                  _id: '$userId',
                  failed24h: {
                    $sum: { $cond: [{ $in: ['$status', ['failed', 'dead_letter']] }, 1, 0] },
                  },
                  sent24h: {
                    $sum: { $cond: [{ $in: ['$status', ['sent_to_smtp', 'delivered']] }, 1, 0] },
                  },
                },
              },
            ]).catch(() => []),
            SystemIssue.aggregate<{ _id: mongoose.Types.ObjectId; openCount: number }>([
              { $match: { userId: { $in: userIds }, status: 'open' } },
              { $group: { _id: '$userId', openCount: { $sum: 1 } } },
            ]).catch(() => []),
            PushSubscription.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
              { $match: { userId: { $in: userIds } } },
              { $group: { _id: '$userId', count: { $sum: 1 } } },
            ]).catch(() => []),
          ])

    const sessionsByUser = new Map<string, typeof sessions>()
    for (const s of sessions) {
      const key = String(s.userId)
      const list = sessionsByUser.get(key) ?? []
      list.push(s)
      sessionsByUser.set(key, list)
    }
    const notifMap = new Map(notifAgg.map((n) => [String(n._id), n]))
    const issueMap = new Map(issueAgg.map((i) => [String(i._id), i.openCount]))
    const pushMap = new Map(pushAgg.map((p) => [String(p._id), p.count]))

    const rows = users.map((u) => {
      const uid = String(u._id)
      const userSessions = sessionsByUser.get(uid) ?? []
      let presenceStatus: 'active' | 'idle' | 'inactive' | 'disconnected' | 'unknown' = 'unknown'
      let lastSeenAt: string | null = null
      let activeSessionCount = 0
      const platformSet = new Set<string>()
      let latestSync: {
        lastSyncAt: string | null
        pendingCount: number
        failedCount: number
        lastError: string | null
      } = { lastSyncAt: null, pendingCount: 0, failedCount: 0, lastError: null }

      for (const s of userSessions) {
        if (!lastSeenAt && s.lastSeenAt) {
          lastSeenAt = new Date(s.lastSeenAt).toISOString()
        }
        const resolved = resolveSessionStatus(s.status, s.lastSeenAt, now)
        if (resolved.status === 'active') {
          activeSessionCount += 1
          presenceStatus = 'active'
        } else if (resolved.status === 'idle' && presenceStatus !== 'active') {
          presenceStatus = 'idle'
        } else if (
          (resolved.status === 'expired' || resolved.status === 'logged_out' || resolved.status === 'revoked') &&
          presenceStatus === 'unknown'
        ) {
          presenceStatus = resolved.status === 'logged_out' ? 'disconnected' : 'inactive'
        }

        if (s.platform) platformSet.add(s.platform)
        else if (s.deviceCategory === 'mobile') platformSet.add('android')
        else if (s.deviceCategory === 'desktop') platformSet.add('web')

        if (!latestSync.lastSyncAt && s.syncStatus) {
          latestSync = {
            lastSyncAt: s.syncStatus.lastSyncAt ? new Date(s.syncStatus.lastSyncAt).toISOString() : null,
            pendingCount: s.syncStatus.pendingCount ?? 0,
            failedCount: s.syncStatus.failedCount ?? 0,
            lastError: s.syncStatus.lastError ?? null,
          }
        }
      }

      const notif = notifMap.get(uid)
      return {
        _id: uid,
        publicId: u.publicId,
        name: u.name,
        email: u.email,
        accountStatus: u.accountStatus ?? 'active',
        emailVerified: Boolean(u.emailVerified),
        createdAt: u.createdAt.toISOString(),
        presenceStatus,
        lastSeenAt,
        activeSessionCount,
        platforms: Array.from(platformSet),
        notificationHealth: {
          failed24h: notif?.failed24h ?? 0,
          sent24h: notif?.sent24h ?? 0,
          pushDevices: pushMap.get(uid) ?? 0,
        },
        syncHealth: latestSync,
        openIssuesCount: issueMap.get(uid) ?? 0,
      }
    })

    return NextResponse.json({
      generatedAt: now.toISOString(),
      thresholds: {
        activeMinutes: HEARTBEAT_ACTIVE_MINUTES,
        recentMinutes: HEARTBEAT_RECENT_MINUTES,
      },
      systemOverview: {
        totalUsers: totalUsersAll,
        activeUsers: activeUsersAll,
        idleUsers: idleUsersAll,
        inactiveUsers: Math.max(0, totalUsersAll - activeUsersAll - idleUsersAll),
        openIssues: openIssuesAll,
        failedNotifications24h: failedNotifs24h,
        schedulerLastRunAt: latestSchedLog?.updatedAt ? new Date(latestSchedLog.updatedAt).toISOString() : null,
      },
      users: rows,
      total,
      page,
      limit,
      hasMore: skip + rows.length < total,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
