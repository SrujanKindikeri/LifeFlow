'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Users, Activity, Sparkles, UserCheck, UserMinus,
  Search, ChevronLeft, ChevronRight, X, TrendingUp,
} from 'lucide-react'
import {
  AdminCard,
  SectionHeader,
  ErrorState,
  LoadingSpinner,
  StatCard,
} from '@/components/admin/AdminCard'
import { NotificationMonitoringPanel } from '@/components/admin/NotificationMonitoringPanel'
import { SystemIssuesPanel } from '@/components/admin/SystemIssuesPanel'
import {
  ActiveUsersLineChart,
  CategoryComparisonChart,
  CategoryDonutChart,
  EngagementDistributionChart,
  FeaturePopularityHorizontalChart,
} from '@/components/admin/FeatureUsageCharts'

type Preset = 'today' | '7d' | '30d' | '90d' | 'custom'
type CategoryTab = 'personal' | 'expenses' | 'academic'
type MainTab = 'usage' | 'notifications' | 'issues'

interface CategoryUserEntry {
  userId: string
  lifeFlowId: string
  name: string
  email: string
  status: string
  interactions: number
  lastActiveAt: string | null
}

interface FeatureRow {
  featureKey: string
  label: string
  category: string
  uniqueUsers: number
  eligibleUsers: number
  totalInteractions: number
  prevInteractions: number
  usagePct: number
  changePct: number
}

interface AnalyticsPayload {
  range: {
    preset: Preset
    fromIso: string
    toIso: string
    days: number
    trackingNotice: string
  }
  overview: {
    totalRegisteredUsers: number
    activeAccountUsers: number
    dau: number
    wau: number
    mau: number
    activeInPeriod: number
    inactiveRecentlyCount: number
    totalInteractions: number
    mostPopularCategory: { label: string; interactions: number } | null
    mostPopularFeature: { label: string; totalInteractions: number } | null
  }
  categories: {
    personal: {
      activeUsers: number
      notesCreated: number
      tasksCreated: number
      tasksCompleted: number
      habitsTracked: number
      projectsCreated: number
      mostUsedFeature: FeatureRow | null
      leastUsedFeature: FeatureRow | null
      errorCount?: number
      syncFailures?: number
      notificationFailures?: number
      mostActiveUsers?: CategoryUserEntry[]
      leastActiveUsers?: CategoryUserEntry[]
    }
    expenses: {
      activeUsers: number
      expenseRecordsCreated: number
      subscriptionsManaged: number
      budgetsCount: number
      savingsGoalsCount: number
      moneyRecordsCount: number
      mostUsedFeature: FeatureRow | null
      leastUsedFeature: FeatureRow | null
      errorCount?: number
      syncFailures?: number
      notificationFailures?: number
      mostActiveUsers?: CategoryUserEntry[]
      leastActiveUsers?: CategoryUserEntry[]
    }
    academic: {
      activeUsers: number
      totalAcademicRecords: number
      featureBreakdown: FeatureRow[]
      mostUsedFeature: FeatureRow | null
      leastUsedFeature: FeatureRow | null
      dailyEngagement: number
      weeklyEngagement: number
      monthlyEngagement: number
      errorCount?: number
      syncFailures?: number
      notificationFailures?: number
      mostActiveUsers?: CategoryUserEntry[]
      leastActiveUsers?: CategoryUserEntry[]
    }
  }
  featurePopularity: {
    all: FeatureRow[]
    top5: FeatureRow[]
    bottom5: FeatureRow[]
    mostUsedCategory: { label: string; interactions: number } | null
    highestEngagementCategory: { label: string; uniqueUsers: number } | null
  }
  charts: {
    categoryComparison: Array<{ category: string; label: string; interactions: number; uniqueUsers: number }>
    featurePopularityBar: FeatureRow[]
    activeUsersTrend: Array<{ day: string; activeUsers: number; totalInteractions: number }>
    engagementDistribution: Array<{ bucket: string; users: number }>
    categoryContribution: Array<{ category: string; label: string; interactions: number; sharePct: number }>
  }
}

interface UserAnalyticsRow {
  userId: string
  name: string
  email: string
  lifeFlowId: string
  registeredAt: string
  lastActiveAt: string | null
  totalFeaturesUsed: number
  totalInteractions: number
  mostUsedCategory: string | null
  mostUsedFeature: string | null
  activityStatus: 'Active' | 'Recent' | 'Inactive'
}

interface UserProfileDetail {
  user: {
    userId: string
    name: string
    email: string
    lifeFlowId: string
    accountStatus: string
    registeredAt: string
    lastActiveAt: string | null
    enabledFeaturesCount: number
  }
  totalInteractions: number
  totalFeaturesUsed: number
  categoryTotals: { personal: number; expenses: number; academic: number }
  features: Array<{
    featureKey: string
    label: string
    category: string
    interactions: number
    lastUsedAt: string | null
  }>
  timeline: Array<{ day: string; interactions: number }>
}

export function AnalyticsClient() {
  const [preset, setPreset] = useState<Preset>('30d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [mainTab, setMainTab] = useState<MainTab>('usage')
  const [categoryTab, setCategoryTab] = useState<CategoryTab>('personal')

  const [data, setData] = useState<AnalyticsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [userSearch, setUserSearch] = useState('')
  const [userSort, setUserSort] = useState('most_active')
  const [userPage, setUserPage] = useState(1)
  const [usersData, setUsersData] = useState<{
    users: UserAnalyticsRow[]
    pagination: { page: number; totalPages: number; total: number }
  } | null>(null)
  const [usersLoading, setUsersLoading] = useState(false)

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [userProfile, setUserProfile] = useState<UserProfileDetail | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)

  const buildRangeQs = useCallback(() => {
    const qs = new URLSearchParams({ preset })
    if (preset === 'custom' && customFrom && customTo) {
      qs.set('from', customFrom)
      qs.set('to', customTo)
    }
    qs.set('tzOffsetMinutes', String(new Date().getTimezoneOffset()))
    return qs.toString()
  }, [preset, customFrom, customTo])

  const loadAnalytics = useCallback(async () => {
    if (preset === 'custom' && (!customFrom || !customTo)) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/analytics/feature-usage?${buildRangeQs()}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed to load analytics')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load analytics')
    } finally {
      setLoading(false)
    }
  }, [preset, customFrom, customTo, buildRangeQs])

  const loadUsers = useCallback(async () => {
    if (preset === 'custom' && (!customFrom || !customTo)) return
    setUsersLoading(true)
    try {
      const qs = new URLSearchParams(buildRangeQs())
      if (userSearch.trim()) qs.set('q', userSearch.trim())
      qs.set('sort', userSort)
      qs.set('page', String(userPage))
      qs.set('limit', '10')
      const res = await fetch(`/api/admin/analytics/feature-usage/users?${qs.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (res.ok) setUsersData(json)
    } finally {
      setUsersLoading(false)
    }
  }, [preset, customFrom, customTo, buildRangeQs, userSearch, userSort, userPage])

  useEffect(() => {
    void loadAnalytics()
  }, [loadAnalytics])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  const openUserProfile = async (userId: string) => {
    setSelectedUserId(userId)
    setUserProfile(null)
    setProfileLoading(true)
    try {
      const res = await fetch(
        `/api/admin/analytics/feature-usage/users/${userId}?${buildRangeQs()}`,
        { cache: 'no-store' }
      )
      const json = await res.json()
      if (res.ok) setUserProfile(json)
    } finally {
      setProfileLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SectionHeader
          title="Feature Usage Analytics"
          subtitle="Real-time engagement, feature popularity, and privacy-safe user activity"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { key: 'today', label: 'Today' },
            { key: '7d', label: 'Last 7 days' },
            { key: '30d', label: 'Last 30 days' },
            { key: '90d', label: 'Last 90 days' },
            { key: 'custom', label: 'Custom' },
          ] as Array<{ key: Preset; label: string }>).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setPreset(item.key)
                setUserPage(1)
              }}
              className="rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                background: preset === item.key ? 'var(--accent)' : 'var(--bg-surface)',
                color: preset === item.key ? '#FFFFFF' : 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              {item.label}
            </button>
          ))}

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 ml-1">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                to
              </span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg px-2 py-1 text-xs border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Main Analytics & Diagnostics Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b pb-3" style={{ borderColor: 'var(--border)' }}>
        {([
          { key: 'usage', label: 'Feature Usage & Categories' },
          { key: 'notifications', label: 'Notification Monitoring Center' },
          { key: 'issues', label: 'System Health & Issues' },
        ] as Array<{ key: MainTab; label: string }>).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setMainTab(t.key)}
            className="rounded-xl px-4 py-2 text-xs font-semibold transition-colors"
            style={{
              background: mainTab === t.key ? 'var(--accent)' : 'var(--bg-surface)',
              color: mainTab === t.key ? '#FFFFFF' : 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {mainTab === 'notifications' ? (
        <NotificationMonitoringPanel fromIso={data?.range.fromIso} toIso={data?.range.toIso} />
      ) : mainTab === 'issues' ? (
        <SystemIssuesPanel fromIso={data?.range.fromIso} toIso={data?.range.toIso} />
      ) : loading ? (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      ) : error ? (
        <ErrorState message={error} />
      ) : data ? (
        <>
          <p className="text-[11.5px] px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
            {data.range.trackingNotice}
          </p>

          {/* 1. OVERALL USAGE OVERVIEW */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Registered Users" value={data.overview.totalRegisteredUsers} icon={<Users size={15} />} />
            <StatCard label="DAU (24h)" value={data.overview.dau} icon={<UserCheck size={15} />} color="success" />
            <StatCard label="WAU (7d)" value={data.overview.wau} icon={<Activity size={15} />} color="info" />
            <StatCard label="MAU (30d)" value={data.overview.mau} icon={<Activity size={15} />} color="info" />
            <StatCard label="Feature Interactions" value={data.overview.totalInteractions} icon={<Sparkles size={15} />} />
            <StatCard
              label="Top Category"
              value={data.overview.mostPopularCategory?.label ?? 'None'}
              icon={<TrendingUp size={15} />}
            />
            <StatCard
              label="Top Feature"
              value={data.overview.mostPopularFeature?.label ?? 'None'}
              icon={<TrendingUp size={15} />}
            />
            <StatCard
              label="Inactive (30d+)"
              value={data.overview.inactiveRecentlyCount}
              icon={<UserMinus size={15} />}
              color={data.overview.inactiveRecentlyCount > 0 ? 'warning' : 'default'}
            />
          </div>

          {/* 2. VISUAL ANALYTICS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ActiveUsersLineChart data={data.charts.activeUsersTrend} />
            <CategoryDonutChart data={data.charts.categoryContribution} />
            <CategoryComparisonChart data={data.charts.categoryComparison} />
            <EngagementDistributionChart data={data.charts.engagementDistribution} />
          </div>

          <FeaturePopularityHorizontalChart data={data.charts.featurePopularityBar} />

          {/* 3. CATEGORY TABS: PERSONAL | EXPENSES | ACADEMIC */}
          <AdminCard>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-1.5">
                {(['personal', 'expenses', 'academic'] as CategoryTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setCategoryTab(tab)}
                    className="rounded-xl px-3.5 py-1.5 text-xs font-semibold capitalize transition-colors"
                    style={{
                      background: categoryTab === tab ? 'var(--accent)' : 'transparent',
                      color: categoryTab === tab ? '#FFFFFF' : 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Aggregate metrics only — private user content is never exposed
              </span>
            </div>

            {categoryTab === 'personal' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <StatCard label="Personal Active Users" value={data.categories.personal.activeUsers} />
                <StatCard label="Notes Created" value={data.categories.personal.notesCreated} />
                <StatCard
                  label="Tasks Created / Done"
                  value={`${data.categories.personal.tasksCreated} / ${data.categories.personal.tasksCompleted}`}
                />
                <StatCard label="Habits Tracked" value={data.categories.personal.habitsTracked} />
                <StatCard label="Projects Created" value={data.categories.personal.projectsCreated} />
                <StatCard
                  label="Most-Used Personal"
                  value={data.categories.personal.mostUsedFeature?.label ?? 'None'}
                />
                <StatCard
                  label="Least-Used Personal"
                  value={data.categories.personal.leastUsedFeature?.label ?? 'None'}
                />
                <StatCard label="Errors / Sync / Notif Fail" value={`${data.categories.personal.errorCount ?? 0} / ${data.categories.personal.syncFailures ?? 0} / ${data.categories.personal.notificationFailures ?? 0}`} />
              </div>
            )}

            {categoryTab === 'expenses' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <StatCard label="Expenses Active Users" value={data.categories.expenses.activeUsers} />
                <StatCard label="Expense Records" value={data.categories.expenses.expenseRecordsCreated} />
                <StatCard label="Subscriptions Managed" value={data.categories.expenses.subscriptionsManaged} />
                <StatCard label="Budgets Created" value={data.categories.expenses.budgetsCount} />
                <StatCard label="Savings Goals" value={data.categories.expenses.savingsGoalsCount} />
                <StatCard label="Money Tracker Records" value={data.categories.expenses.moneyRecordsCount} />
                <StatCard
                  label="Top Money Feature"
                  value={data.categories.expenses.mostUsedFeature?.label ?? 'None'}
                />
                <StatCard label="Errors / Sync / Notif Fail" value={`${data.categories.expenses.errorCount ?? 0} / ${data.categories.expenses.syncFailures ?? 0} / ${data.categories.expenses.notificationFailures ?? 0}`} />
              </div>
            )}

            {categoryTab === 'academic' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <StatCard label="Academic Active Users" value={data.categories.academic.activeUsers} />
                  <StatCard label="Daily / Weekly / Monthly" value={`${data.categories.academic.dailyEngagement} / ${data.categories.academic.weeklyEngagement} / ${data.categories.academic.monthlyEngagement}`} />
                  <StatCard label="Most-Used Academic" value={data.categories.academic.mostUsedFeature?.label ?? 'None'} />
                  <StatCard label="Least-Used Academic" value={data.categories.academic.leastUsedFeature?.label ?? 'None'} />
                  <StatCard label="Errors / Sync / Notif Fail" value={`${data.categories.academic.errorCount ?? 0} / ${data.categories.academic.syncFailures ?? 0} / ${data.categories.academic.notificationFailures ?? 0}`} />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                  {data.categories.academic.featureBreakdown.map((f) => (
                    <div key={f.featureKey} className="rounded-xl p-2.5 border text-xs" style={{ borderColor: 'var(--border)' }}>
                      <p className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {f.label}
                      </p>
                      <p className="mt-1 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {f.totalInteractions} events · {f.uniqueUsers} users
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {((data.categories[categoryTab].mostActiveUsers?.length ?? 0) > 0 ||
              (data.categories[categoryTab].leastActiveUsers?.length ?? 0) > 0) && (
              <div className="mt-4 pt-4 border-t grid grid-cols-1 md:grid-cols-2 gap-4" style={{ borderColor: 'var(--border)' }}>
                <div>
                  <p className="text-xs font-semibold mb-2">Most Active in {categoryTab}</p>
                  <div className="space-y-1.5">
                    {(data.categories[categoryTab].mostActiveUsers ?? []).map((u) => (
                      <div key={u.userId} className="flex items-center justify-between text-xs rounded-lg px-2.5 py-1.5 border" style={{ borderColor: 'var(--border)' }}>
                        <div className="flex items-center gap-2">
                          <Link href={`/admin/user-profiles/${u.lifeFlowId}`} className="font-mono underline font-semibold" style={{ color: 'var(--accent)' }}>
                            {u.lifeFlowId}
                          </Link>
                          <span>{u.name}</span>
                        </div>
                        <span className="tabular-nums font-semibold">{u.interactions}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold mb-2">Least Active in {categoryTab}</p>
                  <div className="space-y-1.5">
                    {(data.categories[categoryTab].leastActiveUsers ?? []).map((u) => (
                      <div key={u.userId} className="flex items-center justify-between text-xs rounded-lg px-2.5 py-1.5 border" style={{ borderColor: 'var(--border)' }}>
                        <div className="flex items-center gap-2">
                          <Link href={`/admin/user-profiles/${u.lifeFlowId}`} className="font-mono underline font-semibold" style={{ color: 'var(--accent)' }}>
                            {u.lifeFlowId}
                          </Link>
                          <span>{u.name}</span>
                        </div>
                        <span className="tabular-nums font-semibold">{u.interactions}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </AdminCard>

          {/* 4. FEATURE POPULARITY RANKING */}
          <AdminCard>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Feature Popularity Ranking
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Top 5: {data.featurePopularity.top5.map((f) => f.label).join(', ')} · Bottom 5:{' '}
                  {data.featurePopularity.bottom5.map((f) => f.label).join(', ')}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">Feature</th>
                    <th className="py-2 px-3">Category</th>
                    <th className="py-2 px-3 text-right">Unique Users</th>
                    <th className="py-2 px-3 text-right">Total Interactions</th>
                    <th className="py-2 px-3 text-right">Share</th>
                    <th className="py-2 pl-3 text-right">vs Prev Period</th>
                  </tr>
                </thead>
                <tbody>
                  {data.featurePopularity.all.map((f) => (
                    <tr key={f.featureKey} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                      <td className="py-2 pr-3 font-medium" style={{ color: 'var(--text-primary)' }}>
                        {f.label}
                      </td>
                      <td className="py-2 px-3 capitalize" style={{ color: 'var(--text-muted)' }}>
                        {f.category}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{f.uniqueUsers}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{f.totalInteractions}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{f.usagePct}%</td>
                      <td className="py-2 pl-3 text-right tabular-nums">
                        <span className={f.changePct >= 0 ? 'text-emerald-600' : 'text-rose-500'}>
                          {f.changePct >= 0 ? `+${f.changePct}%` : `${f.changePct}%`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AdminCard>

          {/* 5. MOST ACTIVE USERS TABLE */}
          <AdminCard>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <div>
                <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Most Active Users
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Click a user to inspect their feature interaction profile
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => {
                      setUserSearch(e.target.value)
                      setUserPage(1)
                    }}
                    placeholder="Search name, email, LF ID…"
                    className="rounded-xl pl-8 pr-3 py-1.5 text-xs border"
                    style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                  />
                </div>

                <select
                  value={userSort}
                  onChange={(e) => {
                    setUserSort(e.target.value)
                    setUserPage(1)
                  }}
                  className="rounded-xl px-2.5 py-1.5 text-xs border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  <option value="most_active">Most active</option>
                  <option value="least_active">Least active</option>
                  <option value="recently_active">Recently active</option>
                  <option value="highest_features">Highest feature usage</option>
                  <option value="registration_date">Registration date</option>
                </select>
              </div>
            </div>

            {usersLoading ? (
              <div className="py-8 flex justify-center">
                <LoadingSpinner />
              </div>
            ) : !usersData || usersData.users.length === 0 ? (
              <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                No matching users found.
              </p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
                        <th className="py-2 pr-3">User</th>
                        <th className="py-2 px-3">LifeFlow ID</th>
                        <th className="py-2 px-3">Registered</th>
                        <th className="py-2 px-3">Last Active</th>
                        <th className="py-2 px-3 text-right">Features Used</th>
                        <th className="py-2 px-3 text-right">Interactions</th>
                        <th className="py-2 px-3">Top Category / Feature</th>
                        <th className="py-2 pl-3">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usersData.users.map((u) => (
                        <tr
                          key={u.userId}
                          onClick={() => void openUserProfile(u.userId)}
                          className="border-b last:border-0 cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {u.name}
                            </p>
                            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {u.email}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px]">
                            <Link
                              href={`/admin/user-profiles/${u.lifeFlowId}`}
                              onClick={(e) => e.stopPropagation()}
                              className="underline font-semibold"
                              style={{ color: 'var(--accent)' }}
                            >
                              {u.lifeFlowId}
                            </Link>
                          </td>
                          <td className="py-2.5 px-3">{u.registeredAt.slice(0, 10)}</td>
                          <td className="py-2.5 px-3">
                            {u.lastActiveAt ? u.lastActiveAt.slice(0, 10) : 'Never'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{u.totalFeaturesUsed}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                            {u.totalInteractions}
                          </td>
                          <td className="py-2.5 px-3 capitalize">
                            {u.mostUsedCategory ?? '—'} {u.mostUsedFeature ? `· ${u.mostUsedFeature}` : ''}
                          </td>
                          <td className="py-2.5 pl-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                u.activityStatus === 'Active'
                                  ? 'bg-emerald-500/15 text-emerald-600'
                                  : u.activityStatus === 'Recent'
                                  ? 'bg-blue-500/15 text-blue-600'
                                  : 'bg-slate-500/15 text-slate-500'
                              }`}
                            >
                              {u.activityStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span>
                    Page {usersData.pagination.page} of {usersData.pagination.totalPages} ({usersData.pagination.total}{' '}
                    users)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={userPage <= 1}
                      onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={userPage >= usersData.pagination.totalPages}
                      onClick={() => setUserPage((p) => p + 1)}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </AdminCard>
        </>
      ) : null}

      {/* USER FEATURE USAGE PROFILE MODAL */}
      {selectedUserId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border p-5 shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {userProfile?.user.name ?? 'User Usage Profile'}
                </h3>
                {userProfile && (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {userProfile.user.lifeFlowId} · {userProfile.user.email} · {userProfile.user.enabledFeaturesCount}{' '}
                    features enabled
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>

            {profileLoading ? (
              <div className="py-10 flex justify-center">
                <LoadingSpinner />
              </div>
            ) : userProfile ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="rounded-xl p-3 border" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Personal
                    </p>
                    <p className="text-base font-bold tabular-nums">{userProfile.categoryTotals.personal}</p>
                  </div>
                  <div className="rounded-xl p-3 border" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Expenses
                    </p>
                    <p className="text-base font-bold tabular-nums">{userProfile.categoryTotals.expenses}</p>
                  </div>
                  <div className="rounded-xl p-3 border" style={{ borderColor: 'var(--border)' }}>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Academic
                    </p>
                    <p className="text-base font-bold tabular-nums">{userProfile.categoryTotals.academic}</p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
                    Feature Interaction Breakdown
                  </h4>
                  {userProfile.features.length === 0 ? (
                    <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                      No feature interactions in this date range.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {userProfile.features.map((f) => (
                        <div
                          key={f.featureKey}
                          className="flex items-center justify-between rounded-xl px-3 py-2 border text-xs"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div>
                            <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {f.label}
                            </span>{' '}
                            <span className="capitalize text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              ({f.category})
                            </span>
                          </div>
                          <span className="font-bold tabular-nums">{f.interactions} interactions</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
