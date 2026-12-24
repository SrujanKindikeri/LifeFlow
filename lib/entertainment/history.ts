import mongoose from 'mongoose'
import WatchHistory, {
  type IWatchHistory,
  type WatchHistorySource,
  type WatchHistoryStatus,
} from '@/models/entertainment/WatchHistory'
import { getMovieById } from '@/lib/entertainment/catalog'

export const WATCH_COMPLETION_THRESHOLD_PERCENT = 90

export interface UpsertWatchHistoryInput {
  userId: string
  movieId: string
  title?: string
  genres?: string[]
  releaseYear?: number
  durationMinutes?: number
  durationSeconds?: number
  rating?: number
  posterGradient?: string
  posterUrl?: string
  streamUrl?: string
  sourceType?: WatchHistorySource
  roomId?: string
  status?: WatchHistoryStatus
  playbackPositionSeconds?: number
  watchedDeltaSeconds?: number
  completionPercent?: number
  clientUpdatedAt?: number
}

export function serializeWatchHistory(doc: Record<string, unknown>) {
  return {
    ...doc,
    _id: String(doc._id),
    userId: String(doc.userId),
  }
}

export async function upsertWatchHistory(input: UpsertWatchHistoryInput) {
  const userObjectId = new mongoose.Types.ObjectId(input.userId)
  const catalogMovie = getMovieById(input.movieId)
  const now = new Date()

  const existing = await WatchHistory.findOne({
    userId: userObjectId,
    movieId: input.movieId,
  }).lean()

  const clientTs =
    typeof input.clientUpdatedAt === 'number' && Number.isFinite(input.clientUpdatedAt)
      ? Math.max(0, input.clientUpdatedAt)
      : 0

  // Prevent stale offline client updates from overwriting newer cross-device progress
  if (
    existing &&
    clientTs > 0 &&
    typeof existing.lastClientTimestamp === 'number' &&
    existing.lastClientTimestamp > clientTs
  ) {
    return serializeWatchHistory(existing as unknown as Record<string, unknown>)
  }

  const title = (input.title ?? catalogMovie?.title ?? existing?.title ?? '').trim()
  if (!title) {
    throw new Error('Movie title is required for watch history.')
  }

  const durationSeconds = Math.max(
    0,
    input.durationSeconds ??
      existing?.durationSeconds ??
      (catalogMovie?.durationMinutes ? catalogMovie.durationMinutes * 60 : 0),
  )

  const durationMinutes =
    input.durationMinutes ??
    catalogMovie?.durationMinutes ??
    existing?.durationMinutes ??
    (durationSeconds > 0 ? Math.max(1, Math.round(durationSeconds / 60)) : 0)

  const playbackPositionSeconds = Math.max(
    0,
    input.playbackPositionSeconds ?? existing?.playbackPositionSeconds ?? 0,
  )

  let completionPercent =
    typeof input.completionPercent === 'number'
      ? Math.min(100, Math.max(0, Math.round(input.completionPercent * 10) / 10))
      : durationSeconds > 0
        ? Math.min(100, Math.round((playbackPositionSeconds / durationSeconds) * 1000) / 10)
        : existing?.completionPercent ?? 0

  let status: WatchHistoryStatus = input.status ?? existing?.status ?? 'watching'

  if (completionPercent >= WATCH_COMPLETION_THRESHOLD_PERCENT) {
    status = 'watched'
  } else if (input.status === 'watched' && completionPercent < WATCH_COMPLETION_THRESHOLD_PERCENT) {
    completionPercent = 100
  }

  const deltaSeconds = Math.min(
    3600,
    Math.max(0, Math.round(input.watchedDeltaSeconds ?? 0)),
  )

  const completedAt =
    status === 'watched' ? existing?.completedAt ?? now : null

  const updateSet: Partial<IWatchHistory> = {
    title,
    genres: input.genres ?? catalogMovie?.genres ?? existing?.genres ?? [],
    releaseYear: input.releaseYear ?? catalogMovie?.releaseYear ?? existing?.releaseYear ?? 2024,
    durationMinutes,
    durationSeconds,
    rating: input.rating ?? catalogMovie?.rating ?? existing?.rating ?? 8.0,
    posterGradient:
      input.posterGradient ??
      catalogMovie?.posterGradient ??
      existing?.posterGradient ??
      'linear-gradient(135deg, #1e1b4b 0%, #881337 100%)',
    posterUrl: input.posterUrl ?? existing?.posterUrl ?? '',
    streamUrl: input.streamUrl ?? catalogMovie?.streamUrl ?? existing?.streamUrl ?? '',
    sourceType: input.sourceType ?? existing?.sourceType ?? 'catalog',
    roomId: input.roomId ?? existing?.roomId ?? '',
    status,
    playbackPositionSeconds,
    completionPercent,
    lastWatchedAt: now,
    completedAt,
    ...(clientTs > 0 ? { lastClientTimestamp: clientTs } : {}),
  }

  const doc = await WatchHistory.findOneAndUpdate(
    {
      userId: userObjectId,
      movieId: input.movieId,
    },
    {
      $set: updateSet,
      $inc: { totalWatchDurationSeconds: deltaSeconds },
      $setOnInsert: {
        userId: userObjectId,
        movieId: input.movieId,
        startedAt: now,
      },
    },
    { upsert: true, returnDocument: 'after' },
  ).lean()

  if (!doc) {
    throw new Error('Failed to persist watch history record.')
  }

  return serializeWatchHistory(doc as unknown as Record<string, unknown>)
}
