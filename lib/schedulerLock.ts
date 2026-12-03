/**
 * lib/schedulerLock.ts — Database-backed distributed lease lock for scheduled jobs.
 *
 * Ensures multiple Docker workers or concurrent HTTP cron invocations cannot
 * execute the same scheduled notification/subscription sweep simultaneously,
 * while recovering automatically via `expiresAt` if a worker crashes mid-run.
 */

import crypto from 'node:crypto'
import mongoose, { Model, Schema } from 'mongoose'
import { connectDB } from '@/lib/db'
import logger from '@/lib/logger'

interface ISchedulerLock {
  name: string
  ownerId: string
  lockedAt: Date
  expiresAt: Date
}

const SchedulerLockSchema = new Schema<ISchedulerLock>(
  {
    name: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true },
    lockedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: false },
)

const SchedulerLock: Model<ISchedulerLock> =
  mongoose.models.SchedulerLock ||
  mongoose.model<ISchedulerLock>('SchedulerLock', SchedulerLockSchema)

export async function acquireSchedulerLock(
  lockName: string,
  ttlMs = 45_000,
  ownerId = crypto.randomUUID(),
): Promise<string | null> {
  await connectDB()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + ttlMs)

  try {
    const acquired = await SchedulerLock.findOneAndUpdate(
      {
        name: lockName,
        $or: [{ expiresAt: { $lte: now } }, { ownerId }],
      },
      {
        $set: {
          ownerId,
          lockedAt: now,
          expiresAt,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean<ISchedulerLock | null>()

    if (acquired && acquired.ownerId === ownerId) {
      return ownerId
    }
    return null
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // Duplicate key race when two workers try first-ever upsert simultaneously
    if (msg.includes('E11000') || msg.includes('duplicate key')) {
      return null
    }
    throw err
  }
}

export async function releaseSchedulerLock(
  lockName: string,
  ownerId: string,
): Promise<void> {
  await SchedulerLock.deleteOne({ name: lockName, ownerId }).catch((err) => {
    logger.warn('[schedulerLock] Failed to release lock', {
      lockName,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  })
}

export async function withSchedulerLock<T>(
  lockName: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  const ownerId = await acquireSchedulerLock(lockName, ttlMs)
  if (!ownerId) return { acquired: false }
  try {
    const result = await fn()
    return { acquired: true, result }
  } finally {
    await releaseSchedulerLock(lockName, ownerId)
  }
}
