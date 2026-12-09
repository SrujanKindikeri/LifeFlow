import mongoose from 'mongoose'
import User from '@/models/User'
import FeatureUsageEvent, { type FeatureUsageCategory } from '@/models/FeatureUsageEvent'
import AnalyticsEvent from '@/models/AnalyticsEvent'
import ModuleEvent from '@/models/ModuleEvent'
import NotificationLog from '@/models/NotificationLog'
import SystemIssue from '@/models/SystemIssue'
import { FEATURE_USAGE_CATALOG, type FeatureCatalogEntry } from './feature-usage'

export type DatePreset = 'today' | '7d' | '30d' | '90d' | 'custom'

export interface ParsedAnalyticsRange {
  preset: DatePreset
  fromDate: Date
  toDate: Date
  prevFromDate: Date
  prevToDate: Date
  days: number
  fromIso: string
  toIso: string
  prevFromIso: string
  prevToIso: string
}

export function parseAnalyticsRange(params: {
  preset?: string | null
  from?: string | null
  to?: string | null
  tzOffsetMinutes?: number
}): ParsedAnalyticsRange {
  const now = new Date()
  const tzOffsetMs = Number.isFinite(params.tzOffsetMinutes)
    ? (params.tzOffsetMinutes as number) * 60_000
    : 0

  const presetRaw = (params.preset ?? '30d').toLowerCase()
  const preset: DatePreset =
    presetRaw === 'today' ||
    presetRaw === '7d' ||
    presetRaw === '30d' ||
    presetRaw === '90d' ||
    presetRaw === 'custom'
      ? presetRaw
      : '30d'

  let fromDate: Date
  let toDate: Date = now

  if (preset === 'custom' && params.from && params.to) {
    const f = new Date(`${params.from}T00:00:00.000Z`)
    const t = new Date(`${params.to}T23:59:59.999Z`)
    if (!Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime()) && f <= t) {
      fromDate = new Date(f.getTime() + tzOffsetMs)
      toDate = new Date(t.getTime() + tzOffsetMs)
    } else {
      fromDate = new Date(now.getTime() - 30 * 86400_000)
    }
  } else if (preset === 'today') {
    const localNow = new Date(now.getTime() - tzOffsetMs)
    const dayStartUtc = new Date(
      Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate(), 0, 0, 0, 0)
    )
    fromDate = new Date(dayStartUtc.getTime() + tzOffsetMs)
  } else {
    const daysMap: Record<'7d' | '30d' | '90d', number> = { '7d': 7, '30d': 30, '90d': 90 }
    const d = daysMap[preset === 'custom' ? '30d' : preset]
    fromDate = new Date(now.getTime() - d * 86400_000)
  }

  const spanMs = Math.max(60_000, toDate.getTime() - fromDate.getTime())
  const days = Math.max(1, Math.ceil(spanMs / 86400_000))
  const prevToDate = new Date(fromDate.getTime() - 1)
  const prevFromDate = new Date(prevToDate.getTime() - spanMs)

  return {
    preset,
    fromDate,
    toDate,
    prevFromDate,
    prevToDate,
    days,
    fromIso: fromDate.toISOString(),
    toIso: toDate.toISOString(),
    prevFromIso: prevFromDate.toISOString(),
    prevToIso: prevToDate.toISOString(),
  }
}

interface CollectionMetricSpec {
  featureKey: string
  collection: string
  filter?: Record<string, unknown>
  userField?: string
  dateField?: string
}

export const FEATURE_COLLECTION_SPECS: CollectionMetricSpec[] = [
  // Personal
  { featureKey: 'notes', collection: 'notes', filter: { deleted: { $ne: true } } },
  { featureKey: 'tasks', collection: 'tasks' },
  { featureKey: 'habits', collection: 'habitlogs' },
  { featureKey: 'projects', collection: 'projects' },
  { featureKey: 'calendar', collection: 'calendarevents', filter: { deletedAt: null } },
  { featureKey: 'vault', collection: 'vaultdocuments', filter: { deletedAt: null } },
  { featureKey: 'drafts', collection: 'drafts' },
  { featureKey: 'weekly_planning', collection: 'goals' },
  // Expenses
  { featureKey: 'expenses', collection: 'expenses' },
  { featureKey: 'subscriptions', collection: 'subscriptions' },
  { featureKey: 'budgets', collection: 'budgets' },
  { featureKey: 'savings', collection: 'savingsgoals' },
  { featureKey: 'money_records', collection: 'moneyrecords' },
  { featureKey: 'people', collection: 'people' },
  // Academic
  { featureKey: 'academic_timetable', collection: 'academictimetableentries' },
  { featureKey: 'academic_attendance', collection: 'attendancesessions' },
  { featureKey: 'academic_assignments', collection: 'academicassignments' },
  { featureKey: 'academic_exams', collection: 'academicexams' },
  { featureKey: 'academic_grades', collection: 'academicgrades' },
  { featureKey: 'academic_study', collection: 'studysessions' },
  { featureKey: 'academic_flashcards', collection: 'flashcarddecks' },
  { featureKey: 'academic_career', collection: 'careeritems' },
  { featureKey: 'academic_placement', collection: 'placementapplications' },
]

async function aggregateCollectionInWindow(
  db: mongoose.mongo.Db,
  spec: CollectionMetricSpec,
  fromDate: Date,
  toDate: Date
): Promise<{ count: number; userIds: string[] }> {
  try {
    const dateField = spec.dateField ?? 'createdAt'
    const userField = spec.userField ?? 'userId'
    const match: Record<string, unknown> = {
      ...(spec.filter ?? {}),
      [dateField]: { $gte: fromDate, $lte: toDate },
    }
    const [res] = await db
      .collection(spec.collection)
      .aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            users: { $addToSet: `$${userField}` },
          },
        },
      ])
      .toArray()
    if (!res) return { count: 0, userIds: [] }
    const userIds = Array.isArray(res.users)
      ? res.users.filter(Boolean).map((id: unknown) => String(id))
      : []
    return { count: Number(res.count ?? 0), userIds }
  } catch {
    return { count: 0, userIds: [] }
  }
}

export async function buildFeatureUsageAnalytics(range: ParsedAnalyticsRange) {
  const db = mongoose.connection.db
  if (!db) {
    throw new Error('Database connection not ready')
  }

  const now = new Date()
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

  // ── 1. User population & DAU/WAU/MAU ─────────────────────────────────────
  const [
    totalRegisteredUsers,
    activeAccountUsers,
    dauUsers,
    wauUsers,
    mauUsers,
    eventAggCurrent,
    eventAggPrev,
    dailyTrendAgg,
    userEngagementAgg,
    enabledFeatureStats,
  ] = await Promise.all([
    User.countDocuments({ accountStatus: { $ne: 'deleted' } }),
    User.countDocuments({ accountStatus: 'active' }),
    FeatureUsageEvent.distinct('userId', { timestamp: { $gte: dayAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { timestamp: { $gte: weekAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { timestamp: { $gte: monthAgo, $lte: now } }),
    // Current window FeatureUsageEvent grouped by featureKey
    FeatureUsageEvent.aggregate([
      { $match: { timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: '$featureKey',
          interactions: { $sum: 1 },
          users: { $addToSet: '$userId' },
        },
      },
    ]),
    // Previous window FeatureUsageEvent grouped by featureKey
    FeatureUsageEvent.aggregate([
      { $match: { timestamp: { $gte: range.prevFromDate, $lte: range.prevToDate } } },
      {
        $group: {
          _id: '$featureKey',
          interactions: { $sum: 1 },
        },
      },
    ]),
    // Daily active users + interactions trend
    FeatureUsageEvent.aggregate([
      { $match: { timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: {
            day: { $dateToString: { format: '%Y-%m-%d', date: '$timestamp' } },
            category: '$category',
          },
          interactions: { $sum: 1 },
          users: { $addToSet: '$userId' },
        },
      },
      { $sort: { '_id.day': 1 } },
    ]),
    // Per-user feature count distribution
    FeatureUsageEvent.aggregate([
      { $match: { timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: '$userId',
          features: { $addToSet: '$featureKey' },
          interactions: { $sum: 1 },
        },
      },
      {
        $project: {
          featureCount: { $size: '$features' },
          interactions: 1,
        },
      },
    ]),
    // Count how many users have each visibilityKey enabled (undefined = all enabled)
    User.aggregate([
      { $match: { accountStatus: 'active' } },
      {
        $project: {
          enabledFeatures: 1,
        },
      },
    ]),
  ])

  // Fallback / enrichment from AnalyticsEvent + ModuleEvent for DAU/WAU/MAU if FeatureUsageEvent is sparse
  const [legacyDau, legacyWau, legacyMau] = await Promise.all([
    AnalyticsEvent.distinct('userId', { createdAt: { $gte: dayAgo, $lte: now } }),
    AnalyticsEvent.distinct('userId', { createdAt: { $gte: weekAgo, $lte: now } }),
    AnalyticsEvent.distinct('userId', { createdAt: { $gte: monthAgo, $lte: now } }),
  ])

  const dauSet = new Set([...dauUsers.map(String), ...legacyDau.map(String)])
  const wauSet = new Set([...wauUsers.map(String), ...legacyWau.map(String)])
  const mauSet = new Set([...mauUsers.map(String), ...legacyMau.map(String)])

  // ── 2. Aggregate real collection records in current & previous window ─────
  const [currentCollResults, prevCollResults, tasksCompletedCount, personalCounts, expenseCounts] =
    await Promise.all([
      Promise.all(
        FEATURE_COLLECTION_SPECS.map((s) =>
          aggregateCollectionInWindow(db, s, range.fromDate, range.toDate).then((r) => ({
            featureKey: s.featureKey,
            ...r,
          }))
        )
      ),
      Promise.all(
        FEATURE_COLLECTION_SPECS.map((s) =>
          aggregateCollectionInWindow(db, s, range.prevFromDate, range.prevToDate).then((r) => ({
            featureKey: s.featureKey,
            ...r,
          }))
        )
      ),
      db
        .collection('tasks')
        .countDocuments({
          completed: true,
          updatedAt: { $gte: range.fromDate, $lte: range.toDate },
        })
        .catch(() => 0),
      // Extra non-sensitive counts for Personal
      Promise.all([
        db
          .collection('notes')
          .countDocuments({ deleted: { $ne: true }, createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('tasks')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('habitlogs')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('projects')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
      ]),
      // Extra non-sensitive counts for Expenses (count only, never amounts/descriptions)
      Promise.all([
        db
          .collection('expenses')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('subscriptions')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('budgets')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('savingsgoals')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
        db
          .collection('moneyrecords')
          .countDocuments({ createdAt: { $gte: range.fromDate, $lte: range.toDate } })
          .catch(() => 0),
      ]),
    ])

  const eventMap = new Map<string, { interactions: number; users: Set<string> }>()
  for (const row of eventAggCurrent) {
    eventMap.set(String(row._id), {
      interactions: Number(row.interactions ?? 0),
      users: new Set((row.users ?? []).map(String)),
    })
  }
  const prevEventMap = new Map<string, number>()
  for (const row of eventAggPrev) {
    prevEventMap.set(String(row._id), Number(row.interactions ?? 0))
  }

  const currCollMap = new Map(currentCollResults.map((r) => [r.featureKey, r]))
  const prevCollMap = new Map(prevCollResults.map((r) => [r.featureKey, r]))

  // Compute eligible user count per visibilityKey (respecting hidden features)
  const eligibleUsersByVisibility = new Map<string, number>()
  for (const u of enabledFeatureStats as Array<{ enabledFeatures?: string[] }>) {
    const enabled = Array.isArray(u.enabledFeatures) ? new Set(u.enabledFeatures) : null
    for (const f of FEATURE_USAGE_CATALOG) {
      if (!enabled || enabled.has(f.visibilityKey)) {
        eligibleUsersByVisibility.set(
          f.visibilityKey,
          (eligibleUsersByVisibility.get(f.visibilityKey) ?? 0) + 1
        )
      }
    }
  }

  // Build per-feature popularity combining tracked FeatureUsageEvents + real collection creations
  const periodActiveUserSet = new Set<string>()
  let totalInteractions = 0

  const featureRowsRaw = FEATURE_USAGE_CATALOG.map((entry: FeatureCatalogEntry) => {
    const ev = eventMap.get(entry.featureKey)
    const coll = currCollMap.get(entry.featureKey)
    const prevEv = prevEventMap.get(entry.featureKey) ?? 0
    const prevColl = prevCollMap.get(entry.featureKey)?.count ?? 0

    const uniqueUserSet = new Set<string>([
      ...(ev ? Array.from(ev.users) : []),
      ...(coll ? coll.userIds : []),
    ])
    for (const uid of uniqueUserSet) periodActiveUserSet.add(uid)

    // Total interactions = tracked usage events + collection creations not already counted by events
    // If FeatureUsageEvents exist, prefer max(ev.interactions, coll.count) + non-create events,
    // or sum cleanly: ev.interactions + coll.count when ev.interactions === 0.
    const interactions = ev ? Math.max(ev.interactions, coll?.count ?? 0) : coll?.count ?? 0
    const prevInteractions = prevEv > 0 ? Math.max(prevEv, prevColl) : prevColl

    totalInteractions += interactions

    const eligibleUsers = Math.max(
      1,
      eligibleUsersByVisibility.get(entry.visibilityKey) ?? activeAccountUsers
    )

    const changePct =
      prevInteractions > 0
        ? Math.round(((interactions - prevInteractions) / prevInteractions) * 100)
        : interactions > 0
        ? 100
        : 0

    return {
      featureKey: entry.featureKey,
      label: entry.label,
      category: entry.category,
      uniqueUsers: uniqueUserSet.size,
      eligibleUsers,
      totalInteractions: interactions,
      prevInteractions,
      changePct,
      userIds: uniqueUserSet,
    }
  })

  const featurePopularity = featureRowsRaw
    .map(({ userIds: _userIds, ...rest }) => ({
      ...rest,
      usagePct:
        totalInteractions > 0
          ? Math.round((rest.totalInteractions / totalInteractions) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.totalInteractions - a.totalInteractions || b.uniqueUsers - a.uniqueUsers)

  const categoryTotals: Record<
    FeatureUsageCategory,
    { label: string; interactions: number; users: Set<string>; features: typeof featurePopularity }
  > = {
    personal: { label: 'Personal', interactions: 0, users: new Set(), features: [] },
    expenses: { label: 'Expenses', interactions: 0, users: new Set(), features: [] },
    academic: { label: 'Academic', interactions: 0, users: new Set(), features: [] },
  }

  for (const row of featureRowsRaw) {
    categoryTotals[row.category].interactions += row.totalInteractions
    for (const uid of row.userIds) categoryTotals[row.category].users.add(uid)
  }
  for (const row of featurePopularity) {
    categoryTotals[row.category].features.push(row)
  }

  const categoryComparison = (['personal', 'expenses', 'academic'] as FeatureUsageCategory[]).map(
    (cat) => ({
      category: cat,
      label: categoryTotals[cat].label,
      interactions: categoryTotals[cat].interactions,
      uniqueUsers: categoryTotals[cat].users.size,
      sharePct:
        totalInteractions > 0
          ? Math.round((categoryTotals[cat].interactions / totalInteractions) * 1000) / 10
          : 0,
    })
  )

  const mostPopularCategory =
    [...categoryComparison].sort((a, b) => b.interactions - a.interactions)[0] ?? null
  const highestEngagementCategory =
    [...categoryComparison].sort((a, b) => b.uniqueUsers - a.uniqueUsers)[0] ?? null
  const mostPopularFeature = featurePopularity[0] ?? null

  // ── 3. Daily trend & engagement distribution charts ────────────────────────
  const dayMap = new Map<
    string,
    { day: string; personal: number; expenses: number; academic: number; users: Set<string> }
  >()
  for (const row of dailyTrendAgg) {
    const day = String(row._id?.day ?? '')
    const cat = row._id?.category as FeatureUsageCategory
    if (!day) continue
    if (!dayMap.has(day)) {
      dayMap.set(day, { day, personal: 0, expenses: 0, academic: 0, users: new Set() })
    }
    const bucket = dayMap.get(day)!
    if (cat === 'personal' || cat === 'expenses' || cat === 'academic') {
      bucket[cat] += Number(row.interactions ?? 0)
    }
    for (const uid of row.users ?? []) bucket.users.add(String(uid))
  }

  const activeUsersTrend = Array.from(dayMap.values())
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => ({
      day: d.day,
      activeUsers: d.users.size,
      personal: d.personal,
      expenses: d.expenses,
      academic: d.academic,
      totalInteractions: d.personal + d.expenses + d.academic,
    }))

  const engagedUsersCount = userEngagementAgg.length
  const distBuckets = { zero: Math.max(0, activeAccountUsers - engagedUsersCount), low: 0, medium: 0, high: 0 }
  for (const u of userEngagementAgg) {
    const fc = Number(u.featureCount ?? 0)
    if (fc >= 6) distBuckets.high++
    else if (fc >= 3) distBuckets.medium++
    else if (fc >= 1) distBuckets.low++
  }

  const engagementDistribution = [
    { bucket: 'Inactive (0 features)', users: distBuckets.zero },
    { bucket: 'Light (1–2 features)', users: distBuckets.low },
    { bucket: 'Moderate (3–5 features)', users: distBuckets.medium },
    { bucket: 'Power (6+ features)', users: distBuckets.high },
  ]

  // Academic daily / weekly / monthly engagement
  const [acadDau, acadWau, acadMau] = await Promise.all([
    FeatureUsageEvent.distinct('userId', { category: 'academic', timestamp: { $gte: dayAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { category: 'academic', timestamp: { $gte: weekAgo, $lte: now } }),
    FeatureUsageEvent.distinct('userId', { category: 'academic', timestamp: { $gte: monthAgo, $lte: now } }),
  ])

  const moduleEventCount = await ModuleEvent.countDocuments({
    createdAt: { $gte: range.fromDate, $lte: range.toDate },
  }).catch(() => 0)

  const inactiveRecentlyCount = Math.max(0, activeAccountUsers - mauSet.size)

  // Category-level error counts, sync failures, notification failures & active/least-active users
  const [
    modErrorAgg,
    sysIssueCatAgg,
    notifFailAgg,
    catUserUsageAgg,
  ] = await Promise.all([
    ModuleEvent.aggregate([
      { $match: { outcome: 'failure', createdAt: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: { module: '$module', source: '$source' },
          count: { $sum: 1 },
        },
      },
    ]).catch(() => []),
    SystemIssue.aggregate([
      { $match: { timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      { $group: { _id: { category: '$category', issueType: '$issueType' }, count: { $sum: 1 } } },
    ]).catch(() => []),
    NotificationLog.aggregate([
      {
        $match: {
          status: { $in: ['failed', 'dead_letter'] },
          createdAt: { $gte: range.fromDate, $lte: range.toDate },
        },
      },
      { $group: { _id: '$type', count: { $sum: 1 } } },
    ]).catch(() => []),
    FeatureUsageEvent.aggregate([
      { $match: { timestamp: { $gte: range.fromDate, $lte: range.toDate } } },
      {
        $group: {
          _id: { category: '$category', userId: '$userId' },
          interactions: { $sum: 1 },
          lastUsedAt: { $max: '$timestamp' },
        },
      },
      { $sort: { interactions: -1 } },
    ]).catch(() => []),
  ])

  const catErrors: Record<FeatureUsageCategory, number> = { personal: 0, expenses: 0, academic: 0 }
  const catSyncFailures: Record<FeatureUsageCategory, number> = { personal: 0, expenses: 0, academic: 0 }
  const catNotifFailures: Record<FeatureUsageCategory, number> = { personal: 0, expenses: 0, academic: 0 }

  const modToCat = (mod: string): FeatureUsageCategory => {
    if (mod === 'expenses' || mod === 'subscriptions') return 'expenses'
    if (mod === 'academic' || mod === 'study' || mod === 'classes' || mod === 'assignments' || mod === 'exams') return 'academic'
    return 'personal'
  }

  for (const row of modErrorAgg) {
    const cat = modToCat(String(row._id?.module || ''))
    const cnt = Number(row.count || 0)
    catErrors[cat] += cnt
    if (row._id?.source === 'sync') catSyncFailures[cat] += cnt
  }

  for (const row of sysIssueCatAgg) {
    const rawCat = String(row._id?.category || '').toLowerCase()
    const cat: FeatureUsageCategory =
      rawCat === 'expenses' ? 'expenses' : rawCat === 'academic' ? 'academic' : 'personal'
    const cnt = Number(row.count || 0)
    catErrors[cat] += cnt
    if (row._id?.issueType === 'sync_failure') catSyncFailures[cat] += cnt
  }

  for (const row of notifFailAgg) {
    const t = String(row._id || '').toUpperCase()
    const cnt = Number(row.count || 0)
    if (t === 'SUBSCRIPTION_RENEWAL' || t.startsWith('MONEY_')) catNotifFailures.expenses += cnt
    else if (t === 'ACADEMIC_REMINDER') catNotifFailures.academic += cnt
    else catNotifFailures.personal += cnt
  }

  const catUserIds = Array.from(
    new Set(catUserUsageAgg.map((r) => String(r._id?.userId || '')).filter(Boolean))
  )
  const catUsers = catUserIds.length > 0
    ? await User.find({ _id: { $in: catUserIds } })
        .select('publicId name email accountStatus')
        .lean()
    : []
  const catUserMap = new Map(catUsers.map((u) => [String(u._id), u]))

  const buildCategoryUserLists = (cat: FeatureUsageCategory) => {
    const list = catUserUsageAgg
      .filter((r) => r._id?.category === cat && catUserMap.has(String(r._id?.userId)))
      .map((r) => {
        const u = catUserMap.get(String(r._id.userId))!
        return {
          userId: String(u._id),
          lifeFlowId: u.publicId || 'LF-UNKNOWN',
          name: u.name || 'Unknown User',
          email: u.email || '',
          status: u.accountStatus || 'active',
          interactions: Number(r.interactions || 0),
          lastActiveAt: r.lastUsedAt || null,
        }
      })
    const mostActiveUsers = [...list].sort((a, b) => b.interactions - a.interactions).slice(0, 5)
    const leastActiveUsers = [...list].sort((a, b) => a.interactions - b.interactions).slice(0, 5)
    return { mostActiveUsers, leastActiveUsers }
  }

  const personalUserLists = buildCategoryUserLists('personal')
  const expensesUserLists = buildCategoryUserLists('expenses')
  const academicUserLists = buildCategoryUserLists('academic')

  return {
    range: {
      ...range,
      trackingNotice:
        moduleEventCount > 0 || eventAggCurrent.length > 0
          ? 'Combines live feature interaction events with verified record timestamps in the selected period.'
          : 'Based on verified database record timestamps in the selected period; granular open/update interaction counts begin accumulating as users interact with features.',
    },
    overview: {
      totalRegisteredUsers,
      activeAccountUsers,
      dau: dauSet.size,
      wau: wauSet.size,
      mau: mauSet.size,
      activeInPeriod: periodActiveUserSet.size,
      inactiveRecentlyCount,
      totalInteractions,
      mostPopularCategory: mostPopularCategory?.interactions ? mostPopularCategory : null,
      mostPopularFeature: mostPopularFeature?.totalInteractions ? mostPopularFeature : null,
    },
    categories: {
      personal: {
        activeUsers: categoryTotals.personal.users.size,
        notesCreated: personalCounts[0],
        tasksCreated: personalCounts[1],
        tasksCompleted: tasksCompletedCount,
        habitsTracked: personalCounts[2],
        projectsCreated: personalCounts[3],
        mostUsedFeature: categoryTotals.personal.features[0] ?? null,
        leastUsedFeature:
          categoryTotals.personal.features[categoryTotals.personal.features.length - 1] ?? null,
        errorCount: catErrors.personal,
        syncFailures: catSyncFailures.personal,
        notificationFailures: catNotifFailures.personal,
        mostActiveUsers: personalUserLists.mostActiveUsers,
        leastActiveUsers: personalUserLists.leastActiveUsers,
        trend: activeUsersTrend.map((t) => ({ day: t.day, count: t.personal })),
      },
      expenses: {
        activeUsers: categoryTotals.expenses.users.size,
        expenseRecordsCreated: expenseCounts[0],
        subscriptionsManaged: expenseCounts[1],
        budgetsCount: expenseCounts[2],
        savingsGoalsCount: expenseCounts[3],
        moneyRecordsCount: expenseCounts[4],
        mostUsedFeature: categoryTotals.expenses.features[0] ?? null,
        leastUsedFeature:
          categoryTotals.expenses.features[categoryTotals.expenses.features.length - 1] ?? null,
        errorCount: catErrors.expenses,
        syncFailures: catSyncFailures.expenses,
        notificationFailures: catNotifFailures.expenses,
        mostActiveUsers: expensesUserLists.mostActiveUsers,
        leastActiveUsers: expensesUserLists.leastActiveUsers,
        trend: activeUsersTrend.map((t) => ({ day: t.day, count: t.expenses })),
      },
      academic: {
        activeUsers: categoryTotals.academic.users.size,
        totalAcademicRecords: categoryTotals.academic.interactions,
        featureBreakdown: categoryTotals.academic.features,
        mostUsedFeature: categoryTotals.academic.features[0] ?? null,
        leastUsedFeature:
          categoryTotals.academic.features[categoryTotals.academic.features.length - 1] ?? null,
        dailyEngagement: acadDau.length,
        weeklyEngagement: acadWau.length,
        monthlyEngagement: acadMau.length,
        errorCount: catErrors.academic,
        syncFailures: catSyncFailures.academic,
        notificationFailures: catNotifFailures.academic,
        mostActiveUsers: academicUserLists.mostActiveUsers,
        leastActiveUsers: academicUserLists.leastActiveUsers,
        trend: activeUsersTrend.map((t) => ({ day: t.day, count: t.academic })),
      },
    },
    featurePopularity: {
      all: featurePopularity,
      top5: featurePopularity.slice(0, 5),
      bottom5: [...featurePopularity].reverse().slice(0, 5),
      mostUsedCategory: mostPopularCategory,
      highestEngagementCategory,
    },
    charts: {
      categoryComparison,
      featurePopularityBar: featurePopularity.slice(0, 12),
      activeUsersTrend,
      engagementDistribution,
      categoryContribution: categoryComparison,
    },
  }
}
