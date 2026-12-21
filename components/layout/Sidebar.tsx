'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'
import { PanelLeftClose, PanelLeftOpen, LogOut } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useToast } from '@/components/ui/Toast'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { fetchAuthMeOnce, invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { isElectronRenderer } from '@/lib/desktop/clientBridge'
import { NAV_GROUPS, BOTTOM_ITEMS, isNavHrefEnabled } from '@/lib/navigation/navConfig'
import { useEffect, useState } from 'react'

// ── Tiny sidebar avatar ───────────────────────────────────────────────────────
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

/* ── Component ──────────────────────────────────────────────────────────── */
export function Sidebar() {
  const pathname = usePathname()
  const { success, error } = useToast()
  const [draftCount, setDraftCount] = useState<number>(0)
  const [tabletExpanded, setTabletExpanded] = useState<boolean>(false)

  // ── User identity (avatar + name for the Profile nav item) ───────────────
  const [userAvatar,   setUserAvatar]   = useState<string | null>(null)
  const [userInitials, setUserInitials] = useState<string>('?')
  const [enabledFeatures, setEnabledFeatures] = useState<Set<string> | null>(null)
  const [desktopIntelligenceEnabled, setDesktopIntelligenceEnabled] = useState<boolean>(false)
  const [isDesktopRuntime, setIsDesktopRuntime] = useState<boolean>(false)

  useEffect(() => {
    setIsDesktopRuntime(isElectronRenderer())
    void fetchAuthMeOnce().then(({ data: d }) => {
      if (!d?.user) return
      const name: string = d.user.name ?? ''
      const initials = name.split(' ').slice(0, 2).map((w: string) => w[0]).join('').toUpperCase() || '?'
      setUserInitials(initials)
      setUserAvatar(d.user.avatar ?? null)
      if (Array.isArray(d.user.enabledFeatures)) {
        setEnabledFeatures(new Set(d.user.enabledFeatures))
      }
      setDesktopIntelligenceEnabled(d.desktopIntelligenceEnabled === true)
    })

    function onFeaturesUpdated(e: Event) {
      invalidateAuthMeCache()
      const detail = (e as CustomEvent<{ enabledFeatures?: string[] }>).detail
      if (Array.isArray(detail?.enabledFeatures)) {
        setEnabledFeatures(new Set(detail.enabledFeatures))
      }
    }
    window.addEventListener('lifeflow:features-updated', onFeaturesUpdated)
    return () => window.removeEventListener('lifeflow:features-updated', onFeaturesUpdated)
  }, [])

  const isHrefEnabled = (href: string) =>
    isNavHrefEnabled(href, enabledFeatures, desktopIntelligenceEnabled, isDesktopRuntime)

  // Collapse expanded tablet drawer automatically after route changes
  useEffect(() => {
    setTabletExpanded(false)
  }, [pathname])

  // Fetch draft count on mount and when drafts change (avoid fetching on every route click)
  useEffect(() => {
    const loadDraftCount = () => {
      fetch('/api/drafts/count')
        .then((r) => r.ok ? r.json() : null)
        .then((d) => { if (d && typeof d.count === 'number') setDraftCount(d.count) })
        .catch(() => {})
    }
    loadDraftCount()
    window.addEventListener('lifeflow:drafts-updated', loadDraftCount)
    return () => window.removeEventListener('lifeflow:drafts-updated', loadDraftCount)
  }, [])

  async function handleLogout() {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (res.ok) {
        invalidateAuthMeCache()
        broadcastTabAuthEvent({
          type: 'logout',
          reason: 'manual',
          at: Date.now(),
          senderId: 'sidebar_logout',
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
      {tabletExpanded && (
        <div
          className="fixed inset-0 z-19 bg-black/20 backdrop-blur-[2px] md:block lg:hidden"
          onClick={() => setTabletExpanded(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={cn(
          'hidden md:flex flex-col p-2 lg:p-3 transition-[width] duration-200',
          tabletExpanded && 'max-lg:!w-[248px]',
        )}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          bottom: 0,
          width: tabletExpanded ? '248px' : 'var(--sidebar-width, 252px)',
          zIndex: tabletExpanded ? 35 : 20,
        }}
        aria-label="Main sidebar"
      >
      {/* Floating glass sidebar panel
          height: 100% fills the full aside height (top:0 + bottom:0 via fixed
          positioning = full viewport height minus 24px padding from p-3).
          overflow: hidden clips children to the rounded corners and hides the nav
          scrollbar gutter from the outer panel edge — the inner nav handles its own
          scroll independently.
      */}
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

        {/* ── Logo + Tablet expand toggle — flex-shrink-0 so it never scrolls away ── */}
        <div className="flex items-center justify-between gap-1 mb-4 flex-shrink-0 px-1">
          <Link
            href="/app/dashboard"
            className="nav-hover flex items-center justify-center lg:justify-start gap-2.5 px-2 lg:px-3 py-2 flex-1 min-w-0 rounded-xl transition-colors group"
            title="LifeFlow"
          >
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[18px] flex-shrink-0"
              style={{
                background: 'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
                border: '1px solid rgba(37,99,235,0.16)',
                boxShadow: '0 2px 8px rgba(37,99,235,0.12)',
              }}
            >
              ⚡
            </div>
            <span
              className={cn(
                'text-[16px] font-bold text-gradient tracking-tight overflow-hidden whitespace-nowrap',
                tabletExpanded ? 'inline' : 'hidden lg:inline',
              )}
            >
              LifeFlow
            </span>
          </Link>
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
        </div>

        {/* ── Nav groups ── */}
        <nav
          className="flex-1 min-h-0 flex flex-col gap-4 overflow-y-auto overflow-x-hidden sidebar-nav-scroll"
          aria-label="Main navigation"
        >
          {NAV_GROUPS
            .map((group) => ({ ...group, items: group.items.filter((it) => isHrefEnabled(it.href)) }))
            .filter((group) => group.items.length > 0)
            .map((group, gi) => (
            <div key={gi}>
              {/* Group label */}
              {group.label && (
                <p
                  className={cn(
                    'text-[10px] font-bold uppercase tracking-[0.12em] px-3 mb-1',
                    tabletExpanded ? 'block' : 'hidden lg:block',
                  )}
                  style={{ color: 'var(--text-faint)' }}
                >
                  {group.label}
                </p>
              )}

              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={item.label}
                      aria-current={isActive ? 'page' : undefined}
                      className="w-full"
                    >
                      <div className="relative w-full">
                        {isActive && (
                          <motion.div
                            layoutId="sidebar-active-pill"
                            className="absolute inset-0 nav-active-pill rounded-xl"
                            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                          />
                        )}
                        <motion.div
                          whileHover={{ x: isActive ? 0 : 2 }}
                          whileTap={{ scale: 0.97 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                          className={cn(
                            'relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors',
                            tabletExpanded ? 'justify-start' : 'justify-center lg:justify-start',
                            !isActive && 'nav-hover'
                          )}
                          style={{
                            color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                          }}
                        >
                          <item.icon
                            size={15}
                            className="shrink-0 transition-all"
                            style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                          />
                          <span
                            className={cn(
                              'flex-1 overflow-hidden whitespace-nowrap',
                              tabletExpanded ? 'inline' : 'hidden lg:inline',
                            )}
                          >
                            {item.label}
                          </span>
                          {/* Draft count badge */}
                          {item.href === '/app/drafts' && draftCount > 0 && (
                            <span
                              className={cn(
                                'text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center leading-none',
                                tabletExpanded ? 'inline-block' : 'hidden lg:inline-block',
                              )}
                              style={{
                                background: isActive ? 'rgba(37,99,235,0.18)' : 'var(--accent-dim)',
                                color: 'var(--accent)',
                              }}
                            >
                              {draftCount > 99 ? '99+' : draftCount}
                            </span>
                          )}
                        </motion.div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* ── Divider ── */}
        <div className="my-2 mx-2 flex-shrink-0" style={{ borderTop: '1px solid var(--border)' }} />

        {/* ── Bottom items ── */}
        <div className="flex flex-col gap-0.5 flex-shrink-0">
          {BOTTOM_ITEMS.filter((it) => isHrefEnabled(it.href)).map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
            const isProfile = item.href === '/app/profile'
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.label}
                aria-current={isActive ? 'page' : undefined}
                className="w-full"
              >
                <motion.div
                  whileHover={{ x: 2 }}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                    tabletExpanded ? 'justify-start' : 'justify-center lg:justify-start',
                    isActive ? 'nav-active-pill' : 'nav-hover'
                  )}
                  style={{
                    color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                  }}
                >
                  {isProfile ? (
                    <SidebarAvatar
                      avatar={userAvatar}
                      initials={userInitials}
                      isActive={isActive}
                    />
                  ) : (
                    <item.icon
                      size={15}
                      className="shrink-0"
                      style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                    />
                  )}
                  <span
                    className={cn(
                      'overflow-hidden whitespace-nowrap',
                      tabletExpanded ? 'inline' : 'hidden lg:inline',
                    )}
                  >
                    {item.label}
                  </span>
                </motion.div>
              </Link>
            )
          })}

          {/* Logout */}
          <button
            onClick={handleLogout}
            title="Logout"
            className="w-full text-left mt-0.5"
          >
            <motion.div
              whileHover={{ x: 2 }}
              className={cn(
                'nav-hover-danger flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                tabletExpanded ? 'justify-start' : 'justify-center lg:justify-start',
              )}
              style={{ color: 'var(--text-muted)' }}
              onMouseEnter={e => { e.currentTarget.style.color = 'var(--danger-text)' }}
              onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)' }}
            >
              <LogOut size={15} className="shrink-0" />
              <span
                className={cn(
                  'overflow-hidden whitespace-nowrap',
                  tabletExpanded ? 'inline' : 'hidden lg:inline',
                )}
              >
                Logout
              </span>
            </motion.div>
          </button>
        </div>

      </div>
    </aside>
    </>
  )
}
