import TombstoneLog from '@/models/TombstoneLog'
import type { SyncEntityType } from '@/types/sync'

export async function recordTombstone(params: {
  userId: string
  entityType: SyncEntityType
  entityId: string
  mutationId?: string
}): Promise<Date> {
  const deletedAt = new Date()
  await TombstoneLog.findOneAndUpdate(
    {
      userId: params.userId,
      entityType: params.entityType,
      entityId: params.entityId,
    },
    {
      $set: {
        deletedAt,
        ...(params.mutationId ? { mutationId: params.mutationId } : {}),
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
  return deletedAt
}

export async function pullTombstones(params: {
  userId: string
  entityType: SyncEntityType
  since?: Date
  limit: number
}): Promise<{ _id: string; deleted: true; updatedAt: string }[]> {
  const query: Record<string, unknown> = {
    userId: params.userId,
    entityType: params.entityType,
  }
  if (params.since) {
    query.deletedAt = { $gt: params.since }
  }

  const rows = await TombstoneLog.find(query)
    .sort({ deletedAt: 1 })
    .limit(params.limit)
    .lean()

  return rows.map((row) => ({
    _id: row.entityId,
    deleted: true as const,
    updatedAt: (row.deletedAt instanceof Date ? row.deletedAt : new Date(row.deletedAt)).toISOString(),
  }))
}
