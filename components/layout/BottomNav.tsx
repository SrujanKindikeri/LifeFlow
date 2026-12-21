'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { MoreHorizontal, LogOut, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useState, useEffect, useRef } from 'react'
import { useToast } from '@/components/ui/Toast'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { isElectronRenderer } from '@/lib/desktop/clientBridge'
import {
  NAV_GROUPS,
  BOTTOM_ITEMS,
  MOBILE_PRIMARY_NAV,
  isNavHrefEnabled,
} from '@/lib/navigation/navConfig'

export function BottomNav() {
  const pathname = usePathname()
  const { success, error } = useToast()
  const [moreOpen, setMoreOpen] = useState(false)
  const [enabledFeatures, setEnabledFeatures] = useState<Set<string> | null>(null)
  const [desktopIntelligenceEnabled, setDesktopIntelligenceEnabled] = useState(false)
  const [isDesktopRuntime, setIsDesktopRuntime] = useState(false)

  useEffect(() => {
    setIsDesktopRuntime(isElectronRenderer())
    void fetchAuthMeOnce().then(({ data: d }) => {
      if (Array.isArray(d?.user?.enabledFeatures)) {
        setEnabledFeatures(new Set(d.user.enabledFeatures))
      }
      setDesktopIntelligenceEnabled(d?.desktopIntelligenceEnabled === true)
    })

    function onFeaturesUpdated(e: Event) {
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

  const visibleMainNav = MOBILE_PRIMARY_NAV.filter((it) => isHrefEnabled(it.href))
  const visibleGroups = [
    ...NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((it) => isHrefEnabled(it.href)),
    })).filter((group) => group.items.length > 0),
    {
      id: 'account-settings',
      label: 'Account & Settings',
      items: BOTTOM_ITEMS.filter((it) => isHrefEnabled(it.href)),
    },
  ].filter((group) => group.items.length > 0)

  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const pushedHistoryRef = useRef(false)

  // Close drawer automatically on navigation
  useEffect(() => {
    setMoreOpen(false)
  }, [pathname])

  /* ── FAB signal, Escape key, outside pointer-down, and Android Back button ── */
  useEffect(() => {
    if (!moreOpen) return

    document.body.setAttribute('data-more-open', 'true')

    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState({ ...(window.history.state ?? {}), lfMoreDrawer: true }, '')
      pushedHistoryRef.current = true
    }

    function onPopState() {
      pushedHistoryRef.current = false
      setMoreOpen(false)
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMoreOpen(false)
    }

    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (
        panelRef.current && !panelRef.current.contains(target) &&
        moreBtnRef.current && !moreBtnRef.current.contains(target)
      ) {
        setMoreOpen(false)
      }
    }

    window.addEventListener('popstate', onPopState)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown)

    return () => {
      document.body.removeAttribute('data-more-open')
      window.removeEventListener('popstate', onPopState)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown)
      if (pushedHistoryRef.current && window.history.state?.lfMoreDrawer) {
        pushedHistoryRef.current = false
        window.history.back()
      }
    }
  }, [moreOpen])

  async function handleLogout() {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (res.ok) {
        broadcastTabAuthEvent({
          type: 'logout',
          reason: 'manual',
          at: Date.now(),
          senderId: 'nav_logout',
        })
        success('Logged out')
        window.location.assign('/login')
      }
    } catch {
      error('Failed to logout')
    }
  }

  function handleOpenSearch() {
    setMoreOpen(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true }))
  }

  const mainHrefSet = new Set(visibleMainNav.map((m) => m.href))
  const moreIsActive = visibleGroups.some((g) =>
    g.items.some((n) => !mainHrefSet.has(n.href) && (pathname === n.href || pathname.startsWith(`${n.href}/`))),
  )

  return (
    <>
      <AnimatePresence>
        {moreOpen && (
          <>
            <motion.div
              className="md:hidden fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setMoreOpen(false)}
              aria-hidden="true"
            />
            <motion.div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="All LifeFlow modules"
              className="md:hidden"
              style={{
                position: 'fixed',
                left: 'max(calc(env(safe-area-inset-left, 0px) + 10px), 10px)',
                right: 'max(calc(env(safe-area-inset-right, 0px) + 10px), 10px)',
                bottom: 'calc(var(--bottomnav-total-height, 56px) + 8px)',
                zIndex: 50,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                borderRadius: 20,
                background: 'var(--glass-panel-bg)',
                backdropFilter: 'blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))',
                WebkitBackdropFilter: 'blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))',
                border: '1px solid var(--glass-panel-border)',
                boxShadow: [
                  '0 12px 44px rgba(0,0,0,0.22)',
                  '0 2px 12px rgba(0,0,0,0.10)',
                  'inset 0 1px 0 rgba(255,255,255,0.22)',
                ].join(', '),
              }}
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.18, ease: [0.25, 0.46, 0.45, 0.94] }}
            >
              {/* Drawer Header */}
              <div
                className="flex items-center justify-between gap-2 px-3.5 py-2.5 shrink-0"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <span className="text-[13px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  All Modules
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleOpenSearch}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium nav-hover"
                    style={{
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <Search size={12} /> Search
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoreOpen(false)}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg nav-hover"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Close navigation drawer"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {/* Scrollable categorized list */}
              <div
                className="overflow-y-auto overscroll-contain px-2 py-2"
                style={{
                  maxHeight: 'calc(100dvh - var(--bottomnav-total-height, 56px) - 110px)',
                  WebkitOverflowScrolling: 'touch',
                  scrollbarWidth: 'thin',
                }}
              >
                <div className="flex flex-col gap-3">
                  {visibleGroups.map((group) => (
                    <div key={group.id}>
                      {group.label && (
                        <p
                          className="text-[10px] font-bold uppercase tracking-[0.12em] px-2.5 mb-1.5"
                          style={{ color: 'var(--text-faint)' }}
                        >
                          {group.label}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-1">
                        {group.items.map((item) => {
                          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={() => setMoreOpen(false)}
                              className={cn(
                                'flex items-center gap-2 px-2.5 py-2 rounded-xl transition-colors min-w-0',
                                isActive ? 'nav-active-pill' : 'nav-hover',
                              )}
                              style={{
                                minHeight: 38,
                                color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
                              }}
                              aria-current={isActive ? 'page' : undefined}
                            >
                              <item.icon
                                size={15}
                                className="shrink-0"
                                style={{ color: isActive ? 'var(--accent)' : 'var(--text-muted)' }}
                                aria-hidden="true"
                              />
                              <span className="text-[12.5px] font-medium truncate">
                                {item.label}
                              </span>
                            </Link>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Logout */}
                <div
                  className="mt-3 pt-2"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <button
                    type="button"
                    onClick={() => { setMoreOpen(false); void handleLogout() }}
                    className="nav-hover-danger flex items-center gap-2.5 px-3 rounded-xl w-full transition-colors"
                    style={{
                      height: 38,
                      minHeight: 38,
                      color: 'var(--danger)',
                    }}
                  >
                    <LogOut size={15} style={{ color: 'var(--danger)' }} aria-hidden="true" />
                    <span className="text-[13px] font-medium">Sign out</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 rounded-t-2xl overflow-hidden"
        style={{
          background: 'var(--glass-panel-bg)',
          backdropFilter: `blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))`,
          WebkitBackdropFilter: `blur(var(--glass-panel-blur, 32px)) saturate(var(--glass-panel-saturate, 1.8))`,
          borderTop: '1px solid var(--glass-panel-border)',
          boxShadow: [
            '0 -2px 20px rgba(0,0,0,0.08)',
            '0 -1px 6px rgba(0,0,0,0.05)',
            'inset 0 1px 0 rgba(255,255,255,0.18)',
          ].join(', '),
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
        aria-label="Bottom navigation"
      >
        <div
          className="flex items-stretch"
          style={{
            height: 56,
            paddingLeft: 'env(safe-area-inset-left, 0px)',
            paddingRight: 'env(safe-area-inset-right, 0px)',
          }}
        >
          {visibleMainNav.map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`)
            return (
              <Link
                key={item.href}
                href={item.href}
                className="flex-1 min-w-0"
                aria-current={isActive ? 'page' : undefined}
                aria-label={item.label}
              >
                <motion.div
                  whileTap={{ scale: 0.88 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                  className="relative flex flex-col items-center justify-center gap-[3px] h-full w-full px-1"
                >
                  {isActive && (
                    <motion.div
                      layoutId="bottom-nav-active-bg"
                      className="absolute inset-x-2 inset-y-1.5 rounded-xl"
                      style={{ background: 'var(--accent-dim)' }}
                      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                      aria-hidden="true"
                    />
                  )}
                  <div className="relative z-10">
                    <item.icon
                      size={20}
                      className="transition-all duration-150"
                      style={{
                        color: isActive ? 'var(--accent)' : 'var(--text-muted)',
                        strokeWidth: isActive ? 2.2 : 1.8,
                      }}
                      aria-hidden="true"
                    />
                  </div>
                  <span
                    className="relative z-10 text-[10px] font-semibold leading-none transition-all duration-150 truncate max-w-[56px] text-center"
                    style={{
                      color: isActive ? 'var(--accent)' : 'var(--text-muted)',
                      letterSpacing: isActive ? '0.01em' : '0',
                    }}
                  >
                    {item.label}
                  </span>
                </motion.div>
              </Link>
            )
          })}

          <button
            ref={moreBtnRef}
            type="button"
            className="flex-1 min-w-0"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            aria-label="More navigation options"
          >
            <motion.div
              whileTap={{ scale: 0.88 }}
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              className="relative flex flex-col items-center justify-center gap-[3px] h-full w-full px-1"
            >
              {(moreOpen || moreIsActive) && (
                <motion.div
                  layoutId="bottom-nav-more-bg"
                  className="absolute inset-x-2 inset-y-1.5 rounded-xl"
                  style={{ background: 'var(--accent-dim)' }}
                  transition={{ type: 'spring', stiffness: 420, damping: 36 }}
                  aria-hidden="true"
                />
              )}
              <div className="relative z-10">
                <MoreHorizontal
                  size={20}
                  className="transition-all duration-150"
                  style={{
                    color: moreOpen || moreIsActive ? 'var(--accent)' : 'var(--text-muted)',
                    strokeWidth: moreOpen || moreIsActive ? 2.2 : 1.8,
                  }}
                  aria-hidden="true"
                />
              </div>
              <span
                className="relative z-10 text-[10px] font-semibold leading-none transition-all duration-150"
                style={{
                  color: moreOpen || moreIsActive ? 'var(--accent)' : 'var(--text-muted)',
                  letterSpacing: moreOpen || moreIsActive ? '0.01em' : '0',
                }}
              >
                More
              </span>
            </motion.div>
          </button>
        </div>
      </nav>
    </>
  )
}
