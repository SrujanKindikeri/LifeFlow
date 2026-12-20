'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { ConfirmDialog } from '@/components/admin/AdminCard'

interface EmailDeliveryInfo {
  status: string
  lastAttemptAt?: string | null
  errorCategory?: string | null
}

interface StaffMember {
  _id: string
  name: string
  email: string
  loginId?: string
  department?: string
  role: string
  status?: 'pending_activation' | 'active' | 'suspended' | 'revoked'
  isActive: boolean
  otpMandatory?: boolean
  lastLoginAt?: string | null
  createdAt?: string
  permissionOverrides?: { allow: string[]; deny: string[] }
  emailDelivery?: EmailDeliveryInfo | null
}

interface RoleItem {
  slug: string
  name: string
  description: string
}

interface SecurityOverview {
  metrics: {
    totalStaff: number
    activeAdmins: number
    activeSupport: number
    pendingActivations: number
    suspendedAccounts: number
    otpMandatoryCount: number
    recentFailedLogins: number
    recentPermissionChanges: number
  }
  alerts: Array<{ severity: 'warning' | 'critical' | 'info'; title: string; count: number }>
}

const STATUS_STYLE: Record<string, string> = {
  active: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  pending_activation: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  suspended: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  revoked: 'bg-slate-500/20 text-slate-600 dark:text-slate-300',
}

function EmailDeliveryBadge({
  delivery,
  staffId,
  isPending,
  onResend,
}: {
  delivery: EmailDeliveryInfo | null | undefined
  staffId: string
  isPending: boolean
  onResend: (id: string) => void
}) {
  if (!delivery) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-500/10 text-slate-500 dark:text-slate-400">
        Unknown
      </span>
    )
  }

  const { status } = delivery
  const isFailed = status === 'failed' || status === 'dead_letter'
  const showResend = isFailed || (isPending && status === 'sent')

  let badgeClass = 'bg-slate-500/10 text-slate-500 dark:text-slate-400'
  let label = 'Unknown'

  if (status === 'sent') {
    badgeClass = 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
    label = 'Sent'
  } else if (status === 'sending' || status === 'queued') {
    badgeClass = 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
    label = 'Pending'
  } else if (isFailed) {
    badgeClass = 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
    label = 'Failed'
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${badgeClass}`}>
        {label}
      </span>
      {showResend && (
        <button
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          onClick={() => onResend(staffId)}
        >
          <Mail size={10} /> Resend
        </button>
      )}
    </div>
  )
}

export function StaffManagementClient({
  currentAdminId,
}: {
  currentAdminId: string
  adminRole?: string
}) {
  const { success, error: toastError } = useToast()
  const [staff, setStaff] = useState<StaffMember[]>([])
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [overview, setOverview] = useState<SecurityOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    name: '',
    email: '',
    loginId: '',
    role: 'admin',
    department: '',
  })

  const [editTarget, setEditTarget] = useState<StaffMember | null>(null)
  const [editForm, setEditForm] = useState({
    name: '',
    department: '',
    role: 'admin',
    allowOverrides: '',
    denyOverrides: '',
  })

  // ConfirmDialog state for revoke
  const [revokeTarget, setRevokeTarget] = useState<StaffMember | null>(null)
  const [revokeLoading, setRevokeLoading] = useState(false)

  // ConfirmDialog state for permanent delete
  const [deleteTarget, setDeleteTarget] = useState<StaffMember | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [staffRes, ovRes] = await Promise.all([
        fetch('/api/admin/staff', { cache: 'no-store' }),
        fetch('/api/admin/security/overview', { cache: 'no-store' }),
      ])
      if (staffRes.ok) {
        const d = await staffRes.json()
        setStaff(d.staff ?? [])
        setRoles(d.roles ?? [])
      }
      if (ovRes.ok) {
        setOverview(await ovRes.json())
      }
    } catch {
      toastError('Failed to load staff accounts.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  async function handleCreate() {
    setSaving(true)
    try {
      const res = await fetch('/api/admin/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          ...(form.loginId.trim() ? { loginId: form.loginId.trim() } : {}),
          role: form.role,
          department: form.department.trim() || undefined,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Failed to create staff account')

      if (d.emailDelivery && !d.emailDelivery.ok) {
        toastError(`Staff created (${d.staff.loginId}), but activation email failed: ${d.emailDelivery.error || 'SMTP error'}. Use Resend Activation.`)
      } else {
        success(`Staff account created (${d.staff.loginId}). Activation email sent.`)
      }
      setCreateOpen(false)
      setForm({ name: '', email: '', loginId: '', role: 'admin', department: '' })
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Creation failed')
    } finally {
      setSaving(false)
    }
  }

  async function runStaffAction(
    id: string,
    payload: Record<string, unknown>,
    okMsg: string,
  ) {
    try {
      const res = await fetch(`/api/admin/staff/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Action failed')
      if (d.emailDelivery && !d.emailDelivery.ok) {
        toastError(`Email delivery failed: ${d.emailDelivery.error || 'SMTP error'}`)
      } else {
        success(okMsg)
      }
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Action failed')
    }
  }

  async function handleSaveEdit() {
    if (!editTarget) return
    setSaving(true)
    try {
      const allow = editForm.allowOverrides.split(',').map((s) => s.trim()).filter(Boolean)
      const deny = editForm.denyOverrides.split(',').map((s) => s.trim()).filter(Boolean)
      await runStaffAction(
        editTarget._id,
        {
          name: editForm.name,
          department: editForm.department,
          role: editForm.role,
          permissionOverrides: { allow, deny },
        },
        'Staff details & permissions updated',
      )
      setEditTarget(null)
    } finally {
      setSaving(false)
    }
  }

  async function handleConfirmRevoke() {
    if (!revokeTarget) return
    setRevokeLoading(true)
    try {
      await runStaffAction(revokeTarget._id, { action: 'revoke' }, 'Access revoked')
    } finally {
      setRevokeLoading(false)
      setRevokeTarget(null)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleteLoading(true)
    try {
      const res = await fetch(`/api/admin/staff/${deleteTarget._id}`, { method: 'DELETE' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Delete failed')
      success(`Staff account for ${deleteTarget.name} permanently deleted.`)
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Delete failed')
    } finally {
      setDeleteLoading(false)
      setDeleteTarget(null)
    }
  }

  const filteredStaff = staff.filter((s) =>
    `${s.name} ${s.email} ${s.loginId ?? ''} ${s.role} ${s.department ?? ''}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Security & Staff Metrics */}
      {overview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            {[
              { label: 'Total Staff', val: overview.metrics.totalStaff },
              { label: 'Active Admins', val: overview.metrics.activeAdmins },
              { label: 'Active Support', val: overview.metrics.activeSupport },
              { label: 'Pending Setup', val: overview.metrics.pendingActivations },
              { label: 'Suspended', val: overview.metrics.suspendedAccounts },
              { label: 'OTP Enforced', val: overview.metrics.otpMandatoryCount },
              { label: 'Failed Logins (24h)', val: overview.metrics.recentFailedLogins },
              { label: 'Perm Changes (7d)', val: overview.metrics.recentPermissionChanges },
            ].map((m) => (
              <GlassCard key={m.label} className="p-3">
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{m.label}</p>
                <p className="text-xl font-bold mt-1">{m.val}</p>
              </GlassCard>
            ))}
          </div>

          {overview.alerts.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {overview.alerts.map((a, idx) => (
                <div
                  key={idx}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs ${
                    a.severity === 'critical'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : a.severity === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-indigo-500/20 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <AlertTriangle size={14} /> {a.title}
                  </span>
                  <span className="font-bold">{a.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-0 w-full sm:min-w-[240px] max-w-md">
          <GlassInput
            placeholder="Search by name, email, Login ID, or role..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <GlassButton size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={() => void loadAll()}>
            Refresh
          </GlassButton>
          <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCreateOpen(true)}>
            Add Staff Account
          </GlassButton>
        </div>
      </div>

      {/* Staff Table */}
      <GlassCard className="overflow-x-auto p-0">
        {loading ? (
          <p className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>Loading staff directory...</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                <th className="py-3 px-4 font-semibold">Staff Member</th>
                <th className="py-3 px-4 font-semibold">Login ID</th>
                <th className="py-3 px-4 font-semibold">Role &amp; Dept</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold">Email Delivery</th>
                <th className="py-3 px-4 font-semibold">Gmail OTP</th>
                <th className="py-3 px-4 font-semibold">Last Login</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {filteredStaff.map((s) => {
                const effStatus = s.status || (s.isActive ? 'active' : 'suspended')
                const isSelf = s._id === currentAdminId
                return (
                  <tr key={s._id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {s.name} {isSelf && <span className="text-[10px] text-indigo-500">(you)</span>}
                      </p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{s.email}</p>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {s.loginId || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-semibold uppercase text-[10px]">
                        {s.role.replace(/_/g, ' ')}
                      </span>
                      {s.department && (
                        <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{s.department}</p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${STATUS_STYLE[effStatus] || ''}`}>
                        {effStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <EmailDeliveryBadge
                        delivery={s.emailDelivery}
                        staffId={s._id}
                        isPending={effStatus === 'pending_activation'}
                        onResend={(id) => void runStaffAction(id, { action: 'resend_activation' }, 'Activation email resent')}
                      />
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <ShieldCheck size={12} /> Mandatory
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {s.lastLoginAt ? new Date(s.lastLoginAt).toLocaleString() : 'Never'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {!isSelf && (
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditTarget(s)
                              setEditForm({
                                name: s.name,
                                department: s.department || '',
                                role: s.role,
                                allowOverrides: (s.permissionOverrides?.allow ?? []).join(', '),
                                denyOverrides: (s.permissionOverrides?.deny ?? []).join(', '),
                              })
                            }}
                          >
                            Edit
                          </GlassButton>
                          {effStatus === 'pending_activation' && (
                            <GlassButton
                              size="sm"
                              variant="secondary"
                              icon={<Mail size={12} />}
                              onClick={() => void runStaffAction(s._id, { action: 'resend_activation' }, 'Activation email resent')}
                            >
                              Resend Link
                            </GlassButton>
                          )}
                          {effStatus === 'active' ? (
                            <GlassButton
                              size="sm"
                              variant="secondary"
                              icon={<UserX size={12} />}
                              onClick={() => void runStaffAction(s._id, { action: 'suspend' }, 'Staff account suspended')}
                            >
                              Suspend
                            </GlassButton>
                          ) : effStatus === 'suspended' ? (
                            <GlassButton
                              size="sm"
                              variant="primary"
                              icon={<UserCheck size={12} />}
                              onClick={() => void runStaffAction(s._id, { action: 'activate' }, 'Staff account activated')}
                            >
                              Activate
                            </GlassButton>
                          ) : null}
                          {effStatus !== 'revoked' && (
                            <GlassButton
                              size="sm"
                              variant="secondary"
                              icon={<ShieldAlert size={12} />}
                              onClick={() => setRevokeTarget(s)}
                            >
                              Revoke
                            </GlassButton>
                          )}
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            icon={<Trash2 size={12} />}
                            onClick={() => setDeleteTarget(s)}
                          >
                            Delete
                          </GlassButton>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </GlassCard>

      {/* Create Staff Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Staff Account (Activation Email)" size="md">
        <div className="space-y-3">
          <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/20 p-3 text-xs text-indigo-700 dark:text-indigo-300 flex items-start gap-2">
            <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
            <span>
              Account starts in <strong>Pending Activation</strong>. A single-use setup link is emailed so the staff member sets their own password. Gmail OTP is mandatory on every sign-in.
            </span>
          </div>
          <GlassInput label="Full Name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          <GlassInput label="Email Address (Gmail/Workspace)" type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Login ID (optional, auto-generated)" value={form.loginId} onChange={(e) => setForm((p) => ({ ...p, loginId: e.target.value }))} placeholder="LF-STF-XXXXXX" />
            <GlassInput label="Department / Team (optional)" value={form.department} onChange={(e) => setForm((p) => ({ ...p, department: e.target.value }))} placeholder="Operations / Academic" />
          </div>
          <GlassSelect
            label="Assigned Role"
            value={form.role}
            onChange={(val) => setForm((p) => ({ ...p, role: val }))}
            options={roles.map((r) => ({ value: r.slug, label: r.name }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={() => void handleCreate()}>
              Create &amp; Send Activation
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal isOpen={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={`Edit Staff — ${editTarget?.name || ''}`} size="md">
        {editTarget && (
          <div className="space-y-3">
            <GlassInput label="Full Name" value={editForm.name} onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))} />
            <GlassInput label="Department / Team" value={editForm.department} onChange={(e) => setEditForm((p) => ({ ...p, department: e.target.value }))} />
            <GlassSelect
              label="Role"
              value={editForm.role}
              onChange={(val) => setEditForm((p) => ({ ...p, role: val }))}
              options={roles.map((r) => ({ value: r.slug, label: r.name }))}
            />
            <GlassInput
              label="Permission Allow Overrides (comma-separated module:action)"
              value={editForm.allowOverrides}
              onChange={(e) => setEditForm((p) => ({ ...p, allowOverrides: e.target.value }))}
              placeholder="e.g. placement:publish, audit_logs:export"
            />
            <GlassInput
              label="Permission Deny Overrides (comma-separated module:action)"
              value={editForm.denyOverrides}
              onChange={(e) => setEditForm((p) => ({ ...p, denyOverrides: e.target.value }))}
              placeholder="e.g. users:delete"
            />
            <div className="flex items-center justify-between pt-2">
              <GlassButton
                size="sm"
                variant="secondary"
                onClick={() => void runStaffAction(editTarget._id, { action: 'reset_activation' }, 'Activation reset & email sent')}
              >
                Reset Activation
              </GlassButton>
              <div className="flex gap-2">
                <GlassButton variant="secondary" onClick={() => setEditTarget(null)}>Cancel</GlassButton>
                <GlassButton variant="primary" loading={saving} onClick={() => void handleSaveEdit()}>
                  Save Changes
                </GlassButton>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Revoke Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Access"
        message={`Revoke access for ${revokeTarget?.name ?? 'this staff member'}? They will no longer be able to log in.`}
        confirmLabel="Revoke"
        danger
        loading={revokeLoading}
        onConfirm={() => void handleConfirmRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />

      {/* Delete Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Account Permanently"
        message={`This will permanently delete ${deleteTarget?.name ?? 'this staff account'}'s account and all associated activation tokens. This action cannot be undone.`}
        confirmLabel="Delete Permanently"
        destructive
        loading={deleteLoading}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
