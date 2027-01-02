'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeftRight, ChevronUp, Film, Gamepad2, LayoutDashboard, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'

export type LifeFlowExperienceMode = 'personal' | 'entertainment' | 'playflow'

interface ExperienceSwitcherDropdownProps {
  currentExperience: LifeFlowExperienceMode
  showLabels: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onNavigate?: () => void
}

export function ExperienceSwitcherDropdown({
  currentExperience,
  showLabels,
  open,
  onOpenChange,
  onNavigate,
}: ExperienceSwitcherDropdownProps) {
  const router = useRouter()
  const switcherRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    function onDocMouseDown(e: MouseEvent | TouchEvent) {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        onOpenChange(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onOpenChange(false)
      }
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('touchstart', onDocMouseDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('touchstart', onDocMouseDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onOpenChange])

  async function switchExperience(target: 'personal' | 'entertainment' | 'playflow' | 'selector') {
    onOpenChange(false)
    if (target === currentExperience) {
      return
    }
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
    const destination =
      target === 'personal'
        ? '/app/dashboard'
        : target === 'playflow'
          ? '/playflow/home'
          : '/entertainment/home'
    router.push(destination)
  }

  return (
    <div ref={switcherRef} className="relative">
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            role="menu"
            aria-label="Switch Experience"
            className={cn(
              'absolute bottom-full left-0 mb-2 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-2xl border border-slate-200/80 bg-white/95 p-1.5 shadow-xl backdrop-blur-xl z-50 space-y-1',
              showLabels ? 'right-0 w-full' : 'w-56 lg:right-0 lg:w-full',
            )}
          >
            {currentExperience !== 'personal' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void switchExperience('personal')}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-50/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <LayoutDashboard size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900">LifeFlow Personal</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Notes, tasks, habits &amp; finances
                  </p>
                </div>
              </button>
            )}

            {currentExperience !== 'entertainment' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void switchExperience('entertainment')}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-50/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Film size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900">LifeFlow Entertainment</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Movies, watch parties &amp; music
                  </p>
                </div>
              </button>
            )}

            {currentExperience === 'entertainment' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => void switchExperience('playflow')}
                className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-blue-50/80 cursor-pointer"
              >
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Gamepad2 size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900">PlayFlow</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Multiplayer games &amp; rooms
                  </p>
                </div>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => void switchExperience('selector')}
              className="w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100/80 cursor-pointer"
            >
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                <Sparkles size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900">All Experiences</p>
                <p className="text-[11px] text-slate-500 truncate">
                  {currentExperience === 'entertainment'
                    ? 'View and switch between all available LifeFlow experiences'
                    : 'View all LifeFlow modes'}
                </p>
              </div>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => onOpenChange(!open)}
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
              open && 'rotate-180',
              showLabels ? 'inline' : 'hidden lg:inline',
            )}
          />
        </motion.div>
      </button>
    </div>
  )
}
