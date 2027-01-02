import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieReview from '@/models/entertainment/MovieReview'
import CinemaNewsArticle from '@/models/entertainment/CinemaNewsArticle'
import CinemaDataSourceStatus from '@/models/entertainment/CinemaDataSourceStatus'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import SupportTicket from '@/models/SupportTicket'

let currentAuthUser: {
  userId: string
  lifeFlowId: string
  email: string
  name: string
} | null = null

let currentAdmin: {
  adminId: string
  email: string
  name: string
  role: 'super_admin'
} | null = null

vi.mock('@/lib/session', () => ({
  requireAuth: vi.fn(async () => {
    if (!currentAuthUser) throw new Error('Unauthorized')
    return currentAuthUser
  }),
}))

vi.mock('@/lib/admin-auth', () => ({
  requirePermission: vi.fn(async () => {
    if (!currentAdmin) throw new Error('Forbidden')
    return currentAdmin
  }),
  handleAdminAuthError: vi.fn((err: unknown) => {
    throw err
  }),
  writeAuditLog: vi.fn(async () => undefined),
}))

import { GET as cinemaHomeGet } from '@/app/api/entertainment/cinema/home/route'
import { GET as cinemaMoviesGet } from '@/app/api/entertainment/cinema/movies/route'
import { GET as cinemaMovieDetailGet } from '@/app/api/entertainment/cinema/movies/[movieId]/route'
import { POST as createReviewPost } from '@/app/api/entertainment/cinema/movies/[movieId]/reviews/route'
import {
  PATCH as editReviewPatch,
  DELETE as deleteReviewDel,
} from '@/app/api/entertainment/cinema/reviews/[reviewId]/route'
import { POST as interactReviewPost } from '@/app/api/entertainment/cinema/reviews/[reviewId]/interact/route'
import { GET as cinemaNewsGet } from '@/app/api/entertainment/cinema/news/route'
import { GET as cinemaBoxOfficeGet } from '@/app/api/entertainment/cinema/box-office/route'
import { POST as watchlistPost } from '@/app/api/entertainment/watchlist/route'
import {
  POST as adminMoviePost,
  PATCH as adminMoviePatch,
} from '@/app/api/admin/entertainment/cinema/movies/route'
import { PATCH as adminReviewPatch } from '@/app/api/admin/entertainment/cinema/reviews/route'
import { PATCH as adminNewsPatch } from '@/app/api/admin/entertainment/cinema/news/route'
import { GET as adminSourcesGet } from '@/app/api/admin/entertainment/cinema/sources/route'

let mongod: MongoMemoryServer

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  currentAuthUser = null
  currentAdmin = null
  await Promise.all([
    User.deleteMany({}),
    CinemaMovie.deleteMany({}),
    MovieReview.deleteMany({}),
    CinemaNewsArticle.deleteMany({}),
    CinemaDataSourceStatus.deleteMany({}),
    WatchlistItem.deleteMany({}),
    SupportTicket.deleteMany({}),
  ])
})

async function seedUsers() {
  const hash = '$2a$10$abcdefghijklmnopqrstuv'
  const [userA, userB] = await User.create([
    {
      publicId: 'LF-CINEMA01',
      name: 'Arjun Rao',
      email: 'arjun@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
    },
    {
      publicId: 'LF-CINEMA02',
      name: 'Meera Nair',
      email: 'meera@example.com',
      passwordHash: hash,
      accountStatus: 'active',
      emailVerified: true,
    },
  ])
  return { userA, userB }
}

describe('Cinema Hub End-to-End APIs', () => {
  it('supports movie creation, language filtering, reviews (1-10), likes, comments, owner edit/delete, and reporting', async () => {
    const { userA, userB } = await seedUsers()
    currentAdmin = {
      adminId: 'admin-1',
      email: 'admin@lifeflow.app',
      name: 'Super Admin',
      role: 'super_admin',
    }

    // 1. Admin adds a Telugu upcoming movie
    const createRes = await adminMoviePost(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Varanasi Odyssey',
          language: 'Telugu',
          releaseDate: '2027-04-14',
          releaseStatus: 'upcoming',
          director: 'S. S. Rajamouli',
          genres: ['Action', 'Adventure'],
          featured: true,
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const createdJson = await createRes.json()
    const movie = createdJson.item

    // 2. Admin adds Box Office figures with estimate label
    const boRes = await adminMoviePatch(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/movies', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: movie._id,
          boxOffice: {
            domesticCollection: 120_000_000,
            worldwideCollection: 250_000_000,
            openingDayCollection: 45_000_000,
            budget: 80_000_000,
            currency: 'INR',
            isEstimate: true,
            sourceName: 'Sacnilk',
          },
        }),
      }),
    )
    expect(boRes.status).toBe(200)

    // 3. Authenticated user searches by language & inspects home/box-office
    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }

    const searchRes = await cinemaMoviesGet(
      new NextRequest('http://localhost/api/entertainment/cinema/movies?language=Telugu&q=Varanasi'),
    )
    expect(searchRes.status).toBe(200)
    const searchJson = await searchRes.json()
    expect(searchJson.items).toHaveLength(1)
    expect(searchJson.items[0].language).toBe('Telugu')

    const boGetRes = await cinemaBoxOfficeGet(
      new NextRequest('http://localhost/api/entertainment/cinema/box-office?language=Telugu'),
    )
    const boGetJson = await boGetRes.json()
    expect(boGetJson.items).toHaveLength(1)
    expect(boGetJson.items[0].boxOffice.isEstimate).toBe(true)
    expect(boGetJson.items[0].boxOffice.sourceName).toBe('Sacnilk')

    // 4. User A adds to Watchlist with release reminder enabled (no streamUrl required)
    const wlRes = await watchlistPost(
      new NextRequest('http://localhost/api/entertainment/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie.slug,
          title: movie.title,
          language: movie.language,
          releaseDate: movie.releaseDate,
          releaseStatus: movie.releaseStatus,
          reminderEnabled: true,
        }),
      }),
    )
    expect(wlRes.status).toBe(201)
    const wlJson = await wlRes.json()
    expect(wlJson.item.reminderEnabled).toBe(true)

    // 5. User A writes a 9/10 review with spoilers
    const revResA = await createReviewPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating: 9,
          title: 'Visual spectacle',
          body: 'Grand scale storytelling with unforgettable music and climax.',
          hasSpoilers: true,
        }),
      }),
      { params: Promise.resolve({ movieId: movie.slug }) },
    )
    expect(revResA.status).toBe(201)
    const revJsonA = await revResA.json()
    expect(revJsonA.communityRatingAvg).toBe(9)
    expect(revJsonA.communityRatingCount).toBe(1)
    const reviewAId = revJsonA.review._id

    // 6. User B likes, comments, and reports; User B cannot edit User A's review
    currentAuthUser = {
      userId: String(userB._id),
      lifeFlowId: userB.publicId,
      email: userB.email,
      name: userB.name,
    }

    const forbiddenEdit = await editReviewPatch(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${reviewAId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: 2 }),
      }),
      { params: Promise.resolve({ reviewId: reviewAId }) },
    )
    expect(forbiddenEdit.status).toBe(403)

    const likeRes = await interactReviewPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${reviewAId}/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_like' }),
      }),
      { params: Promise.resolve({ reviewId: reviewAId }) },
    )
    expect((await likeRes.json()).likeCount).toBe(1)

    const commentRes = await interactReviewPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${reviewAId}/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_comment', body: 'Agreed on the score!' }),
      }),
      { params: Promise.resolve({ reviewId: reviewAId }) },
    )
    expect((await commentRes.json()).comments).toHaveLength(1)

    const reportRes = await interactReviewPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${reviewAId}/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'report', reason: 'Unmarked ending spoiler' }),
      }),
      { params: Promise.resolve({ reviewId: reviewAId }) },
    )
    expect((await reportRes.json()).reportCount).toBe(1)
    expect(await SupportTicket.countDocuments({ module: 'entertainment', targetType: 'content' })).toBe(1)

    // 7. Admin hides reported review -> community rating updates to 0
    const modRes = await adminReviewPatch(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/reviews', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: reviewAId, moderationStatus: 'hidden' }),
      }),
    )
    expect(modRes.status).toBe(200)
    const updatedMovie = await CinemaMovie.findById(movie._id).lean()
    expect(updatedMovie?.communityRatingCount).toBe(0)

    // 8. Owner can still delete their own review
    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }
    const delRes = await deleteReviewDel(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${reviewAId}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ reviewId: reviewAId }) },
    )
    expect(delRes.status).toBe(200)
    expect(await MovieReview.countDocuments({ _id: reviewAId })).toBe(0)

    // 9. Movie detail + home + sources health
    const detailRes = await cinemaMovieDetailGet(
      new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}`),
      { params: Promise.resolve({ movieId: movie.slug }) },
    )
    expect(detailRes.status).toBe(200)
    const homeRes = await cinemaHomeGet()
    expect(homeRes.status).toBe(200)
    const homeJson = await homeRes.json()
    expect(homeJson.trendingMovies).toHaveLength(1)
    expect(homeJson.upcomingReleases).toHaveLength(1)
  })

  it('moderates news articles and reports data source health', async () => {
    const { userA } = await seedUsers()
    currentAdmin = {
      adminId: 'admin-1',
      email: 'admin@lifeflow.app',
      name: 'Super Admin',
      role: 'super_admin',
    }
    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }

    const article = await CinemaNewsArticle.create({
      externalId: 'art-1',
      title: 'Festival Slate Announced',
      summary: 'Official selection announced.',
      url: 'https://variety.com/example-festival-slate',
      sourceName: 'Variety',
      category: 'awards',
      publishedAt: new Date(),
      moderationStatus: 'approved',
    })

    const newsBefore = await (
      await cinemaNewsGet(new NextRequest('http://localhost/api/entertainment/cinema/news?category=awards'))
    ).json()
    expect(newsBefore.items.some((a: { _id: string }) => a._id === String(article._id))).toBe(true)

    await adminNewsPatch(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/news', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: String(article._id), moderationStatus: 'hidden' }),
      }),
    )

    const newsAfter = await (
      await cinemaNewsGet(new NextRequest('http://localhost/api/entertainment/cinema/news?category=awards'))
    ).json()
    expect(newsAfter.items.some((a: { _id: string }) => a._id === String(article._id))).toBe(false)

    await CinemaDataSourceStatus.findOneAndUpdate(
      { providerKey: 'tmdb' },
      {
        $set: {
          name: 'TMDB (The Movie Database)',
          status: 'unconfigured',
          recordsSynced: 0,
          totalRecords: 0,
        },
      },
      { upsert: true },
    )

    const srcRes = await adminSourcesGet()
    expect(srcRes.status).toBe(200)
    const srcJson = await srcRes.json()
    const tmdbSource = srcJson.sources.find((s: { providerKey: string }) => s.providerKey === 'tmdb')
    expect(tmdbSource?.providerKey).toBe('tmdb')
  })
})
