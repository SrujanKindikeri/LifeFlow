export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'publish'
  | 'archive'
  | 'export'
  | 'manage'

export type AdminModuleId =
  | 'dashboard'
  | 'users'
  | 'academic_verification'
  | 'placement'
  | 'vault'
  | 'notifications'
  | 'analytics'
  | 'system_diagnostics'
  | 'security'
  | 'staff_management'
  | 'role_management'
  | 'audit_logs'
  | 'entertainment'
  | 'playflow'
  | 'support'

export interface AdminModuleDefinition {
  id: AdminModuleId
  label: string
  description: string
  routePrefix: string
  supportedActions: PermissionAction[]
}

export const PERMISSION_ACTIONS: { id: PermissionAction; label: string }[] = [
  { id: 'view', label: 'View' },
  { id: 'create', label: 'Create' },
  { id: 'edit', label: 'Edit' },
  { id: 'delete', label: 'Delete' },
  { id: 'approve', label: 'Approve' },
  { id: 'reject', label: 'Reject' },
  { id: 'publish', label: 'Publish' },
  { id: 'archive', label: 'Archive' },
  { id: 'export', label: 'Export' },
  { id: 'manage', label: 'Manage' },
]

export const ADMIN_MODULES: AdminModuleDefinition[] = [
  {
    id: 'dashboard',
    label: 'Dashboard & Command Center',
    description: 'Admin overview, Command Center, and operational metrics',
    routePrefix: '/admin/dashboard',
    supportedActions: ['view', 'manage'],
  },
  {
    id: 'users',
    label: 'User Management',
    description: 'View, suspend, activate, restore, and inspect user accounts',
    routePrefix: '/admin/users',
    supportedActions: ['view', 'edit', 'delete', 'export', 'manage'],
  },
  {
    id: 'academic_verification',
    label: 'Academic Profile Verification',
    description: 'Review student academic profiles, approve, reject, or request corrections',
    routePrefix: '/admin/command-center',
    supportedActions: ['view', 'approve', 'reject', 'manage'],
  },
  {
    id: 'placement',
    label: 'Placement & Internship Management',
    description: 'Create, edit, publish, close, archive, and delete placement/internship drives',
    routePrefix: '/admin/placement',
    supportedActions: ['view', 'create', 'edit', 'delete', 'publish', 'archive', 'export', 'manage'],
  },
  {
    id: 'vault',
    label: 'Document Vault Governance',
    description: 'Vault storage metrics and compliance inspection',
    routePrefix: '/admin/command-center',
    supportedActions: ['view', 'manage'],
  },
  {
    id: 'notifications',
    label: 'Notification & Announcement Management',
    description: 'Notification monitoring, retries, and system announcements',
    routePrefix: '/admin/notifications',
    supportedActions: ['view', 'create', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    id: 'analytics',
    label: 'Reports & Analytics',
    description: 'Category usage analytics (Personal, Expenses, Academic) and exports',
    routePrefix: '/admin/analytics',
    supportedActions: ['view', 'export'],
  },
  {
    id: 'system_diagnostics',
    label: 'System Diagnostics & Support',
    description: 'System health, data sync, error monitoring, and support tickets',
    routePrefix: '/admin/health',
    supportedActions: ['view', 'edit', 'manage'],
  },
  {
    id: 'security',
    label: 'Security Settings & Sessions',
    description: 'Security events, session revocation, IP history, and platform settings',
    routePrefix: '/admin/security',
    supportedActions: ['view', 'edit', 'manage'],
  },
  {
    id: 'staff_management',
    label: 'Staff & Admin Management',
    description: 'Create staff accounts, resend activation, suspend, or revoke access',
    routePrefix: '/admin/admin-management',
    supportedActions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    id: 'role_management',
    label: 'Roles & Permissions',
    description: 'Create custom roles and configure granular section/action permissions',
    routePrefix: '/admin/roles',
    supportedActions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    id: 'audit_logs',
    label: 'Administrative Activity & Audit Logs',
    description: 'Read-only inspection and export of immutable administrative audit logs',
    routePrefix: '/admin/audit-logs',
    supportedActions: ['view', 'export'],
  },
  {
    id: 'entertainment',
    label: 'LifeFlow Entertainment Management',
    description: 'Manage entertainment catalog, watch rooms, chat moderation, and reported content',
    routePrefix: '/admin/entertainment',
    supportedActions: ['view', 'create', 'edit', 'delete', 'approve', 'reject', 'manage'],
  },
  {
    id: 'playflow',
    label: 'PlayFlow Management',
    description: 'Manage games, rooms, players, cheating reports, matches, and leaderboards',
    routePrefix: '/admin/playflow',
    supportedActions: ['view', 'edit', 'delete', 'approve', 'reject', 'manage'],
  },
  {
    id: 'support',
    label: 'Support & Reporting Center',
    description: 'Investigate support tickets, abuse/cheating reports, evidence, and moderation actions',
    routePrefix: '/admin/support',
    supportedActions: ['view', 'edit', 'approve', 'reject', 'manage'],
  },
]

export function permKey(module: AdminModuleId, action: PermissionAction): string {
  return `${module}:${action}`
}

export function allPermissionKeys(): string[] {
  const keys: string[] = []
  for (const mod of ADMIN_MODULES) {
    for (const act of mod.supportedActions) {
      keys.push(permKey(mod.id, act))
    }
  }
  return keys
}

export interface DefaultRoleSeed {
  slug: string
  name: string
  description: string
  isSystem: boolean
  permissions: string[]
}

export const DEFAULT_ROLES: DefaultRoleSeed[] = [
  {
    slug: 'super_admin',
    name: 'Super Admin',
    description: 'Full unrestricted control across all LifeFlow administrative, security, staff, and role systems.',
    isSystem: true,
    permissions: ['*'],
  },
  {
    slug: 'admin',
    name: 'Admin',
    description: 'Full operational access across users, academic verification, placements, notifications, and analytics.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'dashboard:manage',
      'users:view',
      'users:edit',
      'users:export',
      'users:manage',
      'academic_verification:view',
      'academic_verification:approve',
      'academic_verification:reject',
      'academic_verification:manage',
      'placement:view',
      'placement:create',
      'placement:edit',
      'placement:delete',
      'placement:publish',
      'placement:archive',
      'placement:export',
      'placement:manage',
      'vault:view',
      'notifications:view',
      'notifications:create',
      'notifications:edit',
      'notifications:publish',
      'notifications:manage',
      'analytics:view',
      'analytics:export',
      'system_diagnostics:view',
      'system_diagnostics:manage',
      'security:view',
      'audit_logs:view',
      'entertainment:view',
      'entertainment:create',
      'entertainment:edit',
      'entertainment:delete',
      'entertainment:approve',
      'entertainment:reject',
      'entertainment:manage',
      'playflow:view',
      'playflow:edit',
      'playflow:delete',
      'playflow:approve',
      'playflow:reject',
      'playflow:manage',
      'support:view',
      'support:edit',
      'support:approve',
      'support:reject',
      'support:manage',
    ],
  },
  {
    slug: 'support',
    name: 'Support Admin',
    description: 'User support, ticket resolution, evidence review, and read-only user diagnostics.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'users:view',
      'notifications:view',
      'system_diagnostics:view',
      'system_diagnostics:edit',
      'support:view',
      'support:edit',
      'support:approve',
      'support:reject',
      'support:manage',
    ],
  },
  {
    slug: 'entertainment_admin',
    name: 'Entertainment Admin',
    description: 'Dedicated administrator for LifeFlow Entertainment catalog, watch rooms, and chat moderation.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'users:view',
      'entertainment:view',
      'entertainment:create',
      'entertainment:edit',
      'entertainment:delete',
      'entertainment:approve',
      'entertainment:reject',
      'entertainment:manage',
      'support:view',
      'support:edit',
    ],
  },
  {
    slug: 'playflow_admin',
    name: 'PlayFlow Admin',
    description: 'Dedicated administrator for PlayFlow games, rooms, players, cheating reports, and leaderboards.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'users:view',
      'playflow:view',
      'playflow:edit',
      'playflow:delete',
      'playflow:approve',
      'playflow:reject',
      'playflow:manage',
      'support:view',
      'support:edit',
    ],
  },
  {
    slug: 'moderator',
    name: 'Moderator',
    description: 'Handles assigned moderation, chat/room reports, cheating investigations, and support tickets.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'users:view',
      'entertainment:view',
      'entertainment:edit',
      'playflow:view',
      'playflow:edit',
      'support:view',
      'support:edit',
      'support:approve',
      'support:reject',
    ],
  },
  {
    slug: 'academic_reviewer',
    name: 'Academic Reviewer',
    description: 'Dedicated reviewer for student Academic Profile verification and document inspection.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'academic_verification:view',
      'academic_verification:approve',
      'academic_verification:reject',
      'analytics:view',
    ],
  },
  {
    slug: 'placement_admin',
    name: 'Placement Manager',
    description: 'Manages placement drives, internships, company profiles, and student applications.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'placement:view',
      'placement:create',
      'placement:edit',
      'placement:delete',
      'placement:publish',
      'placement:archive',
      'placement:export',
      'placement:manage',
    ],
  },
  {
    slug: 'auditor',
    name: 'Auditor',
    description: 'Read-only access to administrative audit logs, security events, and system health.',
    isSystem: true,
    permissions: [
      'dashboard:view',
      'analytics:view',
      'system_diagnostics:view',
      'security:view',
      'audit_logs:view',
      'audit_logs:export',
    ],
  },
]

export function resolveEffectivePermissions(params: {
  roleSlug: string
  rolePermissions: string[]
  allowOverrides?: string[]
  denyOverrides?: string[]
}): Set<string> {
  if (params.roleSlug === 'super_admin' || params.rolePermissions.includes('*')) {
    return new Set(['*', ...allPermissionKeys()])
  }

  const effective = new Set<string>(params.rolePermissions)
  for (const allow of params.allowOverrides ?? []) {
    effective.add(allow)
  }
  for (const deny of params.denyOverrides ?? []) {
    effective.delete(deny)
  }
  return effective
}

export function hasModulePermission(
  effective: Set<string>,
  module: AdminModuleId,
  action: PermissionAction,
): boolean {
  if (effective.has('*')) return true
  if (effective.has(permKey(module, action))) return true
  if (action !== 'manage' && effective.has(permKey(module, 'manage'))) return true
  return false
}
