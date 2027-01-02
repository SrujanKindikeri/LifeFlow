'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  Bell,
  BellRing,
  BookmarkCheck,
  BookmarkPlus,
  Clock,
  Eye,
  Flag,
  Heart,
  MessageCircle,
  Pencil,
  Play,
  ShieldAlert,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import {
  extractYouTubeEmbedUrl,
  formatBoxOfficeAmount,
  releaseStatusLabel,
  type CinemaMovieView,
  type CinemaReviewView,
} from '@/lib/entertainment/cinema-format'

export default function CinemaMovieDetailPage() {
  const params = useParams<{ movieId: string }>()
  const movieId = params?.movieId ?? ''
  const { success, error } = useToast()

  const [movie, setMovie] = useState<CinemaMovieView | null>(null)
  const [reviews, setReviews] = useState<CinemaReviewView[]>([])
  const [inWatchlist, setInWatchlist] = useState(false)
  const [reminderEnabled, setReminderEnabled] = useState(false)
  const [interestType, setInterestType] = useState<'interested' | 'not_interested' | null>(null)
  const [replyToCommentId, setReplyToCommentId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const [trailerOpen, setTrailerOpen] = useState(false)
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({})
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({})
  const [reportingId, setReportingId] = useState<string | null>(null)
  const [reportReason, setReportReason] = useState('')

  // Review form state
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null)
  const [rating, setRating] = useState(8)
  const [reviewTitle, setReviewTitle] = useState('')
  const [reviewBody, setReviewBody] = useState('')
  const [hasSpoilers, setHasSpoilers] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const loadMovie = useCallback(async () => {
    if (!movieId) return
    setLoading(true)
    try {
      const res = await fetch(`/api/entertainment/cinema/movies/${encodeURIComponent(movieId)}`, {
        cache: 'no-store',
      })
      if (!res.ok) {
        setMovie(null)
        return
      }
      const data = await res.json()
      setMovie(data.movie ?? null)
      setReviews(data.reviews ?? [])
      setInWatchlist(Boolean(data.watchlist))
      setReminderEnabled(Boolean(data.watchlist?.reminderEnabled))
      setInterestType(data.interest?.interestType ?? null)
    } finally {
      setLoading(false)
    }
  }, [movieId])

  useEffect(() => {
    void loadMovie()
  }, [loadMovie])

  async function handleToggleWatchlist(withReminder?: boolean) {
    if (!movie) return
    try {
      if (inWatchlist && withReminder === undefined) {
        const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movie.slug)}`, {
          method: 'DELETE',
        })
        if (res.ok) {
          setInWatchlist(false)
          setReminderEnabled(false)
          success('Removed from Watchlist')
        }
        return
      }
      const nextReminder = withReminder !== undefined ? withReminder : reminderEnabled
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
          reminderEnabled: nextReminder,
        }),
      })
      if (res.ok) {
        setInWatchlist(true)
        setReminderEnabled(nextReminder)
        success(
          withReminder !== undefined
            ? nextReminder
              ? 'Release reminder enabled'
              : 'Release reminder disabled'
            : 'Saved to Watchlist',
        )
      }
    } catch {
      error('Could not update Watchlist')
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault()
    if (!movie) return
    setSubmitting(true)
    try {
      if (editingReviewId) {
        const res = await fetch(`/api/entertainment/cinema/reviews/${editingReviewId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating, title: reviewTitle, body: reviewBody, hasSpoilers }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          error(data.error || 'Could not update review')
          return
        }
        setEditingReviewId(null)
        setReviewTitle('')
        setReviewBody('')
        setHasSpoilers(false)
        success('Review updated')
        await loadMovie()
        return
      }

      const res = await fetch(
        `/api/entertainment/cinema/movies/${encodeURIComponent(movie.slug)}/reviews`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rating, title: reviewTitle, body: reviewBody, hasSpoilers }),
        },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(data.error || 'Could not submit review')
        return
      }
      setReviewTitle('')
      setReviewBody('')
      setHasSpoilers(false)
      success('Review published')
      await loadMovie()
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDeleteReview(id: string) {
    const res = await fetch(`/api/entertainment/cinema/reviews/${id}`, { method: 'DELETE' })
    if (res.ok) {
      success('Review deleted')
      await loadMovie()
    } else {
      error('Could not delete review')
    }
  }

  async function handleToggleLike(id: string) {
    const res = await fetch(`/api/entertainment/cinema/reviews/${id}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_like' }),
    })
    if (res.ok) {
      const d = await res.json()
      setReviews((prev) =>
        prev.map((r) => (r._id === id ? { ...r, likedByMe: d.likedByMe, likeCount: d.likeCount } : r)),
      )
    }
  }

  async function handleSetInterest(type: 'interested' | 'not_interested') {
    if (!movie) return
    const nextType = interestType === type ? 'clear' : type
    const res = await fetch(
      `/api/entertainment/cinema/movies/${encodeURIComponent(movie.slug)}/interest`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interestType: nextType }),
      },
    )
    if (res.ok) {
      setInterestType(nextType === 'clear' ? null : nextType)
      success(
        nextType === 'clear'
          ? 'Preference cleared'
          : nextType === 'interested'
            ? 'Marked as Interested'
            : 'Marked as Not Interested',
      )
    }
  }

  async function handleAddComment(id: string) {
    const text = (commentInputs[id] || '').trim()
    if (!text) return
    const res = await fetch(`/api/entertainment/cinema/reviews/${id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: text, parentCommentId: replyToCommentId }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not post comment')
      return
    }
    setCommentInputs((prev) => ({ ...prev, [id]: '' }))
    setReplyToCommentId(null)
    await loadMovie()
  }

  async function handleDeleteThreadComment(reviewId: string, commentId: string) {
    const res = await fetch(
      `/api/entertainment/cinema/reviews/${reviewId}/comments?commentId=${commentId}`,
      { method: 'DELETE' },
    )
    if (res.ok) {
      success('Comment deleted')
      await loadMovie()
    }
  }

  async function handleReportThreadComment(reviewId: string, commentId: string) {
    const res = await fetch(`/api/entertainment/cinema/reviews/${reviewId}/comments`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'report', commentId, reason: 'Inappropriate comment' }),
    })
    if (res.ok) {
      success('Comment reported for moderation')
    }
  }

  async function handleReportReview(id: string) {
    const reason = reportReason.trim()
    if (reason.length < 3) {
      error('Please provide a brief reason')
      return
    }
    const res = await fetch(`/api/entertainment/cinema/reviews/${id}/interact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'report', reason }),
    })
    if (res.ok) {
      setReportingId(null)
      setReportReason('')
      success('Review reported for admin moderation')
      await loadMovie()
    }
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto p-6">
        <GlassCard padding="lg">
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Loading movie details...
          </p>
        </GlassCard>
      </div>
    )
  }

  if (!movie) {
    return (
      <div className="max-w-4xl mx-auto p-6 space-y-4">
        <Link
          href="/entertainment/reviews"
          className="inline-flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: 'var(--accent)' }}
        >
          <ArrowLeft size={14} /> Back to Movie Reviews
        </Link>
        <GlassCard padding="lg">
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Movie not found.
          </p>
        </GlassCard>
      </div>
    )
  }

  const embedUrl = extractYouTubeEmbedUrl(movie.trailerUrl)

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-24">
      <Link
        href="/entertainment/reviews"
        className="inline-flex items-center gap-1.5 text-xs font-semibold"
        style={{ color: 'var(--accent)' }}
      >
        <ArrowLeft size={14} /> Back to Movie Reviews
      </Link>

      {/* Cinematic Hero */}
      <div
        className="relative rounded-3xl overflow-hidden shadow-xl border border-white/10"
        style={{ background: movie.posterGradient }}
      >
        {movie.backdropUrl && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={movie.backdropUrl}
            alt={movie.title}
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/75 to-black/45" />

        <div className="relative z-10 p-6 sm:p-8 flex flex-col md:flex-row gap-6 text-white">
          <div className="w-40 sm:w-48 shrink-0 rounded-2xl overflow-hidden shadow-2xl border border-white/15 bg-black/40">
            {movie.posterUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={movie.posterUrl} alt={movie.title} className="w-full h-64 sm:h-72 object-cover" />
            ) : (
              <div className="w-full h-64 sm:h-72 flex items-center justify-center text-white/40 text-xs">
                No Poster
              </div>
            )}
          </div>

          <div className="flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-white/15 text-xs font-semibold">
                {movie.language}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/30 text-xs font-semibold">
                {releaseStatusLabel(movie.releaseStatus, movie.ottPlatform)}
              </span>
              {movie.releaseDate && (
                <span className="text-xs text-white/75">{movie.releaseDate}</span>
              )}
              {movie.runtimeMinutes > 0 && (
                <span className="text-xs text-white/75 inline-flex items-center gap-1">
                  <Clock size={12} /> {movie.runtimeMinutes}m
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight">{movie.title}</h1>
            {movie.tagline && <p className="text-sm italic text-white/75">{movie.tagline}</p>}
            <p className="text-sm text-white/85 max-w-2xl leading-relaxed">{movie.overview}</p>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-white/85">
              <span>
                Director: <strong>{movie.director || 'TBA'}</strong>
              </span>
              {movie.genres.length > 0 && (
                <span>
                  Genres: <strong>{movie.genres.join(', ')}</strong>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <div className="px-3.5 py-2 rounded-xl bg-white/10 backdrop-blur-md">
                <p className="text-[10px] uppercase tracking-wider text-white/65">Community</p>
                <p className="text-base font-bold inline-flex items-center gap-1 text-amber-400">
                  <Star size={14} fill="currentColor" />
                  {movie.communityRatingCount > 0 ? `${movie.communityRatingAvg}/10` : 'No reviews'}
                  <span className="text-xs font-normal text-white/70">
                    ({movie.communityRatingCount})
                  </span>
                </p>
              </div>
              {movie.tmdbRating > 0 && (
                <div className="px-3.5 py-2 rounded-xl bg-white/10 backdrop-blur-md">
                  <p className="text-[10px] uppercase tracking-wider text-white/65">
                    {movie.sourceAttribution || 'TMDB'}
                  </p>
                  <p className="text-base font-bold">{movie.tmdbRating}/10</p>
                </div>
              )}

              {embedUrl && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  onClick={() => setTrailerOpen(true)}
                  icon={<Play size={14} fill="currentColor" />}
                >
                  Watch Trailer
                </GlassButton>
              )}

              <GlassButton
                variant="secondary"
                size="sm"
                onClick={() => void handleToggleWatchlist()}
                icon={inWatchlist ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />}
              >
                {inWatchlist ? 'In Watchlist' : 'Add to Watchlist'}
              </GlassButton>

              {movie.releaseStatus === 'upcoming' && (
                <>
                  <GlassButton
                    variant={interestType === 'interested' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void handleSetInterest('interested')}
                    icon={<ThumbsUp size={14} />}
                  >
                    Interested
                  </GlassButton>
                  <GlassButton
                    variant={interestType === 'not_interested' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => void handleSetInterest('not_interested')}
                    icon={<ThumbsDown size={14} />}
                  >
                    Not Interested
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleToggleWatchlist(!reminderEnabled)}
                    icon={reminderEnabled ? <BellRing size={14} /> : <Bell size={14} />}
                  >
                    {reminderEnabled ? 'Reminder On' : 'Release Reminder'}
                  </GlassButton>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Cast & Box Office */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <GlassCard padding="md" className="lg:col-span-2 space-y-3">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Cast &amp; Crew
          </h2>
          {movie.cast.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Cast details not yet available.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {movie.cast.slice(0, 8).map((c) => (
                <div key={c.name} className="glass-subtle rounded-xl p-2.5">
                  <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {c.name}
                  </p>
                  {c.character && (
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                      as {c.character}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard padding="md" className="space-y-2.5">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Box Office
          </h2>
          {movie.boxOffice &&
          (movie.boxOffice.worldwideCollection ||
            movie.boxOffice.domesticCollection ||
            movie.boxOffice.budget) ? (
            <div className="space-y-1.5 text-xs">
              <p style={{ color: 'var(--text-secondary)' }}>
                Worldwide:{' '}
                <strong>
                  {formatBoxOfficeAmount(movie.boxOffice.worldwideCollection, movie.boxOffice.currency)}
                </strong>
              </p>
              <p style={{ color: 'var(--text-secondary)' }}>
                Domestic:{' '}
                <strong>
                  {formatBoxOfficeAmount(movie.boxOffice.domesticCollection, movie.boxOffice.currency)}
                </strong>
              </p>
              <p style={{ color: 'var(--text-secondary)' }}>
                Opening Day:{' '}
                <strong>
                  {formatBoxOfficeAmount(movie.boxOffice.openingDayCollection, movie.boxOffice.currency)}
                </strong>
              </p>
              <p style={{ color: 'var(--text-secondary)' }}>
                Budget:{' '}
                <strong>
                  {formatBoxOfficeAmount(movie.boxOffice.budget, movie.boxOffice.currency)}
                </strong>
              </p>
              <p className="text-[11px] pt-1" style={{ color: 'var(--text-muted)' }}>
                {movie.boxOffice.isEstimate ? 'Estimate' : 'Reported'} ·{' '}
                {movie.boxOffice.sourceName || 'TMDB'}
                {movie.boxOffice.reportedAt
                  ? ` · ${new Date(movie.boxOffice.reportedAt).toLocaleDateString()}`
                  : ''}
              </p>
            </div>
          ) : (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No sourced box office figures reported yet.
            </p>
          )}
        </GlassCard>
      </div>

      {/* Write / Edit Review */}
      <GlassCard padding="md" className="space-y-3">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          {editingReviewId ? 'Edit Your Review' : 'Write a Review'}
        </h2>
        <form onSubmit={(e) => void handleSubmitReview(e)} className="space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="text-xs font-semibold flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              Rating (1–10):
              <select
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className="rounded-lg border border-black/10 dark:border-white/15 bg-transparent px-2.5 py-1 text-xs font-bold"
              >
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n} className="text-slate-900">
                    {n} / 10
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={hasSpoilers}
                onChange={(e) => setHasSpoilers(e.target.checked)}
              />
              Contains spoilers
            </label>
          </div>
          <input
            type="text"
            required
            minLength={2}
            maxLength={160}
            value={reviewTitle}
            onChange={(e) => setReviewTitle(e.target.value)}
            placeholder="Headline for your review..."
            className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent px-3 py-2 text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
          <textarea
            required
            minLength={10}
            maxLength={4000}
            rows={4}
            value={reviewBody}
            onChange={(e) => setReviewBody(e.target.value)}
            placeholder="Share your thoughts on direction, performances, music, and pacing..."
            className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent px-3 py-2 text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
          <div className="flex items-center gap-2">
            <GlassButton type="submit" variant="primary" size="sm" loading={submitting}>
              {editingReviewId ? 'Save Changes' : 'Publish Review'}
            </GlassButton>
            {editingReviewId && (
              <GlassButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEditingReviewId(null)
                  setReviewTitle('')
                  setReviewBody('')
                  setHasSpoilers(false)
                }}
              >
                Cancel
              </GlassButton>
            )}
          </div>
        </form>
      </GlassCard>

      {/* Community Reviews */}
      <section className="space-y-3">
        <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
          Community Reviews ({reviews.length})
        </h2>
        {reviews.length === 0 ? (
          <GlassCard padding="md">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Be the first to review {movie.title}.
            </p>
          </GlassCard>
        ) : (
          <div className="space-y-3">
            {reviews.map((rev) => {
              const spoilerHidden = rev.hasSpoilers && !revealedSpoilers[rev._id]
              return (
                <GlassCard key={rev._id} padding="md" className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 text-xs font-bold">
                          {rev.rating}/10
                        </span>
                        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                          {rev.title}
                        </h3>
                        {rev.hasSpoilers && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 text-[10px] font-semibold inline-flex items-center gap-1">
                            <ShieldAlert size={10} /> Spoiler Warning
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {rev.userName} · {new Date(rev.createdAt).toLocaleDateString()}
                      </p>
                    </div>

                    {rev.isOwner && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingReviewId(rev._id)
                            setRating(rev.rating)
                            setReviewTitle(rev.title)
                            setReviewBody(rev.body)
                            setHasSpoilers(rev.hasSpoilers)
                          }}
                          className="p-1.5 rounded-lg glass-subtle text-xs cursor-pointer"
                          aria-label="Edit review"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteReview(rev._id)}
                          className="p-1.5 rounded-lg glass-subtle text-rose-500 text-xs cursor-pointer"
                          aria-label="Delete review"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>

                  {spoilerHidden ? (
                    <div className="rounded-xl p-3 bg-rose-500/10 border border-rose-500/20 flex items-center justify-between gap-3">
                      <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        This review contains plot spoilers.
                      </span>
                      <GlassButton
                        size="xs"
                        variant="secondary"
                        onClick={() =>
                          setRevealedSpoilers((prev) => ({ ...prev, [rev._id]: true }))
                        }
                        icon={<Eye size={12} />}
                      >
                        Reveal Spoiler
                      </GlassButton>
                    </div>
                  ) : (
                    <p className="text-sm whitespace-pre-line" style={{ color: 'var(--text-secondary)' }}>
                      {rev.body}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                    <button
                      type="button"
                      onClick={() => void handleToggleLike(rev._id)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                      style={{ color: rev.likedByMe ? '#ef4444' : 'var(--text-muted)' }}
                    >
                      <Heart size={13} fill={rev.likedByMe ? 'currentColor' : 'none'} />
                      {rev.likeCount}
                    </button>
                    <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <MessageCircle size={13} /> {rev.comments.length}
                    </span>
                    {!rev.isOwner && (
                      <button
                        type="button"
                        onClick={() => setReportingId(reportingId === rev._id ? null : rev._id)}
                        className="inline-flex items-center gap-1 cursor-pointer"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Flag size={12} /> Report
                      </button>
                    )}
                  </div>

                  {reportingId === rev._id && (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value)}
                        placeholder="Why are you reporting this review?"
                        className="flex-1 rounded-lg border border-black/10 dark:border-white/15 bg-transparent px-2.5 py-1 text-xs"
                      />
                      <GlassButton size="xs" variant="secondary" onClick={() => void handleReportReview(rev._id)}>
                        Submit Report
                      </GlassButton>
                    </div>
                  )}

                  {/* Threaded Comments (MovieComment) + legacy comments */}
                  {(((rev as unknown as { threadComments?: Array<{ _id: string; userName: string; body: string; parentCommentId: string | null; isOwner: boolean }> }).threadComments ?? []).length > 0 ||
                    rev.comments.length > 0) && (
                    <div className="space-y-1.5 pl-3 border-l border-black/10 dark:border-white/10">
                      {((rev as unknown as { threadComments?: Array<{ _id: string; userName: string; body: string; parentCommentId: string | null; isOwner: boolean }> }).threadComments ?? []).map((c) => (
                        <div
                          key={c._id}
                          className={`text-xs flex items-start justify-between gap-2 ${c.parentCommentId ? 'pl-4' : ''}`}
                        >
                          <div>
                            <strong style={{ color: 'var(--text-primary)' }}>{c.userName}:</strong>{' '}
                            <span style={{ color: 'var(--text-secondary)' }}>{c.body}</span>
                            <button
                              type="button"
                              onClick={() => setReplyToCommentId(c._id)}
                              className="ml-2 text-[11px] text-blue-500 cursor-pointer"
                            >
                              Reply
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.isOwner ? (
                              <button
                                type="button"
                                onClick={() => void handleDeleteThreadComment(rev._id, c._id)}
                                className="text-rose-500 cursor-pointer"
                                aria-label="Delete comment"
                              >
                                <Trash2 size={11} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleReportThreadComment(rev._id, c._id)}
                                className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                aria-label="Report comment"
                              >
                                <Flag size={11} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {rev.comments.map((c) => (
                        <div key={c._id} className="text-xs">
                          <strong style={{ color: 'var(--text-primary)' }}>{c.userName}:</strong>{' '}
                          <span style={{ color: 'var(--text-secondary)' }}>{c.body}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={commentInputs[rev._id] || ''}
                      onChange={(e) =>
                        setCommentInputs((prev) => ({ ...prev, [rev._id]: e.target.value }))
                      }
                      placeholder={replyToCommentId ? 'Write a reply...' : 'Add a comment...'}
                      className="flex-1 rounded-lg border border-black/10 dark:border-white/15 bg-transparent px-2.5 py-1 text-xs"
                    />
                    {replyToCommentId && (
                      <button
                        type="button"
                        onClick={() => setReplyToCommentId(null)}
                        className="text-[11px] text-slate-400 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    <GlassButton size="xs" variant="secondary" onClick={() => void handleAddComment(rev._id)}>
                      Comment
                    </GlassButton>
                  </div>
                </GlassCard>
              )
            })}
          </div>
        )}
      </section>

      {/* Trailer Modal */}
      {trailerOpen && embedUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 text-white">
              <span className="text-sm font-semibold">{movie.title} — Trailer</span>
              <button type="button" onClick={() => setTrailerOpen(false)} className="cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="aspect-video w-full">
              <iframe
                src={embedUrl}
                title={`${movie.title} Trailer`}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
