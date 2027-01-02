'use client'

import Link from 'next/link'
import { Bell, BellRing, BookmarkCheck, BookmarkPlus, Film, Star, ThumbsDown, ThumbsUp } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { releaseStatusLabel, type CinemaMovieView } from '@/lib/entertainment/cinema-format'

interface CinemaPosterCardProps {
  movie: CinemaMovieView
  inWatchlist?: boolean
  reminderEnabled?: boolean
  interestType?: 'interested' | 'not_interested' | null
  onToggleWatchlist?: (movie: CinemaMovieView) => void
  onToggleReminder?: (movie: CinemaMovieView) => void
  onSetInterest?: (movie: CinemaMovieView, type: 'interested' | 'not_interested') => void
}

export function CinemaPosterCard({
  movie,
  inWatchlist = false,
  reminderEnabled = false,
  interestType = null,
  onToggleWatchlist,
  onToggleReminder,
  onSetInterest,
}: CinemaPosterCardProps) {
  const displayRating =
    movie.communityRatingCount > 0
      ? movie.communityRatingAvg.toFixed(1)
      : movie.tmdbRating > 0
        ? movie.tmdbRating.toFixed(1)
        : null

  return (
    <GlassCard padding="none" className="overflow-hidden flex flex-col group">
      <Link href={`/entertainment/movies/${encodeURIComponent(movie.slug)}`} className="block relative">
        <div
          className="h-52 w-full relative overflow-hidden flex items-end"
          style={{ background: movie.posterGradient }}
        >
          {movie.posterUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={movie.posterUrl}
              alt={movie.title}
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center opacity-25 text-white">
              <Film size={42} />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />

          <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5">
            <span className="px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[10px] font-semibold text-white">
              {movie.language}
            </span>
            {displayRating && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/90 text-[10px] font-bold text-slate-950 inline-flex items-center gap-1">
                <Star size={10} fill="currentColor" /> {displayRating}
              </span>
            )}
          </div>

          <div className="relative z-10 p-3 w-full text-white">
            <span className="inline-block mb-1 px-2 py-0.5 rounded bg-white/15 backdrop-blur-sm text-[10px] font-semibold">
              {releaseStatusLabel(movie.releaseStatus, movie.ottPlatform)}
            </span>
            <h3 className="text-sm font-bold leading-snug line-clamp-1">{movie.title}</h3>
            <p className="text-[11px] text-white/75 truncate">
              {movie.releaseDate || movie.releaseYear} · {movie.genres.slice(0, 2).join(', ') || 'Cinema'}
            </p>
          </div>
        </div>
      </Link>

      {(onToggleWatchlist || onToggleReminder || onSetInterest) && (
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-t border-black/5 dark:border-white/5">
          {onSetInterest && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSetInterest(movie, 'interested')}
                className="text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
                style={{ color: interestType === 'interested' ? '#2563eb' : 'var(--text-secondary)' }}
              >
                <ThumbsUp size={12} /> Interested
              </button>
              <button
                type="button"
                onClick={() => onSetInterest(movie, 'not_interested')}
                className="text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
                style={{ color: interestType === 'not_interested' ? '#ef4444' : 'var(--text-muted)' }}
                aria-label="Not Interested"
              >
                <ThumbsDown size={12} />
              </button>
            </div>
          )}
          {onToggleWatchlist && (
            <button
              type="button"
              onClick={() => onToggleWatchlist(movie)}
              className="text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
              style={{ color: inWatchlist ? 'var(--accent)' : 'var(--text-secondary)' }}
            >
              {inWatchlist ? <BookmarkCheck size={13} /> : <BookmarkPlus size={13} />}
              {inWatchlist ? 'Saved' : 'Watchlist'}
            </button>
          )}
          {onToggleReminder && movie.releaseStatus === 'upcoming' && (
            <button
              type="button"
              onClick={() => onToggleReminder(movie)}
              className="text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-80"
              style={{ color: reminderEnabled ? '#10b981' : 'var(--text-muted)' }}
            >
              {reminderEnabled ? <BellRing size={13} /> : <Bell size={13} />}
              {reminderEnabled ? 'Reminder On' : 'Remind Me'}
            </button>
          )}
        </div>
      )}
    </GlassCard>
  )
}
