import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import {
  getExperienceLabel,
  getExperienceRoute,
  normalizeExperience,
} from '@/lib/experience'
import { recordLastUsedExperience } from '@/lib/experience-server'

let currentAuthUser: { userId: string; name: string; email: string } | null = null

vi.mock('server-only', () => ({}))

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) throw new Error('Unauthorized')
      return {
        ...currentAuthUser,
        isLoggedIn: true,
        lifeFlowId: 'LF-TESTEXP1',
      }
    }),
  }
})

describe('Last Used Experience Tracking', () => {
  let mongod: MongoMemoryServer | null = null
  const origMongoUri = process.env.MONGODB_URI

  beforeAll(async () => {
    await dbModule.invalidateDBCache()
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect()
    }
    mongod = await MongoMemoryServer.create()
    process.env.MONGODB_URI = mongod.getUri()
    await dbModule.connectDB()
  })

  afterAll(async () => {
    await dbModule.invalidateDBCache()
    await dbModule.closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
    if (origMongoUri === undefined) delete process.env.MONGODB_URI
    else process.env.MONGODB_URI = origMongoUri
  })

  beforeEach(async () => {
    currentAuthUser = null
    if (mongoose.connection.readyState === 1) {
      await User.deleteMany({})
    }
  })

  it('normalizes valid and invalid experience values and resolves routes/labels', () => {
    expect(normalizeExperience('playflow')).toBe('playflow')
    expect(normalizeExperience('entertainment')).toBe('entertainment')
    expect(normalizeExperience('personal')).toBe('personal')
    expect(normalizeExperience(undefined)).toBe('personal')
    expect(normalizeExperience(null)).toBe('personal')
    expect(normalizeExperience('unknown_mode')).toBe('personal')

    expect(getExperienceRoute('playflow')).toBe('/playflow/home')
    expect(getExperienceRoute('entertainment')).toBe('/entertainment/home')
    expect(getExperienceRoute('personal')).toBe('/app/dashboard')

    expect(getExperienceLabel('playflow')).toBe('PlayFlow')
    expect(getExperienceLabel('entertainment')).toBe('LifeFlow Entertainment')
    expect(getExperienceLabel('personal')).toBe('LifeFlow Personal')
  })

  it('persists playflow, entertainment, and personal via /api/experience and recordLastUsedExperience', async () => {
    const user = await User.create({
      name: 'Experience Tester',
      email: 'exp-tester@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      acceptedTermsVersion: '2.0.0',
      acceptedPrivacyVersion: '2.0.0',
    })
    currentAuthUser = { userId: String(user._id), name: user.name, email: user.email }

    const { GET, PATCH } = await import('@/app/api/experience/route')

    // 1. Enter PlayFlow via layout helper -> GET /api/experience returns playflow
    await recordLastUsedExperience(String(user._id), 'playflow')
    const resPlayflow = await GET()
    expect(resPlayflow.status).toBe(200)
    expect((await resPlayflow.json()).lastExperience).toBe('playflow')

    // 2. Switch to Entertainment via PATCH -> returns redirectTo /entertainment/home and persists
    const patchEnt = await PATCH(
      new NextRequest('http://localhost/api/experience', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ experience: 'entertainment' }),
      }),
    )
    expect(patchEnt.status).toBe(200)
    const patchEntJson = await patchEnt.json()
    expect(patchEntJson.experience).toBe('entertainment')
    expect(patchEntJson.redirectTo).toBe('/entertainment/home')
    expect((await (await GET()).json()).lastExperience).toBe('entertainment')

    // 3. Switch to PlayFlow via PATCH -> returns redirectTo /playflow/home and persists
    const patchPlay = await PATCH(
      new NextRequest('http://localhost/api/experience', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ experience: 'playflow' }),
      }),
    )
    expect(patchPlay.status).toBe(200)
    const patchPlayJson = await patchPlay.json()
    expect(patchPlayJson.experience).toBe('playflow')
    expect(patchPlayJson.redirectTo).toBe('/playflow/home')
    expect((await (await GET()).json()).lastExperience).toBe('playflow')

    // 4. Enter Personal via layout helper -> persists personal
    await recordLastUsedExperience(String(user._id), 'personal')
    expect((await (await GET()).json()).lastExperience).toBe('personal')
  })

  it('safely normalizes invalid stored lastExperience in MongoDB on GET', async () => {
    const user = await User.create({
      name: 'Corrupt Exp',
      email: 'corrupt-exp@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      acceptedTermsVersion: '2.0.0',
      acceptedPrivacyVersion: '2.0.0',
    })
    await User.collection.updateOne(
      { _id: user._id },
      { $set: { lastExperience: 'legacy_invalid' } },
    )
    currentAuthUser = { userId: String(user._id), name: user.name, email: user.email }

    const { GET } = await import('@/app/api/experience/route')
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).lastExperience).toBe('personal')
  })
})
