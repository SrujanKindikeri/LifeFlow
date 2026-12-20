'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { Sparkles } from 'lucide-react'
import { subscribeTabAuthEvents } from '@/lib/auth/session-sync'

const LazyFloatingAssistant = dynamic(
  () => import('./FloatingAssistant').then((m) => m.FloatingAssistant),
  { ssr: false },
)

/**
 * Lightweight shell for the global LifeFlow AI trigger button.
 * Defers loading the 900-line FloatingAssistant bundle and /api/ai-assistant
 * context fetch until the user actually opens the assistant.
 */
export function FloatingAssistantShell() {
  const pathname = usePathname()
  const [activated, setActivated] = useState(false)
  const [loggedOut, setLoggedOut] = useState(false)

  useEffect(() => {
    const handleOpen = () => setActivated(true)
    window.addEventListener('lifeflow:open-assistant', handleOpen)
    const unsub = subscribeTabAuthEvents('floating_assistant_shell', (ev) => {
      if (ev.type === 'logout') {
        setLoggedOut(true)
        setActivated(false)
      }
    })
    return () => {
      window.removeEventListener('lifeflow:open-assistant', handleOpen)
      unsub()
    }
  }, [])

  if (pathname === '/app/assistant' || loggedOut) return null
  if (activated) return <LazyFloatingAssistant defaultOpen />

  return (
    <button
      type="button"
      data-testid="floating-assistant-launcher"
      onClick={() => setActivated(true)}
      aria-label="Open LifeFlow AI"
      title="LifeFlow AI"
      className="lf-ai-launcher more-sheet-hide-fab w-[58px] h-[58px] justify-center lg:w-auto lg:h-auto lg:px-4 lg:py-3 lg:gap-2 rounded-full text-sm font-semibold text-white border border-white/30 hover:scale-[1.04] active:scale-[0.94] transition-all duration-150"
      style={{
        background: 'linear-gradient(135deg, rgba(37,99,235,0.92) 0%, rgba(99,102,241,0.92) 55%, rgba(139,92,246,0.92) 100%)',
        backdropFilter: 'blur(20px) saturate(180%)',
        WebkitBackdropFilter: 'blur(20px) saturate(180%)',
        boxShadow: '0 12px 32px rgba(37,99,235,0.32), inset 0 1px 0 rgba(255,255,255,0.35)',
      }}
    >
      <Sparkles size={22} className="lg:w-4 lg:h-4 shrink-0" />
      <span className="hidden lg:inline">LifeFlow AI</span>
    </button>
  )
}
