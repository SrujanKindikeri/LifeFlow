'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Award,
  Crown,
  Dices,
  Grid3X3,
  Landmark,
  Flame,
  Gamepad2,
  History,
  Play,
  Trophy,
  Users,
  Sparkles,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'

interface DashboardData {
  stats: {
    totalMatches: number
    wins: number
    losses: number
    winPercentage: number
    friendsGames: number
    currentStreak: number
    bestStreak: number
    achievements: string[]
  }
  recentMatches: Array<{
    _id: string
    roomId: string
    mode: string
    winnerName: string
    winnerColor: string
    durationSeconds: number
    completedAt: string
  }>
  activeRooms: Array<{
    _id: string
    roomCode: string
    name: string
    mode: string
    status: string
    players: Array<{ userId: string; name: string }>
  }>
  pendingInvites: Array<{
    _id: string
    roomId: string
    roomCode: string
    roomName: string
    inviterName: string
  }>
  leaderboard: Array<{
    rank: number
    userId: string
    userName: string
    wins: number
    totalMatches: number
    winPercentage: number
    bestStreak: number
  }>
}

interface FriendItem {
  userId: string
  name: string
  publicId: string
  avatar: string | null
  isOnline?: boolean
}

export default function PlayFlowHomePage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [userName, setUserName] = useState('Player')
  const [publicId, setPublicId] = useState('')
  const [data, setData] = useState<DashboardData | null>(null)
  const [friends, setFriends] = useState<FriendItem[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void (async () => {
      try {
        const [{ data: me }, dashRes, friendsRes] = await Promise.all([
          fetchAuthMeOnce(),
          fetch('/api/playflow/dashboard', { cache: 'no-store' }),
          fetch('/api/entertainment/friends', { cache: 'no-store' }).catch(() => null),
        ])
        if (me?.user?.name) setUserName(me.user.name)
        if (me?.user?.publicId) setPublicId(me.user.publicId)
        if (dashRes.ok) {
          setData(await dashRes.json())
        }
        if (friendsRes?.ok) {
          const fd = await friendsRes.json()
          setFriends(fd.friends ?? [])
        }
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  async function respondInvite(invitationId: string, decision: 'accepted' | 'declined') {
    const res = await fetch('/api/playflow/invitations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId, decision }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not update invitation.')
      return
    }
    if (decision === 'accepted' && d.roomId) {
      await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: d.roomId }),
      })
      router.push(`/playflow/rooms/${d.roomId}`)
      return
    }
    success('Invitation declined.')
    setData((prev) =>
      prev
        ? { ...prev, pendingInvites: prev.pendingInvites.filter((i) => i._id !== invitationId) }
        : prev,
    )
  }

  return (
    <div className="space-y-6">
      {/* Welcome & Profile Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
            PlayFlow • Play. Compete. Connect.
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold mt-1" style={{ color: 'var(--text-primary)' }}>
            Welcome back, {userName}
          </h1>
          {publicId && (
            <p className="text-xs mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>
              Player ID: {publicId}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/playflow/ludo">
            <GlassButton variant="primary" size="md" icon={<Play size={15} fill="currentColor" />}>
              Play Ludo Party
            </GlassButton>
          </Link>
          <Link href="/playflow/chess">
            <GlassButton variant="secondary" size="md" icon={<Crown size={15} />}>
              Play Chess Arena
            </GlassButton>
          </Link>
          <Link href="/playflow/xo">
            <GlassButton variant="secondary" size="md" icon={<Grid3X3 size={15} />}>
              Play X &amp; O
            </GlassButton>
          </Link>
          <Link href="/playflow/tycoon">
            <GlassButton variant="secondary" size="md" icon={<Landmark size={15} />}>
              Play Property Tycoon
            </GlassButton>
          </Link>
        </div>
      </div>

      {/* Pending Game Invitations */}
      {data && data.pendingInvites.length > 0 && (
        <GlassCard level="regular" className="space-y-2.5">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Sparkles size={15} style={{ color: 'var(--accent)' }} />
            <span>Game Invitations ({data.pendingInvites.length})</span>
          </h2>
          <div className="space-y-2">
            {data.pendingInvites.map((inv) => (
              <div
                key={inv._id}
                className="glass-subtle rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {inv.inviterName} invited you to {inv.roomName}
                  </p>
                  <p className="font-mono" style={{ color: 'var(--text-muted)' }}>
                    Room Code: {inv.roomCode}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <GlassButton
                    variant="primary"
                    size="xs"
                    onClick={() => void respondInvite(inv._id, 'accepted')}
                  >
                    Accept &amp; Join
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void respondInvite(inv._id, 'declined')}
                  >
                    Decline
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Featured Game: Ludo Party */}
      <GlassCard level="elevated" catchlight padding="lg" className="relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold" style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}>
              <Dices size={14} /> Featured Game
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
              Ludo Party
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Classic 4-color strategy board game with real-time multiplayer, private friend rooms, quick matchmaking, and smart Solo AI opponents.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link href="/playflow/ludo">
                <GlassButton variant="primary" size="md" icon={<Play size={15} fill="currentColor" />}>
                  Play Now
                </GlassButton>
              </Link>
              <Link href="/playflow/rooms">
                <GlassButton variant="secondary" size="md" icon={<Gamepad2 size={15} />}>
                  Browse Rooms
                </GlassButton>
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 shrink-0">
            <div className="glass-subtle rounded-2xl p-3.5 text-center min-w-[110px]">
              <p className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                {loading ? '—' : data?.stats.totalMatches ?? 0}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Matches</p>
            </div>
            <div className="glass-subtle rounded-2xl p-3.5 text-center min-w-[110px]">
              <p className="text-xl font-bold" style={{ color: 'var(--success-text)' }}>
                {loading ? '—' : data?.stats.wins ?? 0}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Wins</p>
            </div>
            <div className="glass-subtle rounded-2xl p-3.5 text-center min-w-[110px]">
              <p className="text-xl font-bold" style={{ color: 'var(--accent-text)' }}>
                {loading ? '—' : `${data?.stats.winPercentage ?? 0}%`}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Win Rate</p>
            </div>
            <div className="glass-subtle rounded-2xl p-3.5 text-center min-w-[110px]">
              <p className="text-xl font-bold flex items-center justify-center gap-1" style={{ color: 'var(--warning-text)' }}>
                <Flame size={16} />
                {loading ? '—' : data?.stats.bestStreak ?? 0}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Best Streak</p>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Continue Playing & Online Friends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard level="regular" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Gamepad2 size={16} style={{ color: 'var(--accent)' }} />
              <span>Continue Playing</span>
            </h2>
            <Link href="/playflow/rooms" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              All Rooms
            </Link>
          </div>
          {!data || data.activeRooms.length === 0 ? (
            <p className="text-xs py-4" style={{ color: 'var(--text-muted)' }}>
              No active matches right now. Start a Solo AI or Friends match!
            </p>
          ) : (
            <div className="space-y-2">
              {data.activeRooms.map((r) => (
                <Link
                  key={r._id}
                  href={`/playflow/rooms/${r._id}`}
                  className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3 hover:opacity-90 transition-opacity"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {r.name}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Code: <span className="font-mono">{r.roomCode}</span> • {r.players.length} players • {r.status}
                    </p>
                  </div>
                  <GlassButton variant="primary" size="xs">Resume</GlassButton>
                </Link>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard level="regular" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Users size={16} style={{ color: 'var(--accent)' }} />
              <span>Friends ({friends.length})</span>
            </h2>
            <Link href="/playflow/friends" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              Manage Friends
            </Link>
          </div>
          {friends.length === 0 ? (
            <p className="text-xs py-4" style={{ color: 'var(--text-muted)' }}>
              Add friends in PlayFlow Friends to invite them to private Ludo rooms.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {friends.slice(0, 8).map((f) => (
                <div key={f.userId} className="glass-subtle px-3 py-1.5 rounded-full text-xs flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: f.isOnline ? 'var(--success)' : 'var(--text-muted)' }}
                  />
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {f.name}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Achievements, Leaderboard & Recent Matches */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Award size={16} style={{ color: 'var(--warning)' }} />
            <span>Achievements</span>
          </h2>
          {!data || data.stats.achievements.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Complete your first Ludo Party match to unlock badges.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.stats.achievements.map((badge) => (
                <span
                  key={badge}
                  className="px-2.5 py-1 rounded-full text-xs font-semibold"
                  style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                >
                  🏆 {badge}
                </span>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard level="regular" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Trophy size={16} style={{ color: 'var(--accent)' }} />
              <span>Leaderboard</span>
            </h2>
            <Link href="/playflow/leaderboard" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              Full Board
            </Link>
          </div>
          {!data || data.leaderboard.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No ranked matches yet.</p>
          ) : (
            <div className="space-y-1.5">
              {data.leaderboard.slice(0, 5).map((row) => (
                <div key={row.userId} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between text-xs">
                  <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    #{row.rank} {row.userName}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {row.wins}W • {row.winPercentage}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard level="regular" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <History size={16} style={{ color: 'var(--accent)' }} />
              <span>Recently Played</span>
            </h2>
            <Link href="/playflow/history" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              History
            </Link>
          </div>
          {!data || data.recentMatches.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No completed matches yet.</p>
          ) : (
            <div className="space-y-1.5">
              {data.recentMatches.slice(0, 5).map((m) => (
                <div key={m._id} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between text-xs">
                  <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    Winner: {m.winnerName}
                  </span>
                  <span className="capitalize" style={{ color: 'var(--text-muted)' }}>
                    {m.mode.replace('_', ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </div>
  )
}
