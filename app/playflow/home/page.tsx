'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Award,
  Bot,
  ChevronDown,
  Eye,
  Flame,
  Gamepad2,
  History,
  Play,
  RefreshCw,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import {
  PLAYFLOW_GAMES,
  PLAYFLOW_LAUNCHER_GAMES,
  PLAYFLOW_SIDEBAR_GAMES,
  getPlayFlowGameByType,
  type PlayFlowGameId,
} from '@/lib/playflow/games'

interface GameStatsSummary {
  totalMatches: number
  wins: number
  losses: number
  draws?: number
  winPercentage: number
  friendsGames: number
  currentStreak: number
  bestStreak: number
  achievements: string[]
}

interface DashboardData {
  stats: GameStatsSummary
  statsByGame?: Record<string, GameStatsSummary>
  activeRoomCountsByGame?: Record<string, number>
  recentMatches: Array<{
    _id: string
    roomId: string
    gameType?: string
    mode: string
    winnerId?: string | null
    winnerName: string
    winnerColor: string
    isWinner?: boolean
    durationSeconds: number
    completedAt: string
    participants?: Array<{ userId: string; name: string; isAi?: boolean }>
  }>
  activeRooms: Array<{
    _id: string
    gameType?: string
    roomCode: string
    name: string
    hostName?: string
    mode: string
    status: string
    maxPlayers: number
    spectatorCount?: number
    myRole?: 'player' | 'spectator'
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
  currentUserRank?: number | null
}

interface FriendItem {
  userId: string
  name: string
  publicId: string
  avatar: string | null
  isOnline?: boolean
}

const ACHIEVEMENT_MILESTONES = [1, 5, 10, 25, 50, 100]

export default function PlayFlowHomePage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [userId, setUserId] = useState('')
  const [userName, setUserName] = useState('Player')
  const [publicId, setPublicId] = useState('')
  const [data, setData] = useState<DashboardData | null>(null)
  const [friends, setFriends] = useState<FriendItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [launcherOpen, setLauncherOpen] = useState(false)
  const [activeOptionIdx, setActiveOptionIdx] = useState<number>(0)
  const [featuredGameId, setFeaturedGameId] = useState<PlayFlowGameId>('ludo')
  const launcherRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!launcherOpen) return
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (launcherRef.current && !launcherRef.current.contains(e.target as Node)) {
        setLauncherOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLauncherOpen(false)
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveOptionIdx((i) => (i + 1) % PLAYFLOW_LAUNCHER_GAMES.length)
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveOptionIdx(
          (i) => (i - 1 + PLAYFLOW_LAUNCHER_GAMES.length) % PLAYFLOW_LAUNCHER_GAMES.length,
        )
      } else if (e.key === 'Home') {
        e.preventDefault()
        setActiveOptionIdx(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        setActiveOptionIdx(PLAYFLOW_LAUNCHER_GAMES.length - 1)
      } else if (e.key === 'Enter') {
        const target = PLAYFLOW_LAUNCHER_GAMES[activeOptionIdx]
        if (target) {
          e.preventDefault()
          setLauncherOpen(false)
          router.push(target.href)
        }
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown, { passive: true })
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [launcherOpen, activeOptionIdx, router])

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [dashRes, friendsRes] = await Promise.all([
        fetch('/api/playflow/dashboard', { cache: 'no-store' }),
        fetch('/api/entertainment/friends', { cache: 'no-store' }),
      ])
      if (!dashRes.ok) {
        const body = await dashRes.json().catch(() => ({}))
        setLoadError(body.error || 'Could not load PlayFlow dashboard.')
      } else {
        const dashJson = (await dashRes.json()) as DashboardData
        setData(dashJson)
      }
      if (friendsRes.ok) {
        const friendsJson = await friendsRes.json()
        setFriends(friendsJson.friends ?? [])
      }
    } catch {
      setLoadError('Could not load PlayFlow dashboard.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data: me }) => {
      const uid = me?.user?.userId || me?.user?._id
      if (uid) setUserId(uid)
      if (me?.user?.name) setUserName(me.user.name)
      if (me?.user?.publicId) setPublicId(me.user.publicId)
    })
    void loadDashboard()
  }, [loadDashboard])

  async function respondInvite(invitationId: string, decision: 'accepted' | 'declined') {
    const res = await fetch('/api/playflow/invitations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId, decision }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not respond to invitation.')
      return
    }
    if (decision === 'accepted' && d.roomId) {
      success('Joined room!')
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

  const featuredGame = useMemo(
    () => PLAYFLOW_GAMES.find((g) => g.id === featuredGameId) ?? PLAYFLOW_GAMES[0],
    [featuredGameId],
  )
  const FeaturedIcon = featuredGame.icon

  const featuredStats: GameStatsSummary = useMemo(() => {
    const byGame = data?.statsByGame?.[featuredGame.id]
    if (byGame) return byGame
    return {
      totalMatches: 0,
      wins: 0,
      losses: 0,
      winPercentage: 0,
      friendsGames: 0,
      currentStreak: 0,
      bestStreak: 0,
      achievements: [],
    }
  }, [data, featuredGame.id])

  const onlineFriendsCount = useMemo(
    () => friends.filter((f) => f.isOnline).length,
    [friends],
  )

  const totalMatchesAll = data?.stats.totalMatches ?? 0
  const nextMilestone =
    ACHIEVEMENT_MILESTONES.find((m) => totalMatchesAll < m) ??
    ACHIEVEMENT_MILESTONES[ACHIEVEMENT_MILESTONES.length - 1]
  const milestonePct = Math.min(100, Math.round((totalMatchesAll / nextMilestone) * 100))

  return (
    <div className="w-full space-y-4">
      {/* 1. Home Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--accent-text)' }}>
            PlayFlow • Play. Compete. Connect.
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold mt-1 truncate" style={{ color: 'var(--text-primary)' }}>
            Welcome back, {userName}
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Your gaming space. Play, compete and connect.
          </p>
          {publicId && (
            <p className="text-[11px] mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>
              Player ID: {publicId}
            </p>
          )}
        </div>

        <div ref={launcherRef} className="relative z-40 self-start sm:self-center shrink-0">
          <GlassButton
            variant="secondary"
            size="md"
            className="whitespace-nowrap rounded-2xl border border-slate-200/90 bg-white/95 shadow-sm"
            aria-haspopup="menu"
            aria-expanded={launcherOpen}
            onClick={() => setLauncherOpen((open) => !open)}
            icon={<Gamepad2 size={16} className="text-blue-600" />}
          >
            <span>Play Games</span>
            <ChevronDown
              size={15}
              className={`ml-1 transition-transform duration-200 ${launcherOpen ? 'rotate-180' : ''}`}
            />
          </GlassButton>

          <AnimatePresence>
            {launcherOpen && (
              <motion.div
                role="menu"
                aria-label="Play Games"
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.97 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 shadow-xl backdrop-blur-xl z-50"
              >
                {PLAYFLOW_LAUNCHER_GAMES.map((opt, idx) => {
                  const Icon = opt.icon
                  const isActive = idx === activeOptionIdx
                  return (
                    <button
                      key={opt.href}
                      type="button"
                      role="menuitem"
                      onMouseEnter={() => setActiveOptionIdx(idx)}
                      onFocus={() => setActiveOptionIdx(idx)}
                      onClick={() => {
                        setActiveOptionIdx(idx)
                        setLauncherOpen(false)
                        router.push(opt.href)
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 text-blue-700'
                          : 'text-slate-700 hover:bg-blue-50/70 hover:text-blue-700'
                      }`}
                    >
                      <Icon size={16} className="shrink-0 text-blue-600" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Dashboard Load Error State */}
      {loadError && (
        <GlassCard level="regular" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-medium text-rose-600">{loadError}</p>
          <GlassButton
            variant="secondary"
            size="xs"
            icon={<RefreshCw size={13} />}
            onClick={() => void loadDashboard()}
          >
            Retry
          </GlassButton>
        </GlassCard>
      )}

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

      {/* 2. Featured Game Section */}
      <GlassCard level="elevated" catchlight padding="md" className="relative overflow-hidden w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200/70">
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold"
            style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
          >
            <FeaturedIcon size={13} />
            <span>Featured Game</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Select featured game">
            {PLAYFLOW_GAMES.map((game) => {
              const selected = game.id === featuredGame.id
              return (
                <button
                  key={game.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFeaturedGameId(game.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-slate-100/80 text-slate-600 hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  {game.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 flex-1 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
              style={{
                background: 'linear-gradient(135deg, rgba(37,99,235,0.14) 0%, rgba(59,130,246,0.08) 100%)',
                color: 'var(--accent)',
                border: '1px solid rgba(37,99,235,0.18)',
              }}
            >
              <FeaturedIcon size={24} />
            </div>
            <div className="space-y-2.5 min-w-0">
              <h2 className="text-xl sm:text-2xl font-bold leading-tight" style={{ color: 'var(--text-primary)' }}>
                {featuredGame.label}
              </h2>
              <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {featuredGame.description}
              </p>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <Link href={featuredGame.href}>
                  <GlassButton variant="primary" size="sm" icon={<Play size={14} fill="currentColor" />}>
                    Play Now
                  </GlassButton>
                </Link>
                <Link href="/playflow/rooms">
                  <GlassButton variant="secondary" size="sm" icon={<Gamepad2 size={14} />}>
                    Browse Rooms
                  </GlassButton>
                </Link>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5 shrink-0">
            <div className="glass-subtle rounded-2xl px-3.5 py-2.5 text-center min-w-[104px]">
              <p className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                {loading ? '—' : featuredStats.totalMatches}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Matches</p>
            </div>
            <div className="glass-subtle rounded-2xl px-3.5 py-2.5 text-center min-w-[104px]">
              <p className="text-lg font-bold" style={{ color: 'var(--success-text)' }}>
                {loading ? '—' : featuredStats.wins}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Wins</p>
            </div>
            <div className="glass-subtle rounded-2xl px-3.5 py-2.5 text-center min-w-[104px]">
              <p className="text-lg font-bold" style={{ color: 'var(--accent-text)' }}>
                {loading ? '—' : `${featuredStats.winPercentage}%`}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Win Rate</p>
            </div>
            <div className="glass-subtle rounded-2xl px-3.5 py-2.5 text-center min-w-[104px]">
              <p className="text-lg font-bold flex items-center justify-center gap-1" style={{ color: 'var(--warning-text)' }}>
                <Flame size={15} />
                {loading ? '—' : featuredStats.bestStreak}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Best Streak</p>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* 3. Continue Playing & Friends (2-column) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        <GlassCard level="regular" padding="md" className="space-y-2.5 flex flex-col justify-between h-full">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Gamepad2 size={16} style={{ color: 'var(--accent)' }} />
                <span>Continue Playing</span>
              </h2>
              <Link href="/playflow/rooms" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
                All Rooms
              </Link>
            </div>

            {loading ? (
              <div className="space-y-2">
                <div className="h-12 rounded-xl bg-slate-100/80 animate-pulse" />
                <div className="h-12 rounded-xl bg-slate-100/80 animate-pulse" />
              </div>
            ) : !data || data.activeRooms.length === 0 ? (
              <div className="glass-subtle rounded-2xl p-4 space-y-3">
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No active matches right now. Start a new match or join an open lobby.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Link href={featuredGame.href}>
                    <GlassButton variant="primary" size="xs" icon={<Play size={12} />}>
                      Start {featuredGame.label}
                    </GlassButton>
                  </Link>
                  <Link href="/playflow/rooms">
                    <GlassButton variant="secondary" size="xs">
                      Browse Rooms
                    </GlassButton>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {data.activeRooms.map((r) => {
                  const gameMeta = getPlayFlowGameByType(r.gameType)
                  const GameIcon = gameMeta?.icon ?? Gamepad2
                  const isSpectator = r.myRole === 'spectator'
                  const resumeHref = `/playflow/rooms/${r._id}${isSpectator ? '?spectate=1' : ''}`
                  return (
                    <Link
                      key={r._id}
                      href={resumeHref}
                      className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3 hover:bg-blue-50/40 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                          <GameIcon size={15} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                              {gameMeta?.label ?? r.name}
                            </p>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                              {isSpectator ? 'Spectator' : 'Player'}
                            </span>
                          </div>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            <span className="font-mono">{r.roomCode}</span>
                            {r.hostName ? ` • Host: ${r.hostName}` : ''} • {r.players.length}/{r.maxPlayers} players
                            {typeof r.spectatorCount === 'number' ? ` • ${r.spectatorCount} watching` : ''} •{' '}
                            <span className="capitalize">{r.status}</span>
                          </p>
                        </div>
                      </div>
                      <GlassButton variant="primary" size="xs">
                        Resume
                      </GlassButton>
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        </GlassCard>

        <GlassCard level="regular" padding="md" className="space-y-2.5 flex flex-col justify-between h-full">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Users size={16} style={{ color: 'var(--accent)' }} />
                <span>Friends ({friends.length})</span>
                {onlineFriendsCount > 0 && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                    {onlineFriendsCount} online
                  </span>
                )}
              </h2>
              <Link href="/playflow/friends" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
                Manage Friends
              </Link>
            </div>

            {friends.length === 0 ? (
              <div className="glass-subtle rounded-2xl p-4 space-y-2.5">
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Add friends in PlayFlow Friends to invite them to private tables and rooms.
                </p>
                <Link href="/playflow/friends" className="inline-block">
                  <GlassButton variant="secondary" size="xs" icon={<Users size={12} />}>
                    Find Friends
                  </GlassButton>
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {friends.slice(0, 10).map((f) => {
                  const initials =
                    f.name
                      .split(' ')
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase() || '?'
                  return (
                    <div
                      key={f.userId}
                      className="glass-subtle pl-1.5 pr-3 py-1 rounded-full text-xs flex items-center gap-2"
                    >
                      <div className="relative shrink-0">
                        {f.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={f.avatar}
                            alt={f.name}
                            className="w-6 h-6 rounded-full object-cover"
                          />
                        ) : (
                          <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold flex items-center justify-center">
                            {initials}
                          </span>
                        )}
                        <span
                          className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white"
                          style={{ background: f.isOnline ? 'var(--success)' : 'var(--text-muted)' }}
                        />
                      </div>
                      <span className="font-semibold truncate max-w-[120px]" style={{ color: 'var(--text-primary)' }}>
                        {f.name}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </GlassCard>
      </div>

      {/* 4. Gaming Statistics Overview */}
      <GlassCard level="regular" padding="md" className="space-y-2.5 w-full">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Trophy size={16} style={{ color: 'var(--accent)' }} />
            <span>Gaming Statistics</span>
          </h2>
          <Link href="/playflow/profile" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
            Full Stats
          </Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {[
            { label: 'Played', value: loading ? '—' : data?.stats.totalMatches ?? 0, color: 'var(--text-primary)' },
            { label: 'Wins', value: loading ? '—' : data?.stats.wins ?? 0, color: 'var(--success-text)' },
            { label: 'Losses', value: loading ? '—' : data?.stats.losses ?? 0, color: 'var(--text-secondary)' },
            { label: 'Draws', value: loading ? '—' : data?.stats.draws ?? 0, color: 'var(--text-secondary)' },
            { label: 'Win Rate', value: loading ? '—' : `${data?.stats.winPercentage ?? 0}%`, color: 'var(--accent-text)' },
            { label: 'Streak', value: loading ? '—' : data?.stats.currentStreak ?? 0, color: 'var(--warning-text)' },
            { label: 'Best Streak', value: loading ? '—' : data?.stats.bestStreak ?? 0, color: 'var(--warning-text)' },
          ].map((stat) => (
            <div key={stat.label} className="glass-subtle rounded-xl px-3 py-2 text-center">
              <p className="text-base font-bold" style={{ color: stat.color }}>
                {stat.value}
              </p>
              <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {stat.label}
              </p>
            </div>
          ))}
        </div>
      </GlassCard>

      {/* 5. Achievements & Leaderboard (balanced 2-column) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        <GlassCard level="regular" padding="md" className="space-y-2.5 h-full">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Award size={16} style={{ color: 'var(--warning)' }} />
              <span>Achievements</span>
            </h2>
            <Link href="/playflow/profile" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              View Profile
            </Link>
          </div>

          <div className="glass-subtle rounded-xl p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Next Milestone ({nextMilestone} matches)
              </span>
              <span className="font-bold" style={{ color: 'var(--accent-text)' }}>
                {totalMatchesAll}/{nextMilestone}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-300"
                style={{ width: `${milestonePct}%` }}
              />
            </div>
          </div>

          {!data || data.stats.achievements.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Complete matches across any PlayFlow game to unlock badges.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {data.stats.achievements.slice(0, 6).map((badge) => (
                <span
                  key={badge}
                  className="px-2.5 py-1 rounded-full text-[11px] font-semibold"
                  style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                >
                  🏆 {badge}
                </span>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard level="regular" padding="md" className="space-y-2.5 h-full">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Trophy size={16} style={{ color: 'var(--accent)' }} />
              <span>Leaderboard</span>
              {data?.currentUserRank && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                  You #{data.currentUserRank}
                </span>
              )}
            </h2>
            <Link href="/playflow/leaderboard" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
              Full Leaderboard
            </Link>
          </div>
          {loading ? (
            <div className="space-y-1.5">
              <div className="h-8 rounded-xl bg-slate-100/80 animate-pulse" />
              <div className="h-8 rounded-xl bg-slate-100/80 animate-pulse" />
            </div>
          ) : !data || data.leaderboard.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No ranked matches yet.</p>
          ) : (
            <div className="space-y-1.5">
              {data.leaderboard.slice(0, 5).map((row) => (
                <div
                  key={row.userId}
                  className={`glass-subtle rounded-xl px-3 py-2 flex items-center justify-between text-xs ${
                    row.userId === userId ? 'ring-1 ring-blue-300 bg-blue-50/40' : ''
                  }`}
                >
                  <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    #{row.rank} {row.userName}
                  </span>
                  <span className="shrink-0 font-medium" style={{ color: 'var(--text-muted)' }}>
                    {row.wins}W • {row.winPercentage}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

      </div>

      {/* 5. Recently Played (full content width) */}
      <GlassCard level="regular" padding="md" className="space-y-2.5 w-full">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <History size={16} style={{ color: 'var(--accent)' }} />
            <span>Recently Played</span>
          </h2>
          <Link href="/playflow/history" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
            History
          </Link>
        </div>
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <div className="h-12 rounded-xl bg-slate-100/80 animate-pulse" />
            <div className="h-12 rounded-xl bg-slate-100/80 animate-pulse" />
            <div className="h-12 rounded-xl bg-slate-100/80 animate-pulse" />
          </div>
        ) : !data || data.recentMatches.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No completed matches yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {data.recentMatches.slice(0, 6).map((m) => {
              const gameMeta = getPlayFlowGameByType(m.gameType)
              const GameIcon = gameMeta?.icon ?? Gamepad2
              const dateLabel = m.completedAt
                ? new Date(m.completedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })
                : ''
              const opponent = m.participants?.find((p) => p.userId !== userId)
              const won = m.isWinner ?? (Boolean(userId) && m.winnerId === userId)
              return (
                <div key={m._id} className="glass-subtle rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <GameIcon size={13} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {gameMeta?.label ?? 'Match'}
                        {opponent ? ` vs ${opponent.isAi ? 'AI' : opponent.name}` : ''}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {m.mode.replace('_', ' ')} {dateLabel ? `• ${dateLabel}` : ''}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      won
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {won ? 'Win' : 'Played'}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </GlassCard>

      {/* 6. Games Overview (All 6 Registered Games) */}
      <section className="space-y-2.5 w-full" aria-label="Games Overview">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Gamepad2 size={16} style={{ color: 'var(--accent)' }} />
            <span>All PlayFlow Games ({PLAYFLOW_GAMES.length})</span>
          </h2>
          <Link href="/playflow/rooms" className="text-xs font-semibold hover:underline" style={{ color: 'var(--accent-text)' }}>
            Game Rooms
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
          {PLAYFLOW_SIDEBAR_GAMES.map((game) => {
            const Icon = game.icon
            const supportsAi = game.supportedModes.includes('solo')
            const supportsMultiplayer =
              game.supportedModes.includes('friends') || game.supportedModes.includes('quick_match')
            const supportsSpectator = game.supportedModes.includes('spectator')
            const activeCount = data?.activeRoomCountsByGame?.[game.id] ?? 0

            return (
              <GlassCard key={game.id} level="regular" className="flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <Icon size={18} />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {game.label}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {supportsAi && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            <Bot size={10} /> AI
                          </span>
                        )}
                        {supportsMultiplayer && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700">
                            <Users size={10} /> Multiplayer
                          </span>
                        )}
                        {supportsSpectator && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            <Eye size={10} /> Spectate
                          </span>
                        )}
                        {activeCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                            {activeCount} live
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {game.description}
                  </p>
                </div>

                <Link href={game.href} className="w-full">
                  <GlassButton variant="secondary" size="sm" fullWidth icon={<Play size={13} />}>
                    Play {game.label}
                  </GlassButton>
                </Link>
              </GlassCard>
            )
          })}
        </div>
      </section>
    </div>
  )
}
