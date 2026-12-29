'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Play, RotateCcw } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'

interface AutoRestartBannerProps {
  autoRestartAt?: string | null
  serverNow?: number | null
  autoRestartCancelled?: boolean
  pausedByHostDisconnect?: boolean
  terminationReason?: string | null
  isSpectator?: boolean
  busy?: boolean
  startLabel?: string
  onStartNow: () => void
  onSyncNow?: () => void
}

export function AutoRestartBanner({
  autoRestartAt,
  serverNow,
  autoRestartCancelled,
  pausedByHostDisconnect,
  terminationReason,
  isSpectator = false,
  busy = false,
  startLabel = 'Start Now',
  onStartNow,
  onSyncNow,
}: AutoRestartBannerProps) {
  const canAutoRestart = Boolean(
    autoRestartAt &&
      !autoRestartCancelled &&
      !pausedByHostDisconnect &&
      !terminationReason,
  )

  const serverOffsetMs = useMemo(() => {
    if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return 0
    return serverNow - Date.now()
  }, [serverNow])

  const [remainingMs, setRemainingMs] = useState<number>(() => {
    if (!canAutoRestart || !autoRestartAt) return 0
    return Math.max(0, new Date(autoRestartAt).getTime() - (Date.now() + serverOffsetMs))
  })
  const [manualClicked, setManualClicked] = useState(false)
  const syncedKeyRef = useRef<string | null>(null)

  useEffect(() => {
    setManualClicked(false)
  }, [autoRestartAt])

  useEffect(() => {
    if (!canAutoRestart || !autoRestartAt) {
      setRemainingMs(0)
      return
    }
    const targetMs = new Date(autoRestartAt).getTime()
    const update = () => {
      const next = Math.max(0, targetMs - (Date.now() + serverOffsetMs))
      setRemainingMs(next)
      if (next <= 0 && syncedKeyRef.current !== autoRestartAt) {
        syncedKeyRef.current = autoRestartAt
        onSyncNow?.()
      }
    }
    update()
    const id = setInterval(update, 150)
    return () => clearInterval(id)
  }, [canAutoRestart, autoRestartAt, serverOffsetMs, onSyncNow])

  const secondsLeft = Math.min(5, Math.max(1, Math.ceil(remainingMs / 1000)))
  const progressPct = Math.min(100, Math.max(0, (remainingMs / 5000) * 100))

  return (
    <div className="space-y-2.5 pt-1">
      {canAutoRestart && (
        <div
          className="rounded-xl px-3.5 py-2.5 space-y-2"
          style={{
            background: 'var(--glass-subtle-bg)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-center gap-2">
            <motion.span
              key={remainingMs > 0 ? secondsLeft : 'starting'}
              initial={{ scale: 0.85, opacity: 0.5 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.2 }}
              className="text-[12.5px] font-bold tracking-tight"
              style={{ color: 'var(--accent-text)' }}
            >
              {remainingMs > 0
                ? `Next round starts in ${secondsLeft}...`
                : 'Starting next round...'}
            </motion.span>
          </div>
          <div
            className="h-1.5 w-full rounded-full overflow-hidden"
            style={{ background: 'rgba(148,163,184,0.22)' }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-150 ease-linear"
              style={{
                width: `${progressPct}%`,
                background: 'linear-gradient(90deg, var(--accent), #6366f1)',
              }}
            />
          </div>
        </div>
      )}

      {!isSpectator && (
        <GlassButton
          variant="primary"
          fullWidth
          disabled={busy || manualClicked}
          onClick={() => {
            if (manualClicked || busy) return
            setManualClicked(true)
            onStartNow()
          }}
          icon={canAutoRestart ? <Play size={14} /> : <RotateCcw size={14} />}
        >
          {manualClicked ? 'Starting Next Round...' : startLabel}
        </GlassButton>
      )}
    </div>
  )
}
