import mongoose from 'mongoose'
import CinemaAuditLog from '@/models/entertainment/CinemaAuditLog'
import CinemaCommentBan from '@/models/entertainment/CinemaCommentBan'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieInterest from '@/models/entertainment/MovieInterest'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import { writeAuditLog, type AdminUser } from '@/lib/admin-auth'

export function isValidSafeUrl(url?: string | null): boolean {
  if (!url || !url.trim()) return true
  const trimmed = url.trim()
  if (trimmed.startsWith('/')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export async function recordCinemaAudit(params: {
  admin: AdminUser
  action: string
  entityType: string
  entityId: string
  entityLabel?: string
  details?: Record<string, unknown>
}) {
  await Promise.all([
    CinemaAuditLog.create({
      actorId: params.admin.adminId,
      actorName: params.admin.name,
      actorRole: params.admin.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      entityLabel: params.entityLabel ?? '',
      details: params.details ?? {},
    }).catch(() => undefined),
    writeAuditLog({
      actor: params.admin,
      action: 'entertainment_content_updated',
      module: 'entertainment',
      result: 'success',
      target: { type: params.entityType, id: params.entityId },
      metadata: { cinemaAction: params.action, entityLabel: params.entityLabel, ...(params.details ?? {}) },
    }).catch(() => undefined),
  ])
}

export async function checkUserCommentPrivilege(userId: string): Promise<{
  suspended: boolean
  reason?: string
  suspendedUntil?: Date | null
}> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return { suspended: false }
  const ban = await CinemaCommentBan.findOne({
    userId: new mongoose.Types.ObjectId(userId),
    active: true,
  }).lean()
  if (!ban) return { suspended: false }
  if (ban.suspendedUntil && new Date(ban.suspendedUntil) <= new Date()) {
    await CinemaCommentBan.updateOne({ _id: ban._id }, { $set: { active: false } }).catch(() => undefined)
    return { suspended: false }
  }
  return {
    suspended: true,
    reason: ban.reason,
    suspendedUntil: ban.suspendedUntil ?? null,
  }
}

export async function syncMovieInterestCounters(movieId: mongoose.Types.ObjectId | string, movieSlug: string) {
  const oid = typeof movieId === 'string' ? new mongoose.Types.ObjectId(movieId) : movieId
  const [interestedCount, notInterestedCount, watchlistCount] = await Promise.all([
    MovieInterest.countDocuments({ movieId: oid, interestType: 'interested' }),
    MovieInterest.countDocuments({ movieId: oid, interestType: 'not_interested' }),
    WatchlistItem.countDocuments({ movieId: movieSlug }),
  ])

  await CinemaMovie.updateOne(
    { _id: oid },
    { $set: { interestedCount, notInterestedCount, watchlistCount } },
  )

  return { interestedCount, notInterestedCount, watchlistCount }
}
