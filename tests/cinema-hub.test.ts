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
import MovieComment from '@/models/entertainment/MovieComment'
import MovieInterest from '@/models/entertainment/MovieInterest'
import ArticleComment from '@/models/entertainment/ArticleComment'
import BoxOfficeRecord from '@/models/entertainment/BoxOfficeRecord'
import ContentReport from '@/models/entertainment/ContentReport'
import CinemaCommentBan from '@/models/entertainment/CinemaCommentBan'
import CinemaAuditLog from '@/models/entertainment/CinemaAuditLog'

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
  role: 'super_admin' | 'admin' | 'entertainment_admin' | 'moderator'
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
import { GET as adminCinemaOverviewGet } from '@/app/api/admin/cinema/overview/route'
import { POST as adminCinemaReviewPost } from '@/app/api/admin/cinema/reviews/route'
import { POST as movieInterestPost } from '@/app/api/entertainment/cinema/movies/[movieId]/interest/route'
import {
  POST as reviewCommentPost,
  PATCH as reviewCommentPatch,
  DELETE as reviewCommentDel,
  PUT as reviewCommentInteract,
} from '@/app/api/entertainment/cinema/reviews/[reviewId]/comments/route'
import {
  POST as adminBoxOfficePost,
  PATCH as adminBoxOfficePatch,
} from '@/app/api/admin/cinema/box-office/route'
import { formatBoxOfficeAmount } from '@/lib/entertainment/cinema-format'
import { PATCH as adminModerationPatch } from '@/app/api/admin/cinema/moderation/route'
import { POST as adminCinemaNewsPost } from '@/app/api/admin/cinema/news/route'
import { POST as articleInteractPost } from '@/app/api/entertainment/cinema/news/[articleId]/interact/route'
import {
  GET as adminCinemaDeleteImpactGet,
  POST as adminCinemaDeletePost,
} from '@/app/api/admin/cinema/delete/route'
import {
  GET as adminCinemaMoviesGet,
  POST as adminCinemaMoviesPost,
} from '@/app/api/admin/cinema/movies/route'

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
    MovieComment.deleteMany({}),
    MovieInterest.deleteMany({}),
    ArticleComment.deleteMany({}),
    BoxOfficeRecord.deleteMany({}),
    ContentReport.deleteMany({}),
    CinemaCommentBan.deleteMany({}),
    CinemaAuditLog.deleteMany({}),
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

  it('supports admin review drafts/publishing, threaded comments, comment suspension, unique movie interest, article engagement, separate domestic/worldwide box office, and overview metrics', async () => {
    const { userA, userB } = await seedUsers()
    currentAdmin = {
      adminId: 'admin-1',
      email: 'admin@lifeflow.app',
      name: 'Super Admin',
      role: 'super_admin',
    }

    // 1. Admin creates an upcoming movie + draft official review (not visible publicly until published)
    const movRes = await adminMoviePost(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Spirit Saga',
          language: 'Telugu',
          releaseDate: '2027-08-15',
          releaseStatus: 'upcoming',
          director: 'Sandeep Reddy Vanga',
        }),
      }),
    )
    const movie = (await movRes.json()).item

    const draftRevRes = await adminCinemaReviewPost(
      new NextRequest('http://localhost/api/admin/cinema/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie._id,
          title: 'Early Editorial Draft',
          body: 'Detailed pre-release editorial notes and expectations.',
          rating: 9,
          status: 'draft',
        }),
      }),
    )
    expect(draftRevRes.status).toBe(201)

    const pubRevRes = await adminCinemaReviewPost(
      new NextRequest('http://localhost/api/admin/cinema/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie._id,
          title: 'Official Review',
          body: 'A gripping cinematic experience from start to finish.',
          rating: 9,
          status: 'published',
        }),
      }),
    )
    const pubReview = (await pubRevRes.json()).item

    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }
    const detailJson = await (
      await cinemaMovieDetailGet(
        new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}`),
        { params: Promise.resolve({ movieId: movie.slug }) },
      )
    ).json()
    // Draft review must NOT be visible publicly
    expect(detailJson.reviews).toHaveLength(1)
    expect(detailJson.reviews[0].title).toBe('Official Review')

    // 2. Unique MovieInterest (interested -> not_interested without duplicates, notifyOnRelease stays false)
    const int1 = await (
      await movieInterestPost(
        new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}/interest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interestType: 'interested' }),
        }),
        { params: Promise.resolve({ movieId: movie.slug }) },
      )
    ).json()
    expect(int1.interestedCount).toBe(1)
    expect(int1.notifyOnRelease).toBe(false)

    const int2 = await (
      await movieInterestPost(
        new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}/interest`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interestType: 'not_interested' }),
        }),
        { params: Promise.resolve({ movieId: movie.slug }) },
      )
    ).json()
    expect(int2.interestedCount).toBe(0)
    expect(int2.notInterestedCount).toBe(1)
    expect(await MovieInterest.countDocuments({ userId: userA._id, movieId: movie._id })).toBe(1)

    // 3. Threaded comments + reply + owner edit/delete + report + admin suspend commenting
    const c1 = await (
      await reviewCommentPost(
        new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${pubReview._id}/comments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: 'Cannot wait for FDFS!' }),
        }),
        { params: Promise.resolve({ reviewId: pubReview._id }) },
      )
    ).json()
    expect(c1.comment.body).toBe('Cannot wait for FDFS!')

    const edited = await reviewCommentPatch(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${pubReview._id}/comments`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commentId: c1.comment._id, body: 'Edited: Excited for FDFS!' }),
      }),
      { params: Promise.resolve({ reviewId: pubReview._id }) },
    )
    expect(edited.status).toBe(200)

    currentAuthUser = {
      userId: String(userB._id),
      lifeFlowId: userB.publicId,
      email: userB.email,
      name: userB.name,
    }
    const repCommentRes = await reviewCommentInteract(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${pubReview._id}/comments`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'report', commentId: c1.comment._id, reason: 'Spam link' }),
      }),
    )
    expect((await repCommentRes.json()).reported).toBe(true)
    expect(await ContentReport.countDocuments({ targetType: 'movie_comment' })).toBe(1)

    // Admin suspends userA commenting -> userA gets 403
    await adminModerationPatch(
      new NextRequest('http://localhost/api/admin/cinema/moderation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'suspend_user_comments',
          userId: String(userA._id),
          userName: userA.name,
          reason: 'Spamming',
          durationHours: 24,
        }),
      }),
    )
    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }
    const blockedComment = await reviewCommentPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${pubReview._id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: 'Blocked comment' }),
      }),
      { params: Promise.resolve({ reviewId: pubReview._id }) },
    )
    expect(blockedComment.status).toBe(403)

    const delComment = await reviewCommentDel(
      new NextRequest(
        `http://localhost/api/entertainment/cinema/reviews/${pubReview._id}/comments?commentId=${c1.comment._id}`,
        { method: 'DELETE' },
      ),
      { params: Promise.resolve({ reviewId: pubReview._id }) },
    )
    expect(delComment.status).toBe(200)

    // 4. Separate domestic vs worldwide BoxOfficeRecord + no double counting
    await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie._id,
          amount: 100_000_000,
          currency: 'INR',
          territory: 'domestic',
          period: 'total',
          reportingDate: '2027-08-20',
          sourceName: 'Sacnilk',
          verificationStatus: 'verified',
        }),
      }),
    )
    await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie._id,
          amount: 180_000_000,
          currency: 'INR',
          territory: 'worldwide',
          period: 'total',
          reportingDate: '2027-08-20',
          sourceName: 'Sacnilk',
          verificationStatus: 'verified',
        }),
      }),
    )
    const boData = await (
      await cinemaBoxOfficeGet(new NextRequest('http://localhost/api/entertainment/cinema/box-office?language=Telugu'))
    ).json()
    const teluguPerf = boData.dashboard.languagePerformance.find(
      (l: { language: string }) => l.language === 'Telugu',
    )
    expect(teluguPerf.domesticTotal).toBe(100_000_000)
    expect(teluguPerf.worldwideTotal).toBe(180_000_000)

    // 5. Admin publishes article + user likes & shares
    const artRes = await adminCinemaNewsPost(
      new NextRequest('http://localhost/api/admin/cinema/news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Spirit Saga First Look',
          summary: 'Official poster unveiled.',
          category: 'announcements',
          sourceName: 'LifeFlow Cinema',
          url: 'https://example.com/spirit-saga-first-look',
          status: 'published',
        }),
      }),
    )
    const art = (await artRes.json()).item
    await articleInteractPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/news/${art._id}/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_like' }),
      }),
      { params: Promise.resolve({ articleId: art._id }) },
    )
    await articleInteractPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/news/${art._id}/interact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'share' }),
      }),
      { params: Promise.resolve({ articleId: art._id }) },
    )

    // 6. Overview metrics come from real DB
    const ovJson = await (await adminCinemaOverviewGet()).json()
    expect(ovJson.metrics.publishedMovieReviews).toBe(1)
    expect(ovJson.metrics.boxOfficeRecordsUpdated).toBe(2)
    expect(ovJson.metrics.totalArticleEngagement).toBeGreaterThanOrEqual(2)
  })

  it('supports Cinema deletion impact preview, ownership enforcement, box office single-record delete, movie archive vs cascade delete, bulk delete, and audit logs', async () => {
    const { userA } = await seedUsers()
    currentAdmin = {
      adminId: 'admin-owner-1',
      email: 'owner@lifeflow.app',
      name: 'Owner Admin',
      role: 'super_admin',
    }
    currentAuthUser = {
      userId: String(userA._id),
      lifeFlowId: userA.publicId,
      email: userA.email,
      name: userA.name,
    }

    const movRes = await adminMoviePost(
      new NextRequest('http://localhost/api/admin/entertainment/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Devara Part 2',
          language: 'Telugu',
          releaseDate: '2027-09-10',
          releaseStatus: 'upcoming',
        }),
      }),
    )
    const movie = (await movRes.json()).item

    const revRes = await adminCinemaReviewPost(
      new NextRequest('http://localhost/api/admin/cinema/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie._id,
          title: 'Official Review',
          body: 'Strong theatrical spectacle and score.',
          rating: 8,
          status: 'published',
        }),
      }),
    )
    const review = (await revRes.json()).item

    const c1 = (
      await (
        await reviewCommentPost(
          new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${review._id}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'Comment 1' }),
          }),
          { params: Promise.resolve({ reviewId: review._id }) },
        )
      ).json()
    ).comment

    const c2 = (
      await (
        await reviewCommentPost(
          new NextRequest(`http://localhost/api/entertainment/cinema/reviews/${review._id}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'Reply to 1', parentCommentId: c1._id }),
          }),
          { params: Promise.resolve({ reviewId: review._id }) },
        )
      ).json()
    ).comment

    await movieInterestPost(
      new NextRequest(`http://localhost/api/entertainment/cinema/movies/${movie.slug}/interest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interestType: 'interested' }),
      }),
      { params: Promise.resolve({ movieId: movie.slug }) },
    )

    const bo1 = (
      await (
        await adminBoxOfficePost(
          new NextRequest('http://localhost/api/admin/cinema/box-office', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              movieId: movie._id,
              amount: 50_000_000,
              currency: 'INR',
              territory: 'domestic',
              period: 'opening_day',
              reportingDate: '2027-09-10',
              sourceName: 'Sacnilk',
              verificationStatus: 'verified',
            }),
          }),
        )
      ).json()
    ).item
    const bo2 = (
      await (
        await adminBoxOfficePost(
          new NextRequest('http://localhost/api/admin/cinema/box-office', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              movieId: movie._id,
              amount: 90_000_000,
              currency: 'INR',
              territory: 'worldwide',
              period: 'total',
              reportingDate: '2027-09-15',
              sourceName: 'Sacnilk',
              verificationStatus: 'verified',
            }),
          }),
        )
      ).json()
    ).item

    // 1. Pre-delete impact preview for movie
    const impactRes = await adminCinemaDeleteImpactGet(
      new NextRequest(`http://localhost/api/admin/cinema/delete?entityType=movie&ids=${movie._id}`),
    )
    expect(impactRes.status).toBe(200)
    const impactJson = await impactRes.json()
    expect(impactJson.impact.reviews).toBe(1)
    expect(impactJson.impact.comments).toBe(2)
    expect(impactJson.impact.interests).toBe(1)
    expect(impactJson.impact.boxOfficeRecords).toBe(2)

    // 2. Different entertainment_admin cannot delete another admin's official review (403)
    currentAdmin = {
      adminId: 'admin-other-2',
      email: 'other@lifeflow.app',
      name: 'Other Admin',
      role: 'entertainment_admin',
    }
    const deniedRes = await adminCinemaDeletePost(
      new NextRequest('http://localhost/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'movie_review',
          ids: [review._id],
          mode: 'delete',
          confirmed: true,
        }),
      }),
    )
    expect(deniedRes.status).toBe(403)

    // 3. Super admin can delete a single box office record while preserving the other
    currentAdmin = {
      adminId: 'admin-owner-1',
      email: 'owner@lifeflow.app',
      name: 'Owner Admin',
      role: 'super_admin',
    }
    const boDelRes = await adminCinemaDeletePost(
      new NextRequest('http://localhost/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'box_office',
          ids: [bo1._id],
          mode: 'delete',
          confirmed: true,
        }),
      }),
    )
    expect(boDelRes.status).toBe(200)
    expect(await BoxOfficeRecord.countDocuments({ movieId: movie._id })).toBe(1)
    expect(await BoxOfficeRecord.findById(bo2._id)).not.toBeNull()

    // 4. Bulk delete comments & archive movie (preserves interest) -> then permanent delete (cleans all)
    const bulkCommentDel = await adminCinemaDeletePost(
      new NextRequest('http://localhost/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'movie_comment',
          ids: [c1._id, c2._id],
          mode: 'delete',
          confirmed: true,
        }),
      }),
    )
    expect(bulkCommentDel.status).toBe(200)
    expect(await MovieComment.countDocuments({ reviewId: review._id })).toBe(0)

    const archiveMovieRes = await adminCinemaDeletePost(
      new NextRequest('http://localhost/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'movie',
          ids: [movie._id],
          mode: 'archive',
          confirmed: true,
        }),
      }),
    )
    expect(archiveMovieRes.status).toBe(200)
    expect(await MovieInterest.countDocuments({ movieId: movie._id })).toBe(1)

    const permDeleteMovieRes = await adminCinemaDeletePost(
      new NextRequest('http://localhost/api/admin/cinema/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entityType: 'movie',
          ids: [movie._id],
          mode: 'delete',
          confirmed: true,
        }),
      }),
    )
    expect(permDeleteMovieRes.status).toBe(200)
    expect(await CinemaMovie.countDocuments({ _id: movie._id })).toBe(0)
    expect(await MovieInterest.countDocuments({ movieId: movie._id })).toBe(0)
    expect(await MovieReview.countDocuments({ movieId: movie._id })).toBe(0)
    expect(await CinemaAuditLog.countDocuments({ action: 'movie.deleted' })).toBe(1)
  })

  it('populates Box Office Select Movie from upcoming & released movies, supports search, quick-add movie, and saving Box Office record', async () => {
    currentAdmin = {
      adminId: 'admin-1',
      email: 'admin@lifeflow.app',
      name: 'Super Admin',
      role: 'super_admin',
    }

    await adminCinemaMoviesPost(
      new NextRequest('http://localhost/api/admin/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Kalki 2898 AD Part 2',
          language: 'Telugu',
          industry: 'Tollywood',
          releaseDate: '2027-11-12',
          releaseStatus: 'upcoming',
        }),
      }),
    )

    const releasedRes = await adminCinemaMoviesPost(
      new NextRequest('http://localhost/api/admin/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Pushpa 2 The Rule',
          language: 'Telugu',
          industry: 'Tollywood',
          releaseDate: '2024-12-05',
          releaseStatus: 'released',
        }),
      }),
    )
    const releasedMovie = (await releasedRes.json()).item

    const listRes = await adminCinemaMoviesGet(
      new NextRequest('http://localhost/api/admin/cinema/movies?limit=200'),
    )
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.items.length).toBeGreaterThanOrEqual(2)
    expect(listJson.items.some((m: { releaseStatus: string }) => m.releaseStatus === 'upcoming')).toBe(true)
    expect(listJson.items.some((m: { releaseStatus: string }) => m.releaseStatus === 'released')).toBe(true)

    const searchRes = await adminCinemaMoviesGet(
      new NextRequest('http://localhost/api/admin/cinema/movies?limit=200&q=Pushpa'),
    )
    const searchJson = await searchRes.json()
    expect(searchJson.items).toHaveLength(1)
    expect(searchJson.items[0].title).toBe('Pushpa 2 The Rule')

    const boRes = await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: releasedMovie._id,
          amount: 1_750_000_000,
          currency: 'INR',
          territory: 'worldwide',
          period: 'total',
          budget: 450_000_000,
          reportingDate: '2026-12-20',
          sourceName: 'Sacnilk',
          verificationStatus: 'verified',
        }),
      }),
    )
    expect(boRes.status).toBe(201)
    const boCreated = (await boRes.json()).item

    // INR Crores formatting check
    expect(formatBoxOfficeAmount(51_000_000, 'INR')).toBe('₹5.10 Cr')

    // Reject negative amount
    const negRes = await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: releasedMovie._id,
          amount: -100,
          currency: 'INR',
          territory: 'domestic',
          period: 'today',
          reportingDate: '2026-12-20',
          sourceName: 'Sacnilk',
          verificationStatus: 'estimate',
        }),
      }),
    )
    expect(negRes.status).toBe(400)

    // Reject duplicate movie + territory + period + same reportingDate (409)
    const dupRes = await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: releasedMovie._id,
          amount: 1_800_000_000,
          currency: 'INR',
          territory: 'worldwide',
          period: 'total',
          reportingDate: '2026-12-20',
          sourceName: 'Sacnilk',
          verificationStatus: 'verified',
        }),
      }),
    )
    expect(dupRes.status).toBe(409)

    // Allow separate reportingDate to preserve history
    const histRes = await adminBoxOfficePost(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: releasedMovie._id,
          amount: 1_820_000_000,
          currency: 'INR',
          territory: 'worldwide',
          period: 'total',
          reportingDate: '2026-12-21',
          sourceName: 'Sacnilk',
          verificationStatus: 'verified',
        }),
      }),
    )
    expect(histRes.status).toBe(201)

    // Edit existing record
    const editRes = await adminBoxOfficePatch(
      new NextRequest('http://localhost/api/admin/cinema/box-office', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: boCreated._id,
          amount: 1_760_000_000,
        }),
      }),
    )
    expect(editRes.status).toBe(200)
    expect((await editRes.json()).item.amount).toBe(1_760_000_000)
  })
})
