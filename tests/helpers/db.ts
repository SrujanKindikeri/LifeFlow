/**
 * tests/helpers/db.ts
 * Shared in-memory MongoDB setup/teardown for all tests.
 * Uses mongodb-memory-server so no real Atlas connection is needed.
 */

import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'

let mongod: MongoMemoryServer | null = null

export async function startDb(): Promise<void> {
  const g = global as typeof globalThis & {
    _mongooseCache?: { conn: unknown; promise: unknown; closingPromise: unknown }
  }
  if (g._mongooseCache) {
    g._mongooseCache.conn = null
    g._mongooseCache.promise = null
    g._mongooseCache.closingPromise = null
  }
  mongod = await MongoMemoryServer.create({
    instance: {
      launchTimeout: 30000,
    },
  })
  const uri = mongod.getUri()
  process.env.MONGODB_URI = uri
  if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars-long-for-tests!!'
  }
  await mongoose.connect(uri, { dbName: 'lifeflow_test' })
}

export async function stopDb(): Promise<void> {
  await mongoose.disconnect()
  const g = global as typeof globalThis & {
    _mongooseCache?: { conn: unknown; promise: unknown; closingPromise: unknown }
  }
  if (g._mongooseCache) {
    g._mongooseCache.conn = null
    g._mongooseCache.promise = null
    g._mongooseCache.closingPromise = null
  }
  await mongod?.stop()
  mongod = null
  delete process.env.MONGODB_URI
}

export async function clearDb(): Promise<void> {
  const collections = mongoose.connection.collections
  for (const key in collections) {
    await collections[key].deleteMany({})
  }
}
