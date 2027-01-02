'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard, Users, Bell, RefreshCw, Activity,
  Shield, FileText, Server, Megaphone, HeadphonesIcon,
  UserCog, Settings, LogOut, Layers, Wallet, GraduationCap,
  UserCircle, Terminal, UserSearch, Briefcase, KeyRound, Download,
  Film, Gamepad2, Mail, Clapperboard,
} from 'lucide-react'
import type { AdminRole } from '@/models/AdminUser'

interface AdminSidebarProps {
  adminName: string
  adminRole: AdminRole
  isDrawer?: boolean
  onNavigate?: () => void
}

const NAV_GROUPS = [
  {
    label: null,
    items: [
      { href: '/admin/command-center', icon: Terminal,        label: 'Command Center', roles: ['super_admin', 'admin', 'support', 'auditor'] },
      { href: '/admin/dashboard',      icon: LayoutDashboard, label: 'Overview',       roles: ['super_admin', 'admin', 'support', 'auditor'] },
    ],
  },
  {
    label: 'Users',
    items: [
      { href: '/admin/users',         icon: Users,      label: 'User Management',  roles: ['super_admin', 'admin', 'support'] },
      { href: '/admin/user-profiles', icon: UserSearch, label: 'User Diagnostics', roles: ['super_admin', 'admin', 'support', 'auditor'] },
    ],
  },
  {
    label: 'Categories',
    items: [
      { href: '/admin/analytics/personal', icon: Layers,        label: 'Personal', roles: ['super_admin', 'admin', 'support', 'auditor'] },
      { href: '/admin/analytics/expenses', icon: Wallet,        label: 'Expenses', roles: ['super_admin', 'admin', 'support', 'auditor'] },
      { href: '/admin/analytics/academic', icon: GraduationCap, label: 'Academic', roles: ['super_admin', 'admin', 'support', 'auditor'] },
    ],
  },
  {
    label: 'Operations',
    items: [
      { href: '/admin/academic-verification', icon: Shield,   label: 'Academic Verification', roles: ['super_admin', 'admin', 'academic_reviewer'] },
      { href: '/admin/placement',             icon: Briefcase, label: 'Placement Management', roles: ['super_admin', 'admin', 'placement_admin'] },
      { href: '/admin/entertainment',         icon: Film,         label: 'Entertainment',        roles: ['super_admin', 'admin', 'entertainment_admin', 'moderator'] },
      { href: '/admin/cinema',                icon: Clapperboard, label: 'Cinema Management',    roles: ['super_admin', 'admin', 'entertainment_admin', 'moderator'] },
      { href: '/admin/playflow',              icon: Gamepad2,  label: 'PlayFlow',             roles: ['super_admin', 'admin', 'playflow_admin', 'moderator'] },
      { href: '/admin/releases',      icon: Download,       label: 'App Update Management', roles: ['super_admin', 'admin'] },
      { href: '/admin/sync',          icon: RefreshCw,    label: 'Data Sync',      roles: ['super_admin', 'admin'] },
      { href: '/admin/support',       icon: HeadphonesIcon, label: 'Support & Reports', roles: ['super_admin', 'admin', 'support', 'moderator', 'entertainment_admin', 'playflow_admin'] },
    ],
  },
  {
    label: 'Communications',
    items: [
      { href: '/admin/email-campaigns',                icon: Mail,      label: 'Email Campaigns',        roles: ['super_admin'] },
      { href: '/admin/email-campaigns?view=history',   icon: FileText,  label: 'Campaign History',       roles: ['super_admin'] },
      { href: '/admin/email-campaigns?view=reports',   icon: Activity,  label: 'Email Delivery Reports', roles: ['super_admin'] },
      { href: '/admin/notifications',                  icon: Bell,      label: 'Notifications',          roles: ['super_admin', 'admin', 'support'] },
      { href: '/admin/announcements',                  icon: Megaphone, label: 'Announcements',          roles: ['super_admin', 'admin'] },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/admin/security',         icon: Shield,      label: 'Security',       roles: ['super_admin', 'admin'] },
      { href: '/admin/audit-logs',       icon: FileText,    label: 'Audit Logs',     roles: ['super_admin', 'admin', 'auditor'] },
      { href: '/admin/health',           icon: Server,      label: 'System Health',  roles: ['super_admin', 'admin', 'auditor'] },
      { href: '/admin/admin-management', icon: UserCog,     label: 'Staff Management', roles: ['super_admin'] },
      { href: '/admin/roles',            icon: KeyRound,    label: 'Roles & Perms',    roles: ['super_admin'] },
      { href: '/admin/settings',         icon: Settings,    label: 'Settings',       roles: ['super_admin'] },
      { href: '/admin/analytics',        icon: Activity,    label: 'Analytics',      roles: ['super_admin', 'admin'] },
    ],
  },
  {
    label: 'Account',
    items: [
      { href: '/admin/profile', icon: UserCircle, label: 'My Profile', roles: ['super_admin', 'admin', 'placement_admin', 'academic_reviewer', 'entertainment_admin', 'playflow_admin', 'moderator', 'support', 'auditor'] },
    ],
  },
]

const ROLE_LABELS: Record<string, string> = {
  super_admin:         'Super Admin',
  admin:               'Admin',
  placement_admin:     'Placement Admin',
  academic_reviewer:   'Academic Reviewer',
  entertainment_admin: 'Entertainment Admin',
  playflow_admin:      'PlayFlow Admin',
  moderator:           'Moderator',
  support:             'Support Admin',
  auditor:             'Auditor',
}

const ROLE_COLORS: Record<string, string> = {
  super_admin:         '#dc2626',
  admin:               '#2563eb',
  placement_admin:     '#7c3aed',
  academic_reviewer:   '#0891b2',
  entertainment_admin: '#db2777',
  playflow_admin:      '#ea580c',
  moderator:           '#4f46e5',
  support:             '#16a34a',
  auditor:             '#d97706',
}

export function AdminSidebar({
  adminName,
  adminRole,
  isDrawer = false,
  onNavigate,
}: AdminSidebarProps) {
  const pathname = usePathname()
  const router   = useRouter()

  async function handleLogout() {
    onNavigate?.()
    await fetch('/api/admin/auth/logout', { method: 'POST' })
    router.push('/admin/login')
  }

  const initials = adminName.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()

  return (
    <aside
      className={cn(
        isDrawer ? 'flex flex-col p-2.5 h-full w-full' : 'hidden lg:flex flex-col p-3',
      )}
      style={
        isDrawer
          ? undefined
          : {
              position: 'fixed',
              top: 0,
              left: 0,
              bottom: 0,
              width: 'var(--admin-sidebar-width, 240px)',
              zIndex: 20,
            }
      }
    >
      <div
        className="glass-panel glass-catchlight flex flex-col rounded-2xl py-4 overflow-hidden"
        style={{
          height: '100%', minHeight: 0,
          paddingLeft: '10px', paddingRight: '10px',
          border: '1px solid var(--glass-panel-border)',
          boxShadow: 'var(--glass-panel-shadow)',
        }}
      >
        {/* Logo */}
        <div className="flex items-center gap-2.5 px-3 py-2 mb-4 flex-shrink-0">
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center text-sm flex-shrink-0"
            style={{
              background: 'linear-gradient(135deg,rgba(220,38,38,0.14),rgba(239,68,68,0.09))',
              border: '1px solid rgba(220,38,38,0.18)',
            }}
          >
            <Shield size={14} style={{ color: 'var(--danger)' }} />
          </div>
          <div className="overflow-hidden">
            <p className="text-[13px] font-bold tracking-tight leading-none" style={{ color: 'var(--text-primary)' }}>
              LifeFlow
            </p>
            <p className="text-[10px] font-medium leading-none mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Control Panel
            </p>
          </div>
        </div>

        {/* Nav */}
        <nav
          className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto overflow-x-hidden sidebar-nav-scroll"
          aria-label="Admin navigation"
        >
          {NAV_GROUPS.map((group, gi) => {
            // Filter items by role
            const visibleItems = group.items.filter((item) =>
              (item.roles as string[]).includes(adminRole)
            )
            if (visibleItems.length === 0) return null

            return (
              <div key={gi}>
                {group.label && (
                  <p
                    className="text-[10px] font-bold uppercase tracking-[0.12em] px-3 mb-1"
                    style={{ color: 'var(--text-faint)' }}
                  >
                    {group.label}
                  </p>
                )}
                <div className="flex flex-col gap-0.5">
                  {visibleItems.map((item) => {
                    const isActive = pathname === item.href || pathname.startsWith(item.href + '/')
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => onNavigate?.()}
                        className="w-full"
                      >
                        <div className="relative w-full">
                          {isActive && (
                            <motion.div
                              layoutId={isDrawer ? 'admin-drawer-active-pill' : 'admin-sidebar-active-pill'}
                              className="absolute inset-0 rounded-xl"
                              style={{
                                background: 'rgba(220,38,38,0.08)',
                                border: '1px solid rgba(220,38,38,0.14)',
                              }}
                              transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                            />
                          )}
                          <motion.div
                            whileHover={{ x: isActive ? 0 : 2 }}
                            whileTap={{ scale: 0.97 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                            className={cn(
                              'relative flex items-center gap-2.5 px-3 py-2 rounded-xl text-[12.5px] font-medium transition-colors min-h-[44px] lg:min-h-[36px]',
                              !isActive && 'nav-hover'
                            )}
                            style={{
                              color: isActive ? '#b91c1c' : 'var(--text-secondary)',
                            }}
                          >
                            <item.icon
                              size={14}
                              className="shrink-0"
                              style={{ color: isActive ? 'var(--danger)' : 'var(--text-muted)' }}
                            />
                            <span className="flex-1 whitespace-nowrap overflow-hidden text-ellipsis">
                              {item.label}
                            </span>
                          </motion.div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </nav>

        <div className="my-2 mx-2 flex-shrink-0" style={{ borderTop: '1px solid var(--border)' }} />

        {/* Admin profile + logout */}
        <div className="flex-shrink-0 px-2 space-y-1">
          {/* Avatar card — links to /admin/profile */}
          <Link href="/admin/profile" onClick={() => onNavigate?.()} className="block w-full">
            <motion.div
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl transition-colors"
              style={{
                background: pathname.startsWith('/admin/profile') ? 'rgba(220,38,38,0.06)' : 'var(--glass-subtle-bg)',
                border: pathname.startsWith('/admin/profile') ? '1px solid rgba(220,38,38,0.12)' : '1px solid transparent',
              }}
              aria-label="Go to My Profile"
            >
              <div
                className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                style={{
                  background: `${ROLE_COLORS[adminRole]}18`,
                  border: `1px solid ${ROLE_COLORS[adminRole]}30`,
                  color: ROLE_COLORS[adminRole],
                }}
                aria-hidden="true"
              >
                {initials}
              </div>
              <div className="overflow-hidden flex-1 min-w-0">
                <p className="text-[12px] font-semibold truncate leading-none" style={{ color: 'var(--text-primary)' }}>
                  {adminName}
                </p>
                <p
                  className="text-[10px] font-medium mt-0.5 leading-none"
                  style={{ color: ROLE_COLORS[adminRole] }}
                >
                  {ROLE_LABELS[adminRole]}
                </p>
              </div>
              <UserCircle
                size={13}
                className="shrink-0"
                style={{ color: 'var(--text-faint)' }}
                aria-hidden="true"
              />
            </motion.div>
          </Link>

          <button onClick={handleLogout} className="w-full text-left">
            <motion.div
              whileHover={{ x: 2 }}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-[12.5px] font-medium transition-colors nav-hover-danger"
              style={{ color: 'var(--text-muted)' }}
              onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--danger-text)')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-muted)')}
            >
              <LogOut size={13} className="shrink-0" />
              <span>Sign Out</span>
            </motion.div>
          </button>
        </div>
      </div>
    </aside>
  )
}
