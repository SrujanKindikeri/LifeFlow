'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  Home,
  Dices,
  Crown,
  Grid3X3,
  Landmark,
  Gamepad2,
  Users,
  User,
  Trophy,
  History,
  ArrowLeftRight,
  ChevronUp,
  LayoutDashboard,
  Film,
  Sparkles,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce, invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'

const PLAYFLOW_NAV_GROUPS = [
  {
    label: 'Play',
    items: [
      { href: '/playflow/home', label: 'Home', icon: Home },
      { href: '/playflow/ludo', label: 'Ludo Party', icon: Dices },
      { href: '/playflow/chess', label: 'Chess Arena', icon: Crown },
      { href: '/playflow/xo', label: 'X & O', icon: Grid3X3 },
      { href: '/playflow/tycoon', label: 'Property Tycoon', icon: Landmark },
      { href: '/playflow/rooms', label: 'Game Rooms', icon: Gamepad2 },
    ],
  },
  {
    label: 'Social & Stats',
    items: [
      { href: '/playflow/friends', label: 'Friends', icon: Users },
      { href: '/playflow/leaderboard', label: 'Leaderboard', icon: Trophy },
      { href: '/playflow/history', label: 'Match History', icon: History },
      { href: '/playflow/profile', label: 'Profile', icon: User },
    ],
  },
]

interface PlayFlowSidebarProps {
  isDrawer?: boolean
  onNavigate?: () => void
}

export function PlayFlowSidebar({ isDrawer = false, onNavigate }: PlayFlowSidebarProps) {
  const pathname = usePathname()
  const router = useRouter()
  const { info } = useToast()
  const [userName, setUserName] = useState('Player')
  const [userAvatar, setUserAvatar] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!switcherOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [switcherOpen])

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?.name) setUserName(data.user.name)
      if (data?.user?.avatar) setUserAvatar(data.user.avatar)
    })
  }, [])

  const initials =
    userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'PF'

  async function switchExperience(target: 'personal' | 'entertainment' | 'selector') {
    if (target === 'selector') {
      onNavigate?.()
      router.push('/experience')
      return
    }
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('lifeflow_last_experience', target)
    }
    await fetch('/api/experience', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ experience: target }),
    }).catch(() => {})
    onNavigate?.()
    router.push(target === 'personal' ? '/app/dashboard' : '/entertainment/home')
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    invalidateAuthMeCache()
    broadcastTabAuthEvent({
      type: 'logout',
      reason: 'manual',
      at: Date.now(),
      senderId: 'playflow_sidebar_logout',
    })
    info('Signed out')
    window.location.assign('/login?reason=manual')
  }

  return (
    <aside
      className={cn(
        'glass-sidebar flex flex-col justify-between h-full select-none shrink-0',
        isDrawer ? 'w-full' : 'hidden md:flex fixed inset-y-0 left-0 z-30 transition-all duration-200',
        !isDrawer && (collapsed ? 'w-[74px]' : 'w-[240px]'),
      )}
    >
      <div className="p-3 space-y-4 overflow-y-auto flex-1">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2 px-1.5 pt-1">
          <Link
            href="/playflow/home"
            onClick={onNavigate}
            className="flex items-center gap-2.5 min-w-0"
          >
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: 'var(--accent-dim)',
                color: 'var(--accent)',
                border: '1px solid rgba(37,99,235,0.20)',
              }}
            >
              <Gamepad2 size={17} />
            </div>
            {(!collapsed || isDrawer) && (
              <div className="min-w-0">
                <p className="text-[14px] font-bold leading-tight truncate text-gradient">
                  PlayFlow
                </p>
                <p className="text-[10px] font-medium truncate" style={{ color: 'var(--text-muted)' }}>
                  Play. Compete. Connect.
                </p>
              </div>
            )}
          </Link>

          {isDrawer ? (
            <button
              type="button"
              onClick={onNavigate}
              className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
              aria-label="Close menu"
            >
              <X size={16} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer hidden lg:inline-flex"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          )}
        </div>

        {/* Navigation Groups */}
        <nav className="space-y-4">
          {PLAYFLOW_NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              {(!collapsed || isDrawer) && (
                <p
                  className="px-2.5 text-[10px] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {group.label}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon
                const active =
                  pathname === item.href ||
                  (item.href !== '/playflow/home' && pathname.startsWith(item.href))
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      'relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors',
                      active ? 'font-semibold' : 'hover:bg-black/[0.04]',
                    )}
                    style={{
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                      background: active ? 'var(--accent-dim)' : undefined,
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="playflow-nav-pill"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full"
                        style={{ background: 'var(--accent)' }}
                      />
                    )}
                    <Icon size={16} className="shrink-0" />
                    {(!collapsed || isDrawer) && <span className="truncate">{item.label}</span>}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Experience Switcher & User Footer */}
      <div className="p-3 space-y-1.5" style={{ borderTop: '1px solid var(--border)' }}>
        <div ref={switcherRef} className="relative">
          {switcherOpen && (
            <div
              role="menu"
              aria-label="Switch Experience"
              className="absolute bottom-full left-0 mb-2 w-60 rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-xl z-50 space-y-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSwitcherOpen(false)
                  void switchExperience('personal')
                }}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-50/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <LayoutDashboard size={14} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900">LifeFlow Personal</p>
                  <p className="text-[11px] text-slate-500 truncate">Notes, tasks, habits &amp; finances</p>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSwitcherOpen(false)
                  void switchExperience('entertainment')
                }}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-50/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Film size={14} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900">LifeFlow Entertainment</p>
                  <p className="text-[11px] text-slate-500 truncate">Movies, watch parties &amp; music</p>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSwitcherOpen(false)
                  void switchExperience('selector')
                }}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Sparkles size={14} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900">All Experiences</p>
                  <p className="text-[11px] text-slate-500 truncate">View all LifeFlow modes</p>
                </div>
              </button>
            </div>
          )}

          <button
            type="button"
            aria-expanded={switcherOpen}
            aria-haspopup="menu"
            onClick={() => setSwitcherOpen((o) => !o)}
            className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold transition hover:bg-blue-50/70 cursor-pointer"
            style={{ color: 'var(--text-primary)' }}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ArrowLeftRight size={14} className="shrink-0 text-blue-600" />
              {(!collapsed || isDrawer) && <span className="truncate">Switch Experience</span>}
            </span>
            {(!collapsed || isDrawer) && (
              <ChevronUp
                size={13}
                className={`shrink-0 text-slate-400 transition-transform ${switcherOpen ? 'rotate-180' : ''}`}
              />
            )}
          </button>
        </div>

        <div className="pt-1.5 flex items-center justify-between gap-2 px-2">
          <Link
            href="/playflow/profile"
            onClick={() => onNavigate?.()}
            className="flex items-center gap-2 min-w-0 rounded-lg px-1 py-1 hover:bg-black/[0.04] transition"
            title="Open PlayFlow Profile"
          >
            {userAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={userAvatar}
                alt={userName}
                className="w-6 h-6 rounded-full object-cover shrink-0"
              />
            ) : (
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
              >
                {initials}
              </div>
            )}
            {(!collapsed || isDrawer) && (
              <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {userName}
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="p-1.5 rounded-lg hover:bg-black/[0.05] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </aside>
  )
}
