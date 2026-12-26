'use client'

import { Eye, LogOut } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'

export function SpectatorCountBadge({ count }: { count: number }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700"
      title={`${count} spectator${count === 1 ? '' : 's'} watching`}
    >
      <Eye size={12} className="text-blue-600" />
      <span>{count} watching</span>
    </span>
  )
}

export function SpectatorBanner({
  spectatorCount,
  onLeave,
  leaving,
}: {
  spectatorCount: number
  onLeave: () => void
  leaving?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200/70 bg-white/90 px-4 py-2.5 shadow-sm backdrop-blur-xl">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
          LIVE
        </span>
        <span className="text-xs font-bold text-slate-900">
          Spectator Mode (Read-Only)
        </span>
        <SpectatorCountBadge count={spectatorCount} />
      </div>

      <GlassButton
        variant="secondary"
        size="xs"
        disabled={leaving}
        onClick={onLeave}
        icon={<LogOut size={13} />}
      >
        {leaving ? 'Leaving…' : 'Leave Spectator Mode'}
      </GlassButton>
    </div>
  )
}
