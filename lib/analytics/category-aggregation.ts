import mongoose from 'mongoose'
import User from '@/models/User'
import FeatureUsageEvent, { type FeatureUsageCategory } from '@/models/FeatureUsageEvent'
import ModuleEvent from '@/models/ModuleEvent'
import NotificationLog from '@/models/NotificationLog'
import SystemIssue from '@/models/SystemIssue'
import { FEATURE_USAGE_CATALOG } from './feature-usage'
import { FEATURE_COLLECTION_SPECS, parseAnalyticsRange } from './admin-aggregation'

function sanitizeText(text: string | null | undefined): string | null {
  if (!text) return null
  return text
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/(mongodb(\+srv)?|smtps?|https?):\/\/[^@\s]+@/gi, '$1://[REDACTED]@')
    .slice(0, 400)
}

function mapModuleToCategoryAndFeature(mod: string): { category: FeatureUsageCategory; featureKey: string } {
  if (mod === 'expenses') return { category: 'expenses', featureKey: 'expenses' }
  if (mod === 'subscriptions') return { category: 'expenses', featureKey: 'subscriptions' }
  if (mod === 'budgets') return { category: 'expenses', featureKey: 'budgets' }
  if (mod === 'savings') return { category: 'expenses', featureKey: 'savings' }
  if (mod === 'money_records') return { category: 'expenses', featureKey: 'money_records' }
  if (mod === 'academic') return { category: 'academic', featureKey: 'academic_timetable' }
  return { category: 'personal', featureKey: mod || 'notes' }
}

function mapNotifTypeToCategory(type: string): { category: FeatureUsageCategory; featureKey: string } {
  const t = type.toUpperCase()
  if (t === 'SUBSCRIPTION_RENEWAL') return { category: 'expenses', featureKey: 'subscriptions' }
  if (t.startsWith('MONEY_')) return { category: 'expenses', featureKey: 'money_records' }
  if (t.includes('ACADEMIC')) return { category: 'academic', featureKey: 'academic_timetable' }
  if (t.includes('PROJECT')) return { category: 'personal', featureKey: 'projects' }
  if (t.includes('TASK')) return { category: 'personal', featureKey: 'tasks' }
  if (t.includes('HABIT')) return { category: 'personal', featureKey: 'habits' }
  return { category: 'personal', featureKey: 'tasks' }
}

export interface CategoryAnalyticsParams {
  category: FeatureUsageCategory
  preset?: string | null
  from?: string | null
  to?: string | null
  tzOffsetMinutes?: number
  search?: string
  featureFilter?: string
  issueOnly?: boolean
  issueType?: string
  issueStatus?: string
  page?: number
  limit?: number
}

interface CollectionUserStat {
  userId: string
  count: number
  lastAt: Date
}

interface CollectionDayStat {
  day: string
  count: number
  users: string[]
}

async function queryLiveCollectionForFeature(
  db: mongoose.mongo.Db,
  featureKey: string,
  fromDate: Date,
  toDate: Date,
  dayAgo: Date,
  weekAgo: Date,
  monthAgo: Date
): Promise<{
  totalCount: number
  completedCount: number
  userStats: CollectionUserStat[]
  dayStats: CollectionDayStat[]
  dauUsers: string[]
  wauUsers: string[]
  mauUsers: string[]
}> {
  const spec = FEATURE_COLLECTION_SPECS.find((s) => s.featureKey === featureKey)
  if (!spec) {
    return { totalCount: 0, completedCount: 0, userStats: [], dayStats: [], dauUsers: [], wauUsers: [], mauUsers: [] }
  }

  try {
    const dateField = spec.dateField ?? 'createdAt'
    const userField = spec.userField ?? 'userId'
    const baseFilter = spec.filter ?? {}
    const coll = db.collection(spec.collection)

    const [userAgg, dayAgg, dauRaw, wauRaw, mauRaw, completedCount] = await Promise.all([
      coll
        .aggregate<{ _id: unknown; count: number; lastAt: Date }>([
          { $match: { ...baseFilter, [dateField]: { $gte: fromDate, $lte: toDate } } },
          { $group: { _id: `$${userField}`, count: { $sum: 1 }, lastAt: { $max: `$${dateField}` } } },
        ])
        .toArray(),
      coll
        .aggregate<{ _id: string; count: number; users: unknown[] }>([
          { $match: { ...baseFilter, [dateField]: { $gte: fromDate, $lte: toDate } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: `$${dateField}` } },
              count: { $sum: 1 },
              users: { $addToSet: `$${userField}` },
            },
          },
        ])
        .toArray(),
      coll.distinct(userField, { ...baseFilter, [dateField]: { $gte: dayAgo, $lte: toDate } }),
      coll.distinct(userField, { ...baseFilter, [dateField]: { $gte: weekAgo, $lte: toDate } }),
      coll.distinct(userField, { ...baseFilter, [dateField]: { $gte: monthAgo, $lte: toDate } }),
      featureKey === 'tasks' || featureKey === 'projects'
        ? coll.countDocuments({ ...baseFilter, status: 'completed', [dateField]: { $gte: fromDate, $lte: toDate } })
        : featureKey === 'habits'
          ? coll.countDocuments({ ...baseFilter, [dateField]: { $gte: fromDate, $lte: toDate } })
          : Promise.resolve(0),
    ])

    let totalCount = 0
    const userStats: CollectionUserStat[] = []
    for (const u of userAgg) {
      if (!u._id) continue
      const cnt = Number(u.count || 0)
      totalCount += cnt
      userStats.push({
        userId: String(u._id),
        count: cnt,
        lastAt: u.lastAt instanceof Date ? u.lastAt : new Date(u.lastAt),
      })
    }

    const dayStats: CollectionDayStat[] = dayAgg
      .filter((d) => Boolean(d._id))
      .map((d) => ({
        day: d._id,
        count: Number(d.count || 0),
        users: (d.users || []).filter(Boolean).map((x) => String(x)),
      }))

    return {
      totalCount,
      completedCount: Number(completedCount || 0),
      userStats,
      dayStats,
      dauUsers: dauRaw.filter(Boolean).map((x) => String(x)),
      wauUsers: wauRaw.filter(Boolean).map((x) => String(x)),
      mauUsers: mauRaw.filter(Boolean).map((x) => String(x)),
    }
  } catch {
    return { totalCount: 0, completedCount: 0, userStats: [], dayStats: [], dauUsers: [], wauUsers: [], mauUsers: [] }
  }
}

export async function buildCategoryAnalytics(params: CategoryAnalyticsParams) {
  const { category } = params
  const range = parseAnalyticsRange({
    preset: params.preset,
    from: params.from,
    to: params.to,
    tzOffsetMinutes: params.tzOffsetMinutes,
  })

  const now = new Date()
  const dayAgo = new Date(now.getTime() - 86400_000)
  const weekAgo = new Date(now.getTime() - 7 * 86400_000)
  const monthAgo = new Date(now.getTime() - 30 * 86400_000)

  const categoryFeatures = FEATURE_USAGE_CATALOG.filter((f) => f.category === category)
  const page = Math.max(1, params.page ?? 1)
  const limit = Math.min(100, Math.max(1, params.limit ?? 25))
  const skip = (page - 1) * limit

  const db = mongoose.connection.db

  const [
    totalUsers,
    featureAgg,
    trendAgg,
    dauUsers,
    wauUsers,
    mauUsers,
    userUsageAgg,
    modFailAgg,
    sysIssuesRaw,
    notifFailRaw,
    liveCollectionResults,
  ] = await Promise.all([
    User.countDocuments({ accountStatus: { $ne: 'deleted' } }),
    FeatureUsageEvent.aggregate<{
      _id: string
      totalInteractions: number
      createdCount: number
      completedCount: number
      uniqueUsers: mongoose.Types.ObjectId[]
    }>([
      { $match: { category, timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: '$featureKey',
          totalInteractions: { $sum: 1 },
          createdCount: { $sum: { $cond: [{ $eq: ['$action', 'create'] }, 1, 0] } },
          completedCount: { $sum: { $cond: [{ $eq: ['$action', 'complete'] }, 1, 0] } },
          uniqueUsers: { $addToSet: '$userId' },
        },
      },
    ]),
    FeatureUsageEvent.aggregate<{
      _id: string
      interactions: number
      users: mongoose.Types.ObjectId[]
    }>([
      { $match: { category, timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$timestamp' } },
          interactions: { $sum: 1 },
          users: { $addToSet: '$userId' },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    FeatureUsageEvent.distinct('userId', { category, timestamp: { $gte: dayAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { category, timestamp: { $gte: weekAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { category, timestamp: { $gte: monthAgo, $lte: now } }),
    FeatureUsageEvent.aggregate<{
      _id: mongoose.Types.ObjectId
      totalInteractions: number
      lastActivityAt: Date
      features: string[]
    }>([
      { $match: { category, timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: '$userId',
          totalInteractions: { $sum: 1 },
          lastActivityAt: { $max: '$timestamp' },
          features: { $addToSet: '$featureKey' },
        },
      },
      { $sort: { totalInteractions: -1 } },
    ]),
    ModuleEvent.aggregate<{
      _id: { module: string; source: string }
      count: number
      users: mongoose.Types.ObjectId[]
    }>([
      { $match: { outcome: 'failure', createdAt: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: { module: '$module', source: '$source' },
          count: { $sum: 1 },
          users: { $addToSet: '$userId' },
        },
      },
    ]).catch(() => []),
    SystemIssue.find({
      category,
      timestamp: { $gte: range.fromDate, $lte: range.toDate },
    })
      .sort({ timestamp: -1 })
      .limit(200)
      .lean()
      .catch(() => []),
    NotificationLog.find({
      status: { $in: ['failed', 'dead_letter'] },
      createdAt: { $gte: range.fromDate, $lte: range.toDate },
    })
      .sort({ lastAttemptAt: -1, createdAt: -1 })
      .limit(200)
      .lean()
      .catch(() => []),
    db
      ? Promise.all(
          categoryFeatures.map(async (f) => ({
            featureKey: f.featureKey,
            data: await queryLiveCollectionForFeature(db, f.featureKey, range.fromDate, range.toDate, dayAgo, weekAgo, monthAgo),
          }))
        )
      : Promise.resolve([]),
  ])

  const featureStatsMap = new Map<
    string,
    {
      totalInteractions: number
      createdCount: number
      completedCount: number
      uniqueUserSet: Set<string>
      failedOps: number
      syncFailures: number
      notificationFailures: number
      issueUsers: Set<string>
    }
  >()

  for (const f of categoryFeatures) {
    featureStatsMap.set(f.featureKey, {
      totalInteractions: 0,
      createdCount: 0,
      completedCount: 0,
      uniqueUserSet: new Set<string>(),
      failedOps: 0,
      syncFailures: 0,
      notificationFailures: 0,
      issueUsers: new Set<string>(),
    })
  }

  const activeUserIdSet = new Set<string>()
  const dauUserSet = new Set<string>(dauUsers.map((x) => String(x)))
  const wauUserSet = new Set<string>(wauUsers.map((x) => String(x)))
  const mauUserSet = new Set<string>(mauUsers.map((x) => String(x)))

  // 1. Seed from FeatureUsageEvent
  for (const row of featureAgg) {
    const stat = featureStatsMap.get(row._id)
    for (const uid of row.uniqueUsers ?? []) {
      const s = String(uid)
      activeUserIdSet.add(s)
      stat?.uniqueUserSet.add(s)
    }
    if (stat) {
      stat.totalInteractions = Number(row.totalInteractions || 0)
      stat.createdCount = Number(row.createdCount || 0)
      stat.completedCount = Number(row.completedCount || 0)
    }
  }

  // 2. Merge live MongoDB collection records so existing user data syncs immediately
  const dayTrendMap = new Map<string, { eventCount: number; liveCount: number; users: Set<string> }>()
  for (const t of trendAgg) {
    dayTrendMap.set(t._id, {
      eventCount: Number(t.interactions || 0),
      liveCount: 0,
      users: new Set((t.users || []).map((x) => String(x))),
    })
  }

  const mergedUserMap = new Map<
    string,
    { totalInteractions: number; lastActivityAt: Date | null; features: Set<string>; featureMax: Map<string, number> }
  >()
  for (const u of userUsageAgg) {
    const uid = String(u._id)
    mergedUserMap.set(uid, {
      totalInteractions: Number(u.totalInteractions || 0),
      lastActivityAt: u.lastActivityAt || null,
      features: new Set(u.features || []),
      featureMax: new Map(),
    })
  }

  for (const { featureKey, data: live } of liveCollectionResults) {
    const stat = featureStatsMap.get(featureKey)
    if (stat) {
      stat.totalInteractions = Math.max(stat.totalInteractions, live.totalCount)
      stat.createdCount = Math.max(stat.createdCount, live.totalCount)
      stat.completedCount = Math.max(stat.completedCount, live.completedCount)
      for (const u of live.userStats) {
        stat.uniqueUserSet.add(u.userId)
        activeUserIdSet.add(u.userId)
      }
    }
    for (const u of live.dauUsers) dauUserSet.add(u)
    for (const u of live.wauUsers) wauUserSet.add(u)
    for (const u of live.mauUsers) mauUserSet.add(u)

    for (const u of live.userStats) {
      const existing = mergedUserMap.get(u.userId)
      if (!existing) {
        mergedUserMap.set(u.userId, {
          totalInteractions: u.count,
          lastActivityAt: u.lastAt,
          features: new Set([featureKey]),
          featureMax: new Map([[featureKey, u.count]]),
        })
      } else {
        existing.features.add(featureKey)
        const prev = existing.featureMax.get(featureKey) ?? 0
        if (u.count > prev) {
          existing.totalInteractions += u.count - prev
          existing.featureMax.set(featureKey, u.count)
        }
        if (!existing.lastActivityAt || u.lastAt > existing.lastActivityAt) {
          existing.lastActivityAt = u.lastAt
        }
      }
    }

    for (const d of live.dayStats) {
      const existing = dayTrendMap.get(d.day)
      if (!existing) {
        dayTrendMap.set(d.day, { eventCount: 0, liveCount: d.count, users: new Set(d.users) })
      } else {
        existing.liveCount += d.count
        for (const uid of d.users) existing.users.add(uid)
      }
    }
  }

  const userIssueCountMap = new Map<string, number>()
  const bumpUserIssue = (uid: string | null | undefined) => {
    if (!uid) return
    userIssueCountMap.set(uid, (userIssueCountMap.get(uid) ?? 0) + 1)
  }

  for (const m of modFailAgg) {
    const mapped = mapModuleToCategoryAndFeature(String(m._id?.module || ''))
    if (mapped.category !== category) continue
    const stat = featureStatsMap.get(mapped.featureKey)
    const cnt = Number(m.count || 0)
    if (stat) {
      stat.failedOps += cnt
      if (m._id?.source === 'sync') stat.syncFailures += cnt
      for (const uid of m.users ?? []) {
        const s = String(uid)
        stat.issueUsers.add(s)
        bumpUserIssue(s)
      }
    }
  }

  for (const iss of sysIssuesRaw) {
    const uid = iss.userId ? String(iss.userId) : null
    bumpUserIssue(uid)
    const stat = featureStatsMap.get(iss.featureKey)
    if (stat) {
      stat.failedOps += 1
      if (iss.issueType === 'sync_failure') stat.syncFailures += 1
      if (uid) stat.issueUsers.add(uid)
    }
  }

  const categoryNotifFails = notifFailRaw.filter(
    (n) => mapNotifTypeToCategory(String(n.type || '')).category === category
  )
  for (const n of categoryNotifFails) {
    const uid = n.userId ? String(n.userId) : null
    bumpUserIssue(uid)
    const mapped = mapNotifTypeToCategory(String(n.type || ''))
    const stat = featureStatsMap.get(mapped.featureKey)
    if (stat) {
      stat.notificationFailures += 1
      if (uid) stat.issueUsers.add(uid)
    }
  }

  let totalInteractions = 0
  const features = categoryFeatures
    .map((f) => {
      const s = featureStatsMap.get(f.featureKey)!
      const uniqueUsers = s.uniqueUserSet.size
      totalInteractions += s.totalInteractions
      return {
        featureKey: f.featureKey,
        label: f.label,
        uniqueUsers,
        totalInteractions: s.totalInteractions,
        createdCount: s.createdCount,
        completedCount: s.completedCount,
        adoptionPct: totalUsers > 0 ? Math.round((uniqueUsers / totalUsers) * 1000) / 10 : 0,
        failedOps: s.failedOps,
        syncFailures: s.syncFailures,
        notificationFailures: s.notificationFailures,
        usersWithIssues: s.issueUsers.size,
      }
    })
    .sort((a, b) => b.totalInteractions - a.totalInteractions)

  const mostUsedFeature = features[0]?.totalInteractions ? features[0] : null
  const leastUsedFeature = features.length > 0 ? features[features.length - 1] : null

  const allUserIds = Array.from(
    new Set([
      ...Array.from(mergedUserMap.keys()),
      ...Array.from(userIssueCountMap.keys()),
    ])
  ).filter((id) => mongoose.Types.ObjectId.isValid(id))

  const userDocs = allUserIds.length > 0
    ? await User.find({ _id: { $in: allUserIds } })
        .select('publicId name email accountStatus')
        .lean()
    : []
  const userMap = new Map(userDocs.map((u) => [String(u._id), u]))

  const featureLabelMap = new Map(categoryFeatures.map((f) => [f.featureKey, f.label]))

  let userRows = Array.from(mergedUserMap.entries())
    .map(([uid, u]) => {
      const doc = userMap.get(uid)
      if (!doc) return null
      const featArr = Array.from(u.features)
      const featList = featArr.map((fk) => featureLabelMap.get(fk) || fk)
      return {
        userId: uid,
        lifeFlowId: doc.publicId || 'LF-UNKNOWN',
        userName: doc.name || 'Unknown User',
        userEmail: doc.email || '',
        accountStatus: doc.accountStatus || 'active',
        featuresUsed: featArr,
        topFeature: featList[0] || '—',
        totalInteractions: u.totalInteractions,
        lastActivityAt: u.lastActivityAt ? u.lastActivityAt.toISOString() : null,
        issuesDetected: userIssueCountMap.get(uid) ?? 0,
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => b.totalInteractions - a.totalInteractions)

  if (params.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase()
    userRows = userRows.filter(
      (r) =>
        r.lifeFlowId.toLowerCase().includes(q) ||
        r.userName.toLowerCase().includes(q) ||
        r.userEmail.toLowerCase().includes(q)
    )
  }
  if (params.featureFilter && params.featureFilter !== 'all') {
    userRows = userRows.filter((r) => r.featuresUsed.includes(params.featureFilter!))
  }
  if (params.issueOnly) {
    userRows = userRows.filter((r) => r.issuesDetected > 0)
  }

  const totalUserRows = userRows.length
  const paginatedUsers = userRows.slice(skip, skip + limit)

  let issues = [
    ...sysIssuesRaw.map((iss) => {
      const doc = iss.userId ? userMap.get(String(iss.userId)) : undefined
      return {
        issueId: String(iss._id),
        source: 'system_issue' as const,
        scope: iss.scope,
        lifeFlowId: iss.lifeFlowId || doc?.publicId || null,
        userName: doc?.name || (iss.scope === 'global' ? 'Global Infrastructure' : 'Unknown User'),
        category,
        featureKey: iss.featureKey,
        featureLabel: featureLabelMap.get(iss.featureKey) || iss.featureKey,
        issueType: iss.issueType,
        failureReason: sanitizeText(iss.failureReason),
        status: iss.status,
        resolutionNote: iss.resolutionNote || null,
        timestamp: (iss.timestamp || iss.createdAt)?.toISOString?.() ?? new Date().toISOString(),
      }
    }),
    ...categoryNotifFails.map((n) => {
      const doc = n.userId ? userMap.get(String(n.userId)) : undefined
      const mapped = mapNotifTypeToCategory(String(n.type || ''))
      return {
        issueId: String(n._id),
        source: 'notification' as const,
        scope: 'user' as const,
        lifeFlowId: doc?.publicId || null,
        userName: doc?.name || 'Unknown User',
        category,
        featureKey: mapped.featureKey,
        featureLabel: featureLabelMap.get(mapped.featureKey) || mapped.featureKey,
        issueType: n.channel === 'email' ? 'email_delivery_error' : 'push_notification_error',
        failureReason: sanitizeText(n.errorMessage) || 'Notification delivery failed',
        status: 'open' as const,
        resolutionNote: null,
        timestamp: (n.lastAttemptAt || n.createdAt)?.toISOString?.() ?? new Date().toISOString(),
      }
    }),
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())

  if (params.issueType && params.issueType !== 'all') {
    issues = issues.filter((i) => i.issueType === params.issueType)
  }
  if (params.issueStatus && params.issueStatus !== 'all') {
    issues = issues.filter((i) => i.status === params.issueStatus)
  }
  if (params.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase()
    issues = issues.filter(
      (i) =>
        (i.lifeFlowId && i.lifeFlowId.toLowerCase().includes(q)) ||
        i.userName.toLowerCase().includes(q)
    )
  }

  const trend = Array.from(dayTrendMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, val]) => ({
      day,
      totalInteractions: Math.max(val.eventCount, val.liveCount),
      activeUsers: val.users.size,
    }))

  return {
    category,
    range,
    overview: {
      totalUsers,
      activeUsers: activeUserIdSet.size,
      totalInteractions,
      usagePct: totalUsers > 0 ? Math.round((activeUserIdSet.size / totalUsers) * 1000) / 10 : 0,
      usersExperiencingIssues: userIssueCountMap.size,
      dau: dauUserSet.size,
      wau: wauUserSet.size,
      mau: mauUserSet.size,
      mostUsedFeature,
      leastUsedFeature,
    },
    features,
    trend,
    users: paginatedUsers,
    userPagination: {
      page,
      limit,
      total: totalUserRows,
      totalPages: Math.max(1, Math.ceil(totalUserRows / limit)),
    },
    issues: issues.slice(0, 50),
  }
}
