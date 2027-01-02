import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import CinemaMovie, {
  type CinemaLanguage,
  type CinemaReleaseStatus,
  type ICinemaCastMember,
} from '@/models/entertainment/CinemaMovie'
import CinemaNewsArticle, {
  type CinemaNewsCategory,
} from '@/models/entertainment/CinemaNewsArticle'
import CinemaDataSourceStatus from '@/models/entertainment/CinemaDataSourceStatus'
import MovieReview from '@/models/entertainment/MovieReview'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import User from '@/models/User'
import { getNotificationService } from '@/lib/notifications'

const TMDB_BASE = 'https://api.themoviedb.org/3'
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p'
const SYNC_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours cache window

let lastAutoSyncAttemptAt = 0
let activeSyncPromise: Promise<CinemaSyncSummary> | null = null

const TMDB_GENRE_MAP: Record<number, string> = {
  28: 'Action',
  12: 'Adventure',
  16: 'Animation',
  35: 'Comedy',
  80: 'Crime',
  99: 'Documentary',
  18: 'Drama',
  10751: 'Family',
  14: 'Fantasy',
  36: 'History',
  27: 'Horror',
  10402: 'Music',
  9648: 'Mystery',
  10749: 'Romance',
  878: 'Sci-Fi',
  10770: 'TV Movie',
  53: 'Thriller',
  10752: 'War',
  37: 'Western',
}

const POSTER_GRADIENTS = [
  'linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)',
  'linear-gradient(135deg, #1e1b4b 0%, #581c87 50%, #831843 100%)',
  'linear-gradient(135deg, #0f172a 0%, #164e63 50%, #1e3a8a 100%)',
  'linear-gradient(135deg, #1c1917 0%, #7c2d12 50%, #991b1b 100%)',
  'linear-gradient(135deg, #064e3b 0%, #0f766e 50%, #1e3a8a 100%)',
]

export function mapTmdbLanguage(langCode: string): {
  language: CinemaLanguage
  region: 'Indian' | 'International'
} {
  const code = (langCode || 'en').toLowerCase()
  switch (code) {
    case 'te':
      return { language: 'Telugu', region: 'Indian' }
    case 'ta':
      return { language: 'Tamil', region: 'Indian' }
    case 'hi':
      return { language: 'Hindi', region: 'Indian' }
    case 'ml':
      return { language: 'Malayalam', region: 'Indian' }
    case 'kn':
      return { language: 'Kannada', region: 'Indian' }
    case 'en':
      return { language: 'Hollywood', region: 'International' }
    default:
      return { language: 'International', region: 'International' }
  }
}

export function slugifyMovie(title: string, tmdbId?: number | null): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
  if (tmdbId) return `${base || 'movie'}-tmdb-${tmdbId}`
  return `${base || 'movie'}-${crypto.randomBytes(3).toString('hex')}`
}

function getTmdbCredentials(): { apiKey?: string; readToken?: string } {
  const readToken = process.env.TMDB_READ_TOKEN?.trim()
  const apiKey = process.env.TMDB_API_KEY?.trim()
  return { apiKey: apiKey || undefined, readToken: readToken || undefined }
}

async function fetchTmdbJson<T>(path: string): Promise<T> {
  const { apiKey, readToken } = getTmdbCredentials()
  const sep = path.includes('?') ? '&' : '?'
  const url =
    readToken
      ? `${TMDB_BASE}${path}`
      : `${TMDB_BASE}${path}${sep}api_key=${encodeURIComponent(apiKey || '')}`

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (readToken) headers.Authorization = `Bearer ${readToken}`

  const res = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(12_000),
    cache: 'no-store',
  })
  if (!res.ok) {
    throw new Error(`TMDB HTTP ${res.status} on ${path}`)
  }
  return (await res.json()) as T
}

interface TmdbMovieListItem {
  id: number
  title?: string
  original_title?: string
  overview?: string
  poster_path?: string | null
  backdrop_path?: string | null
  release_date?: string
  original_language?: string
  genre_ids?: number[]
  popularity?: number
  vote_average?: number
  vote_count?: number
}

interface TmdbMovieDetail extends TmdbMovieListItem {
  tagline?: string
  runtime?: number | null
  budget?: number | null
  revenue?: number | null
  genres?: Array<{ id: number; name: string }>
  credits?: {
    cast?: Array<{ name?: string; character?: string; profile_path?: string | null }>
    crew?: Array<{ name?: string; job?: string }>
  }
  videos?: {
    results?: Array<{ key?: string; site?: string; type?: string; official?: boolean }>
  }
}

function inferReleaseStatus(releaseDate: string, isNowPlaying: boolean): CinemaReleaseStatus {
  const today = new Date().toISOString().slice(0, 10)
  if (!releaseDate || releaseDate > today) return 'upcoming'
  if (isNowPlaying) return 'in_theaters'
  return 'released'
}

export async function syncTmdbCatalog(): Promise<{
  status: 'healthy' | 'unconfigured' | 'error'
  synced: number
  error?: string
}> {
  await connectDB()
  const { apiKey, readToken } = getTmdbCredentials()
  const now = new Date()

  if (!apiKey && !readToken) {
    const totalRecords = await CinemaMovie.countDocuments({})
    await CinemaDataSourceStatus.findOneAndUpdate(
      { providerKey: 'tmdb' },
      {
        $set: {
          name: 'TMDB (The Movie Database)',
          status: 'unconfigured',
          lastRunAt: now,
          lastError: 'TMDB_API_KEY or TMDB_READ_TOKEN environment variable is not configured.',
          recordsSynced: 0,
          totalRecords,
        },
      },
      { upsert: true },
    )
    return { status: 'unconfigured', synced: 0, error: 'TMDB credentials not configured' }
  }

  try {
    const today = now.toISOString().slice(0, 10)
    const endpoints: Array<{ path: string; trendingBoost?: boolean; nowPlaying?: boolean }> = [
      { path: '/trending/movie/week?page=1', trendingBoost: true },
      { path: '/movie/now_playing?page=1', nowPlaying: true },
      { path: '/movie/upcoming?page=1' },
      { path: `/discover/movie?with_original_language=te&primary_release_date.gte=${today}&sort_by=popularity.desc&page=1` },
      { path: `/discover/movie?with_original_language=ta&primary_release_date.gte=${today}&sort_by=popularity.desc&page=1` },
      { path: `/discover/movie?with_original_language=hi&primary_release_date.gte=${today}&sort_by=popularity.desc&page=1` },
      { path: `/discover/movie?with_original_language=ml&primary_release_date.gte=${today}&sort_by=popularity.desc&page=1` },
      { path: `/discover/movie?with_original_language=kn&primary_release_date.gte=${today}&sort_by=popularity.desc&page=1` },
    ]

    const listResults = await Promise.allSettled(
      endpoints.map((ep) => fetchTmdbJson<{ results?: TmdbMovieListItem[] }>(ep.path)),
    )

    const movieMap = new Map<
      number,
      { item: TmdbMovieListItem; trendingBoost: boolean; nowPlaying: boolean }
    >()

    listResults.forEach((res, idx) => {
      if (res.status !== 'fulfilled' || !Array.isArray(res.value.results)) return
      const ep = endpoints[idx]
      for (const item of res.value.results.slice(0, 15)) {
        if (!item.id || !item.title) continue
        const existing = movieMap.get(item.id)
        movieMap.set(item.id, {
          item,
          trendingBoost: Boolean(existing?.trendingBoost || ep.trendingBoost),
          nowPlaying: Boolean(existing?.nowPlaying || ep.nowPlaying),
        })
      }
    })

    const entries = Array.from(movieMap.values()).slice(0, 60)
    let synced = 0

    for (let i = 0; i < entries.length; i++) {
      const { item, trendingBoost, nowPlaying } = entries[i]
      let detail: TmdbMovieDetail | null = null
      if (i < 24) {
        try {
          detail = await fetchTmdbJson<TmdbMovieDetail>(
            `/movie/${item.id}?append_to_response=credits,videos`,
          )
        } catch {
          detail = null
        }
      }

      const title = (detail?.title || item.title || '').trim()
      if (!title) continue

      const releaseDate = (detail?.release_date || item.release_date || '').slice(0, 10)
      const releaseYear = Number(releaseDate.slice(0, 4)) || now.getFullYear()
      const langCode = detail?.original_language || item.original_language || 'en'
      const { language, region } = mapTmdbLanguage(langCode)
      const genres =
        detail?.genres?.map((g) => g.name).filter(Boolean) ??
        (item.genre_ids ?? []).map((id) => TMDB_GENRE_MAP[id]).filter(Boolean)

      const director =
        detail?.credits?.crew?.find((c) => c.job === 'Director')?.name?.trim() || 'TBA'
      const cast: ICinemaCastMember[] = (detail?.credits?.cast ?? [])
        .slice(0, 8)
        .filter((c) => c.name)
        .map((c) => ({
          name: c.name!.trim(),
          character: c.character?.trim() || '',
          profileUrl: c.profile_path ? `${TMDB_IMAGE_BASE}/w185${c.profile_path}` : '',
        }))

      const trailer = (detail?.videos?.results ?? []).find(
        (v) => v.site === 'YouTube' && v.key && (v.type === 'Trailer' || v.type === 'Teaser'),
      )
      const trailerUrl = trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : ''

      const posterUrl = item.poster_path ? `${TMDB_IMAGE_BASE}/w500${item.poster_path}` : ''
      const backdropUrl = item.backdrop_path
        ? `${TMDB_IMAGE_BASE}/w1280${item.backdrop_path}`
        : ''
      const popularity = Number(item.popularity ?? 0)
      const trendingScore = popularity + (trendingBoost ? 250 : 0)

      const existingDoc = await CinemaMovie.findOne({ tmdbId: item.id })
        .select('adminEditedReleaseDate boxOfficeOverride releaseStatus releaseDate boxOffice')
        .lean()

      const budget = typeof detail?.budget === 'number' && detail.budget > 0 ? detail.budget : null
      const revenue = typeof detail?.revenue === 'number' && detail.revenue > 0 ? detail.revenue : null

      const updateSet: Record<string, unknown> = {
        slug: slugifyMovie(title, item.id),
        tmdbId: item.id,
        title,
        originalTitle: detail?.original_title || item.original_title || title,
        tagline: detail?.tagline || '',
        overview: detail?.overview || item.overview || '',
        posterUrl,
        backdropUrl,
        posterGradient: POSTER_GRADIENTS[item.id % POSTER_GRADIENTS.length],
        releaseYear,
        languageCode: langCode,
        language,
        region,
        genres,
        runtimeMinutes: detail?.runtime ?? 0,
        popularity,
        trendingScore,
        tmdbRating: Number((detail?.vote_average ?? item.vote_average ?? 0).toFixed(1)),
        tmdbVoteCount: detail?.vote_count ?? item.vote_count ?? 0,
        sourceAttribution: 'TMDB',
        lastSyncedAt: now,
      }

      if (cast.length > 0) updateSet.cast = cast
      if (director !== 'TBA') updateSet.director = director
      if (trailerUrl) updateSet.trailerUrl = trailerUrl

      if (!existingDoc?.adminEditedReleaseDate) {
        updateSet.releaseDate = releaseDate
        updateSet.releaseStatus = inferReleaseStatus(releaseDate, nowPlaying)
      }

      if (!existingDoc?.boxOfficeOverride && (budget !== null || revenue !== null)) {
        updateSet.boxOffice = {
          domesticCollection: null,
          worldwideCollection: revenue,
          openingDayCollection: null,
          budget,
          currency: 'USD',
          isEstimate: false,
          sourceName: 'TMDB',
          reportedAt: now,
        }
      }

      await CinemaMovie.findOneAndUpdate(
        { tmdbId: item.id },
        {
          $set: updateSet,
          $setOnInsert: { enabled: true, featured: false },
        },
        { upsert: true },
      )
      synced += 1
    }

    const totalRecords = await CinemaMovie.countDocuments({})
    await CinemaDataSourceStatus.findOneAndUpdate(
      { providerKey: 'tmdb' },
      {
        $set: {
          name: 'TMDB (The Movie Database)',
          status: 'healthy',
          lastRunAt: now,
          lastSuccessAt: now,
          lastError: null,
          recordsSynced: synced,
          totalRecords,
        },
      },
      { upsert: true },
    )

    return { status: 'healthy', synced }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'TMDB sync failed'
    const totalRecords = await CinemaMovie.countDocuments({})
    await CinemaDataSourceStatus.findOneAndUpdate(
      { providerKey: 'tmdb' },
      {
        $set: {
          name: 'TMDB (The Movie Database)',
          status: 'error',
          lastRunAt: now,
          lastError: message.slice(0, 500),
          recordsSynced: 0,
          totalRecords,
        },
      },
      { upsert: true },
    )
    return { status: 'error', synced: 0, error: message }
  }
}

interface NewsFeedSource {
  name: string
  url: string
}

function getConfiguredNewsFeeds(): NewsFeedSource[] {
  const custom = process.env.CINEMA_NEWS_FEEDS?.trim()
  if (custom) {
    return custom
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((url) => {
        try {
          return { name: new URL(url).hostname.replace(/^www\./, ''), url }
        } catch {
          return null
        }
      })
      .filter((x): x is NewsFeedSource => Boolean(x))
  }
  return [
    { name: 'Variety', url: 'https://variety.com/v/film/feed/' },
    { name: 'Deadline', url: 'https://deadline.com/v/film/feed/' },
    { name: 'The Hollywood Reporter', url: 'https://www.hollywoodreporter.com/c/movies/feed/' },
    { name: 'Bollywood Hungama', url: 'https://www.bollywoodhungama.com/rss/news.xml' },
  ]
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = block.match(re)
  return match ? decodeXmlEntities(match[1]) : ''
}

function classifyNewsCategory(title: string, summary: string): CinemaNewsCategory {
  const text = `${title} ${summary}`.toLowerCase()
  if (/\b(box office|gross|collection|crore|million|opening weekend|opening day)\b/.test(text)) {
    return 'box_office'
  }
  if (/\b(netflix|prime video|hotstar|disney\+|aha|sony liv|zee5|ott|streaming)\b/.test(text)) {
    return 'ott'
  }
  if (/\b(oscar|academy award|golden globe|cannes|sundance|filmfare|national award|bafta|festival|award)\b/.test(text)) {
    return 'awards'
  }
  if (/\b(release date|postponed|delayed|preponed|theaters|theatrical release)\b/.test(text)) {
    return 'release_dates'
  }
  if (/\b(cast|joins|boards|starring|signed|roped in|production|filming)\b/.test(text)) {
    return 'casting'
  }
  if (/\b(actor|actress|director|interview|birthday|tribute)\b/.test(text)) {
    return 'celebrities'
  }
  return 'announcements'
}

export async function syncCinemaNewsFeeds(): Promise<{
  status: 'healthy' | 'degraded' | 'error'
  synced: number
  error?: string
}> {
  await connectDB()
  const now = new Date()
  const feeds = getConfiguredNewsFeeds()
  let synced = 0
  let succeededFeeds = 0
  const errors: string[] = []

  for (const feed of feeds) {
    try {
      const res = await fetch(feed.url, {
        headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(10_000),
        cache: 'no-store',
      })
      if (!res.ok) {
        errors.push(`${feed.name}: HTTP ${res.status}`)
        continue
      }
      const xml = await res.text()
      const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
      succeededFeeds += 1

      for (const block of items.slice(0, 15)) {
        const title = extractTag(block, 'title').slice(0, 400)
        const link = extractTag(block, 'link').slice(0, 1000)
        if (!title || !link || !/^https?:\/\//i.test(link)) continue

        const summary = extractTag(block, 'description').slice(0, 1500)
        const pubRaw = extractTag(block, 'pubDate') || extractTag(block, 'dc:date')
        const parsedDate = pubRaw ? new Date(pubRaw) : now
        const publishedAt = Number.isNaN(parsedDate.getTime()) ? now : parsedDate
        const mediaMatch =
          block.match(/<media:content[^>]+url=["']([^"']+)["']/i) ||
          block.match(/<enclosure[^>]+url=["']([^"']+)["']/i)
        const imageUrl = mediaMatch?.[1] && /^https?:\/\//i.test(mediaMatch[1]) ? mediaMatch[1] : ''

        const externalId = crypto.createHash('sha256').update(link).digest('hex').slice(0, 40)
        const category = classifyNewsCategory(title, summary)

        await CinemaNewsArticle.findOneAndUpdate(
          { url: link },
          {
            $set: {
              externalId,
              title,
              summary,
              sourceName: feed.name,
              category,
              imageUrl,
              publishedAt,
              syncedAt: now,
            },
            $setOnInsert: {
              moderationStatus: 'approved',
              featured: false,
            },
          },
          { upsert: true },
        )
        synced += 1
      }
    } catch (err) {
      errors.push(`${feed.name}: ${err instanceof Error ? err.message : 'fetch failed'}`)
    }
  }

  const totalRecords = await CinemaNewsArticle.countDocuments({})
  const status: 'healthy' | 'degraded' | 'error' =
    succeededFeeds === feeds.length ? 'healthy' : succeededFeeds > 0 ? 'degraded' : 'error'

  await CinemaDataSourceStatus.findOneAndUpdate(
    { providerKey: 'cinema_news_rss' },
    {
      $set: {
        name: 'Cinema Industry News Feeds (RSS)',
        status,
        lastRunAt: now,
        ...(succeededFeeds > 0 ? { lastSuccessAt: now } : {}),
        lastError: errors.length > 0 ? errors.join('; ').slice(0, 500) : null,
        recordsSynced: synced,
        totalRecords,
      },
    },
    { upsert: true },
  )

  return { status, synced, error: errors.length > 0 ? errors.join('; ') : undefined }
}

export async function dispatchCinemaReleaseReminders(): Promise<{ sent: number }> {
  await connectDB()
  const today = new Date().toISOString().slice(0, 10)
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)

  const dueItems = await WatchlistItem.find({
    reminderEnabled: true,
    reminderSentAt: null,
    releaseDate: { $gte: today, $lte: tomorrow },
  })
    .limit(50)
    .lean()

  if (dueItems.length === 0) return { sent: 0 }

  const notifier = await getNotificationService()
  let sent = 0

  for (const item of dueItems) {
    const user = await User.findById(item.userId)
      .select('email name emailNotifications accountStatus')
      .lean()
    if (!user || user.accountStatus !== 'active' || !user.email) continue

    const isToday = item.releaseDate === today
    const subject = isToday
      ? `Release Today: ${item.title} — LifeFlow Cinema Hub`
      : `Releases Tomorrow: ${item.title} — LifeFlow Cinema Hub`

    const text = [
      `Hi ${user.name || 'there'},`,
      '',
      `Reminder: "${item.title}"${item.language ? ` (${item.language})` : ''} is scheduled for release on ${item.releaseDate}.`,
      '',
      'Open LifeFlow Entertainment -> Upcoming Movies to view details or start a Watch Together room.',
    ].join('\n')

    const res = await notifier.send({
      to: user.email,
      subject,
      text,
    })

    if (res.ok) {
      await WatchlistItem.updateOne(
        { _id: item._id, reminderSentAt: null },
        { $set: { reminderSentAt: new Date() } },
      )
      sent += 1
    }
  }

  return { sent }
}

export interface CinemaSyncSummary {
  tmdb: { status: string; synced: number; error?: string }
  news: { status: string; synced: number; error?: string }
  reminders: { sent: number }
}

export async function runFullCinemaSync(): Promise<CinemaSyncSummary> {
  if (activeSyncPromise) return activeSyncPromise
  activeSyncPromise = (async () => {
    try {
      const [tmdb, news, reminders] = await Promise.all([
        syncTmdbCatalog(),
        syncCinemaNewsFeeds(),
        dispatchCinemaReleaseReminders(),
      ])
      return { tmdb, news, reminders }
    } finally {
      activeSyncPromise = null
    }
  })()
  return activeSyncPromise
}

export async function refreshCinemaDataIfStale(): Promise<void> {
  const now = Date.now()
  if (now - lastAutoSyncAttemptAt < 10 * 60 * 1000) return
  lastAutoSyncAttemptAt = now

  try {
    await connectDB()
    const statuses = await CinemaDataSourceStatus.find({
      providerKey: { $in: ['tmdb', 'cinema_news_rss'] },
    }).lean()
    const tmdbStatus = statuses.find((s) => s.providerKey === 'tmdb')
    const newsStatus = statuses.find((s) => s.providerKey === 'cinema_news_rss')

    const tmdbStale =
      !tmdbStatus?.lastRunAt || now - new Date(tmdbStatus.lastRunAt).getTime() > SYNC_TTL_MS
    const newsStale =
      !newsStatus?.lastRunAt || now - new Date(newsStatus.lastRunAt).getTime() > SYNC_TTL_MS

    if (tmdbStale || newsStale) {
      void runFullCinemaSync().catch(() => undefined)
    }
  } catch {
    // Non-blocking background check
  }
}

export async function recalculateMovieCommunityRating(
  movieId: mongoose.Types.ObjectId | string,
): Promise<{ avg: number; count: number }> {
  const oid = typeof movieId === 'string' ? new mongoose.Types.ObjectId(movieId) : movieId
  const agg = await MovieReview.aggregate([
    {
      $match: {
        movieId: oid,
        moderationStatus: { $ne: 'hidden' },
        $or: [{ status: 'published' }, { status: { $exists: false } }],
      },
    },
    {
      $group: {
        _id: '$movieId',
        avg: { $avg: '$rating' },
        count: { $sum: 1 },
      },
    },
  ])

  const avg = agg[0]?.avg ? Number(Number(agg[0].avg).toFixed(1)) : 0
  const count = agg[0]?.count ?? 0

  await CinemaMovie.updateOne(
    { _id: oid },
    { $set: { communityRatingAvg: avg, communityRatingCount: count } },
  )
  return { avg, count }
}
