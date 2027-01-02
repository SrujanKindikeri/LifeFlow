'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Clapperboard,
  Eye,
  IndianRupee,
  MessageSquare,
  Newspaper,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AdminCard,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  Pagination,
  SectionHeader,
  StatCard,
} from '@/components/admin/AdminCard'
import { formatBoxOfficeAmount } from '@/lib/entertainment/cinema-format'
import type { AdminRole } from '@/models/AdminUser'

type CinemaSection =
  | 'overview'
  | 'reviews'
  | 'upcoming'
  | 'news'
  | 'box_office'
  | 'moderation'
  | 'analytics'
  | 'sources'

interface OverviewData {
  metrics: {
    publishedMovieReviews: number
    totalUserReviews: number
    totalComments: number
    upcomingMovies: number
    totalInterestedUsers: number
    industryArticles: number
    totalArticleEngagement: number
    boxOfficeRecordsUpdated: number
    pendingModerationReports: number
  }
  charts: {
    interestTrends: Array<{ date: string; interested: number; notInterested: number }>
    mostDiscussedMovies: Array<{ title: string; comments: number }>
    mostReviewedMovies: Array<{ title: string; reviews: number; avgRating: number }>
    mostEngagedArticles: Array<{ title: string; sourceName: string; engagement: number }>
    boxOfficeTrends: Array<{
      title: string
      territory: string
      period: string
      amount: number
      currency: string
      reportingDate: string
    }>
    interestByLanguage: Array<{
      language: string
      interested: number
      watchlist: number
      movies: number
    }>
    mostAnticipatedUpcoming: Array<{
      _id: string
      title: string
      language: string
      releaseDate: string
      releaseStatus: string
      interestedCount: number
      watchlistCount: number
      notInterestedCount: number
    }>
  }
}

interface AdminReviewItem {
  _id: string
  movieId: string
  movieTitle: string
  authorType: 'admin' | 'user'
  userName: string
  rating: number
  title: string
  body: string
  hasSpoilers: boolean
  status: string
  moderationStatus: string
  scheduledFor?: string | null
  createdAt: string
}

interface AdminMovieItem {
  _id: string
  title: string
  language: string
  industry: string
  releaseDate: string
  releaseYear?: number
  releaseStatus: 'upcoming' | 'in_theaters' | 'ott' | 'released' | 'delayed' | 'cancelled'
  ottPlatform: string
  director: string
  posterUrl: string
  trailerUrl: string
  featured: boolean
  interestedCount: number
  watchlistCount: number
  notInterestedCount: number
}

interface AdminArticleItem {
  _id: string
  title: string
  summary: string
  url: string
  sourceName: string
  category: string
  imageUrl: string
  status: string
  moderationStatus: string
  featured: boolean
  viewCount: number
  likeCount: number
  commentCount: number
  shareCount: number
  publishedAt: string
}

interface AdminBoxOfficeItem {
  _id: string
  movieId: string
  movieTitle: string
  language: string
  amount: number
  currency: string
  territory: 'domestic' | 'worldwide' | 'overseas'
  period: 'today' | 'opening_day' | 'first_week' | 'weekend' | 'total'
  budget: number | null
  reportingDate: string
  sourceName: string
  verificationStatus: 'verified' | 'estimate'
  archived: boolean
  updatedAt?: string
}

interface ModerationPayload {
  movieComments: Array<{
    _id: string
    movieTitle: string
    userId: string
    userName: string
    body: string
    reportCount: number
    moderationStatus: string
    createdAt: string
  }>
  articleComments: Array<{
    _id: string
    articleTitle: string
    userId: string
    userName: string
    body: string
    reportCount: number
    moderationStatus: string
    createdAt: string
  }>
  reports: Array<{
    _id: string
    targetType: string
    targetTitle: string
    reporterName: string
    reason: string
    status: string
    createdAt: string
  }>
  bans: Array<{
    _id: string
    userId: string
    userName: string
    reason: string
    suspendedUntil: string | null
  }>
  auditLogs: Array<{
    _id: string
    actorName: string
    action: string
    entityType: string
    entityLabel: string
    createdAt: string
  }>
}

interface DataSourceItem {
  _id: string
  providerKey: string
  name: string
  status: string
  lastRunAt: string | null
  lastError: string | null
  recordsSynced: number
  totalRecords: number
}

const LANGUAGES = ['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'] as const

const NEWS_CATEGORY_OPTIONS = [
  { value: 'announcements', label: 'Film Announcements' },
  { value: 'casting', label: 'Casting News' },
  { value: 'celebrities', label: 'Actors & Directors' },
  { value: 'production', label: 'Production Updates' },
  { value: 'release_dates', label: 'Release Updates' },
  { value: 'ott', label: 'OTT Announcements' },
  { value: 'awards', label: 'Awards & Festivals' },
  { value: 'industry', label: 'Industry Developments' },
]

export function CinemaManagementClient({ adminRole }: { adminRole: AdminRole }) {
  const canWrite = ['super_admin', 'admin', 'entertainment_admin', 'moderator'].includes(adminRole)
  const [section, setSection] = useState<CinemaSection>('overview')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [overview, setOverview] = useState<OverviewData | null>(null)
  const [reviews, setReviews] = useState<AdminReviewItem[]>([])
  const [reviewsPage, setReviewsPage] = useState(1)
  const [reviewsPages, setReviewsPages] = useState(1)
  const [reviewSearch, setReviewSearch] = useState('')
  const [reviewStatus, setReviewStatus] = useState('all')

  const [movies, setMovies] = useState<AdminMovieItem[]>([])
  const [moviesPage, setMoviesPage] = useState(1)
  const [moviesPages, setMoviesPages] = useState(1)
  const [movieSearch, setMovieSearch] = useState('')
  const [movieLang, setMovieLang] = useState('All')
  const [selectedMovieAnalytics, setSelectedMovieAnalytics] = useState<{
    movie: AdminMovieItem
    interestGrowth: Array<{ date: string; type: string; count: number }>
  } | null>(null)

  const [articles, setArticles] = useState<AdminArticleItem[]>([])
  const [articlesPage, setArticlesPage] = useState(1)
  const [articlesPages, setArticlesPages] = useState(1)

  const [boxOffice, setBoxOffice] = useState<AdminBoxOfficeItem[]>([])
  const [moderation, setModeration] = useState<ModerationPayload | null>(null)
  const [sources, setSources] = useState<DataSourceItem[]>([])
  const [syncing, setSyncing] = useState(false)

  // Review editor form
  const [showReviewEditor, setShowReviewEditor] = useState(false)
  const [previewReview, setPreviewReview] = useState(false)
  const [revMovieId, setRevMovieId] = useState('')
  const [revNewMovieTitle, setRevNewMovieTitle] = useState('')
  const [revMovieLang, setRevMovieLang] = useState('Telugu')
  const [revDirector, setRevDirector] = useState('')
  const [revCast, setRevCast] = useState('')
  const [revGenres, setRevGenres] = useState('Drama')
  const [revPosterUrl, setRevPosterUrl] = useState('')
  const [revTitle, setRevTitle] = useState('')
  const [revBody, setRevBody] = useState('')
  const [revRating, setRevRating] = useState(8)
  const [revSpoilers, setRevSpoilers] = useState(false)
  const [revStatus, setRevStatus] = useState<'published' | 'draft' | 'scheduled'>('published')
  const [revScheduledFor, setRevScheduledFor] = useState('')

  // Movie form
  const [movTitle, setMovTitle] = useState('')
  const [movLang, setMovLang] = useState('Telugu')
  const [movIndustry, setMovIndustry] = useState('Tollywood')
  const [movDate, setMovDate] = useState('')
  const [movStatus, setMovStatus] = useState<'upcoming' | 'in_theaters' | 'ott' | 'released' | 'delayed' | 'cancelled'>('upcoming')
  const [movDirector, setMovDirector] = useState('')
  const [movCast, setMovCast] = useState('')
  const [movPoster, setMovPoster] = useState('')
  const [movTrailer, setMovTrailer] = useState('')
  const [movOtt, setMovOtt] = useState('')

  // News form
  const [artTitle, setArtTitle] = useState('')
  const [artSummary, setArtSummary] = useState('')
  const [artCategory, setArtCategory] = useState('announcements')
  const [artSource, setArtSource] = useState('')
  const [artUrl, setArtUrl] = useState('')
  const [artImage, setArtImage] = useState('')
  const [artStatus, setArtStatus] = useState<'published' | 'draft' | 'scheduled'>('published')
  const [artScheduled, setArtScheduled] = useState('')

  // Box office form
  const [boMovieId, setBoMovieId] = useState('')
  const [boMovieSearch, setBoMovieSearch] = useState('')
  const [showQuickAddMovie, setShowQuickAddMovie] = useState(false)
  const [quickTitle, setQuickTitle] = useState('')
  const [quickLang, setQuickLang] = useState('Telugu')
  const [quickIndustry, setQuickIndustry] = useState('Tollywood')
  const [quickDate, setQuickDate] = useState('')
  const [quickPoster, setQuickPoster] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)
  const [boAmount, setBoAmount] = useState('')
  const [boCurrency, setBoCurrency] = useState('INR')
  const [boTerritory, setBoTerritory] = useState<'domestic' | 'worldwide' | 'overseas'>('domestic')
  const [boPeriod, setBoPeriod] = useState<'today' | 'opening_day' | 'first_week' | 'weekend' | 'total'>('opening_day')
  const [boBudget, setBoBudget] = useState('')
  const [boUnit, setBoUnit] = useState<'cr' | 'lakh' | 'raw'>('cr')
  const [editingBoxOfficeId, setEditingBoxOfficeId] = useState<string | null>(null)
  const [boDate, setBoDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [boSource, setBoSource] = useState('')
  const [boVerify, setBoVerify] = useState<'verified' | 'estimate'>('estimate')

  // Deletion & bulk selection state
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [deleting, setDeleting] = useState(false)
  const [deleteModal, setDeleteModal] = useState<{
    entityType:
      | 'movie_review'
      | 'movie'
      | 'industry_article'
      | 'box_office'
      | 'movie_comment'
      | 'article_comment'
      | 'content_report'
    ids: string[]
    label: string
    typeLabel: string
    impact: Record<string, number> | null
  } | null>(null)

  function toggleSelectId(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function requestDelete(
    entityType:
      | 'movie_review'
      | 'movie'
      | 'industry_article'
      | 'box_office'
      | 'movie_comment'
      | 'article_comment'
      | 'content_report',
    ids: string[],
    label: string,
    typeLabel: string,
  ) {
    if (ids.length === 0 || deleting) return
    setDeleteModal({ entityType, ids, label, typeLabel, impact: null })
    try {
      const res = await fetch(
        `/api/admin/cinema/delete?entityType=${entityType}&ids=${encodeURIComponent(ids.join(','))}`,
      )
      if (res.ok) {
        const j = await res.json()
        setDeleteModal((prev) => (prev ? { ...prev, impact: j.impact ?? {} } : prev))
      }
    } catch {
      // Keep modal open with null impact
    }
  }

  async function executeDelete(mode: 'delete' | 'archive') {
    if (!deleteModal || deleting) return
    setDeleting(true)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: deleteModal.entityType,
          ids: deleteModal.ids,
          mode,
          confirmed: true,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j?.error?.message ?? 'Deletion failed')
      setFeedback(
        `${mode === 'archive' ? 'Archived' : 'Permanently deleted'} ${deleteModal.ids.length} ${deleteModal.typeLabel.toLowerCase()} record(s).`,
      )
      setDeleteModal(null)
      setSelectedIds([])
      await loadSection()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Deletion failed')
      setDeleteModal(null)
    } finally {
      setDeleting(false)
    }
  }

  const loadSection = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (section === 'overview' || section === 'analytics') {
        const res = await fetch('/api/admin/cinema/overview')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load Cinema overview')
        setOverview({ metrics: j.metrics, charts: j.charts })
      } else if (section === 'reviews') {
        const params = new URLSearchParams({
          page: String(reviewsPage),
          status: reviewStatus,
          q: reviewSearch,
        })
        const [revRes, movRes] = await Promise.all([
          fetch(`/api/admin/cinema/reviews?${params.toString()}`),
          fetch('/api/admin/cinema/movies?limit=50'),
        ])
        const rj = await revRes.json()
        if (!revRes.ok) throw new Error(rj?.error?.message ?? 'Failed to load reviews')
        setReviews(rj.items ?? [])
        setReviewsPages(rj.pages ?? 1)
        if (movRes.ok) {
          const mj = await movRes.json()
          setMovies(mj.items ?? [])
        }
      } else if (section === 'upcoming') {
        const params = new URLSearchParams({
          page: String(moviesPage),
          language: movieLang,
          q: movieSearch,
        })
        const res = await fetch(`/api/admin/cinema/movies?${params.toString()}`)
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load movies')
        setMovies(j.items ?? [])
        setMoviesPages(j.pages ?? 1)
      } else if (section === 'news') {
        const res = await fetch(`/api/admin/cinema/news?page=${articlesPage}`)
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load articles')
        setArticles(j.items ?? [])
        setArticlesPages(j.pages ?? 1)
      } else if (section === 'box_office') {
        const [boRes, movRes] = await Promise.all([
          fetch('/api/admin/cinema/box-office?includeArchived=true'),
          fetch('/api/admin/cinema/movies?limit=200'),
        ])
        const bj = await boRes.json().catch(() => ({}))
        if (!boRes.ok) throw new Error(bj?.error?.message ?? 'Failed to load box office records')
        setBoxOffice(bj.items ?? [])

        const mj = await movRes.json().catch(() => ({}))
        if (!movRes.ok) {
          throw new Error(mj?.error?.message ?? 'Failed to load movies for Box Office selector')
        }
        setMovies(mj.items ?? [])
      } else if (section === 'moderation') {
        const res = await fetch('/api/admin/cinema/moderation')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load moderation queue')
        setModeration({
          movieComments: j.movieComments ?? [],
          articleComments: j.articleComments ?? [],
          reports: j.reports ?? [],
          bans: j.bans ?? [],
          auditLogs: j.auditLogs ?? [],
        })
      } else if (section === 'sources') {
        const res = await fetch('/api/admin/entertainment/cinema/sources')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load data sources')
        setSources(j.sources ?? [])
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [section, reviewsPage, reviewStatus, reviewSearch, moviesPage, movieLang, movieSearch, articlesPage])

  useEffect(() => {
    void loadSection()
  }, [loadSection])

  async function handleCreateReview(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        movieId: revMovieId || undefined,
        newMovie: !revMovieId
          ? {
              title: revNewMovieTitle,
              language: revMovieLang,
              director: revDirector || 'TBA',
              posterUrl: revPosterUrl,
              genres: revGenres.split(',').map((s) => s.trim()).filter(Boolean),
              cast: revCast.split(',').map((s) => s.trim()).filter(Boolean),
            }
          : undefined,
        title: revTitle,
        body: revBody,
        rating: Number(revRating),
        hasSpoilers: revSpoilers,
        posterUrl: revPosterUrl,
        language: revMovieLang,
        director: revDirector,
        genres: revGenres.split(',').map((s) => s.trim()).filter(Boolean),
        cast: revCast.split(',').map((s) => s.trim()).filter(Boolean),
        status: revStatus,
        scheduledFor: revStatus === 'scheduled' && revScheduledFor ? new Date(revScheduledFor).toISOString() : null,
      }
      const res = await fetch('/api/admin/cinema/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to save review')
      setShowReviewEditor(false)
      setRevTitle('')
      setRevBody('')
      setRevNewMovieTitle('')
      setFeedback('Movie review saved.')
      await loadSection()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save review')
    }
  }

  async function handleCreateMovie(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    setError(null)
    try {
      const res = await fetch('/api/admin/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: movTitle,
          language: movLang,
          industry: movIndustry,
          releaseDate: movDate,
          releaseStatus: movStatus,
          ottPlatform: movOtt,
          director: movDirector || 'TBA',
          cast: movCast.split(',').map((s) => s.trim()).filter(Boolean),
          posterUrl: movPoster,
          trailerUrl: movTrailer,
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to add movie')
      setMovTitle('')
      setMovDate('')
      setMovDirector('')
      setMovCast('')
      setMovPoster('')
      setMovTrailer('')
      setFeedback('Movie added.')
      await loadSection()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to add movie')
    }
  }

  async function handleCreateArticle(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    setError(null)
    try {
      const res = await fetch('/api/admin/cinema/news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: artTitle,
          summary: artSummary,
          category: artCategory,
          sourceName: artSource,
          url: artUrl,
          imageUrl: artImage,
          status: artStatus,
          scheduledFor: artStatus === 'scheduled' && artScheduled ? new Date(artScheduled).toISOString() : null,
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to save article')
      setArtTitle('')
      setArtSummary('')
      setArtUrl('')
      setArtImage('')
      setFeedback('Industry article saved.')
      await loadSection()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save article')
    }
  }

  async function handleQuickAddMovie(e: React.FormEvent) {
    e.preventDefault()
    if (!quickTitle.trim() || quickSaving) return
    setQuickSaving(true)
    setFeedback(null)
    setError(null)
    try {
      const res = await fetch('/api/admin/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: quickTitle.trim(),
          language: quickLang,
          industry: quickIndustry.trim(),
          releaseDate: quickDate,
          releaseStatus: quickDate && quickDate > new Date().toISOString().slice(0, 10) ? 'upcoming' : 'released',
          posterUrl: quickPoster.trim(),
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to create movie')
      const created = j.item as AdminMovieItem
      setMovies((prev) => [created, ...prev.filter((m) => m._id !== created._id)])
      setBoMovieId(created._id)
      setBoMovieSearch('')
      setQuickTitle('')
      setQuickDate('')
      setQuickPoster('')
      setShowQuickAddMovie(false)
      setFeedback(`Movie "${created.title}" created and selected.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create movie')
    } finally {
      setQuickSaving(false)
    }
  }

  async function handleCreateBoxOffice(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    setError(null)
    if (!boMovieId) {
      setError('Please select a movie before saving a Box Office record.')
      return
    }
    const rawAmount = Number(boAmount)
    if (!boSource.trim() || !boDate || boAmount === '' || Number.isNaN(rawAmount) || rawAmount < 0) {
      setError('Please provide a valid non-negative collection amount, reporting date, and data source.')
      return
    }
    const rawBudget = boBudget.trim() ? Number(boBudget) : null
    if (rawBudget !== null && (Number.isNaN(rawBudget) || rawBudget < 0)) {
      setError('Budget cannot be negative.')
      return
    }
    const multiplier =
      boCurrency === 'INR'
        ? boUnit === 'cr'
          ? 10_000_000
          : boUnit === 'lakh'
            ? 100_000
            : 1
        : 1
    const baseAmount = Math.round(rawAmount * multiplier)
    const baseBudget = rawBudget !== null ? Math.round(rawBudget * multiplier) : null
    try {
      const isEdit = Boolean(editingBoxOfficeId)
      const res = await fetch('/api/admin/cinema/box-office', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isEdit ? { id: editingBoxOfficeId } : { movieId: boMovieId }),
          amount: baseAmount,
          currency: boCurrency,
          territory: boTerritory,
          period: boPeriod,
          budget: baseBudget,
          reportingDate: boDate,
          sourceName: boSource.trim(),
          verificationStatus: boVerify,
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to save box office record')
      setBoAmount('')
      setBoBudget('')
      setEditingBoxOfficeId(null)
      setFeedback(isEdit ? 'Box office record updated.' : 'Box office record saved.')
      await loadSection()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save box office record')
    }
  }

  const navTabs: Array<{ id: CinemaSection; label: string; icon: typeof Clapperboard }> = [
    { id: 'overview', label: 'Cinema Overview', icon: Clapperboard },
    { id: 'reviews', label: 'Movie Reviews', icon: Star },
    { id: 'upcoming', label: 'Upcoming Movies', icon: CalendarClock },
    { id: 'news', label: 'Industry Updates', icon: Newspaper },
    { id: 'box_office', label: 'Box Office', icon: IndianRupee },
    { id: 'moderation', label: 'Comments & Moderation', icon: ShieldAlert },
    { id: 'analytics', label: 'Engagement Analytics', icon: BarChart3 },
    { id: 'sources', label: 'Content Sources & Settings', icon: Activity },
  ]

  return (
    <div className="space-y-5">
      {/* Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {navTabs.map((t) => {
            const Icon = t.icon
            const active = section === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSelectedIds([])
                  setSection(t.id)
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all"
                style={{
                  background: active ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                  border: active ? '1px solid rgba(37,99,235,0.28)' : '1px solid var(--border)',
                }}
              >
                <Icon size={13} /> {t.label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={() => void loadSection()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl px-3.5 py-2 text-xs font-semibold bg-emerald-500/15 text-emerald-500">
          {feedback}
        </div>
      )}
      {error && <ErrorState message={error} />}

      {loading ? (
        <LoadingSpinner />
      ) : section === 'overview' && overview ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <StatCard label="Published Reviews" value={overview.metrics.publishedMovieReviews} icon={<Star size={16} />} color="warning" />
            <StatCard label="User Reviews" value={overview.metrics.totalUserReviews} icon={<MessageSquare size={16} />} color="info" />
            <StatCard label="Total Comments" value={overview.metrics.totalComments} icon={<MessageSquare size={16} />} color="info" />
            <StatCard label="Upcoming Movies" value={overview.metrics.upcomingMovies} icon={<CalendarClock size={16} />} color="info" />
            <StatCard label="Interested Users" value={overview.metrics.totalInterestedUsers} icon={<TrendingUp size={16} />} color="success" />
            <StatCard label="Industry Articles" value={overview.metrics.industryArticles} icon={<Newspaper size={16} />} color="default" />
            <StatCard label="Article Engagement" value={overview.metrics.totalArticleEngagement} icon={<Eye size={16} />} color="default" />
            <StatCard label="Box Office Updates" value={overview.metrics.boxOfficeRecordsUpdated} icon={<IndianRupee size={16} />} color="success" />
            <StatCard label="Pending Reports" value={overview.metrics.pendingModerationReports} icon={<ShieldAlert size={16} />} color="danger" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdminCard>
              <SectionHeader title="Movie Interest Trends (14 Days)" />
              {overview.charts.interestTrends.length === 0 ? (
                <EmptyState message="No movie interest activity recorded yet." />
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={overview.charts.interestTrends}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="interested" stroke="#2563eb" strokeWidth={2} name="Interested" />
                      <Line type="monotone" dataKey="notInterested" stroke="#ef4444" strokeWidth={2} name="Not Interested" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </AdminCard>

            <AdminCard>
              <SectionHeader title="Most Reviewed & Discussed Movies" />
              {overview.charts.mostReviewedMovies.length === 0 && overview.charts.mostDiscussedMovies.length === 0 ? (
                <EmptyState message="No review or comment activity recorded yet." />
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.charts.mostReviewedMovies}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="title" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="reviews" fill="#6366f1" radius={[6, 6, 0, 0]} name="Reviews" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </AdminCard>
          </div>
        </div>
      ) : section === 'reviews' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={reviewSearch}
                onChange={(e) => setReviewSearch(e.target.value)}
                placeholder="Search movie or review..."
                className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
              />
              <select
                value={reviewStatus}
                onChange={(e) => setReviewStatus(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
              >
                <option value="all" className="text-slate-900">All Statuses</option>
                <option value="published" className="text-slate-900">Published</option>
                <option value="draft" className="text-slate-900">Draft</option>
                <option value="scheduled" className="text-slate-900">Scheduled</option>
                <option value="unpublished" className="text-slate-900">Unpublished</option>
                <option value="archived" className="text-slate-900">Archived</option>
              </select>
            </div>
            {canWrite && (
              <button
                type="button"
                onClick={() => setShowReviewEditor((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus size={12} /> {showReviewEditor ? 'Close Editor' : 'Write Official Review'}
              </button>
            )}
          </div>

          {showReviewEditor && canWrite && (
            <AdminCard>
              <form onSubmit={(e) => void handleCreateReview(e)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={revMovieId}
                    onChange={(e) => setRevMovieId(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  >
                    <option value="" className="text-slate-900">+ Create New Movie Record</option>
                    {movies.map((m) => (
                      <option key={m._id} value={m._id} className="text-slate-900">
                        {m.title} ({m.language})
                      </option>
                    ))}
                  </select>
                  {!revMovieId && (
                    <input
                      type="text"
                      required
                      value={revNewMovieTitle}
                      onChange={(e) => setRevNewMovieTitle(e.target.value)}
                      placeholder="New movie title"
                      className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                    />
                  )}
                  <select
                    value={revMovieLang}
                    onChange={(e) => setRevMovieLang(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l} className="text-slate-900">{l}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={revDirector}
                    onChange={(e) => setRevDirector(e.target.value)}
                    placeholder="Director"
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="text"
                    value={revCast}
                    onChange={(e) => setRevCast(e.target.value)}
                    placeholder="Cast (comma separated)"
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="text"
                    value={revGenres}
                    onChange={(e) => setRevGenres(e.target.value)}
                    placeholder="Genres (comma separated)"
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="text"
                    value={revPosterUrl}
                    onChange={(e) => setRevPosterUrl(e.target.value)}
                    placeholder="Poster image URL"
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    required
                    value={revTitle}
                    onChange={(e) => setRevTitle(e.target.value)}
                    placeholder="Review headline"
                    className="sm:col-span-2 px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={0.5}
                    value={revRating}
                    onChange={(e) => setRevRating(Number(e.target.value))}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <select
                    value={revStatus}
                    onChange={(e) => setRevStatus(e.target.value as 'published' | 'draft' | 'scheduled')}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  >
                    <option value="published" className="text-slate-900">Publish Now</option>
                    <option value="draft" className="text-slate-900">Save Draft</option>
                    <option value="scheduled" className="text-slate-900">Schedule Publication</option>
                  </select>
                </div>

                {revStatus === 'scheduled' && (
                  <input
                    type="datetime-local"
                    required
                    value={revScheduledFor}
                    onChange={(e) => setRevScheduledFor(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                )}

                <textarea
                  required
                  rows={4}
                  value={revBody}
                  onChange={(e) => setRevBody(e.target.value)}
                  placeholder="Write detailed review content..."
                  className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={revSpoilers}
                      onChange={(e) => setRevSpoilers(e.target.checked)}
                    />
                    Contains spoiler warning
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewReview((p) => !p)}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-black/10 dark:border-white/15 cursor-pointer"
                    >
                      {previewReview ? 'Hide Preview' : 'Preview'}
                    </button>
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save Review
                    </button>
                  </div>
                </div>

                {previewReview && (
                  <div className="p-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-1">
                    <p className="text-xs font-bold">{revTitle || 'Untitled'} — {revRating}/10 {revSpoilers ? '(Spoiler Warning)' : ''}</p>
                    <p className="text-xs whitespace-pre-line">{revBody}</p>
                  </div>
                )}
              </form>
            </AdminCard>
          )}

          {canWrite && selectedIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl px-3.5 py-2 bg-rose-500/10 border border-rose-500/25">
              <span className="text-xs font-semibold text-rose-500">
                {selectedIds.length} review(s) selected
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  void requestDelete(
                    'movie_review',
                    selectedIds,
                    `${selectedIds.length} selected reviews`,
                    'Movie Review',
                  )
                }
                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer hover:bg-rose-500 disabled:opacity-50"
              >
                Delete Selected ({selectedIds.length})
              </button>
            </div>
          )}

          <AdminCard>
            {reviews.length === 0 ? (
              <EmptyState message="No reviews match the current filter." />
            ) : (
              <div className="space-y-2.5">
                {reviews.map((r) => (
                  <div key={r._id} className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 max-w-2xl">
                      {canWrite && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(r._id)}
                          onChange={() => toggleSelectId(r._id)}
                          className="mt-1 cursor-pointer"
                          aria-label={`Select review ${r.title}`}
                        />
                      )}
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                          {r.movieTitle} — {r.rating}/10 · {r.title}
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {r.authorType === 'admin' ? 'Official Review' : 'User Review'} by {r.userName} · Status: <strong>{r.status}</strong> · Mod: <strong>{r.moderationStatus}</strong>
                        </p>
                      </div>
                    </div>
                    {canWrite && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.status !== 'published' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch('/api/admin/cinema/reviews', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: r._id, status: 'published' }),
                              })
                              await loadSection()
                            }}
                            className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 cursor-pointer"
                          >
                            Publish
                          </button>
                        )}
                        {r.status === 'published' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch('/api/admin/cinema/reviews', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: r._id, status: 'unpublished' }),
                              })
                              await loadSection()
                            }}
                            className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-500 cursor-pointer"
                          >
                            Unpublish
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/reviews', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ id: r._id, status: 'archived' }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-500/15 cursor-pointer"
                        >
                          Archive
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() =>
                            void requestDelete(
                              'movie_review',
                              [r._id],
                              `${r.movieTitle} — "${r.title}"`,
                              r.authorType === 'admin' ? 'Official Movie Review' : 'User Review',
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <Pagination
              page={reviewsPage}
              hasMore={reviewsPage < reviewsPages}
              onPrev={() => setReviewsPage((p) => Math.max(1, p - 1))}
              onNext={() => setReviewsPage((p) => Math.min(reviewsPages, p + 1))}
              total={reviewsPages * 20}
              limit={20}
            />
          </AdminCard>
        </div>
      ) : section === 'upcoming' ? (
        <div className="space-y-4">
          {canWrite && (
            <AdminCard>
              <SectionHeader title="Add Upcoming / Cinema Movie" />
              <form onSubmit={(e) => void handleCreateMovie(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input type="text" required value={movTitle} onChange={(e) => setMovTitle(e.target.value)} placeholder="Movie title" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <select value={movLang} onChange={(e) => setMovLang(e.target.value)} className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent">
                  {LANGUAGES.map((l) => <option key={l} value={l} className="text-slate-900">{l}</option>)}
                </select>
                <input type="text" value={movIndustry} onChange={(e) => setMovIndustry(e.target.value)} placeholder="Industry (e.g. Tollywood)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="date" value={movDate} onChange={(e) => setMovDate(e.target.value)} className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <select value={movStatus} onChange={(e) => setMovStatus(e.target.value as AdminMovieItem['releaseStatus'])} className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent">
                  <option value="upcoming" className="text-slate-900">Upcoming</option>
                  <option value="in_theaters" className="text-slate-900">Theatre Release</option>
                  <option value="ott" className="text-slate-900">OTT Release</option>
                  <option value="released" className="text-slate-900">Released</option>
                  <option value="delayed" className="text-slate-900">Delayed</option>
                  <option value="cancelled" className="text-slate-900">Cancelled</option>
                </select>
                <input type="text" value={movOtt} onChange={(e) => setMovOtt(e.target.value)} placeholder="OTT platform (if OTT)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="text" value={movDirector} onChange={(e) => setMovDirector(e.target.value)} placeholder="Director" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="text" value={movCast} onChange={(e) => setMovCast(e.target.value)} placeholder="Cast (comma separated)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="text" value={movPoster} onChange={(e) => setMovPoster(e.target.value)} placeholder="Poster URL" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="text" value={movTrailer} onChange={(e) => setMovTrailer(e.target.value)} placeholder="Trailer URL (YouTube)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <button type="submit" className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer">
                  Save Movie
                </button>
              </form>
            </AdminCard>
          )}

          <div className="flex flex-wrap gap-2">
            <input type="text" value={movieSearch} onChange={(e) => setMovieSearch(e.target.value)} placeholder="Search movies..." className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
            <select value={movieLang} onChange={(e) => setMovieLang(e.target.value)} className="px-2.5 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent">
              <option value="All" className="text-slate-900">All Languages</option>
              {LANGUAGES.map((l) => <option key={l} value={l} className="text-slate-900">{l}</option>)}
            </select>
          </div>

          {canWrite && selectedIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl px-3.5 py-2 bg-rose-500/10 border border-rose-500/25">
              <span className="text-xs font-semibold text-rose-500">
                {selectedIds.length} movie(s) selected
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  void requestDelete('movie', selectedIds, `${selectedIds.length} selected movies`, 'Upcoming / Cinema Movie')
                }
                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer hover:bg-rose-500 disabled:opacity-50"
              >
                Delete Selected ({selectedIds.length})
              </button>
            </div>
          )}

          <AdminCard>
            {movies.length === 0 ? (
              <EmptyState message="No movies found." />
            ) : (
              <div className="space-y-2">
                {movies.map((m) => (
                  <div key={m._id} className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      {canWrite && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(m._id)}
                          onChange={() => toggleSelectId(m._id)}
                          className="mt-1 cursor-pointer"
                          aria-label={`Select movie ${m.title}`}
                        />
                      )}
                      <div>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                          {m.title} ({m.language}{m.industry ? ` · ${m.industry}` : ''})
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          Release: {m.releaseDate || 'TBA'} · Status: <strong>{m.releaseStatus}</strong> · Interested: <strong>{m.interestedCount}</strong> · Watchlist: <strong>{m.watchlistCount}</strong> · Not Interested: {m.notInterestedCount}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/admin/cinema/movies?movieId=${m._id}`)
                          if (res.ok) {
                            const j = await res.json()
                            setSelectedMovieAnalytics({ movie: j.movie, interestGrowth: j.interestGrowth ?? [] })
                          }
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-indigo-500/15 text-indigo-400 cursor-pointer"
                      >
                        Engagement
                      </button>
                      {canWrite && (
                        <>
                          <select
                            value={m.releaseStatus}
                            onChange={async (e) => {
                              await fetch('/api/admin/cinema/movies', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: m._id, releaseStatus: e.target.value }),
                              })
                              await loadSection()
                            }}
                            className="px-2 py-1 rounded-lg text-[11px] border border-black/10 dark:border-white/15 bg-transparent"
                          >
                            <option value="upcoming" className="text-slate-900">Upcoming</option>
                            <option value="in_theaters" className="text-slate-900">In Theatres</option>
                            <option value="ott" className="text-slate-900">OTT</option>
                            <option value="released" className="text-slate-900">Released</option>
                            <option value="delayed" className="text-slate-900">Delayed</option>
                            <option value="cancelled" className="text-slate-900">Cancelled</option>
                          </select>
                          <button
                            type="button"
                            onClick={async () => {
                              await fetch('/api/admin/cinema/movies', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: m._id, featured: !m.featured }),
                              })
                              await loadSection()
                            }}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${m.featured ? 'bg-amber-500/20 text-amber-500' : 'bg-slate-500/15'}`}
                          >
                            {m.featured ? 'Featured' : 'Feature'}
                          </button>
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() =>
                              void requestDelete('movie', [m._id], m.title, 'Upcoming / Cinema Movie')
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Pagination
              page={moviesPage}
              hasMore={moviesPage < moviesPages}
              onPrev={() => setMoviesPage((p) => Math.max(1, p - 1))}
              onNext={() => setMoviesPage((p) => Math.min(moviesPages, p + 1))}
              total={moviesPages * 20}
              limit={20}
            />
          </AdminCard>

          {selectedMovieAnalytics && (
            <AdminCard>
              <SectionHeader
                title={`Engagement Breakdown: ${selectedMovieAnalytics.movie.title}`}
                action={
                  <button type="button" onClick={() => setSelectedMovieAnalytics(null)} className="text-xs text-blue-500 cursor-pointer">
                    Close
                  </button>
                }
              />
              <div className="grid grid-cols-3 gap-3 text-xs mb-3">
                <div>Interested: <strong>{selectedMovieAnalytics.movie.interestedCount}</strong></div>
                <div>Watchlist: <strong>{selectedMovieAnalytics.movie.watchlistCount}</strong></div>
                <div>Not Interested: <strong>{selectedMovieAnalytics.movie.notInterestedCount}</strong></div>
              </div>
              {selectedMovieAnalytics.interestGrowth.length > 0 && (
                <div className="space-y-1 text-xs">
                  {selectedMovieAnalytics.interestGrowth.map((g, i) => (
                    <div key={i}>{g.date}: {g.type} ({g.count})</div>
                  ))}
                </div>
              )}
            </AdminCard>
          )}
        </div>
      ) : section === 'news' ? (
        <div className="space-y-4">
          {canWrite && (
            <AdminCard>
              <SectionHeader title="Publish Industry Update" />
              <form onSubmit={(e) => void handleCreateArticle(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input type="text" required value={artTitle} onChange={(e) => setArtTitle(e.target.value)} placeholder="Article headline" className="sm:col-span-2 px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <select value={artCategory} onChange={(e) => setArtCategory(e.target.value)} className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent">
                  {NEWS_CATEGORY_OPTIONS.map((c) => <option key={c.value} value={c.value} className="text-slate-900">{c.label}</option>)}
                </select>
                <input type="text" required value={artSource} onChange={(e) => setArtSource(e.target.value)} placeholder="Original publisher (e.g. Variety)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="url" required value={artUrl} onChange={(e) => setArtUrl(e.target.value)} placeholder="Source URL (https://...)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <input type="text" value={artImage} onChange={(e) => setArtImage(e.target.value)} placeholder="Image URL (optional)" className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <textarea value={artSummary} onChange={(e) => setArtSummary(e.target.value)} placeholder="Summary" rows={2} className="sm:col-span-2 px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                <div className="flex flex-col gap-1.5">
                  <select value={artStatus} onChange={(e) => setArtStatus(e.target.value as 'published' | 'draft' | 'scheduled')} className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent">
                    <option value="published" className="text-slate-900">Publish Now</option>
                    <option value="draft" className="text-slate-900">Save Draft</option>
                    <option value="scheduled" className="text-slate-900">Schedule</option>
                  </select>
                  {artStatus === 'scheduled' && (
                    <input type="datetime-local" required value={artScheduled} onChange={(e) => setArtScheduled(e.target.value)} className="px-2 py-1 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent" />
                  )}
                  <button type="submit" className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer">
                    Save Article
                  </button>
                </div>
              </form>
            </AdminCard>
          )}
          {canWrite && selectedIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl px-3.5 py-2 bg-rose-500/10 border border-rose-500/25">
              <span className="text-xs font-semibold text-rose-500">
                {selectedIds.length} article(s) selected
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  void requestDelete(
                    'industry_article',
                    selectedIds,
                    `${selectedIds.length} selected articles`,
                    'Industry Update',
                  )
                }
                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer hover:bg-rose-500 disabled:opacity-50"
              >
                Delete Selected ({selectedIds.length})
              </button>
            </div>
          )}

          <AdminCard>
            {articles.length === 0 ? (
              <EmptyState message="No industry articles found." />
            ) : (
              <div className="space-y-2">
                {articles.map((a) => (
                  <div key={a._id} className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5 max-w-2xl">
                      {canWrite && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(a._id)}
                          onChange={() => toggleSelectId(a._id)}
                          className="mt-1 cursor-pointer"
                          aria-label={`Select article ${a.title}`}
                        />
                      )}
                      <div>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>{a.title}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {a.sourceName} · {a.category} · {a.status} · Views: {a.viewCount} · Likes: {a.likeCount} · Comments: {a.commentCount} · Shares: {a.shareCount}
                        </p>
                      </div>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/news', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ id: a._id, featured: !a.featured }),
                            })
                            await loadSection()
                          }}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${a.featured ? 'bg-amber-500/20 text-amber-500' : 'bg-slate-500/15'}`}
                        >
                          {a.featured ? 'Featured' : 'Feature'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/news', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ id: a._id, status: a.status === 'archived' ? 'published' : 'archived' }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-500/15 cursor-pointer"
                        >
                          {a.status === 'archived' ? 'Restore' : 'Archive'}
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() =>
                            void requestDelete('industry_article', [a._id], a.title, 'Industry Update')
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <Pagination
              page={articlesPage}
              hasMore={articlesPage < articlesPages}
              onPrev={() => setArticlesPage((p) => Math.max(1, p - 1))}
              onNext={() => setArticlesPage((p) => Math.min(articlesPages, p + 1))}
              total={articlesPages * 20}
              limit={20}
            />
          </AdminCard>
        </div>
      ) : section === 'box_office' ? (
        <div className="space-y-4">
          {canWrite && (
            <AdminCard>
              <SectionHeader
                title="Add Box Office Collection Record"
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIds([])
                        setSection('upcoming')
                      }}
                      className="text-xs font-semibold text-blue-500 hover:underline cursor-pointer"
                    >
                      Go to Upcoming Movies
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowQuickAddMovie((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Plus size={12} /> {showQuickAddMovie ? 'Close Movie Form' : 'Add New Movie'}
                    </button>
                  </div>
                }
              />

              {showQuickAddMovie && (
                <form
                  onSubmit={(e) => void handleQuickAddMovie(e)}
                  className="mb-4 p-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 grid grid-cols-1 sm:grid-cols-5 gap-2.5"
                >
                  <input
                    type="text"
                    required
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    placeholder="Movie title *"
                    className="sm:col-span-2 px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <select
                    value={quickLang}
                    onChange={(e) => setQuickLang(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l} className="text-slate-900">
                        {l}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={quickIndustry}
                    onChange={(e) => setQuickIndustry(e.target.value)}
                    placeholder="Industry (e.g. Tollywood)"
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="date"
                    value={quickDate}
                    onChange={(e) => setQuickDate(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <input
                    type="text"
                    value={quickPoster}
                    onChange={(e) => setQuickPoster(e.target.value)}
                    placeholder="Poster URL (optional)"
                    className="sm:col-span-3 px-3 py-1.5 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                  />
                  <button
                    type="submit"
                    disabled={quickSaving}
                    className="sm:col-span-2 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {quickSaving ? 'Saving Movie...' : 'Save & Select Movie'}
                  </button>
                </form>
              )}

              {movies.length === 0 ? (
                <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-amber-500">No movies found in the Cinema database.</p>
                    <p style={{ color: 'var(--text-secondary)' }}>
                      Add a movie using &ldquo;Add New Movie&rdquo; above or create one in Upcoming Movies first.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds([])
                      setSection('upcoming')
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                  >
                    Add in Upcoming Movies
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleCreateBoxOffice(e)} className="space-y-4">
                  {/* Row 1: Movie Details */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Movie Details
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Search Movie
                        </label>
                        <input
                          type="text"
                          value={boMovieSearch}
                          onChange={(e) => setBoMovieSearch(e.target.value)}
                          placeholder="Filter by title or language..."
                          aria-label="Search movie by title"
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Select Movie *
                        </label>
                        <select
                          required
                          disabled={Boolean(editingBoxOfficeId)}
                          value={boMovieId}
                          onChange={(e) => setBoMovieId(e.target.value)}
                          aria-label="Select Movie"
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent disabled:opacity-60"
                        >
                          <option value="" className="text-slate-900">
                            Select Movie ({movies.filter((m) => !boMovieSearch.trim() || m.title.toLowerCase().includes(boMovieSearch.trim().toLowerCase()) || m.language.toLowerCase().includes(boMovieSearch.trim().toLowerCase())).length} available)...
                          </option>
                          {movies
                            .filter(
                              (m) =>
                                !boMovieSearch.trim() ||
                                m.title.toLowerCase().includes(boMovieSearch.trim().toLowerCase()) ||
                                m.language.toLowerCase().includes(boMovieSearch.trim().toLowerCase()),
                            )
                            .map((m) => {
                              const yr = m.releaseDate?.slice(0, 4) || m.releaseYear || 'TBA'
                              const langIndustry = m.industry ? `${m.language} / ${m.industry}` : m.language
                              return (
                                <option key={m._id} value={m._id} className="text-slate-900">
                                  {m.title} — {langIndustry} · {yr} · {m.releaseStatus.replace(/_/g, ' ')}
                                </option>
                              )
                            })}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Industry / Language
                        </label>
                        <div className="px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 opacity-80 truncate">
                          {(() => {
                            const sel = movies.find((m) => m._id === boMovieId)
                            if (!sel) return 'Auto-filled on selection'
                            return sel.industry ? `${sel.industry} · ${sel.language}` : sel.language
                          })()}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Collection Details */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Collection Details
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Territory *
                        </label>
                        <select
                          value={boTerritory}
                          onChange={(e) => setBoTerritory(e.target.value as AdminBoxOfficeItem['territory'])}
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        >
                          <option value="domestic" className="text-slate-900">Domestic</option>
                          <option value="overseas" className="text-slate-900">Overseas</option>
                          <option value="worldwide" className="text-slate-900">Worldwide</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Collection Period *
                        </label>
                        <select
                          value={boPeriod}
                          onChange={(e) => setBoPeriod(e.target.value as AdminBoxOfficeItem['period'])}
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        >
                          <option value="opening_day" className="text-slate-900">Opening Day</option>
                          <option value="today" className="text-slate-900">Today</option>
                          <option value="weekend" className="text-slate-900">Weekend</option>
                          <option value="first_week" className="text-slate-900">First Week</option>
                          <option value="total" className="text-slate-900">Total</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Currency &amp; Unit
                        </label>
                        <div className="flex gap-2">
                          <select
                            value={boCurrency}
                            onChange={(e) => {
                              const next = e.target.value
                              setBoCurrency(next)
                              if (next !== 'INR') setBoUnit('raw')
                              else setBoUnit('cr')
                            }}
                            className="flex-1 px-2.5 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                          >
                            <option value="INR" className="text-slate-900">INR (₹)</option>
                            <option value="USD" className="text-slate-900">USD ($)</option>
                            <option value="EUR" className="text-slate-900">EUR (€)</option>
                          </select>
                          {boCurrency === 'INR' && (
                            <select
                              value={boUnit}
                              onChange={(e) => setBoUnit(e.target.value as 'cr' | 'lakh' | 'raw')}
                              aria-label="INR Unit"
                              className="px-2.5 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                            >
                              <option value="cr" className="text-slate-900">Crores (Cr)</option>
                              <option value="lakh" className="text-slate-900">Lakhs (L)</option>
                              <option value="raw" className="text-slate-900">Exact (₹)</option>
                            </select>
                          )}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          {boCurrency === 'INR'
                            ? `Collection Amount (₹ ${boUnit === 'cr' ? 'Cr' : boUnit === 'lakh' ? 'Lakhs' : 'Rupees'}) *`
                            : `Collection Amount (${boCurrency}) *`}
                        </label>
                        <input
                          type="number"
                          required
                          min={0}
                          step="any"
                          value={boAmount}
                          onChange={(e) => setBoAmount(e.target.value)}
                          placeholder={boCurrency === 'INR' && boUnit === 'cr' ? 'e.g. 5.10' : 'e.g. 1250000'}
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Row 3: Reporting Details */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Reporting Details
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Report Date *
                        </label>
                        <input
                          type="date"
                          required
                          value={boDate}
                          onChange={(e) => setBoDate(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Data Source *
                        </label>
                        <input
                          type="text"
                          required
                          value={boSource}
                          onChange={(e) => setBoSource(e.target.value)}
                          placeholder="e.g. Sacnilk, Box Office Mojo"
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          Verification Status
                        </label>
                        <select
                          value={boVerify}
                          onChange={(e) => setBoVerify(e.target.value as 'verified' | 'estimate')}
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        >
                          <option value="estimate" className="text-slate-900">Estimate</option>
                          <option value="verified" className="text-slate-900">Verified Report</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
                          {boCurrency === 'INR'
                            ? `Budget (₹ ${boUnit === 'cr' ? 'Cr' : boUnit === 'lakh' ? 'Lakhs' : 'Rupees'}) (optional)`
                            : `Budget (${boCurrency}) (optional)`}
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={boBudget}
                          onChange={(e) => setBoBudget(e.target.value)}
                          placeholder="Optional"
                          className="w-full px-3 py-2 rounded-xl text-xs border border-black/10 dark:border-white/15 bg-transparent"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {editingBoxOfficeId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBoxOfficeId(null)
                          setBoAmount('')
                          setBoBudget('')
                        }}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-black/10 dark:border-white/15 cursor-pointer"
                      >
                        Cancel Edit
                      </button>
                    )}
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold cursor-pointer hover:bg-blue-500"
                    >
                      {editingBoxOfficeId ? 'Update Box Office Record' : 'Save Box Office Record'}
                    </button>
                  </div>
                </form>
              )}
            </AdminCard>
          )}
          {canWrite && selectedIds.length > 0 && (
            <div className="flex items-center justify-between rounded-xl px-3.5 py-2 bg-rose-500/10 border border-rose-500/25">
              <span className="text-xs font-semibold text-rose-500">
                {selectedIds.length} box office record(s) selected
              </span>
              <button
                type="button"
                disabled={deleting}
                onClick={() =>
                  void requestDelete(
                    'box_office',
                    selectedIds,
                    `${selectedIds.length} selected box office records`,
                    'Box Office Record',
                  )
                }
                className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer hover:bg-rose-500 disabled:opacity-50"
              >
                Delete Selected ({selectedIds.length})
              </button>
            </div>
          )}

          <AdminCard>
            {boxOffice.length === 0 ? (
              <EmptyState message="No box office records added yet." />
            ) : (
              <div className="space-y-2">
                {boxOffice.map((b) => (
                  <div key={b._id} className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      {canWrite && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(b._id)}
                          onChange={() => toggleSelectId(b._id)}
                          className="mt-1 cursor-pointer"
                          aria-label={`Select box office record for ${b.movieTitle}`}
                        />
                      )}
                      <div>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                          {b.movieTitle} ({b.language}) — {b.territory} · {b.period.replace(/_/g, ' ')}:{' '}
                          <span className="text-emerald-500">{formatBoxOfficeAmount(b.amount, b.currency)}</span>
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          Source: {b.sourceName} · Report Date: {b.reportingDate} · {b.verificationStatus}
                          {b.budget ? ` · Budget: ${formatBoxOfficeAmount(b.budget, b.currency)}` : ''}
                          {b.updatedAt ? ` · Updated ${new Date(b.updatedAt).toLocaleDateString()}` : ''}
                          {b.archived ? ' · ARCHIVED' : ''}
                        </p>
                      </div>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBoxOfficeId(b._id)
                            setBoMovieId(b.movieId)
                            setBoTerritory(b.territory)
                            setBoPeriod(b.period)
                            setBoCurrency(b.currency)
                            if (b.currency === 'INR') {
                              setBoUnit('cr')
                              setBoAmount((b.amount / 10_000_000).toFixed(2))
                              setBoBudget(b.budget ? (b.budget / 10_000_000).toFixed(2) : '')
                            } else {
                              setBoUnit('raw')
                              setBoAmount(String(b.amount))
                              setBoBudget(b.budget ? String(b.budget) : '')
                            }
                            setBoDate(b.reportingDate)
                            setBoSource(b.sourceName)
                            setBoVerify(b.verificationStatus)
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-blue-500/15 text-blue-500 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/box-office', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                id: b._id,
                                verificationStatus: b.verificationStatus === 'verified' ? 'estimate' : 'verified',
                              }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 cursor-pointer"
                        >
                          {b.verificationStatus === 'verified' ? 'Mark Estimate' : 'Verify'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/box-office', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ id: b._id, archived: !b.archived }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-500/15 cursor-pointer"
                        >
                          {b.archived ? 'Restore' : 'Archive'}
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() =>
                            void requestDelete(
                              'box_office',
                              [b._id],
                              `${b.movieTitle} (${b.territory} / ${b.period})`,
                              'Box Office Record',
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>
      ) : section === 'moderation' && moderation ? (
        <div className="space-y-4">
          <AdminCard>
            <SectionHeader title={`Reported Content (${moderation.reports.length})`} />
            {moderation.reports.length === 0 ? (
              <EmptyState message="No content reports." />
            ) : (
              <div className="space-y-2">
                {moderation.reports.map((rep) => (
                  <div key={rep._id} className="p-2.5 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold">{rep.targetTitle} ({rep.targetType})</p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Reported by {rep.reporterName}: {rep.reason} · Status: <strong>{rep.status}</strong>
                      </p>
                    </div>
                    {canWrite && rep.status === 'open' && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/moderation', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'resolve_report', id: rep._id, status: 'resolved' }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/15 text-emerald-500 cursor-pointer"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/moderation', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'resolve_report', id: rep._id, status: 'dismissed' }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-500/15 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    {canWrite && (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() =>
                          void requestDelete('content_report', [rep._id], rep.targetTitle || 'Content Report', 'Content Report')
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={11} /> Delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          <AdminCard>
            <SectionHeader title={`Comments (${moderation.movieComments.length + moderation.articleComments.length})`} />
            {moderation.movieComments.length === 0 && moderation.articleComments.length === 0 ? (
              <EmptyState message="No comments yet." />
            ) : (
              <div className="space-y-2">
                {moderation.movieComments.map((c) => (
                  <div key={c._id} className="p-2.5 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="max-w-xl">
                      <p className="text-xs font-bold">{c.userName} on {c.movieTitle}</p>
                      <p className="text-xs">{c.body}</p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Status: {c.moderationStatus} · Reports: {c.reportCount}
                      </p>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/moderation', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'moderate_comment',
                                commentType: 'movie_comment',
                                id: c._id,
                                moderationStatus: c.moderationStatus === 'hidden' ? 'visible' : 'hidden',
                              }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-500 cursor-pointer"
                        >
                          {c.moderationStatus === 'hidden' ? 'Approve' : 'Hide'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/cinema/moderation', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'suspend_user_comments',
                                userId: c.userId,
                                userName: c.userName,
                                reason: 'Abusive or spam commenting',
                                durationHours: 72,
                              }),
                            })
                            await loadSection()
                          }}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 cursor-pointer"
                        >
                          Suspend User 72h
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() =>
                            void requestDelete(
                              'movie_comment',
                              [c._id],
                              `Comment by ${c.userName} on ${c.movieTitle}`,
                              'Movie Comment',
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          <AdminCard>
            <SectionHeader title="Moderation & Publication History" />
            {moderation.auditLogs.length === 0 ? (
              <EmptyState message="No audit entries yet." />
            ) : (
              <div className="space-y-1 text-xs max-h-56 overflow-y-auto">
                {moderation.auditLogs.map((l) => (
                  <div key={l._id} className="flex items-center justify-between gap-2 py-1 border-b border-black/5 dark:border-white/5">
                    <span><strong>{l.action}</strong> — {l.entityLabel || l.entityType} by {l.actorName}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{new Date(l.createdAt).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>
      ) : section === 'analytics' && overview ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AdminCard>
            <SectionHeader title="Interest by Language" />
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.charts.interestByLanguage}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="language" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="interested" fill="#2563eb" name="Interested" />
                  <Bar dataKey="watchlist" fill="#10b981" name="Watchlist" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </AdminCard>
          <AdminCard>
            <SectionHeader title="Most Anticipated Upcoming Movies" />
            <div className="space-y-2">
              {overview.charts.mostAnticipatedUpcoming.map((m) => (
                <div key={m._id} className="p-2.5 rounded-xl border border-black/5 dark:border-white/10 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold">{m.title} ({m.language})</p>
                    <p style={{ color: 'var(--text-muted)' }}>{m.releaseDate || 'TBA'}</p>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-blue-500">{m.interestedCount} interested</span>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{m.watchlistCount} watchlist</p>
                  </div>
                </div>
              ))}
            </div>
          </AdminCard>
        </div>
      ) : (
        <AdminCard>
          <SectionHeader
            title="Content Sources & Settings"
            action={
              canWrite && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={async () => {
                    setSyncing(true)
                    try {
                      const res = await fetch('/api/admin/entertainment/cinema/sources', { method: 'POST' })
                      if (res.ok) {
                        const j = await res.json()
                        setSources(j.sources ?? [])
                        setFeedback('TMDB & Industry News feeds synced.')
                      }
                    } finally {
                      setSyncing(false)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> Sync Now
                </button>
              )
            }
          />
          {sources.length === 0 ? (
            <EmptyState message="No sync runs recorded yet." />
          ) : (
            <div className="space-y-2.5">
              {sources.map((s) => (
                <div key={s._id} className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold">{s.name}</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Records: {s.totalRecords} (last synced {s.recordsSynced}) · Last run: {s.lastRunAt ? new Date(s.lastRunAt).toLocaleString() : 'Never'}
                    </p>
                    {s.lastError && <p className="text-[11px] text-rose-500">{s.lastError}</p>}
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-400">
                    <CheckCircle2 size={11} /> {s.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      )}
      {/* Delete Confirmation Modal */}
      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4"
            style={{
              background: 'var(--glass-panel-bg, #0f172a)',
              borderColor: 'var(--glass-panel-border, rgba(255,255,255,0.12))',
            }}
          >
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-500">
                Confirm Deletion — {deleteModal.typeLabel}
              </p>
              <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {deleteModal.label}
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                This action permanently removes the selected {deleteModal.typeLabel.toLowerCase()} record(s) and cannot be undone.
              </p>
            </div>

            {deleteModal.impact && Object.values(deleteModal.impact).some((v) => v > 0) && (
              <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/25 space-y-1 text-xs">
                <p className="font-bold text-amber-500">Related records that will be affected:</p>
                {Object.entries(deleteModal.impact)
                  .filter(([, count]) => count > 0)
                  .map(([key, count]) => (
                    <p key={key} style={{ color: 'var(--text-secondary)' }}>
                      • {count} {key.replace(/([A-Z])/g, ' $1').toLowerCase()}
                    </p>
                  ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteModal(null)}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-black/10 dark:border-white/15 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                Cancel
              </button>
              {deleteModal.entityType === 'movie' && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void executeDelete('archive')}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-600 text-white hover:bg-amber-500 cursor-pointer disabled:opacity-50"
                >
                  Archive Instead
                </button>
              )}
              <button
                type="button"
                disabled={deleting}
                onClick={() => void executeDelete('delete')}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500 cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
