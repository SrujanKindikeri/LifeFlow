'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Play,
  BookmarkPlus,
  BookmarkCheck,
  Users,
  Tv,
  Sparkles,
  Star,
  Clock,
  ArrowRight,
  Mail,
  History,
  Compass,
  KeyRound,
  Film,
  CalendarClock,
  Newspaper,
  TrendingUp,
  ExternalLink,
  MessageSquareQuote,
} from 'lucide-react'
import type { EntertainmentMovie } from '@/lib/entertainment/catalog'
import {
  formatBoxOfficeAmount,
  type CinemaMovieView,
  type CinemaNewsView,
  type CinemaReviewView,
} from '@/lib/entertainment/cinema-format'
import { CinemaPosterCard } from '@/components/entertainment/CinemaPosterCard'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'

interface WatchlistEntry {
  _id: string
  movieId: string
  title: string
  status: 'want_to_watch' | 'watching' | 'watched'
  posterGradient: string
  durationMinutes: number
  rating: number
  progressSeconds?: number
  updatedAt?: string
}

interface HistorySummaryEntry {
  _id: string
  movieId: string
  title: string
  status: 'watching' | 'paused' | 'watched'
  durationMinutes: number
  rating: number
  playbackPositionSeconds: number
  completionPercent: number
}

interface ActiveRoom {
  _id: string
  roomCode: string
  name: string
  movieTitle: string
  posterGradient: string
  privacy: string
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

interface FriendItem {
  friendshipId: string
  userId: string
  name: string
  publicId: string
}

function getGreeting(): string {
  const h = new Date().getHours()
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'
}

export default function EntertainmentHomePage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [userName, setUserName] = useState('there')
  const [featured, setFeatured] = useState<EntertainmentMovie[]>([])
  const [catalog, setCatalog] = useState<EntertainmentMovie[]>([])
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([])
  const [continueWatching, setContinueWatching] = useState<HistorySummaryEntry[]>([])
  const [recentlyWatched, setRecentlyWatched] = useState<HistorySummaryEntry[]>([])
  const [rooms, setRooms] = useState<ActiveRoom[]>([])
  const [invitations, setInvitations] = useState<RoomInvite[]>([])
  const [friends, setFriends] = useState<FriendItem[]>([])
  const [trendingMovies, setTrendingMovies] = useState<CinemaMovieView[]>([])
  const [upcomingReleases, setUpcomingReleases] = useState<CinemaMovieView[]>([])
  const [latestReviews, setLatestReviews] = useState<CinemaReviewView[]>([])
  const [industryHeadlines, setIndustryHeadlines] = useState<CinemaNewsView[]>([])
  const [boxOfficeHighlights, setBoxOfficeHighlights] = useState<CinemaMovieView[]>([])
  const [joinCode, setJoinCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [creatingRoomFor, setCreatingRoomFor] = useState<string | null>(null)

  async function loadHome() {
    setLoading(true)
    try {
      const [catRes, wlRes, histRes, roomsRes, invRes, frRes, cinemaRes] = await Promise.all([
        fetch('/api/entertainment/catalog', { cache: 'no-store' }),
        fetch('/api/entertainment/watchlist', { cache: 'no-store' }),
        fetch('/api/entertainment/history', { cache: 'no-store' }),
        fetch('/api/entertainment/rooms', { cache: 'no-store' }),
        fetch('/api/entertainment/invitations', { cache: 'no-store' }),
        fetch('/api/entertainment/friends', { cache: 'no-store' }),
        fetch('/api/entertainment/cinema/home', { cache: 'no-store' }),
      ])
      if (catRes.ok) {
        const d = await catRes.json()
        setFeatured(d.featured ?? [])
        setCatalog(d.items ?? [])
      }
      if (wlRes.ok) {
        const d = await wlRes.json()
        setWatchlist(d.items ?? [])
      }
      if (histRes.ok) {
        const d = await histRes.json()
        setContinueWatching(d.continueWatching ?? [])
        setRecentlyWatched(d.recentlyWatched ?? [])
      }
      if (roomsRes.ok) {
        const d = await roomsRes.json()
        setRooms(d.rooms ?? [])
      }
      if (invRes.ok) {
        const d = await invRes.json()
        setInvitations(d.invitations ?? [])
      }
      if (frRes.ok) {
        const d = await frRes.json()
        setFriends(d.friends ?? [])
      }
      if (cinemaRes.ok) {
        const d = await cinemaRes.json()
        setTrendingMovies(d.trendingMovies ?? [])
        setUpcomingReleases(d.upcomingReleases ?? [])
        setLatestReviews(d.latestReviews ?? [])
        setIndustryHeadlines(d.industryHeadlines ?? [])
        setBoxOfficeHighlights(d.boxOfficeHighlights ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?.name) {
        setUserName(data.user.name.split(' ')[0] || 'there')
      }
    })
    void loadHome()
  }, [])

  const watchlistIds = new Set(watchlist.map((w) => w.movieId))
  const hero = featured[0] ?? catalog[0]

  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  async function handleToggleWatchlist(movie: EntertainmentMovie) {
    try {
      if (watchlistIds.has(movie.id)) {
        const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movie.id)}`, {
          method: 'DELETE',
        })
        if (res.ok) {
          setWatchlist((prev) => prev.filter((w) => w.movieId !== movie.id))
          success(`Removed "${movie.title}" from Watchlist`)
        }
      } else {
        const res = await fetch('/api/entertainment/watchlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ movieId: movie.id }),
        })
        if (res.ok) {
          const d = await res.json()
          if (d.item) setWatchlist((prev) => [d.item, ...prev])
          success(`Added "${movie.title}" to Watchlist`)
        }
      }
    } catch {
      error('Unable to update watchlist right now.')
    }
  }

  async function handleStartWatchParty(movie: EntertainmentMovie) {
    if (creatingRoomFor) return
    setCreatingRoomFor(movie.id)
    try {
      const res = await fetch('/api/entertainment/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${movie.title} Watch Party`,
          movieId: movie.id,
          privacy: 'friends',
        }),
      })
      const d = await res.json()
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create Watch Together room.')
        return
      }
      router.push(`/entertainment/rooms/${d.room._id}`)
    } catch {
      error('Failed to start Watch Together room.')
    } finally {
      setCreatingRoomFor(null)
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault()
    if (!joinCode.trim()) return
    const res = await fetch('/api/entertainment/rooms/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomCode: joinCode.trim().toUpperCase() }),
    })
    const d = await res.json()
    if (res.ok && d.room?._id) {
      router.push(`/entertainment/rooms/${d.room._id}`)
    } else {
      error(d.error || 'Room not found or access denied.')
    }
  }

  async function handleRespondInvite(invitationId: string, action: 'accept' | 'decline') {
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

  async function handleToggleCinemaWatchlist(movie: CinemaMovieView) {
    try {
      if (watchlistIds.has(movie.slug)) {
        const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movie.slug)}`, {
          method: 'DELETE',
        })
        if (res.ok) {
          setWatchlist((prev) => prev.filter((w) => w.movieId !== movie.slug))
          success(`Removed "${movie.title}" from Watchlist`)
        }
        return
      }
      const res = await fetch('/api/entertainment/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie.slug,
          title: movie.title,
          genres: movie.genres,
          releaseYear: movie.releaseYear,
          durationMinutes: movie.runtimeMinutes || 120,
          rating: movie.communityRatingAvg || movie.tmdbRating || 0,
          posterGradient: movie.posterGradient,
          posterUrl: movie.posterUrl,
          language: movie.language,
          releaseDate: movie.releaseDate,
          releaseStatus: movie.releaseStatus,
          status: 'want_to_watch',
        }),
      })
      if (res.ok) {
        const data = await res.json()
        if (data.item) setWatchlist((prev) => [data.item, ...prev])
        success(`Added "${movie.title}" to Watchlist`)
      }
    } catch {
      error('Could not update Watchlist')
    }
  }

  return (
    <div className="space-y-6 pb-8">
      {/* 1. Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>
            {todayLabel}
          </p>
          <h1
            className="text-2xl sm:text-3xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Good {getGreeting()}, {userName}
          </h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Discover cinema, continue your watchlist, or host a Watch Together session.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/entertainment/discover">
            <GlassButton variant="secondary" size="sm" icon={<Compass size={14} />}>
              Discover
            </GlassButton>
          </Link>
          <Link href="/entertainment/rooms">
            <GlassButton variant="primary" size="sm" icon={<Tv size={14} />}>
              Watch Together
            </GlassButton>
          </Link>
        </div>
      </div>

      {/* Pending Room Invitations */}
      {invitations.length > 0 && (
        <GlassCard level="elevated" padding="sm" className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
            <Mail size={14} />
            <span>Room Invitations ({invitations.length})</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {invitations.map((inv) => (
              <div
                key={inv._id}
                className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {inv.roomName}
                  </p>
                  <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    From {inv.inviterName} • {inv.movieTitle}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <GlassButton
                    variant="primary"
                    size="xs"
                    onClick={() => void handleRespondInvite(inv._id, 'accept')}
                  >
                    Join
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void handleRespondInvite(inv._id, 'decline')}
                  >
                    Decline
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* 2. Featured Movies */}
      {hero ? (
        <GlassCard level="elevated" catchlight padding="none" className="overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-3">
            <div
              className="p-6 sm:p-8 flex flex-col justify-between min-h-[180px] text-white"
              style={{ background: hero.posterGradient }}
            >
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/35 text-[11px] font-semibold self-start">
                <Sparkles size={12} /> Featured Movie
              </span>
              <div>
                <p className="text-xs text-white/80">{hero.genres.join(' · ')}</p>
                <h2 className="text-2xl font-bold mt-0.5">{hero.title}</h2>
              </div>
            </div>

            <div className="lg:col-span-2 p-5 sm:p-7 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--warning)' }}>
                    <Star size={13} fill="currentColor" /> {hero.rating}
                  </span>
                  <span>•</span>
                  <span>{hero.releaseYear}</span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock size={13} /> {hero.durationMinutes} min
                  </span>
                  <span>•</span>
                  <span>Dir. {hero.director}</span>
                </div>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {hero.overview}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={creatingRoomFor === hero.id}
                  onClick={() => void handleStartWatchParty(hero)}
                  icon={<Play size={14} fill="currentColor" />}
                >
                  Start Watch Together
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleToggleWatchlist(hero)}
                  icon={
                    watchlistIds.has(hero.id) ? (
                      <BookmarkCheck size={14} style={{ color: 'var(--success)' }} />
                    ) : (
                      <BookmarkPlus size={14} />
                    )
                  }
                >
                  {watchlistIds.has(hero.id) ? 'In Watchlist' : 'Add to Watchlist'}
                </GlassButton>
              </div>
            </div>
          </div>
        </GlassCard>
      ) : loading ? (
        <div className="h-52 rounded-2xl glass animate-pulse" />
      ) : null}

      {/* 3. Watch Together & 4. Friends Online Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <GlassCard level="regular" className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Tv size={16} style={{ color: 'var(--accent)' }} />
              <span>Watch Together &amp; Active Rooms</span>
            </h2>
            <Link
              href="/entertainment/rooms"
              className="text-xs font-semibold inline-flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              All rooms <ArrowRight size={12} />
            </Link>
          </div>

          <form onSubmit={(e) => void handleJoinByCode(e)} className="flex flex-wrap sm:flex-nowrap gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <KeyRound
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Enter 6-char room code…"
                className="glass-input w-full rounded-xl text-sm pl-9 pr-3 py-2 font-mono uppercase"
              />
            </div>
            <GlassButton type="submit" variant="primary" size="sm">
              Join Room
            </GlassButton>
          </form>

          {rooms.length === 0 ? (
            <div className="glass-subtle rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                No active Watch Together rooms right now. Start one from any movie!
              </p>
              <Link href="/entertainment/rooms">
                <GlassButton variant="secondary" size="xs">
                  Create Room
                </GlassButton>
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {rooms.slice(0, 4).map((room) => (
                <Link key={room._id} href={`/entertainment/rooms/${room._id}`}>
                  <div className="glass-subtle rounded-xl p-3.5 hover:shadow-md transition-all space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md"
                        style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                      >
                        {room.roomCode}
                      </span>
                      <span className="text-[11px] capitalize" style={{ color: 'var(--text-muted)' }}>
                        {room.privacy.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {room.name}
                    </p>
                    <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span className="truncate">{room.movieTitle}</span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <Users size={12} /> {room.participants?.length ?? 1}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </GlassCard>

        {/* Friends Online */}
        <GlassCard level="regular" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Users size={16} style={{ color: 'var(--accent)' }} />
              <span>Friends ({friends.length})</span>
            </h2>
            <Link
              href="/entertainment/friends"
              className="text-xs font-semibold"
              style={{ color: 'var(--accent)' }}
            >
              Manage
            </Link>
          </div>

          {friends.length === 0 ? (
            <div className="glass-subtle rounded-xl p-4 space-y-2">
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Add friends by email or LifeFlow ID to invite them to watch parties.
              </p>
              <Link href="/entertainment/friends">
                <GlassButton variant="secondary" size="xs">
                  Add Friends
                </GlassButton>
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              {friends.slice(0, 5).map((f) => (
                <div
                  key={f.friendshipId}
                  className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: 'var(--success)' }} />
                    <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {f.name}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {f.publicId}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 5. Continue Watching & 6. Recently Watched */}
      {(continueWatching.length > 0 || recentlyWatched.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <GlassCard level="regular" className="space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Play size={15} style={{ color: 'var(--accent)' }} />
              <span>Continue Watching</span>
            </h2>
            {continueWatching.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Movies marked as &ldquo;Watching&rdquo; in your Watchlist appear here.
              </p>
            ) : (
              <div className="space-y-2">
                {continueWatching.slice(0, 4).map((w) => (
                  <div
                    key={w._id}
                    className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {w.title}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        {Math.round(w.completionPercent ?? 0)}% • Rating {w.rating}
                      </p>
                    </div>
                    <Link
                      href={
                        w.movieId && !w.movieId.startsWith('local:') && !w.movieId.startsWith('room:')
                          ? `/entertainment/discover?resumeMovie=${encodeURIComponent(w.movieId)}&t=${Math.round(w.playbackPositionSeconds || 0)}`
                          : '/entertainment/history'
                      }
                    >
                      <GlassButton variant="secondary" size="xs">
                        Resume
                      </GlassButton>
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard level="regular" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <History size={15} style={{ color: 'var(--accent)' }} />
                <span>Recently Watched</span>
              </h2>
              <Link
                href="/entertainment/history"
                className="text-xs font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                Full history
              </Link>
            </div>
            {recentlyWatched.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Completed titles will appear in your watch history.
              </p>
            ) : (
              <div className="space-y-2">
                {recentlyWatched.slice(0, 4).map((w) => (
                  <div
                    key={w._id}
                    className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {w.title}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        Watched • {w.durationMinutes} min
                      </p>
                    </div>
                    <span
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                      style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}
                    >
                      Watched
                    </span>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* 7. My Watchlist */}
      <GlassCard level="regular" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <BookmarkCheck size={16} style={{ color: 'var(--accent)' }} />
            <span>My Watchlist ({watchlist.length})</span>
          </h2>
          <Link
            href="/entertainment/watchlist"
            className="text-xs font-semibold inline-flex items-center gap-1"
            style={{ color: 'var(--accent)' }}
          >
            Open Watchlist <ArrowRight size={12} />
          </Link>
        </div>

        {watchlist.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Save movies from Discover below to build your personal watchlist.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {watchlist.slice(0, 4).map((w) => (
              <div key={w._id} className="glass-subtle rounded-xl p-3.5 space-y-2">
                <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  {w.title}
                </p>
                <p className="text-xs capitalize" style={{ color: 'var(--text-muted)' }}>
                  {w.status.replace(/_/g, ' ')} • {w.durationMinutes}m
                </p>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* 8. Cinema Hub: Trending Movies */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Film size={16} style={{ color: 'var(--accent)' }} />
            <span>Trending Movies</span>
          </h2>
          <Link
            href="/entertainment/reviews"
            className="text-xs font-semibold inline-flex items-center gap-1"
            style={{ color: 'var(--accent)' }}
          >
            Reviews &amp; Ratings <ArrowRight size={12} />
          </Link>
        </div>
        {trendingMovies.length === 0 ? (
          <GlassCard padding="md">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No trending cinema titles synced yet. Configure TMDB or add movies in Admin Command Center.
            </p>
          </GlassCard>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {trendingMovies.slice(0, 4).map((m) => (
              <CinemaPosterCard
                key={m._id}
                movie={m}
                inWatchlist={watchlistIds.has(m.slug)}
                onToggleWatchlist={handleToggleCinemaWatchlist}
              />
            ))}
          </div>
        )}
      </section>

      {/* 9. Cinema Hub: Upcoming Releases */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <CalendarClock size={16} style={{ color: 'var(--accent)' }} />
            <span>Upcoming Releases</span>
          </h2>
          <Link
            href="/entertainment/upcoming"
            className="text-xs font-semibold inline-flex items-center gap-1"
            style={{ color: 'var(--accent)' }}
          >
            All Upcoming <ArrowRight size={12} />
          </Link>
        </div>
        {upcomingReleases.length === 0 ? (
          <GlassCard padding="md">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No upcoming releases available yet.
            </p>
          </GlassCard>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {upcomingReleases.slice(0, 4).map((m) => (
              <CinemaPosterCard
                key={m._id}
                movie={m}
                inWatchlist={watchlistIds.has(m.slug)}
                onToggleWatchlist={handleToggleCinemaWatchlist}
              />
            ))}
          </div>
        )}
      </section>

      {/* 10. Cinema Hub: Latest Reviews & Industry Headlines */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassCard padding="md" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <MessageSquareQuote size={16} style={{ color: 'var(--accent)' }} />
              <span>Latest Reviews</span>
            </h2>
            <Link
              href="/entertainment/reviews"
              className="text-xs font-semibold inline-flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              All Reviews <ArrowRight size={12} />
            </Link>
          </div>
          {latestReviews.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No community movie reviews yet. Open any movie to share your 1–10 rating.
            </p>
          ) : (
            <div className="space-y-2.5">
              {latestReviews.slice(0, 4).map((rev) => (
                <Link
                  key={rev._id}
                  href={`/entertainment/movies/${encodeURIComponent(rev.movieSlug)}`}
                  className="block glass-subtle rounded-xl p-3 hover:opacity-90"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {rev.movieTitle}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 text-[10px] font-bold shrink-0">
                      {rev.rating}/10
                    </span>
                  </div>
                  <p className="text-xs font-semibold mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                    {rev.title}
                  </p>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    by {rev.userName} {rev.hasSpoilers ? '· Contains Spoilers' : ''}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard padding="md" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Newspaper size={16} style={{ color: 'var(--accent)' }} />
              <span>Industry Headlines</span>
            </h2>
            <Link
              href="/entertainment/news"
              className="text-xs font-semibold inline-flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              All Updates <ArrowRight size={12} />
            </Link>
          </div>
          {industryHeadlines.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No industry headlines synced yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {industryHeadlines.slice(0, 4).map((art) => (
                <a
                  key={art._id}
                  href={art.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block glass-subtle rounded-xl p-3 hover:opacity-90"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold line-clamp-2" style={{ color: 'var(--text-primary)' }}>
                      {art.title}
                    </p>
                    <ExternalLink size={12} className="shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} />
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                    {art.sourceName} · {new Date(art.publishedAt).toLocaleDateString()}
                  </p>
                </a>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* 11. Cinema Hub: Box Office Highlights */}
      <GlassCard padding="md" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <TrendingUp size={16} style={{ color: 'var(--accent)' }} />
            <span>Box Office Highlights</span>
          </h2>
          <Link
            href="/entertainment/box-office"
            className="text-xs font-semibold inline-flex items-center gap-1"
            style={{ color: 'var(--accent)' }}
          >
            Full Box Office <ArrowRight size={12} />
          </Link>
        </div>
        {boxOfficeHighlights.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No sourced box office collections available yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {boxOfficeHighlights.slice(0, 3).map((m) => (
              <Link
                key={m._id}
                href={`/entertainment/movies/${encodeURIComponent(m.slug)}`}
                className="glass-subtle rounded-xl p-3.5 space-y-1.5 hover:opacity-90"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {m.title}
                  </p>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                    {m.boxOffice?.isEstimate ? 'Estimate' : 'Reported'}
                  </span>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Worldwide:{' '}
                  <strong>
                    {formatBoxOfficeAmount(m.boxOffice?.worldwideCollection, m.boxOffice?.currency)}
                  </strong>
                </p>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Source: {m.boxOffice?.sourceName || m.sourceAttribution || 'TMDB'}
                  {m.boxOffice?.reportedAt
                    ? ` · ${new Date(m.boxOffice.reportedAt).toLocaleDateString()}`
                    : ''}
                </p>
              </Link>
            ))}
          </div>
        )}
      </GlassCard>

      {/* 12. Featured Catalog Grid */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            More Movies to Explore
          </h2>
          <Link
            href="/entertainment/discover"
            className="text-xs font-semibold inline-flex items-center gap-1"
            style={{ color: 'var(--accent)' }}
          >
            Browse all <ArrowRight size={12} />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {catalog.slice(0, 4).map((movie) => {
            const saved = watchlistIds.has(movie.id)
            return (
              <GlassCard key={movie.id} padding="none" className="overflow-hidden flex flex-col">
                <div
                  className="h-28 p-3.5 flex flex-col justify-between text-white"
                  style={{ background: movie.posterGradient }}
                >
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded bg-black/45 text-[10px] font-semibold inline-flex items-center gap-1">
                      <Star size={10} fill="currentColor" /> {movie.rating}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleWatchlist(movie)}
                      className="p-1.5 rounded-lg bg-black/40 hover:bg-black/65 text-white cursor-pointer"
                      aria-label={saved ? 'Remove from watchlist' : 'Add to watchlist'}
                    >
                      {saved ? <BookmarkCheck size={13} /> : <BookmarkPlus size={13} />}
                    </button>
                  </div>
                  <p className="text-sm font-bold leading-tight truncate">{movie.title}</p>
                </div>

                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <p className="text-xs line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                    {movie.tagline}
                  </p>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    fullWidth
                    loading={creatingRoomFor === movie.id}
                    onClick={() => void handleStartWatchParty(movie)}
                    icon={<Play size={12} fill="currentColor" />}
                  >
                    Watch Together
                  </GlassButton>
                </div>
              </GlassCard>
            )
          })}
        </div>
      </section>
    </div>
  )
}
