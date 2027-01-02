import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import CinemaMovie from '@/models/entertainment/CinemaMovie'
import MovieInterest from '@/models/entertainment/MovieInterest'
import { syncMovieInterestCounters } from '@/lib/entertainment/cinema-audit'

export const dynamic = 'force-dynamic'

const interestSchema = z.object({
  interestType: z.enum(['interested', 'not_interested', 'clear']),
  notifyOnRelease: z.boolean().optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ movieId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { movieId } = await context.params
    const body = await req.json().catch(() => null)
    const parsed = interestSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const query = mongoose.Types.ObjectId.isValid(movieId)
      ? { $or: [{ _id: new mongoose.Types.ObjectId(movieId) }, { slug: movieId }], enabled: true }
      : { slug: movieId, enabled: true }

    const movie = await CinemaMovie.findOne(query).select('_id slug').lean()
    if (!movie) {
      return NextResponse.json({ error: 'Movie not found.' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    let savedInterest: { interestType: string | null; notifyOnRelease: boolean } = {
      interestType: null,
      notifyOnRelease: false,
    }

    if (parsed.data.interestType === 'clear') {
      await MovieInterest.deleteOne({ userId: uid, movieId: movie._id })
    } else {
      const updateSet: Record<string, unknown> = {
        movieSlug: movie.slug,
        interestType: parsed.data.interestType,
      }
      if (typeof parsed.data.notifyOnRelease === 'boolean') {
        updateSet.notifyOnRelease = parsed.data.notifyOnRelease
      } else if (parsed.data.interestType === 'not_interested') {
        updateSet.notifyOnRelease = false
      }

      const doc = await MovieInterest.findOneAndUpdate(
        { userId: uid, movieId: movie._id },
        {
          $set: updateSet,
          $setOnInsert: {
            userId: uid,
            movieId: movie._id,
            ...(!('notifyOnRelease' in updateSet) ? { notifyOnRelease: false } : {}),
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean()

      savedInterest = {
        interestType: doc?.interestType ?? parsed.data.interestType,
        notifyOnRelease: Boolean(doc?.notifyOnRelease),
      }
    }

    const counts = await syncMovieInterestCounters(movie._id, movie.slug)

    return NextResponse.json({
      ...savedInterest,
      ...counts,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
