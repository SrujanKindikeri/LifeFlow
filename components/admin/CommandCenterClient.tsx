'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Activity, Users, MonitorSmartphone, ShieldAlert, HardDrive,
  Settings2, ScrollText, RefreshCw, AlertTriangle, CheckCircle2, Lock,
  GraduationCap, Briefcase, Mail,
} from 'lucide-react'
import { AdminCard } from '@/components/admin/AdminCard'
import { AcademicVerificationPanel } from '@/components/admin/AcademicVerificationPanel'
import { EmailCampaignsClient } from '@/components/admin/EmailCampaignsClient'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import type { AdminRole } from '@/models/AdminUser'

type ModuleKey =
  | 'overview'
  | 'users'
  | 'monitoring'
  | 'security'
  | 'storage'
  | 'operations'
  | 'audit'
  | 'academic_verification'
  | 'email_campaigns'

interface CommandCenterPayload {
  generatedAt: string
  overview: {
    users: {
      total: number
      active: number
      suspended: number
      deleted: number
      newLast24h: number
      activeNow: number
      activeSessions: number
    }
    health: {
      dbConnected: boolean
      maintenanceMode: boolean
      apiEvents24h: number
      apiFailures24h: number
      storageBackend: string
      storageHealthy: boolean
    }
    backgroundJobs: {
      pendingNotifications: number
      failedNotifications24h: number
      schedulerLocks: Array<{ key: string; lockedUntil: string | null }>
    }
    systemErrors: Array<{
      _id: string
      module: string
      operation: string
      httpStatus?: number
      errorCategory?: string
      errorMessage?: string
      createdAt: string
    }>
  }
  monitoring: {
    platforms: Array<{
      platform: 'web' | 'desktop' | 'android'
      activeSessions15m: number
      sessions24h: number
      versions: string[]
      telemetryAvailable: boolean
    }>
  }
  security: {
    failedLogins24h: number
    revokedSessions24h: number
    suspiciousIps: Array<{ ip: string; failures24h: number }>
    recentEvents: Array<{
      _id: string
      publicId?: string | null
      eventType: string
      outcome: string
      ip?: string | null
      deviceCategory?: string | null
      browser?: string | null
      createdAt: string
    }>
  }
  storage: {
    backend: string
    totalCombinedBytes: number
    vault: {
      documentCount: number
      plainBytes: number
      encryptedBytes: number
      pinProtectedCount: number
    }
    proofs: { count: number; bytes: number }
    uploadFailures24h: number
    capacityWarning: boolean
    userQuotaBytes: number
    perUserUsage: Array<{
      userId: string
      publicId: string
      documentCount: number
      usedBytes: number
      quotaPct: number
    }>
  }
  operations: {
    maintenanceMode: boolean
    desktopIntelligenceEnabled?: boolean
    dynamicIslandEnabled?: boolean
    lastBackupVerifiedAt: string | null
    collectionCount: number
    announcements: Array<{
      id: string
      title: string
      type: string
      status: string
      createdAt: string
    }>
  }
  auditLogs: Array<{
    _id: string
    actorName: string
    actorRole: string
    action: string
    result: string
    target?: { type: string; id: string } | null
    createdAt: string
  }>
  academicVerification?: {
    pendingCount: number
    underReviewCount: number
    changesRequestedCount: number
    verifiedCount: number
  }
  placement?: {
    activeListings: number
    expiredListings: number
    notificationsSent: number
    notificationsFailed: number
  }
}

interface AdminUserRow {
  _id: string
  publicId: string
  name: string
  email: string
  accountStatus: 'active' | 'suspended' | 'deleted'
  createdAt: string
}

interface AdminAccountRow {
  _id: string
  name: string
  email: string
  role: AdminRole
  isActive: boolean
}

function fmtBytes(n: number): string {
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const v = n / Math.pow(1024, i)
  return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`
}

export function CommandCenterClient({ adminRole }: { adminRole: AdminRole }) {
  const { success, error: toastError } = useToast()

  const [activeTab, setActiveTab] = useState<ModuleKey>('overview')
  const [data, setData] = useState<CommandCenterPayload | null>(null)
  const [loading, setLoading] = useState(true)

  // Users & Roles state
  const [usersQuery, setUsersQuery] = useState('')
  const [userRows, setUserRows] = useState<AdminUserRow[]>([])
  const [adminRows, setAdminRows] = useState<AdminAccountRow[]>([])

  // Announcements form
  const [annTitle, setAnnTitle] = useState('')
  const [annBody, setAnnBody] = useState('')
  const [annType, setAnnType] = useState('info')

  // Sensitive action confirmation + password reauth modal
  const [confirmOp, setConfirmOp] = useState<{
    title: string
    description: string
    requiresPassword: boolean
    onConfirm: (password: string) => Promise<void>
  } | null>(null)
  const [reauthPassword, setReauthPassword] = useState('')
  const [opBusy, setOpBusy] = useState(false)

  const loadOverview = useCallback(async (writeAudit = false) => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/command-center/overview?audit=${writeAudit ? '1' : '0'}`, {
        cache: 'no-store',
      })
      if (!res.ok) {
        toastError('Unable to load Command Center telemetry.')
        return
      }
      setData((await res.json()) as CommandCenterPayload)
    } catch {
      toastError('Failed to connect to Command Center API.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  const loadUsersAndAdmins = useCallback(async () => {
    try {
      const [uRes, aRes] = await Promise.all([
        fetch(`/api/admin/users?q=${encodeURIComponent(usersQuery.trim())}&limit=25`, { cache: 'no-store' }),
        adminRole === 'super_admin' ? fetch('/api/admin/admins', { cache: 'no-store' }) : Promise.resolve(null),
      ])
      if (uRes.ok) {
        const uData = (await uRes.json()) as { users: AdminUserRow[] }
        setUserRows(uData.users ?? [])
      }
      if (aRes && aRes.ok) {
        const aData = (await aRes.json()) as { admins?: AdminAccountRow[] }
        setAdminRows(aData.admins ?? [])
      }
    } catch {
      // Non-fatal
    }
  }, [usersQuery, adminRole])

  useEffect(() => {
    void loadOverview(true)
  }, [loadOverview])

  useEffect(() => {
    if (activeTab === 'users') {
      void loadUsersAndAdmins()
    }
  }, [activeTab, loadUsersAndAdmins])

  const runOperation = async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/admin/command-center/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, confirm: true }),
    })
    const out = (await res.json()) as { error?: { message?: string } | string }
    if (!res.ok) {
      const msg = typeof out.error === 'string' ? out.error : out.error?.message || 'Operation failed.'
      toastError(msg)
      return false
    }
    return true
  }

  const tabs: Array<{ key: ModuleKey; label: string; icon: React.ReactNode }> = [
    { key: 'overview', label: 'A · Overview', icon: <Activity size={14} /> },
    { key: 'users', label: 'B · Users & Roles', icon: <Users size={14} /> },
    { key: 'monitoring', label: 'C · App Monitoring', icon: <MonitorSmartphone size={14} /> },
    { key: 'security', label: 'D · Security', icon: <ShieldAlert size={14} /> },
    { key: 'storage', label: 'E · Storage', icon: <HardDrive size={14} /> },
    { key: 'operations', label: 'F · Operations', icon: <Settings2 size={14} /> },
    { key: 'audit', label: 'G · Audit Logs', icon: <ScrollText size={14} /> },
    { key: 'academic_verification', label: 'H · Academic Verification', icon: <GraduationCap size={14} /> },
    ...(adminRole === 'super_admin' || adminRole === 'admin'
      ? [{ key: 'email_campaigns' as ModuleKey, label: 'J · Email Campaigns', icon: <Mail size={14} /> }]
      : []),
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            LifeFlow Command Center
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Role: <strong className="uppercase">{adminRole.replace('_', ' ')}</strong> • Live database & platform telemetry
          </p>
        </div>
        <GlassButton variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={() => void loadOverview(false)}>
          Refresh Telemetry
        </GlassButton>
      </div>

      {/* Module Switcher */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
              activeTab === t.key ? 'nav-active-pill text-blue-600' : 'glass-subtle'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
        <Link
          href="/admin/placement"
          className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 glass-subtle hover:opacity-80"
        >
          <Briefcase size={14} />
          <span>I · Placement Management</span>
        </Link>
      </div>

      {loading || !data ? (
        <AdminCard className="p-8 text-center text-sm">Loading Command Center...</AdminCard>
      ) : (
        <>
          {/* MODULE A — OVERVIEW */}
          {activeTab === 'academic_verification' && (
            <AcademicVerificationPanel />
          )}

          {activeTab === 'email_campaigns' && (
            <EmailCampaignsClient />
          )}

          {activeTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Registered Users</p>
                  <p className="text-2xl font-bold mt-1">{data.overview.users.total}</p>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    {data.overview.users.active} active • {data.overview.users.suspended} suspended
                  </p>
                </AdminCard>
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Active Now</p>
                  <p className="text-2xl font-bold mt-1">{data.overview.users.activeNow}</p>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    {data.overview.users.activeSessions} active/idle tracked sessions
                  </p>
                </AdminCard>
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Database & API</p>
                  <div className="flex items-center gap-1.5 mt-1">
                    {data.overview.health.dbConnected ? (
                      <CheckCircle2 size={18} className="text-emerald-500" />
                    ) : (
                      <AlertTriangle size={18} className="text-rose-500" />
                    )}
                    <span className="text-lg font-bold">
                      {data.overview.health.dbConnected ? 'Connected' : 'Degraded'}
                    </span>
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    {data.overview.health.apiFailures24h} / {data.overview.health.apiEvents24h} failed events (24h)
                  </p>
                </AdminCard>
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Background Jobs & Storage</p>
                  <p className="text-lg font-bold mt-1 capitalize">{data.overview.health.storageBackend}</p>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    {data.overview.backgroundJobs.pendingNotifications} queued • {data.overview.backgroundJobs.failedNotifications24h} failed (24h)
                  </p>
                </AdminCard>
                {data.academicVerification && (
                  <AdminCard className="p-4">
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Academic Verifications</p>
                    <p className="text-2xl font-bold mt-1">{data.academicVerification.pendingCount} pending</p>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                      {data.academicVerification.changesRequestedCount} corrections • {data.academicVerification.verifiedCount} verified
                    </p>
                  </AdminCard>
                )}
                {data.placement && (
                  <AdminCard className="p-4">
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Placement &amp; Internships</p>
                    <p className="text-2xl font-bold mt-1">{data.placement.activeListings} active</p>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                      {data.placement.expiredListings} expired • {data.placement.notificationsSent} notifs sent
                    </p>
                  </AdminCard>
                )}
              </div>

              <AdminCard className="p-4">
                <h2 className="text-sm font-semibold mb-3">Recent System Errors (ModuleEvent)</h2>
                {data.overview.systemErrors.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No recorded system errors.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {data.overview.systemErrors.map((err) => (
                      <div key={err._id} className="flex justify-between border-b border-black/5 pb-1.5">
                        <span>
                          <strong>[{err.module}]</strong> {err.operation} — {err.errorCategory || err.errorMessage || 'Error'}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {err.httpStatus ?? ''} • {new Date(err.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </AdminCard>
            </div>
          )}

          {/* MODULE B — USER & ROLE MANAGEMENT */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <AdminCard className="p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 justify-between">
                  <h2 className="text-sm font-semibold">User Accounts</h2>
                  <div className="flex gap-2">
                    <input
                      value={usersQuery}
                      onChange={(e) => setUsersQuery(e.target.value)}
                      placeholder="Search name, email, LF-ID..."
                      className="glass-input px-3 py-1.5 rounded-xl text-xs"
                    />
                    <GlassButton variant="secondary" size="xs" onClick={() => void loadUsersAndAdmins()}>
                      Search
                    </GlassButton>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  {userRows.map((u) => (
                    <div key={u._id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl glass-subtle">
                      <div>
                        <span className="font-semibold">{u.name}</span>{' '}
                        <span style={{ color: 'var(--text-muted)' }}>({u.publicId}) • {u.email}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                            u.accountStatus === 'active'
                              ? 'bg-emerald-500/15 text-emerald-600'
                              : u.accountStatus === 'suspended'
                                ? 'bg-amber-500/15 text-amber-600'
                                : 'bg-rose-500/15 text-rose-600'
                          }`}
                        >
                          {u.accountStatus}
                        </span>
                        {(adminRole === 'super_admin' || adminRole === 'admin') && (
                          u.accountStatus === 'active' ? (
                            <GlassButton
                              variant="danger"
                              size="xs"
                              onClick={() => {
                                setConfirmOp({
                                  title: `Suspend ${u.publicId}?`,
                                  description: `Suspending ${u.email} revokes active sessions and blocks login immediately without deleting records.`,
                                  requiresPassword: false,
                                  onConfirm: async () => {
                                    const res = await fetch(`/api/admin/users/${u._id}`, {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ action: 'suspend', reason: 'Admin Command Center suspension' }),
                                    })
                                    if (res.ok) {
                                      success(`Suspended ${u.publicId}`)
                                      void loadUsersAndAdmins()
                                      void loadOverview(false)
                                    } else {
                                      toastError('Failed to suspend account.')
                                    }
                                  },
                                })
                              }}
                            >
                              Suspend
                            </GlassButton>
                          ) : (
                            <GlassButton
                              variant="secondary"
                              size="xs"
                              onClick={async () => {
                                const res = await fetch(`/api/admin/users/${u._id}`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ action: 'activate' }),
                                })
                                if (res.ok) {
                                  success(`Activated ${u.publicId}`)
                                  void loadUsersAndAdmins()
                                  void loadOverview(false)
                                } else {
                                  toastError('Failed to activate user.')
                                }
                              }}
                            >
                              Activate
                            </GlassButton>
                          )
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </AdminCard>

              {adminRole === 'super_admin' && (
                <AdminCard className="p-4 space-y-3">
                  <h2 className="text-sm font-semibold">Administrator Roles (Super Admin Policy Enforced)</h2>
                  <div className="space-y-2 text-xs">
                    {adminRows.map((adm) => (
                      <div key={adm._id} className="flex items-center justify-between p-2.5 rounded-xl glass-subtle">
                        <div>
                          <span className="font-semibold">{adm.name}</span> ({adm.email})
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-600 font-semibold uppercase">
                            {adm.role}
                          </span>
                          <span className={adm.isActive ? 'text-emerald-600' : 'text-rose-500'}>
                            {adm.isActive ? 'Active' : 'Disabled'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </AdminCard>
              )}
            </div>
          )}

          {/* MODULE C — APPLICATION MONITORING */}
          {activeTab === 'monitoring' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.monitoring.platforms.map((p) => (
                <AdminCard key={p.platform} className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold capitalize">
                      {p.platform === 'desktop' ? 'Windows Desktop' : p.platform === 'android' ? 'Android APK' : 'Web App'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        p.activeSessions15m > 0
                          ? 'bg-emerald-500/15 text-emerald-600'
                          : 'bg-slate-500/15 text-slate-500'
                      }`}
                    >
                      {p.activeSessions15m > 0 ? 'Telemetry Active' : 'No Active Telemetry'}
                    </span>
                  </div>
                  <p className="text-2xl font-bold">{p.activeSessions15m}</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Active sessions (last 15m) • {p.sessions24h} in last 24h
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Versions: {p.versions.length > 0 ? p.versions.join(', ') : 'Not reported yet'}
                  </p>
                </AdminCard>
              ))}
            </div>
          )}

          {/* MODULE D — SECURITY CENTER */}
          {activeTab === 'security' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Failed Logins (24h)</p>
                  <p className="text-2xl font-bold mt-1">{data.security.failedLogins24h}</p>
                </AdminCard>
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Revoked Sessions (24h)</p>
                  <p className="text-2xl font-bold mt-1">{data.security.revokedSessions24h}</p>
                </AdminCard>
                <AdminCard className="p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Flagged IPs (&ge;3 failures/24h)</p>
                  <p className="text-2xl font-bold mt-1">{data.security.suspiciousIps.length}</p>
                </AdminCard>
              </div>

              <AdminCard className="p-4 space-y-2">
                <h2 className="text-sm font-semibold">Recent Security Events (Sanitized)</h2>
                <div className="space-y-1.5 text-xs">
                  {data.security.recentEvents.map((ev) => (
                    <div key={ev._id} className="flex justify-between border-b border-black/5 pb-1">
                      <span>
                        <strong>{ev.eventType}</strong> ({ev.outcome}) • {ev.publicId || 'anonymous'} • {ev.ip || 'unknown IP'}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>{new Date(ev.createdAt).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </AdminCard>
            </div>
          )}

          {/* MODULE E — STORAGE MANAGEMENT */}
          {activeTab === 'storage' && (
            <div className="space-y-4">
              <AdminCard className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Vault & Proof Storage Health</h2>
                  <span className="text-xs px-2 py-0.5 rounded bg-blue-500/15 text-blue-600 uppercase font-semibold">
                    {data.storage.backend}
                  </span>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Total Encrypted Vault: <strong>{fmtBytes(data.storage.vault.encryptedBytes)}</strong> ({data.storage.vault.documentCount} files, {data.storage.vault.pinProtectedCount} PIN-locked) • Receipt Proofs: <strong>{fmtBytes(data.storage.proofs.bytes)}</strong> ({data.storage.proofs.count}) • Upload Rejections (24h): <strong>{data.storage.uploadFailures24h}</strong>
                </p>
                {data.storage.capacityWarning && (
                  <p className="text-xs text-amber-600 font-semibold flex items-center gap-1">
                    <AlertTriangle size={13} /> Storage capacity threshold warning triggered.
                  </p>
                )}
              </AdminCard>

              <AdminCard className="p-4 space-y-2">
                <h3 className="text-sm font-semibold">Per-User Aggregated Consumption (Zero Content Access)</h3>
                <div className="space-y-1.5 text-xs">
                  {data.storage.perUserUsage.length === 0 ? (
                    <p style={{ color: 'var(--text-muted)' }}>No vault files stored yet.</p>
                  ) : (
                    data.storage.perUserUsage.map((row) => (
                      <div key={row.userId} className="flex justify-between p-2 rounded-lg glass-subtle">
                        <span>{row.publicId} • {row.documentCount} encrypted file(s)</span>
                        <span>{fmtBytes(row.usedBytes)} ({row.quotaPct}% of quota)</span>
                      </div>
                    ))
                  )}
                </div>
              </AdminCard>
            </div>
          )}

          {/* MODULE F — SYSTEM OPERATIONS */}
          {activeTab === 'operations' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <AdminCard className="p-4 space-y-3">
                <h2 className="text-sm font-semibold">Maintenance & Background Jobs</h2>
                <div className="flex items-center justify-between p-3 rounded-xl glass-subtle text-xs">
                  <div>
                    <div className="font-semibold">Maintenance Mode</div>
                    <div style={{ color: 'var(--text-muted)' }}>
                      Current: {data.operations.maintenanceMode ? 'ENABLED' : 'Disabled'}
                    </div>
                  </div>
                  <GlassButton
                    variant={data.operations.maintenanceMode ? 'secondary' : 'danger'}
                    size="xs"
                    icon={<Lock size={12} />}
                    onClick={() => {
                      const nextState = !data.operations.maintenanceMode
                      setReauthPassword('')
                      setConfirmOp({
                        title: nextState ? 'Enable Maintenance Mode?' : 'Disable Maintenance Mode?',
                        description: 'Super Admin password re-authentication required.',
                        requiresPassword: true,
                        onConfirm: async (pw) => {
                          if (await runOperation({ operation: 'toggle_maintenance', maintenanceEnabled: nextState, adminPassword: pw })) {
                            success(`Maintenance mode ${nextState ? 'enabled' : 'disabled'}.`)
                            void loadOverview(false)
                          }
                        },
                      })
                    }}
                  >
                    {data.operations.maintenanceMode ? 'Disable' : 'Enable'}
                  </GlassButton>
                </div>

                {/* Feature Controls */}
                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border)' }}>
                  <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    Feature Controls
                  </div>
                  <div className="flex items-center justify-between p-3 rounded-xl glass-subtle text-xs">
                    <div>
                      <div className="font-semibold">Desktop Intelligence</div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        Current: {data.operations.desktopIntelligenceEnabled !== false ? 'ENABLED' : 'DISABLED (hidden from users)'}
                      </div>
                    </div>
                    <GlassButton
                      variant={data.operations.desktopIntelligenceEnabled !== false ? 'danger' : 'secondary'}
                      size="xs"
                      icon={<Lock size={12} />}
                      onClick={() => {
                        const nextState = data.operations.desktopIntelligenceEnabled === false
                        setReauthPassword('')
                        setConfirmOp({
                          title: nextState ? 'Enable Desktop Intelligence?' : 'Disable Desktop Intelligence?',
                          description: nextState
                            ? 'Restores Desktop Intelligence navigation, settings, and monitoring availability (individual user consent still required). Super Admin password required.'
                            : 'Hides Desktop Intelligence across navigation/pages and stops all desktop monitoring & analytics workers. Dynamic Island, Notes, Tasks, Habits, Expenses, and Focus timer remain active. Super Admin password required.',
                          requiresPassword: true,
                          onConfirm: async (pw) => {
                            if (
                              await runOperation({
                                operation: 'toggle_desktop_intelligence',
                                desktopIntelligenceEnabled: nextState,
                                adminPassword: pw,
                              })
                            ) {
                              success(`Desktop Intelligence ${nextState ? 'enabled' : 'disabled'}.`)
                              void loadOverview(false)
                            }
                          },
                        })
                      }}
                    >
                      {data.operations.desktopIntelligenceEnabled !== false ? 'Disable' : 'Enable'}
                    </GlassButton>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setReauthPassword('')
                      setConfirmOp({
                        title: 'Run Notification Scheduler?',
                        description: 'Executes controlled notification scheduler pass and records an audit entry.',
                        requiresPassword: true,
                        onConfirm: async (pw) => {
                          if (await runOperation({ operation: 'trigger_job', job: 'notifications', adminPassword: pw })) {
                            success('Notification job executed.')
                            void loadOverview(false)
                          }
                        },
                      })
                    }}
                  >
                    Trigger Notification Job
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setReauthPassword('')
                      setConfirmOp({
                        title: 'Run Subscription Billing Job?',
                        description: 'Executes controlled subscription billing pass and logs audit trail.',
                        requiresPassword: true,
                        onConfirm: async (pw) => {
                          if (await runOperation({ operation: 'trigger_job', job: 'subscriptions', adminPassword: pw })) {
                            success('Subscription job executed.')
                            void loadOverview(false)
                          }
                        },
                      })
                    }}
                  >
                    Trigger Subscription Job
                  </GlassButton>
                </div>

                <div className="p-3 rounded-xl glass-subtle text-xs space-y-1">
                  <div className="font-semibold">Database & Backup Status</div>
                  <div style={{ color: 'var(--text-muted)' }}>
                    Collections: {data.operations.collectionCount} • Last verified check:{' '}
                    {data.operations.lastBackupVerifiedAt
                      ? new Date(data.operations.lastBackupVerifiedAt).toLocaleString()
                      : 'Not recorded'}
                  </div>
                  <GlassButton
                    variant="ghost"
                    size="xs"
                    onClick={async () => {
                      if (await runOperation({ operation: 'record_backup_check' })) {
                        success('Backup verification timestamp recorded.')
                        void loadOverview(false)
                      }
                    }}
                  >
                    Record Backup Verification
                  </GlassButton>
                </div>
              </AdminCard>

              <AdminCard className="p-4 space-y-3">
                <h2 className="text-sm font-semibold">Publish Announcement</h2>
                <input
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Announcement title"
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <select
                  value={annType}
                  onChange={(e) => setAnnType(e.target.value)}
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="info">Info</option>
                  <option value="warning">Warning</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="success">Success</option>
                </select>
                <textarea
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  rows={3}
                  placeholder="Message shown to LifeFlow users..."
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                />
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={async () => {
                    if (await runOperation({ operation: 'create_announcement', announcement: { title: annTitle, body: annBody, type: annType } })) {
                      success('Announcement published.')
                      setAnnTitle('')
                      setAnnBody('')
                      void loadOverview(false)
                    }
                  }}
                >
                  Publish Announcement
                </GlassButton>
              </AdminCard>
            </div>
          )}

          {/* MODULE G — AUDIT LOGS */}
          {activeTab === 'audit' && (
            <AdminCard className="p-4 space-y-2">
              <h2 className="text-sm font-semibold">Immutable Administrator Audit Trail</h2>
              <div className="space-y-1.5 text-xs">
                {data.auditLogs.map((log) => (
                  <div key={log._id} className="flex justify-between border-b border-black/5 pb-1">
                    <span>
                      <strong>{log.action}</strong> ({log.result}) by {log.actorName} [{log.actorRole}]
                      {log.target ? ` -> ${log.target.type}:${log.target.id}` : ''}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>{new Date(log.createdAt).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </AdminCard>
          )}
        </>
      )}

      {/* Confirmation + Re-auth Modal */}
      <Modal isOpen={Boolean(confirmOp)} onClose={() => setConfirmOp(null)} title={confirmOp?.title} size="xs">
        <div className="space-y-3">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {confirmOp?.description}
          </p>
          {confirmOp?.requiresPassword && (
            <input
              type="password"
              value={reauthPassword}
              onChange={(e) => setReauthPassword(e.target.value)}
              placeholder="Current admin password"
              className="glass-input w-full px-3 py-2 rounded-xl text-xs"
            />
          )}
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setConfirmOp(null)}>Cancel</GlassButton>
            <GlassButton
              variant="danger"
              loading={opBusy}
              onClick={async () => {
                if (!confirmOp) return
                setOpBusy(true)
                try {
                  await confirmOp.onConfirm(reauthPassword)
                  setConfirmOp(null)
                } finally {
                  setOpBusy(false)
                }
              }}
            >
              Confirm
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
