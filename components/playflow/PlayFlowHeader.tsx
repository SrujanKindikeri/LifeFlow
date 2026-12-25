'use client'

import { Menu, LayoutDashboard, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { useEffect, useState } from 'react'
import { PlayFlowSidebar } from './PlayFlowSidebar'

const PAGE_TITLES: Record<string, string> = {
  '/playflow/home': 'PlayFlow Home',
  '/playflow/ludo': 'Ludo Party',
  '/playflow/chess': 'Chess Arena',
  '/playflow/xo': 'X & O',
  '/playflow/tycoon': 'Property Tycoon',
  '/playflow/rooms': 'Game Rooms',
  '/playflow/friends': 'PlayFlow Friends',
  '/playflow/leaderboard': 'Leaderboard',
  '/playflow/history': 'Match History',
  '/playflow/profile': 'Profile',
}

export function PlayFlowHeader() {
  const pathname = usePathname()
  const [drawerOpen, setDrawerOpen] = useState(false)

  const title =
    PAGE_TITLES[pathname] ??
    (pathname.startsWith('/playflow/rooms/') ? 'PlayFlow Match' : 'PlayFlow')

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
              <PlayFlowSidebar isDrawer onNavigate={() => setDrawerOpen(false)} />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <header className="md:hidden sticky top-0 z-30 px-3 pt-2 pb-1">
        <div className="glass-card rounded-2xl px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="p-2 rounded-xl hover:bg-black/5 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <span className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href="/app/dashboard"
              className="p-2 rounded-xl hover:bg-black/5"
              title="Switch to Personal"
              aria-label="Switch to Personal"
            >
              <LayoutDashboard size={16} style={{ color: 'var(--text-secondary)' }} />
            </Link>
            <Link
              href="/experience"
              className="p-2 rounded-xl hover:bg-black/5"
              title="All Experiences"
              aria-label="All Experiences"
            >
              <Sparkles size={16} style={{ color: 'var(--accent)' }} />
            </Link>
          </div>
        </div>
      </header>
    </>
  )
}
