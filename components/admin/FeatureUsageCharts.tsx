'use client'

import { AdminCard } from '@/components/admin/AdminCard'

const CAT_COLORS: Record<string, string> = {
  personal: '#2563eb',
  expenses: '#10b981',
  academic: '#8b5cf6',
}

export function CategoryComparisonChart({
  data,
}: {
  data: Array<{ category: string; label: string; interactions: number; uniqueUsers: number }>
}) {
  const max = Math.max(...data.map((d) => d.interactions), 1)
  const hasAny = data.some((d) => d.interactions > 0)

  return (
    <AdminCard>
      <div className="mb-4">
        <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          Category Usage Comparison
        </h3>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Total interactions &amp; unique users by category
        </p>
      </div>

      {!hasAny ? (
        <p className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          No category interactions recorded in this period.
        </p>
      ) : (
        <div className="space-y-3">
          {data.map((d) => {
            const pct = Math.round((d.interactions / max) * 100)
            const color = CAT_COLORS[d.category] ?? '#2563eb'
            return (
              <div key={d.category} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {d.label}
                  </span>
                  <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    <strong style={{ color: 'var(--text-primary)' }}>{d.interactions}</strong> interactions ·{' '}
                    {d.uniqueUsers} users
                  </span>
                </div>
                <div className="h-3 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(pct, d.interactions > 0 ? 4 : 0)}%`, background: color }}
                    title={`${d.label}: ${d.interactions} interactions (${d.uniqueUsers} unique users)`}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </AdminCard>
  )
}

export function CategoryDonutChart({
  data,
}: {
  data: Array<{ category: string; label: string; interactions: number; sharePct: number }>
}) {
  const total = data.reduce((s, d) => s + d.interactions, 0)
  const r = 42
  const circ = 2 * Math.PI * r
  const segments = data.reduce<
    Array<{ category: string; seg: number; dashOffset: number; color: string }>
  >((acc, d) => {
    const prevOffset = acc.length > 0 ? acc[acc.length - 1].dashOffset - acc[acc.length - 1].seg : 0
    const seg = total > 0 ? (d.interactions / total) * circ : 0
    acc.push({
      category: d.category,
      seg,
      dashOffset: prevOffset,
      color: CAT_COLORS[d.category] ?? '#2563eb',
    })
    return acc
  }, [])

  return (
    <AdminCard>
      <div className="mb-4">
        <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          Category Contribution
        </h3>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Share of interactions across Personal, Expenses &amp; Academic
        </p>
      </div>

      {total === 0 ? (
        <p className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          No category share data in this period.
        </p>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-5">
          <div className="relative w-28 h-28 shrink-0">
            <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
              <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="12" />
              {segments.map((s) => (
                <circle
                  key={s.category}
                  cx="50"
                  cy="50"
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="12"
                  strokeDasharray={`${s.seg} ${circ}`}
                  strokeDashoffset={s.dashOffset}
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-sm font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {total}
              </span>
              <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>
                events
              </span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2">
            {data.map((d) => (
              <div key={d.category} className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ background: CAT_COLORS[d.category] ?? '#2563eb' }}
                  />
                  <span style={{ color: 'var(--text-primary)' }}>{d.label}</span>
                </div>
                <span className="font-semibold tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {d.sharePct}% ({d.interactions})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </AdminCard>
  )
}

export function ActiveUsersLineChart({
  data,
}: {
  data: Array<{ day: string; activeUsers: number; totalInteractions: number }>
}) {
  const maxUsers = Math.max(...data.map((d) => d.activeUsers), 1)
  const w = 480
  const h = 130
  const padX = 16
  const padY = 14

  const points =
    data.length > 1
      ? data
          .map((d, idx) => {
            const x = padX + (idx / (data.length - 1)) * (w - padX * 2)
            const y = h - padY - (d.activeUsers / maxUsers) * (h - padY * 2)
            return `${x},${y}`
          })
          .join(' ')
      : data.length === 1
      ? `${w / 2},${h / 2}`
      : ''

  return (
    <AdminCard>
      <div className="flex items-center justify-between mb-3">
        <div>
          <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Active Users Over Time
          </h3>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Daily unique users with tracked feature activity
          </p>
        </div>
        {data.length > 0 && (
          <span className="text-[11px] font-medium tabular-nums" style={{ color: 'var(--text-muted)' }}>
            Peak: {maxUsers} users/day
          </span>
        )}
      </div>

      {data.length === 0 ? (
        <p className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          No daily activity timeline available for this date range yet.
        </p>
      ) : (
        <div className="space-y-2">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-36 overflow-visible">
            <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="rgba(148,163,184,0.25)" />
            {data.length > 1 && (
              <polyline
                fill="none"
                stroke="#2563eb"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={points}
              />
            )}
            {data.map((d, idx) => {
              const x = data.length > 1 ? padX + (idx / (data.length - 1)) * (w - padX * 2) : w / 2
              const y = h - padY - (d.activeUsers / maxUsers) * (h - padY * 2)
              return (
                <circle key={d.day} cx={x} cy={y} r="3.5" fill="#2563eb">
                  <title>{`${d.day}: ${d.activeUsers} active users (${d.totalInteractions} interactions)`}</title>
                </circle>
              )
            })}
          </svg>
          <div className="flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{data[0]?.day}</span>
            <span>{data[data.length - 1]?.day}</span>
          </div>
        </div>
      )}
    </AdminCard>
  )
}

export function EngagementDistributionChart({
  data,
}: {
  data: Array<{ bucket: string; users: number }>
}) {
  const max = Math.max(...data.map((d) => d.users), 1)
  return (
    <AdminCard>
      <div className="mb-3">
        <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          User Engagement Distribution
        </h3>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Users grouped by number of distinct features used
        </p>
      </div>
      <div className="space-y-2.5">
        {data.map((row) => {
          const pct = Math.round((row.users / max) * 100)
          return (
            <div key={row.bucket} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span style={{ color: 'var(--text-secondary)' }}>{row.bucket}</span>
                <span className="font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {row.users}
                </span>
              </div>
              <div className="h-2 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                  style={{ width: `${Math.max(pct, row.users > 0 ? 4 : 0)}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </AdminCard>
  )
}

export function FeaturePopularityHorizontalChart({
  data,
}: {
  data: Array<{ featureKey: string; label: string; category: string; totalInteractions: number; uniqueUsers: number }>
}) {
  const max = Math.max(...data.map((d) => d.totalInteractions), 1)
  return (
    <AdminCard>
      <div className="mb-3">
        <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
          Feature Popularity (Top Features)
        </h3>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          Horizontal comparison of total interactions
        </p>
      </div>
      {data.length === 0 ? (
        <p className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          No feature usage data in this range.
        </p>
      ) : (
        <div className="space-y-2">
          {data.map((item) => {
            const pct = Math.round((item.totalInteractions / max) * 100)
            const color = CAT_COLORS[item.category] ?? '#2563eb'
            return (
              <div key={item.featureKey} className="flex items-center gap-3 text-xs">
                <span className="w-36 truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                  {item.label}
                </span>
                <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-black/[0.06] dark:bg-white/[0.08]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(pct, item.totalInteractions > 0 ? 3 : 0)}%`,
                      background: color,
                    }}
                    title={`${item.label}: ${item.totalInteractions} interactions, ${item.uniqueUsers} users`}
                  />
                </div>
                <span className="w-16 text-right tabular-nums font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {item.totalInteractions}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </AdminCard>
  )
}
