'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Gamepad2, Plus } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'

interface RoomItem {
  _id: string
  roomCode: string
  name: string
  mode: string
  status: string
  maxPlayers: number
  players: Array<{ userId: string; name: string }>
}

export default function PlayFlowRoomsPage() {
  const router = useRouter()
  const [rooms, setRooms] = useState<RoomItem[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void fetch('/api/playflow/rooms', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { rooms: [] }))
      .then((d) => setRooms(d.rooms ?? []))
      .finally(() => setLoading(false))
  }, [])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Gamepad2 size={20} style={{ color: 'var(--accent)' }} />
            <span>Active Game Rooms</span>
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Join an open Ludo Party lobby or resume one of your active matches.
          </p>
        </div>
        <Link href="/playflow/ludo">
          <GlassButton variant="primary" size="sm" icon={<Plus size={14} />}>
            New Match
          </GlassButton>
        </Link>
      </div>

      {loading ? (
        <GlassCard className="p-6 text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading game rooms…
        </GlassCard>
      ) : rooms.length === 0 ? (
        <GlassCard className="p-8 text-center space-y-3">
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            No active game rooms
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Create a Solo AI match, Private Friends room, or Quick Match.
          </p>
          <Link href="/playflow/ludo" className="inline-block">
            <GlassButton variant="primary" size="sm">Open Ludo Party</GlassButton>
          </Link>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map((r) => (
            <GlassCard key={r._id} level="regular" className="space-y-3 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {r.name}
                  </p>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full glass-subtle">
                    {r.roomCode}
                  </span>
                </div>
                <p className="text-xs mt-1 capitalize" style={{ color: 'var(--text-muted)' }}>
                  {r.mode.replace('_', ' ')} • {r.players.length}/{r.maxPlayers} players • {r.status}
                </p>
              </div>
              <GlassButton
                variant="primary"
                size="xs"
                fullWidth
                onClick={() => router.push(`/playflow/rooms/${r._id}`)}
              >
                Enter Room
              </GlassButton>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  )
}
