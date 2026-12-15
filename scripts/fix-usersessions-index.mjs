#!/usr/bin/env node
/**
 * Safe, non-destructive inspection & migration script for `usersessions`:
 *   1. Inspects existing indexes and counts documents with null/missing `sessionHash`.
 *   2. Backfills missing/null `sessionHash` values from `sha256(sessionId || _id)`.
 *   3. Replaces any legacy non-partial unique `userId_1_sessionHash_1` index
 *      with a partial unique index `{ partialFilterExpression: { sessionHash: { $type: 'string' } } }`.
 *
 * Usage:
 *   MONGODB_URI="..." node scripts/fix-usersessions-index.mjs [--apply]
 */
import crypto from 'node:crypto'
import mongoose from 'mongoose'

const apply = process.argv.includes('--apply')
const uri = process.env.MONGODB_URI

if (!uri) {
  console.error('MONGODB_URI environment variable is required.')
  process.exit(1)
}

function hashSession(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex')
}

async function run() {
  await mongoose.connect(uri)
  const db = mongoose.connection.db
  const coll = db.collection('usersessions')

  const [totalDocs, nullHashDocs, indexes] = await Promise.all([
    coll.countDocuments({}),
    coll.countDocuments({ $or: [{ sessionHash: null }, { sessionHash: { $exists: false } }] }),
    coll.indexes(),
  ])

  const legacyIdx = indexes.find(
    (i) => i.name === 'userId_1_sessionHash_1' && !i.partialFilterExpression,
  )

  console.log('[usersessions audit]', {
    totalDocs,
    nullOrMissingSessionHash: nullHashDocs,
    hasLegacyNonPartialIndex: Boolean(legacyIdx),
    indexes: indexes.map((i) => ({ name: i.name, unique: Boolean(i.unique), partial: Boolean(i.partialFilterExpression) })),
  })

  if (!apply) {
    console.log('Dry-run complete. Re-run with --apply to backfill null sessionHash values and upgrade the index.')
    await mongoose.disconnect()
    return
  }

  // 1. Backfill missing/null sessionHash values cleanly without deleting any session history
  const cursor = coll.find({ $or: [{ sessionHash: null }, { sessionHash: { $exists: false } }] })
  let backfilled = 0
  for await (const doc of cursor) {
    const seed = doc.sessionId ? `${doc.sessionId}:${doc._id.toString()}` : doc._id.toString()
    await coll.updateOne({ _id: doc._id }, { $set: { sessionHash: hashSession(seed) } })
    backfilled += 1
  }

  // 2. Replace non-partial userId_1_sessionHash_1 index with partial unique index
  if (legacyIdx) {
    await coll.dropIndex('userId_1_sessionHash_1')
  }
  await coll.createIndex(
    { userId: 1, sessionHash: 1 },
    {
      name: 'userId_1_sessionHash_1',
      unique: true,
      partialFilterExpression: { sessionHash: { $type: 'string' } },
    },
  )

  console.log('[usersessions migrate] Complete', { backfilled, upgradedIndex: true })
  await mongoose.disconnect()
}

run().catch(async (err) => {
  console.error('[usersessions migrate] Failed:', err)
  await mongoose.disconnect().catch(() => undefined)
  process.exit(1)
})
