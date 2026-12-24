'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, Tv, Users, KeyRound, Mail, ArrowRight } from 'lucide-react'
import type { EntertainmentMovie } from '@/lib/entertainment/catalog'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface RoomItem {
  _id: string
  roomCode: string
  name: string
  movieTitle: string
  posterGradient: string
  privacy: 'friends' | 'invite_only' | 'public'
  participants: Array<{ userId: string; name: string }>
}

interface RoomInvite {
  _id: string
  roomId: string
  roomCode: string
  roomName: string
  movieTitle: string
  inviterName: string
}

export default function EntertainmentRoomsPage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [rooms, setRooms] = useState<RoomItem[]>([])
  const [invitations, setInvitations] = useState<RoomInvite[]>([])
  const [catalog, setCatalog] = useState<EntertainmentMovie[]>([])
  const [loading, setLoading] = useState(true)

  const [roomName, setRoomName] = useState('')
  const [selectedMovieId, setSelectedMovieId] = useState('')
  const [customUrl, setCustomUrl] = useState('')
  const [customTitle, setCustomTitle] = useState('')
  const [privacy, setPrivacy] = useState<'private' | 'friends' | 'invite_only' | 'public'>('friends')
  const [creating, setCreating] = useState(false)

  const [joinCode, setJoinCode] = useState('')
  const [joining, setJoining] = useState(false)

  useEffect(() => {
    void loadAll()
  }, [])

  async function loadAll() {
    setLoading(true)
    try {
      const [roomsRes, invRes, catRes] = await Promise.all([
        fetch('/api/entertainment/rooms', { cache: 'no-store' }),
        fetch('/api/entertainment/invitations', { cache: 'no-store' }),
        fetch('/api/entertainment/catalog', { cache: 'no-store' }),
      ])
      if (roomsRes.ok) setRooms((await roomsRes.json()).rooms ?? [])
      if (invRes.ok) setInvitations((await invRes.json()).invitations ?? [])
      if (catRes.ok) {
        const items = (await catRes.json()).items ?? []
        setCatalog(items)
        if (items[0]) setSelectedMovieId(items[0].id)
      }
    } finally {
      setLoading(false)
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault()
    if (creating) return
    const movie = catalog.find((m) => m.id === selectedMovieId)
    const isCustom = selectedMovieId === '__custom__'
    const isLocal = selectedMovieId === '__local__'
    const title = isCustom
      ? customTitle.trim()
      : isLocal
        ? roomName.trim() || 'Screen Share Watch Party'
        : movie?.title
    if (!title) {
      error('Please select a movie or enter a custom title.')
      return
    }
    if (isCustom && !customUrl.trim()) {
      error('Please enter a valid MP4/WebM stream URL.')
      return
    }

    setCreating(true)
    try {
      const res = await fetch('/api/entertainment/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: roomName.trim() || (isLocal ? 'Screen Share Watch Party' : `${title} Watch Party`),
          sourceType: isLocal ? 'screen_share' : isCustom ? 'custom_url' : 'catalog',
          movieId: isLocal ? 'screen-share' : isCustom ? `custom-${Date.now()}` : selectedMovieId,
          ...(isLocal ? { movieTitle: title } : {}),
          ...(isCustom ? { movieTitle: title, streamUrl: customUrl.trim() } : {}),
          privacy,
        }),
      })
      const d = await res.json()
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create room.')
        return
      }
      success(`Room ${d.room.roomCode} created!`)
      router.push(`/entertainment/rooms/${d.room._id}`)
    } finally {
      setCreating(false)
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault()
    if (!joinCode.trim() || joining) return
    setJoining(true)
    try {
      const res = await fetch('/api/entertainment/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: joinCode.trim().toUpperCase() }),
      })
      const d = await res.json()
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Room not found or access denied.')
        return
      }
      router.push(`/entertainment/rooms/${d.room._id}`)
    } finally {
      setJoining(false)
    }
  }

  async function respondInvite(invitationId: string, action: 'accept' | 'decline') {
    const res = await fetch('/api/entertainment/invitations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId, action }),
    })
    const d = await res.json()
    if (res.ok) {
      setInvitations((prev) => prev.filter((i) => i._id !== invitationId))
      if (action === 'accept' && d.roomId) {
        await fetch('/api/entertainment/rooms/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId: d.roomId }),
        })
        router.push(`/entertainment/rooms/${d.roomId}`)
      }
    }
  }

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
          Watch Together Rooms
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Host a synchronized screening with group chat, emoji reactions, and live voice &amp; video.
        </p>
      </div>

      {/* Create & Join row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <GlassCard className="lg:col-span-2">
          <form onSubmit={(e) => void handleCreateRoom(e)} className="space-y-4">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Plus size={16} style={{ color: 'var(--accent)' }} /> Create a Watch Party
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Room Name
                </label>
                <input
                  type="text"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Friday Night Cinema"
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Privacy
                </label>
                <select
                  value={privacy}
                  onChange={(e) => setPrivacy(e.target.value as typeof privacy)}
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                >
                  <option value="private">Private (Invite Only)</option>
                  <option value="friends">Friends</option>
                  <option value="invite_only">Invite Only</option>
                  <option value="public">Public</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Movie / Stream
              </label>
              <select
                value={selectedMovieId}
                onChange={(e) => setSelectedMovieId(e.target.value)}
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="__local__">Screen Share Watch Party (VLC, Media Player, Browser)</option>
                {catalog.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.releaseYear} • {m.durationMinutes}m)
                  </option>
                ))}
                <option value="__custom__">Custom Video Stream URL (MP4/WebM)</option>
              </select>
            </div>

            {selectedMovieId === '__local__' && (
              <div className="glass-subtle rounded-xl p-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
                The room host shares their screen or movie player window (VLC, Windows Media Player, or a browser video player) with system audio over WebRTC. Viewers watch live in read-only mode. (Desktop &amp; Web browsers on computers)
              </div>
            )}

            {selectedMovieId === '__custom__' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Custom movie title"
                  className="glass-input px-3 py-2 rounded-xl text-sm"
                />
                <input
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://example.com/video.mp4"
                  className="glass-input px-3 py-2 rounded-xl text-sm"
                />
              </div>
            )}

            <GlassButton type="submit" variant="primary" size="sm" loading={creating}>
              Launch Watch Room
            </GlassButton>
          </form>
        </GlassCard>

        <GlassCard>
          <form onSubmit={(e) => void handleJoinByCode(e)} className="h-full flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <KeyRound size={16} style={{ color: 'var(--accent)' }} /> Join by Code
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Enter the 6-character room code shared by a friend to jump straight into their screening.
              </p>
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="e.g. A7K9P2"
                maxLength={10}
                className="glass-input w-full px-3.5 py-2.5 rounded-xl text-sm font-mono tracking-widest uppercase"
              />
            </div>
            <GlassButton
              type="submit"
              variant="primary"
              size="sm"
              fullWidth
              loading={joining}
              disabled={!joinCode.trim()}
            >
              Join Room
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {/* Pending Invitations */}
      {invitations.length > 0 && (
        <GlassCard className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Mail size={16} style={{ color: 'var(--accent)' }} /> Room Invitations
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {invitations.map((inv) => (
              <div
                key={inv._id}
                className="glass-subtle rounded-xl p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {inv.roomName}
                  </p>
                  <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    From {inv.inviterName} • {inv.movieTitle} ({inv.roomCode})
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <GlassButton
                    variant="primary"
                    size="xs"
                    onClick={() => void respondInvite(inv._id, 'accept')}
                  >
                    Accept
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void respondInvite(inv._id, 'decline')}
                  >
                    Decline
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Active Rooms List */}
      <section className="space-y-3">
        <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
          <Tv size={16} style={{ color: 'var(--accent)' }} /> Available Rooms
        </h2>
        {loading ? (
          <div className="h-32 rounded-2xl glass animate-pulse" />
        ) : rooms.length === 0 ? (
          <GlassCard className="text-center py-8">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No active watch rooms found. Create one above to get started!
            </p>
          </GlassCard>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {rooms.map((room) => (
              <Link key={room._id} href={`/entertainment/rooms/${room._id}`}>
                <GlassCard hover padding="sm" className="space-y-3">
                  <div
                    className="h-24 rounded-xl p-3 flex items-end justify-between text-white"
                    style={{ background: room.posterGradient }}
                  >
                    <span className="px-2 py-0.5 rounded bg-black/55 text-[11px] font-mono">
                      {room.roomCode}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-black/55 text-[10px] capitalize">
                      {room.privacy.replace('_', ' ')}
                    </span>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {room.name}
                    </h3>
                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      {room.movieTitle}
                    </p>
                  </div>
                  <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
                    <span className="inline-flex items-center gap-1">
                      <Users size={13} /> {room.participants?.length ?? 1} inside
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--accent)' }}>
                      Enter <ArrowRight size={12} />
                    </span>
                  </div>
                </GlassCard>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
