'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Eye, KeyRound, Plus, RefreshCw, Save, Trash2, Users } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

interface RoleItem {
  _id: string
  slug: string
  name: string
  description: string
  isSystem: boolean
  permissions: string[]
  userCount?: number
}

interface ModuleDef {
  id: string
  label: string
  description: string
  routePrefix: string
  supportedActions: string[]
}

interface AssignedUser {
  _id: string
  name: string
  email: string
  loginId?: string
  status?: string
  department?: string
}

export function RolesPermissionsClient() {
  const { success, error: toastError } = useToast()
  const [roles, setRoles] = useState<RoleItem[]>([])
  const [modules, setModules] = useState<ModuleDef[]>([])
  const [selectedSlug, setSelectedSlug] = useState<string>('admin')
  const [assignedUsers, setAssignedUsers] = useState<AssignedUser[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editPerms, setEditPerms] = useState<Set<string>>(new Set())

  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newSlug, setNewSlug] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)

  const loadRoles = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/roles', { cache: 'no-store' })
      if (!res.ok) throw new Error('Failed to load roles')
      const d = await res.json()
      const list: RoleItem[] = d.roles ?? []
      setRoles(list)
      setModules(d.modules ?? [])
      const current = list.find((r) => r.slug === selectedSlug) || list[0]
      if (current) {
        setSelectedSlug(current.slug)
        setEditName(current.name)
        setEditDesc(current.description)
        setEditPerms(new Set(current.permissions))
      }
    } catch {
      toastError('Unable to load roles and permissions.')
    } finally {
      setLoading(false)
    }
  }, [selectedSlug, toastError])

  useEffect(() => {
    void loadRoles()
  }, [loadRoles])

  useEffect(() => {
    let active = true
    async function loadAssigned() {
      if (!selectedSlug) return
      try {
        const res = await fetch(`/api/admin/roles/${encodeURIComponent(selectedSlug)}`, { cache: 'no-store' })
        if (!res.ok || !active) return
        const d = await res.json()
        setAssignedUsers(d.users ?? [])
      } catch {
        // ignore
      }
    }
    void loadAssigned()
    return () => {
      active = false
    }
  }, [selectedSlug])

  const selectedRole = roles.find((r) => r.slug === selectedSlug) ?? null
  const isSuperAdminRole = selectedRole?.slug === 'super_admin'

  function selectRole(r: RoleItem) {
    setSelectedSlug(r.slug)
    setEditName(r.name)
    setEditDesc(r.description)
    setEditPerms(new Set(r.permissions))
  }

  function togglePerm(key: string) {
    if (isSuperAdminRole) return
    setEditPerms((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function saveRole() {
    if (!selectedRole || isSuperAdminRole) return
    setSaving(true)
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(selectedRole.slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName,
          description: editDesc,
          permissions: Array.from(editPerms),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Failed to save role')
      success('Role permissions saved. Active staff sessions refreshed.')
      await loadRoles()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  async function createRole() {
    setSaving(true)
    try {
      const res = await fetch('/api/admin/roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName,
          ...(newSlug.trim() ? { slug: newSlug.trim() } : {}),
          description: newDesc,
          permissions: ['dashboard:view'],
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Failed to create role')
      success(`Custom role "${d.role.name}" created`)
      setCreateOpen(false)
      setNewName('')
      setNewSlug('')
      setNewDesc('')
      setSelectedSlug(d.role.slug)
      await loadRoles()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Creation failed')
    } finally {
      setSaving(false)
    }
  }

  async function deleteRole(slug: string) {
    if (!window.confirm(`Delete custom role "${slug}"?`)) return
    try {
      const res = await fetch(`/api/admin/roles/${encodeURIComponent(slug)}`, { method: 'DELETE' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error?.message || 'Delete failed')
      success('Custom role deleted')
      setSelectedSlug('admin')
      await loadRoles()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Configure section and action permissions enforced on every administrative API route.
        </p>
        <div className="flex items-center gap-2">
          <GlassButton size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={() => void loadRoles()}>
            Refresh
          </GlassButton>
          <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCreateOpen(true)}>
            Create Custom Role
          </GlassButton>
        </div>
      </div>

      {loading ? (
        <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading roles and permission matrix...
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Role List */}
          <div className="lg:col-span-4 space-y-2.5">
            {roles.map((r) => {
              const active = r.slug === selectedSlug
              return (
                <button
                  key={r.slug}
                  type="button"
                  onClick={() => selectRole(r)}
                  className={`w-full text-left rounded-2xl p-4 border transition-all ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-black/[0.06] dark:border-white/[0.08] glass-subtle hover:opacity-90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                      <KeyRound size={13} className="text-indigo-500" /> {r.name}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                      {r.userCount ?? 0} staff
                    </span>
                  </div>
                  <p className="text-[11px] mt-1 line-clamp-2" style={{ color: 'var(--text-muted)' }}>
                    {r.description || r.slug}
                  </p>
                </button>
              )
            })}
          </div>

          {/* Role Permission Matrix */}
          {selectedRole && (
            <div className="lg:col-span-8 space-y-4">
              <GlassCard className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                    <GlassInput
                      label="Role Name"
                      value={editName}
                      disabled={isSuperAdminRole}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                    <GlassInput
                      label="Description"
                      value={editDesc}
                      disabled={isSuperAdminRole}
                      onChange={(e) => setEditDesc(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center gap-2 pt-5">
                    <GlassButton size="sm" variant="secondary" icon={<Eye size={13} />} onClick={() => setPreviewOpen(true)}>
                      Preview Access
                    </GlassButton>
                    {!selectedRole.isSystem && (
                      <GlassButton size="sm" variant="secondary" icon={<Trash2 size={13} />} onClick={() => void deleteRole(selectedRole.slug)}>
                        Delete
                      </GlassButton>
                    )}
                    {!isSuperAdminRole && (
                      <GlassButton size="sm" variant="primary" loading={saving} icon={<Save size={13} />} onClick={() => void saveRole()}>
                        Save Permissions
                      </GlassButton>
                    )}
                  </div>
                </div>

                {isSuperAdminRole && (
                  <p className="text-xs rounded-xl bg-indigo-500/10 px-3 py-2 text-indigo-700 dark:text-indigo-300">
                    Super Admin always retains unrestricted wildcard access across all sections and actions.
                  </p>
                )}

                <div className="space-y-3">
                  {modules.map((mod) => (
                    <div key={mod.id} className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-2">
                      <div>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>{mod.label}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{mod.description}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {mod.supportedActions.map((act) => {
                          const key = `${mod.id}:${act}`
                          const checked = isSuperAdminRole || editPerms.has(key)
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={isSuperAdminRole}
                              onClick={() => togglePerm(key)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold border transition-all ${
                                checked
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'glass-subtle border-black/10 dark:border-white/10'
                              }`}
                            >
                              {checked && <Check size={11} />}
                              {act}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </GlassCard>

              {/* Assigned Users */}
              <GlassCard className="p-5 space-y-3">
                <h3 className="text-xs font-bold flex items-center gap-1.5">
                  <Users size={13} className="text-indigo-500" /> Staff Assigned to {selectedRole.name} ({assignedUsers.length})
                </h3>
                {assignedUsers.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No staff members currently assigned to this role.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {assignedUsers.map((u) => (
                      <div key={u._id} className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3 text-xs">
                        <p className="font-semibold">{u.name}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{u.email} · {u.loginId || 'No Login ID'}</p>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>
            </div>
          )}
        </div>
      )}

      {/* Create Custom Role Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Custom Role" size="md">
        <div className="space-y-3">
          <GlassInput label="Role Name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Academic Reviewer" />
          <GlassInput label="Role Slug (optional)" value={newSlug} onChange={(e) => setNewSlug(e.target.value)} placeholder="e.g. academic_reviewer" />
          <GlassInput label="Description" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="What this role can manage" />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={() => void createRole()}>Create Role</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Preview Role Access Modal */}
      <Modal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} title={`Access Preview — ${selectedRole?.name || ''}`} size="md">
        <div className="space-y-2 text-xs">
          {modules.map((m) => {
            const granted = isSuperAdminRole
              ? m.supportedActions
              : m.supportedActions.filter((a) => editPerms.has(`${m.id}:${a}`))
            return (
              <div key={m.id} className="flex items-center justify-between border-b border-black/[0.05] dark:border-white/[0.06] py-2">
                <span className="font-semibold">{m.label}</span>
                <span className="text-[11px]" style={{ color: granted.length ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                  {granted.length ? granted.join(', ') : 'No access'}
                </span>
              </div>
            )
          })}
        </div>
      </Modal>
    </div>
  )
}
