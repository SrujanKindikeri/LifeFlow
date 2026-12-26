'use client'

import { Bell, Search, Menu, X, User, LogOut, Film, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { useNotificationTone } from '@/hooks/useNotificationTone'
import { Sidebar } from '@/components/layout/Sidebar'
import { fetchAuthMeOnce, invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { useToast } from '@/components/ui/Toast'

const LazySmartInbox = dynamic(
  () => import('@/components/inbox/SmartInbox').then((m) => m.SmartInbox),
  { ssr: false },
)

const pageTitles: Record<string, string> = {
  '/app/dashboard':        'Dashboard',
  '/app/notes':            'Notes',
  '/app/tasks':            'Tasks',
  '/app/habits':           'Habits',
  '/app/expenses':         'Expenses',
  '/app/analytics':        'Analytics',
  '/app/work-earnings':    'Work & Earnings',
  '/app/notifications':    'Notifications',
  '/app/profile':          'Profile',
  '/app/projects':         'Projects',
  '/app/subscriptions':    'Subscriptions',
  '/app/bills':            'Bills',
  '/app/savings':          'Savings',
  '/app/budgets':          'Budgets',
  '/app/people':           'People',
  '/app/calendar':         'Calendar',
  '/app/financial-review': 'Financial Review',
  '/app/weekly-planning':  'Weekly Planning',
  '/app/activity':         'Activity',
  '/app/drafts':           'Drafts',
  '/app/academic':         'Academic Hub',
  '/app/assistant':        'LifeFlow AI',
  '/app/vault':            'Document Vault',
}

interface AppHeaderProps {
  unreadCount?: number
}

export function AppHeader({ unreadCount: initialCount = 0 }: AppHeaderProps) {
  const pathname    = usePathname()
  const title       = pageTitles[pathname] ?? 'LifeFlow'
  const { success, error } = useToast()
  const [inboxOpen, setInboxOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [userAvatar, setUserAvatar] = useState<string | null>(null)
  const [userInitials, setUserInitials] = useState<string>('?')
  const [userName, setUserName] = useState<string>('LifeFlow User')

  const profileMenuRef = useRef<HTMLDivElement>(null)
  const pushedHistoryRef = useRef(false)
  const closedByNavRef = useRef(false)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  const liveCount   = useNotificationTone()
  const unreadCount = liveCount > 0 ? liveCount : initialCount

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data: d }) => {
      if (!d?.user) return
      const name = (d.user.name ?? '').trim()
      if (name) setUserName(name)
      const initials = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
      setUserInitials(initials)
      setUserAvatar(d.user.avatar ?? null)
    })
  }, [])

  // Close drawer and profile menu automatically on route change
  useEffect(() => {
    closedByNavRef.current = true
    setDrawerOpen(false)
    setProfileMenuOpen(false)
  }, [pathname])

  // Body scroll lock, Escape key, and Android Back button (popstate) for sliding drawer
  useEffect(() => {
    if (!drawerOpen) return

    closedByNavRef.current = false
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.body.setAttribute('data-nav-drawer-open', 'true')

    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState({ lfNavDrawer: true }, '')
      pushedHistoryRef.current = true
    }

    function onPopState() {
      pushedHistoryRef.current = false
      closedByNavRef.current = true
      setDrawerOpen(false)
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setDrawerOpen(false)
    }

    window.addEventListener('popstate', onPopState)
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.body.style.overflow = prevOverflow
      document.body.removeAttribute('data-nav-drawer-open')
      window.removeEventListener('popstate', onPopState)
      document.removeEventListener('keydown', onKeyDown)
      if (!closedByNavRef.current && pushedHistoryRef.current && window.history.state?.lfNavDrawer) {
        pushedHistoryRef.current = false
        window.history.back()
      } else {
        pushedHistoryRef.current = false
      }
    }
  }, [drawerOpen])

  // Close profile dropdown on outside pointerdown or Escape
  useEffect(() => {
    if (!profileMenuOpen) return
    function onPointerDown(e: PointerEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setProfileMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [profileMenuOpen])

  async function handleLogout() {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (res.ok) {
        invalidateAuthMeCache()
        broadcastTabAuthEvent({
          type: 'logout',
          reason: 'manual',
          at: Date.now(),
          senderId: 'header_logout',
        })
        success('Logged out')
        window.location.assign('/login')
      }
    } catch {
      error('Failed to logout')
    }
  }

  return (
    <>
      {/* ── Command-Center-style Left Sliding Navigation Drawer (Mobile) ── */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="md:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="LifeFlow navigation drawer">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="absolute inset-0 bg-black/45 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 36 }}
              onTouchStart={(e) => {
                const t = e.touches[0]
                if (t) touchStartRef.current = { x: t.clientX, y: t.clientY }
              }}
              onTouchEnd={(e) => {
                const start = touchStartRef.current
                touchStartRef.current = null
                const t = e.changedTouches[0]
                if (!start || !t) return
                const dx = t.clientX - start.x
                const dy = Math.abs(t.clientY - start.y)
                if (dx < -60 && dy < 48) {
                  setDrawerOpen(false)
                }
              }}
              className="absolute left-0 top-0 bottom-0 w-[272px] max-w-[85vw] z-50"
            >
              <Sidebar
                isDrawer
                onNavigate={() => {
                  closedByNavRef.current = true
                  setDrawerOpen(false)
                }}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── Mobile top bar (hidden on md+ where tablet rail / desktop sidebar is shown) ── */}
      <motion.header
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="glass-panel md:hidden sticky top-0 z-20 w-full"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          borderBottom: '1px solid var(--glass-panel-border)',
          boxShadow: 'var(--glass-panel-shadow)',
        }}
      >
        <div
          className="flex items-center justify-between w-full gap-1"
          style={{
            height: 56,
            paddingLeft:  'max(env(safe-area-inset-left, 0px), 10px)',
            paddingRight: 'max(env(safe-area-inset-right, 0px), 12px)',
          }}
        >
          {/* Left: Hamburger button + LifeFlow dashboard title */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className="nav-hover flex items-center justify-center rounded-xl transition-colors focus-ring shrink-0"
              style={{ color: 'var(--text-primary)', width: 42, height: 42 }}
              aria-label="Toggle navigation menu"
              aria-expanded={drawerOpen}
            >
              {drawerOpen ? <X size={20} /> : <Menu size={20} />}
            </button>

            <span
              className="font-semibold truncate min-w-0"
              style={{
                color: 'var(--text-primary)',
                fontSize: 'clamp(14px, 3.8vw, 16px)',
              }}
            >
              {title}
            </span>
          </div>

          {/* Right: Search, Notifications bell, User profile avatar + dropdown */}
          <div className="flex items-center flex-shrink-0 gap-0.5">
            <button
              type="button"
              onClick={() => setInboxOpen(true)}
              className="nav-hover flex items-center justify-center rounded-xl transition-colors focus-ring"
              style={{ color: 'var(--text-muted)', width: 40, height: 40 }}
              aria-label="Search"
            >
              <Search size={18} />
            </button>

            <Link
              href="/app/notifications"
              className="nav-hover flex items-center justify-center relative rounded-xl transition-colors focus-ring"
              style={{ color: 'var(--text-muted)', width: 40, height: 40 }}
              aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
            >
              <Bell size={18} />
              {unreadCount > 0 && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  className="absolute top-1.5 right-1.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white pointer-events-none"
                  style={{ background: 'var(--accent)' }}
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </motion.span>
              )}
            </Link>

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex items-center justify-center rounded-full focus-ring p-1"
                aria-label="Account menu"
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
              >
                {userAvatar ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={userAvatar}
                    alt={userName}
                    className="w-7 h-7 rounded-full object-cover ring-1 ring-black/10"
                  />
                ) : (
                  <span
                    className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold"
                    style={{
                      background: 'linear-gradient(135deg,rgba(37,99,235,0.18),rgba(99,102,241,0.16))',
                      color: 'var(--accent)',
                      border: '1px solid rgba(37,99,235,0.25)',
                    }}
                  >
                    {userInitials}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {profileMenuOpen && (
                  <motion.div
                    role="menu"
                    aria-label="User profile menu"
                    initial={{ opacity: 0, scale: 0.95, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: 4 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-1.5 w-48 rounded-2xl p-1.5 z-50"
                    style={{
                      background: 'var(--glass-panel-bg)',
                      backdropFilter: 'blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))',
                      WebkitBackdropFilter: 'blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))',
                      border: '1px solid var(--glass-panel-border)',
                      boxShadow: '0 10px 30px rgba(0,0,0,0.16)',
                    }}
                  >
                    <div className="px-2.5 py-1.5 mb-1" style={{ borderBottom: '1px solid var(--border)' }}>
                      <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {userName}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                        Personal Account
                      </p>
                    </div>
                    <Link
                      href="/app/profile"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium nav-hover"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <User size={14} /> Profile &amp; Settings
                    </Link>
                    <Link
                      href="/entertainment/home"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false)
                        if (typeof window !== 'undefined') {
                          window.localStorage.setItem('lifeflow_last_experience', 'entertainment')
                        }
                        void fetch('/api/experience', {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ experience: 'entertainment' }),
                        }).catch(() => {})
                      }}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium nav-hover"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Film size={14} className="text-rose-500" /> Switch to Entertainment
                    </Link>
                    <Link
                      href="/experience"
                      role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium nav-hover"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Sparkles size={14} className="text-indigo-500" /> Experience Selector
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setProfileMenuOpen(false); void handleLogout() }}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium nav-hover-danger w-full text-left"
                      style={{ color: 'var(--danger)' }}
                    >
                      <LogOut size={14} /> Sign Out
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </motion.header>

      {inboxOpen && <LazySmartInbox isOpen={inboxOpen} onClose={() => setInboxOpen(false)} />}
    </>
  )
}
