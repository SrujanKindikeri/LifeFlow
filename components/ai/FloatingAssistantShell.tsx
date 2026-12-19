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
    <div className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40">
      <button
        type="button"
        onClick={() => setActivated(true)}
        aria-label="Open LifeFlow AI Assistant"
        className="flex items-center gap-2 px-4 py-3 rounded-full text-sm font-semibold text-white shadow-xl hover:scale-[1.03] active:scale-[0.98] transition-transform"
        style={{
          background: 'linear-gradient(135deg, #2563EB 0%, #6366F1 55%, #8B5CF6 100%)',
          boxShadow: '0 10px 30px rgba(37,99,235,0.35)',
        }}
      >
        <Sparkles size={16} />
        <span>LifeFlow AI</span>
      </button>
    </div>
  )
}
