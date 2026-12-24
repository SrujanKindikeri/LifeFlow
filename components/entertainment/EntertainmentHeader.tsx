'use client'

import { Menu, LayoutDashboard, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { useEffect, useState } from 'react'
import { EntertainmentSidebar } from './EntertainmentSidebar'

const PAGE_TITLES: Record<string, string> = {
  '/entertainment/home': 'Entertainment Home',
  '/entertainment/discover': 'Discover',
  '/entertainment/rooms': 'Watch Together',
  '/entertainment/watchlist': 'Watchlist',
  '/entertainment/friends': 'Friends',
  '/entertainment/history': 'History',
  '/entertainment/profile': 'Profile',
  '/entertainment/settings': 'Profile',
}

export function EntertainmentHeader() {
  const pathname = usePathname()
  const [drawerOpen, setDrawerOpen] = useState(false)

  const title =
    PAGE_TITLES[pathname] ??
    (pathname.startsWith('/entertainment/rooms/') ? 'Watch Room' : 'LifeFlow Entertainment')

  useEffect(() => {
    setDrawerOpen(false)
  }, [pathname])

  return (
    <>
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-black/40 backdrop-blur-[2px]"
              onClick={() => setDrawerOpen(false)}
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 34 }}
              className="relative z-10 w-[276px] max-w-[85vw] h-full"
            >
              <EntertainmentSidebar isDrawer onNavigate={() => setDrawerOpen(false)} />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <header className="md:hidden sticky top-0 z-30 px-3 pt-2 pb-1">
        <div
          className="glass-panel glass-catchlight rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2"
          style={{
            border: '1px solid var(--glass-panel-border)',
            boxShadow: 'var(--glass-panel-shadow), inset 0 1px 0 var(--glass-catchlight)',
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="p-2 rounded-xl nav-hover shrink-0"
              style={{ color: 'var(--text-primary)' }}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>
            <span
              className="text-sm font-bold truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href="/experience"
              className="p-2 rounded-xl nav-hover"
              style={{ color: 'var(--text-secondary)' }}
              title="Experience Selector"
            >
              <Sparkles size={16} />
            </Link>
            <Link
              href="/app/dashboard"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold"
              style={{
                background: 'var(--accent-dim)',
                color: 'var(--accent-text)',
              }}
            >
              <LayoutDashboard size={13} style={{ color: 'var(--accent)' }} />
              <span>Personal</span>
            </Link>
          </div>
        </div>
      </header>
    </>
  )
}
