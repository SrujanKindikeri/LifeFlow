'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, Shield, Key, AlertTriangle, UserCheck, ShieldAlert } from 'lucide-react'
import { AdminCard, SectionHeader, ErrorState, LoadingSpinner, StatCard, StatusBadge } from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'

interface SecurityData {
  checkedAt: string
  users: { total: number; emailVerified: number; totpEnabled: number; emailOtpEnabled: number;
           eitherTwoFaEnabled: number; deletedAccounts: number; pendingPasswordReset: number }
  adminActivity: { loginFailuresLast24h: number; loginSuccessesLast24h: number }
  recentActivity: Array<{ actorName: string; actorRole: string; action: string; result: string; target: unknown; at: string }>
}

interface RestrictedUserItem {
  _id: string
  publicId: string
  name: string
  email: string
  accountStatus: string
  suspendedAt?: string | null
  suspendedReason?: string | null
  suspendedBy?: string | null
}

interface UserSecurityEventItem {
  _id: string
  publicId: string | null
  eventType: string
  outcome: string
  severity: string
  metadata?: Record<string, unknown>
  createdAt: string
}

export function SecurityClient() {
  const [data, setData]         = useState<SecurityData | null>(null)
  const [restrictedUsers, setRestrictedUsers] = useState<RestrictedUserItem[]>([])
  const [userEvents, setUserEvents] = useState<UserSecurityEventItem[]>([])
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true)
    try {
      const [res, userSecRes] = await Promise.all([
        fetch('/api/admin/security'),
        fetch('/api/admin/security/users').catch(() => null),
      ])
      const json = await res.json()
      if (!res.ok) throw new Error(json.error?.message ?? 'Failed')
      setData(json)
      if (userSecRes?.ok) {
        const uJson = await userSecRes.json().catch(() => null)
        if (uJson) {
          setRestrictedUsers(uJson.restrictedUsers ?? [])
          setUserEvents(uJson.securityEvents ?? [])
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed') }
    finally { setLoading(false); setRefreshing(false) }
  }, [])

  const handleUserDecision = async (
    userId: string,
    decision: 'restore' | 'continue_restriction' | 'permanently_suspend',
  ) => {
    setActionBusyId(userId)
    try {
      const reason =
        decision === 'restore'
          ? 'Reviewed and restored by security administrator'
          : decision === 'permanently_suspend'
            ? 'Confirmed suspension after security review'
            : 'Temporary restriction extended pending review'
      const res = await fetch('/api/admin/security/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, decision, reason }),
      })
      if (res.ok) {
        await load(true)
      }
    } finally {
      setActionBusyId(null)
    }
  }

  useEffect(() => { void load() }, [load])

  if (loading) return <div className="flex justify-center py-12"><LoadingSpinner /></div>
  if (error)   return <ErrorState message={error} />
  const d = data!
  const twoFaPct = d.users.total > 0 ? Math.round((d.users.eitherTwoFaEnabled / d.users.total) * 100) : 0

  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        <button onClick={() => load(true)} disabled={refreshing}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="2FA Adoption"        value={`${twoFaPct}%`} sub={`${d.users.eitherTwoFaEnabled} of ${d.users.total}`}
          color={twoFaPct > 50 ? 'success' : 'warning'} icon={<Shield size={16} />} />
        <StatCard label="TOTP Enabled"         value={d.users.totpEnabled}  icon={<Key size={16} />}     color="info" />
        <StatCard label="Email OTP Enabled"    value={d.users.emailOtpEnabled} icon={<Key size={16} />}  color="info" />
        <StatCard label="Pending Pwd Reset"    value={d.users.pendingPasswordReset} icon={<AlertTriangle size={16} />}
          color={d.users.pendingPasswordReset > 0 ? 'warning' : 'default'} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <AdminCard>
          <p className="text-[11px] uppercase tracking-wide mb-1" style={{ color: 'var(--text-muted)' }}>Admin Logins (24h)</p>
          <p className="text-[28px] font-bold" style={{ color: 'var(--success)' }}>{d.adminActivity.loginSuccessesLast24h}</p>
          <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>successful</p>
        </AdminCard>
        <AdminCard>
          <p className="text-[11px] uppercase tracking-wide mb-1" style={{ color: 'var(--text-muted)' }}>Admin Login Failures (24h)</p>
          <p className="text-[28px] font-bold" style={{ color: d.adminActivity.loginFailuresLast24h > 0 ? 'var(--danger)' : 'var(--text-primary)' }}>
            {d.adminActivity.loginFailuresLast24h}
          </p>
          <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>failed attempts</p>
        </AdminCard>
      </div>

      <div>
        <SectionHeader title="Recent Admin Activity (7 days)" />
        <AdminCard padding="sm">
          {d.recentActivity.length === 0
            ? <p className="text-[13px] text-center py-4" style={{ color: 'var(--text-muted)' }}>No activity recorded.</p>
            : <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {d.recentActivity.map((act, i) => (
                  <div key={i} className="flex items-center justify-between py-2.5 gap-3 text-[12px]">
                    <div className="flex-1 min-w-0">
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{act.actorName}</span>
                      <span className="ml-1" style={{ color: 'var(--text-muted)' }}>· {act.action.replace(/_/g, ' ')}</span>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-faint)' }}>{formatRelativeTime(act.at)}</p>
                    </div>
                    <StatusBadge status={act.result} />
                  </div>
                ))}
              </div>}
        </AdminCard>
      </div>

      {/* Restricted User Accounts & Admin Restoration Workflow */}
      <div>
        <SectionHeader title={`Restricted User Accounts (${restrictedUsers.length})`} />
        <AdminCard padding="sm">
          {restrictedUsers.length === 0 ? (
            <p className="text-[13px] text-center py-4" style={{ color: 'var(--text-muted)' }}>
              No restricted user accounts.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {restrictedUsers.map((u) => (
                <div key={u._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-[12px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {u.name} <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>({u.publicId})</span>
                    </p>
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {u.suspendedReason || 'Temporary security restriction'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={actionBusyId === u._id}
                      onClick={() => void handleUserDecision(u._id, 'restore')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                    >
                      <UserCheck size={12} /> Restore
                    </button>
                    <button
                      type="button"
                      disabled={actionBusyId === u._id}
                      onClick={() => void handleUserDecision(u._id, 'permanently_suspend')}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
                    >
                      <ShieldAlert size={12} /> Keep Suspended
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>

      {/* User Security & DLP Incidents */}
      <div>
        <SectionHeader title="Recent User Security & AI DLP Events" />
        <AdminCard padding="sm">
          {userEvents.length === 0 ? (
            <p className="text-[13px] text-center py-4" style={{ color: 'var(--text-muted)' }}>
              No security incidents recorded.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {userEvents.slice(0, 20).map((ev) => (
                <div key={ev._id} className="flex items-center justify-between gap-3 py-2.5 text-[12px]">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {ev.eventType.replace(/_/g, ' ')}
                    </span>
                    {ev.publicId && (
                      <span className="ml-1.5 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        ({ev.publicId})
                      </span>
                    )}
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-faint)' }}>
                      Severity: {ev.severity} · {formatRelativeTime(ev.createdAt)}
                      {typeof ev.metadata?.category === 'string' ? ` · ${ev.metadata.category}` : ''}
                    </p>
                  </div>
                  <StatusBadge status={ev.outcome} />
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      </div>
    </div>
  )
}
