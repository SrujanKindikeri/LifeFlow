'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion } from 'framer-motion'
import { PanelLeftClose, PanelLeftOpen, LogOut, X, Film } from 'lucide-react'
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

interface SidebarProps {
  isDrawer?: boolean
  onNavigate?: () => void
}

/* ── Component ──────────────────────────────────────────────────────────── */
export function Sidebar({ isDrawer = false, onNavigate }: SidebarProps = {}) {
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

  const showLabels = isDrawer || tabletExpanded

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
        aria-label="Main sidebar"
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

        {/* ── Logo + Subtitle / Tablet expand toggle ── */}
        <div className="flex items-center justify-between gap-1 mb-4 flex-shrink-0 px-1">
          <Link
            href="/app/dashboard"
            onClick={() => onNavigate?.()}
            className={cn(
              'nav-hover flex items-center gap-2.5 px-2 lg:px-3 py-2 flex-1 min-w-0 rounded-xl transition-colors group',
              showLabels ? 'justify-start' : 'justify-center lg:justify-start',
            )}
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
            <div
              className={cn(
                'flex flex-col min-w-0',
                showLabels ? 'flex' : 'hidden lg:flex',
              )}
            >
              <span className="text-[16px] font-bold text-gradient tracking-tight overflow-hidden whitespace-nowrap leading-tight">
                LifeFlow
              </span>
              {isDrawer && (
                <span className="text-[10.5px] font-medium truncate" style={{ color: 'var(--text-faint)' }}>
                  Personal Control Panel
                </span>
              )}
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
                    showLabels ? 'block' : 'hidden lg:block',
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
                      onClick={() => onNavigate?.()}
                      title={item.label}
                      aria-current={isActive ? 'page' : undefined}
                      className="w-full"
                    >
                      <div className="relative w-full">
                        {isActive && (
                          <motion.div
                            layoutId={isDrawer ? 'drawer-active-pill' : 'sidebar-active-pill'}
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
                            showLabels ? 'justify-start' : 'justify-center lg:justify-start',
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
                              showLabels ? 'inline' : 'hidden lg:inline',
                            )}
                          >
                            {item.label}
                          </span>
                          {/* Draft count badge */}
                          {item.href === '/app/drafts' && draftCount > 0 && (
                            <span
                              className={cn(
                                'text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center leading-none',
                                showLabels ? 'inline-block' : 'hidden lg:inline-block',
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
                onClick={() => onNavigate?.()}
                title={item.label}
                aria-current={isActive ? 'page' : undefined}
                className="w-full"
              >
                <motion.div
                  whileHover={{ x: 2 }}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                    showLabels ? 'justify-start' : 'justify-center lg:justify-start',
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
                      showLabels ? 'inline' : 'hidden lg:inline',
                    )}
                  >
                    {item.label}
                  </span>
                </motion.div>
              </Link>
            )
          })}

          {/* Switch to Entertainment */}
          <Link
            href="/entertainment/home"
            onClick={() => {
              onNavigate?.()
              if (typeof window !== 'undefined') {
                window.localStorage.setItem('lifeflow_last_experience', 'entertainment')
              }
              void fetch('/api/experience', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ experience: 'entertainment' }),
              }).catch(() => {})
            }}
            title="Switch to Entertainment"
            className="w-full"
          >
            <motion.div
              whileHover={{ x: 2 }}
              className={cn(
                'nav-hover flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                showLabels ? 'justify-start' : 'justify-center lg:justify-start',
              )}
              style={{ color: 'var(--text-secondary)' }}
            >
              <Film size={15} className="shrink-0 text-rose-500" />
              <span
                className={cn(
                  'overflow-hidden whitespace-nowrap',
                  showLabels ? 'inline' : 'hidden lg:inline',
                )}
              >
                Entertainment
              </span>
            </motion.div>
          </Link>

          {/* Logout */}
          <button
            onClick={() => { onNavigate?.(); void handleLogout() }}
            title="Sign Out"
            className="w-full text-left mt-0.5"
          >
            <motion.div
              whileHover={{ x: 2 }}
              className={cn(
                'nav-hover-danger flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-colors w-full',
                showLabels ? 'justify-start' : 'justify-center lg:justify-start',
              )}
              style={{ color: isDrawer ? 'var(--danger)' : 'var(--text-muted)' }}
              onMouseEnter={e => { e.currentTarget.style.color = 'var(--danger-text)' }}
              onMouseLeave={e => { e.currentTarget.style.color = isDrawer ? 'var(--danger)' : 'var(--text-muted)' }}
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
    </>
  )
}
