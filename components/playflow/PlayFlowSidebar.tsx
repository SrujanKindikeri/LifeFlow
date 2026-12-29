'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  Home,
  Gamepad2,
  Users,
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
  Radio,
  X,
  Flag,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce, invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { PLAYFLOW_SIDEBAR_GAMES } from '@/lib/playflow/games'
import { isPlayFlowCommSupportedClient } from '@/lib/playflow/commClient'
import { ReportSupportModal } from '@/components/support/ReportSupportModal'

const PLAYFLOW_NAV_GROUPS = [
  {
    label: 'Play',
    items: [
      { href: '/playflow/home', label: 'Home', icon: Home },
      ...PLAYFLOW_SIDEBAR_GAMES.map(({ href, label, icon }) => ({ href, label, icon })),
      { href: '/playflow/rooms', label: 'Game Rooms', icon: Gamepad2 },
    ],
  },
  {
    label: 'Social & Stats',
    items: [
      { href: '/playflow/voice-video', label: 'Voice & Video', icon: Radio },
      { href: '/playflow/friends', label: 'Friends', icon: Users },
      { href: '/playflow/leaderboard', label: 'Leaderboard', icon: Trophy },
      { href: '/playflow/history', label: 'Match History', icon: History },
    ],
  },
]

interface SidebarAvatarProps {
  avatar?: string | null
  initials: string
  isActive: boolean
}

function SidebarAvatar({ avatar, initials, isActive }: SidebarAvatarProps) {
  if (avatar) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={avatar}
        alt="Profile"
        className={cn(
          'w-[15px] h-[15px] rounded-full object-cover shrink-0 ring-1',
          isActive ? 'ring-indigo-500/50' : 'ring-black/10',
        )}
        draggable={false}
      />
    )
  }
  return (
    <span
      className="w-[15px] h-[15px] rounded-full flex items-center justify-center text-[8px] font-bold shrink-0 leading-none select-none"
      style={{
        background: isActive
          ? 'rgba(37,99,235,0.2)'
          : 'linear-gradient(135deg,rgba(99,102,241,0.18),rgba(139,92,246,0.14))',
        color: isActive ? 'var(--accent)' : 'var(--text-muted)',
        border: '1px solid rgba(99,102,241,0.25)',
      }}
    >
      {initials}
    </span>
  )
}

interface PlayFlowSidebarProps {
  isDrawer?: boolean
  onNavigate?: () => void
}

export function PlayFlowSidebar({ isDrawer = false, onNavigate }: PlayFlowSidebarProps = {}) {
  const pathname = usePathname()
  const router = useRouter()
  const { info } = useToast()
  const [userName, setUserName] = useState('Player')
  const [userAvatar, setUserAvatar] = useState<string | null>(null)
  const [userInitials, setUserInitials] = useState('PF')
  const [tabletExpanded, setTabletExpanded] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [supportOpen, setSupportOpen] = useState(false)
  const [commSupported, setCommSupported] = useState(false)
  const switcherRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setCommSupported(isPlayFlowCommSupportedClient())
  }, [])

  const roomMatch = pathname.match(/^\/playflow\/rooms\/([^/]+)/)
  const activeRoomId = roomMatch?.[1]
  const activeGameSlug = pathname.match(/^\/playflow\/(chess|ludo|snakes|xo|tycoon|blackjack)/)?.[1]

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
    setTabletExpanded(false)
  }, [pathname])

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (!data?.user) return
      const name: string = data.user.name ?? 'Player'
      setUserName(name)
      setUserAvatar(data.user.avatar ?? null)
      const initials =
        name
          .split(' ')
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0])
          .join('')
          .toUpperCase() || 'PF'
      setUserInitials(initials)
    })
  }, [])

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
    router.push('/login?reason=manual')
  }

  const showLabels = isDrawer || tabletExpanded
  const profileActive = pathname.startsWith('/playflow/profile')

  return (
    <>
      {!isDrawer && tabletExpanded && (
        <div
          className="fixed inset-0 z-[19] bg-black/20 backdrop-blur-[2px] md:block lg:hidden"
          onClick={() => setTabletExpanded(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={cn(
          isDrawer
            ? 'flex flex-col p-2.5 h-full w-full'
            : 'hidden md:flex flex-col p-2 lg:p-3 transition-[width] duration-200',
          !isDrawer && tabletExpanded && 'max-lg:!w-[248px]',
        )}
        style={
          isDrawer
            ? {
                paddingTop: 'max(env(safe-area-inset-top, 0px), 10px)',
                paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 10px)',
              }
            : {
                position: 'fixed',
                top: 0,
                left: 0,
                bottom: 0,
                width: tabletExpanded ? '248px' : 'var(--sidebar-width, 252px)',
                zIndex: tabletExpanded ? 35 : 20,
              }
        }
        aria-label="PlayFlow sidebar"
      >
        <div
          className="glass-panel glass-catchlight flex flex-col rounded-2xl py-4 overflow-hidden"
          style={{
            height: '100%',
            minHeight: 0,
            paddingLeft: '10px',
            paddingRight: '10px',
            border: '1px solid var(--glass-panel-border)',
            boxShadow: 'var(--glass-panel-shadow), inset 0 1px 0 var(--glass-catchlight)',
          }}
        >
          {/* Logo + Subtitle / Tablet expand toggle */}
          <div className="flex items-center justify-between gap-1 mb-4 flex-shrink-0 px-1">
            <Link
              href="/playflow/home"
              onClick={() => onNavigate?.()}
              className={cn(
                'nav-hover flex items-center gap-2.5 px-2 lg:px-3 py-2 flex-1 min-w-0 rounded-xl transition-colors group',
                showLabels ? 'justify-start' : 'justify-center lg:justify-start',
              )}
              title="PlayFlow"
            >
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                style={{
                  background:
                    'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(37,99,235,0.16)',
                  boxShadow: '0 2px 8px rgba(37,99,235,0.12)',
                }}
              >
                <Gamepad2 size={18} />
              </div>
              <div
                className={cn(
                  'flex flex-col min-w-0',
                  showLabels ? 'flex' : 'hidden lg:flex',
                )}
              >
                <span className="text-[16px] font-bold text-gradient tracking-tight overflow-hidden whitespace-nowrap leading-tight">
                  PlayFlow
                </span>
                <span
                  className="text-[10.5px] font-medium truncate"
                  style={{ color: 'var(--text-faint)' }}
                >
                  Play. Compete. Connect.
                </span>
              </div>
            </Link>

            {isDrawer ? (
              <button
                type="button"
                onClick={() => onNavigate?.()}
                className="flex items-center justify-center w-8 h-8 rounded-lg nav-hover shrink-0"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Close navigation drawer"
                title="Close"
              >
                <X size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setTabletExpanded((v) => !v)}
                className="md:flex lg:hidden items-center justify-center w-8 h-8 rounded-lg nav-hover shrink-0"
                style={{ color: 'var(--text-muted)' }}
                aria-label={tabletExpanded ? 'Collapse navigation rail' : 'Expand navigation rail'}
                title={tabletExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
              >
                {tabletExpanded ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
              </button>
            )}
          </div>

          {/* Independently Scrollable Navigation */}
          <nav
            className="flex-1 min-h-0 flex flex-col gap-4 overflow-y-auto overflow-x-hidden sidebar-nav-scroll"
            aria-label="PlayFlow navigation"
          >
            {PLAYFLOW_NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <p
                  className={cn(
                    'text-[10px] font-bold uppercase tracking-[0.12em] px-3 mb-1',
                    showLabels ? 'block' : 'hidden lg:block',
                  )}
                  style={{ color: 'var(--text-faint)' }}
                >
                  {group.label}
                </p>
                <div className="flex flex-col gap-0.5">
                  {group.items
                    .filter((item) => commSupported || item.href !== '/playflow/voice-video')
                    .map((item) => {
                    const Icon = item.icon
                    const isActive =
                      pathname === item.href ||
                      (item.href !== '/playflow/home' && pathname.startsWith(item.href))
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => onNavigate?.()}
                        title={item.label}
                        aria-current={isActive ? 'page' : undefined}
                        className="w-full"
                      >
                        <div className="relative w-full">
                          {isActive && (
                            <motion.div
                              layoutId={
                                isDrawer
                                  ? 'playflow-drawer-active-pill'
                                  : 'playflow-sidebar-active-pill'
                              }
                              className="absolute inset-0 nav-active-pill rounded-xl"
                              transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                            />
                          )}
                          <motion.div
                            whileHover={{ x: isActive ? 0 : 2 }}
                            whileTap={{ scale: 0.97 }}
                            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                            className={cn(
                              'relative flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors w-full',
                              showLabels ? 'justify-start' : 'justify-center lg:justify-start',
                              !isActive && 'nav-hover',
                            )}
                            style={{
                              color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                            }}
                          >
                            <Icon
                              size={15}
                              className="shrink-0"
                              style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                            />
                            <span
                              className={cn(
                                'overflow-hidden whitespace-nowrap',
                                showLabels ? 'inline' : 'hidden lg:inline',
                              )}
                            >
                              {item.label}
                            </span>
                          </motion.div>
                        </div>
                      </Link>
                    )
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Fixed Bottom Account & Experience Section */}
          <div
            className="flex flex-col gap-0.5 pt-3 mt-2 flex-shrink-0"
            style={{ borderTop: '1px solid var(--border)' }}
          >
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
                      <p className="text-[11px] text-slate-500 truncate">
                        Notes, tasks, habits &amp; finances
                      </p>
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
                      <p className="text-[11px] text-slate-500 truncate">
                        Movies, watch parties &amp; music
                      </p>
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
                title="Switch Experience"
                className="w-full text-left cursor-pointer"
              >
                <motion.div
                  whileHover={{ x: 2 }}
                  className={cn(
                    'nav-hover flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                    showLabels ? 'justify-between' : 'justify-center lg:justify-between',
                  )}
                  style={{ color: 'var(--accent-text)' }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <ArrowLeftRight
                      size={15}
                      className="shrink-0"
                      style={{ color: 'var(--accent)' }}
                    />
                    <span
                      className={cn(
                        'overflow-hidden whitespace-nowrap',
                        showLabels ? 'inline' : 'hidden lg:inline',
                      )}
                    >
                      Switch Experience
                    </span>
                  </span>
                  <ChevronUp
                    size={13}
                    className={cn(
                      'shrink-0 text-slate-400 transition-transform',
                      switcherOpen && 'rotate-180',
                      showLabels ? 'inline' : 'hidden lg:inline',
                    )}
                  />
                </motion.div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSupportOpen(true)}
              title="Support & Report"
              className="w-full text-left cursor-pointer"
            >
              <motion.div
                whileHover={{ x: 2 }}
                className={cn(
                  'nav-hover flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors w-full',
                  showLabels ? 'justify-start' : 'justify-center lg:justify-start',
                )}
                style={{ color: 'var(--text-secondary)' }}
              >
                <Flag size={15} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
                <span
                  className={cn(
                    'overflow-hidden whitespace-nowrap',
                    showLabels ? 'inline' : 'hidden lg:inline',
                  )}
                >
                  Support & Report
                </span>
              </motion.div>
            </button>

            <Link
              href="/playflow/profile"
              onClick={() => onNavigate?.()}
              title={userName}
              aria-current={profileActive ? 'page' : undefined}
              className="w-full"
            >
              <motion.div
                whileHover={{ x: 2 }}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                  showLabels ? 'justify-start' : 'justify-center lg:justify-start',
                  profileActive ? 'nav-active-pill' : 'nav-hover',
                )}
                style={{
                  color: profileActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                <SidebarAvatar
                  avatar={userAvatar}
                  initials={userInitials}
                  isActive={profileActive}
                />
                <span
                  className={cn(
                    'overflow-hidden whitespace-nowrap truncate',
                    showLabels ? 'inline' : 'hidden lg:inline',
                  )}
                >
                  {userName}
                </span>
              </motion.div>
            </Link>

            <button
              type="button"
              onClick={() => {
                onNavigate?.()
                void handleLogout()
              }}
              title="Sign Out"
              className="w-full text-left mt-0.5 cursor-pointer"
            >
              <motion.div
                whileHover={{ x: 2 }}
                className={cn(
                  'nav-hover-danger flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                  showLabels ? 'justify-start' : 'justify-center lg:justify-start',
                )}
                style={{ color: isDrawer ? 'var(--danger)' : 'var(--text-muted)' }}
              >
                <LogOut size={15} className="shrink-0" />
                <span
                  className={cn(
                    'overflow-hidden whitespace-nowrap',
                    showLabels ? 'inline' : 'hidden lg:inline',
                  )}
                >
                  Sign Out
                </span>
              </motion.div>
            </button>
          </div>
        </div>
      </aside>
      <ReportSupportModal
        open={supportOpen}
        onClose={() => setSupportOpen(false)}
        module="playflow"
        targetType={activeRoomId ? 'room' : undefined}
        targetId={activeRoomId}
        targetLabel={activeRoomId ? `Game Room ${activeRoomId}` : activeGameSlug ? `Game: ${activeGameSlug}` : undefined}
        contextMetadata={{
          ...(activeRoomId ? { roomId: activeRoomId } : {}),
          ...(activeGameSlug ? { gameSlug: activeGameSlug } : {}),
          pathname,
        }}
      />
    </>
  )
}
