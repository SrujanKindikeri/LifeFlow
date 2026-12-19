'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'

const LazyCommandPalette = dynamic(
  () => import('./CommandPalette').then((m) => m.CommandPalette),
  { ssr: false },
)

/**
 * Lightweight Cmd/Ctrl+K listener that loads CommandPalette only on first invocation.
 */
export function CommandPaletteShell() {
  const [activated, setActivated] = useState(false)

  useEffect(() => {
    if (activated) return
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        if (e.defaultPrevented) return
        e.preventDefault()
        setActivated(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activated])

  if (!activated) return null
  return <LazyCommandPalette initialOpen />
}
