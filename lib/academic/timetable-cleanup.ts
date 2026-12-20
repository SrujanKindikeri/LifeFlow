import 'server-only'
import mongoose from 'mongoose'
import AcademicTimetableImage from '@/models/AcademicTimetableImage'
import VaultDocument from '@/models/VaultDocument'
import { deleteEncryptedVaultBlob } from '@/lib/vault/storage'
import logger from '@/lib/logger'

export function getTimetableTempRetentionHours(): number {
  const raw = parseInt(process.env.TIMETABLE_TEMP_RETENTION_HOURS ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? raw : 24
}

/**
 * Safely deletes a temporary timetable image and its encrypted Vault blob
 * scoped strictly to `(userId, imageId)`. Never deletes saved timetable entries
 * or attendance records.
 */
export async function cleanupTemporaryTimetableImage(params: {
  userId: string
  imageId: string
}): Promise<{ deleted: boolean }> {
  const { userId, imageId } = params
  if (!mongoose.isValidObjectId(imageId) || !mongoose.isValidObjectId(userId)) {
    return { deleted: false }
  }

  const uid = new mongoose.Types.ObjectId(userId)
  const img = await AcademicTimetableImage.findOne({ _id: imageId, userId: uid }).lean()
  if (!img) {
    return { deleted: false }
  }

  if (img.vaultDocumentId) {
    const doc = await VaultDocument.findOne({
      _id: img.vaultDocumentId,
      userId: uid,
    })
      .select('storageKey storageProvider')
      .lean()

    if (doc) {
      await deleteEncryptedVaultBlob({
        userId,
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      }).catch((err) => {
        logger.warn('[timetable-cleanup] Failed to delete temporary blob', {
          imageId,
          error: err instanceof Error ? err.message : String(err),
        })
      })
      await VaultDocument.deleteOne({ _id: doc._id, userId: uid })
    }
  }

  await AcademicTimetableImage.deleteOne({ _id: img._id, userId: uid })
  return { deleted: true }
}

/**
 * Removes abandoned (unconfirmed) temporary timetable uploads older than
 * `retentionHours` (default 24h or TIMETABLE_TEMP_RETENTION_HOURS).
 * Preserves all saved AcademicTimetableEntry and AttendanceSession records.
 */
export async function cleanupAbandonedTimetableUploads(params?: {
  retentionHours?: number
  now?: Date
}): Promise<{ cleanedCount: number }> {
  const hours = params?.retentionHours ?? getTimetableTempRetentionHours()
  const now = params?.now ?? new Date()
  const cutoff = new Date(now.getTime() - hours * 60 * 60 * 1000)

  const stale = await AcademicTimetableImage.find({
    $or: [{ confirmedAt: null }, { confirmedAt: { $exists: false } }],
    createdAt: { $lt: cutoff },
  })
    .select('_id userId')
    .limit(200)
    .lean()

  let cleanedCount = 0
  for (const row of stale) {
    const res = await cleanupTemporaryTimetableImage({
      userId: row.userId.toString(),
      imageId: row._id.toString(),
    })
    if (res.deleted) cleanedCount++
  }

  return { cleanedCount }
}
