import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { flashcardDeckSchema } from '@/lib/academic/validations'
import { computeNextSm2Schedule } from '@/lib/academic/engine'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import FlashcardDeck from '@/models/FlashcardDeck'
import User from '@/models/User'

export async function GET() {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const user = await User.findById(userId).select('timezone').lean()
    const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')

    const decks = await FlashcardDeck.find({ userId }).sort({ updatedAt: -1 }).lean()
    let totalCards = 0
    let dueCards = 0
    let reviewedCards = 0
    let totalCorrect = 0
    let totalAttempts = 0

    for (const d of decks) {
      for (const c of d.cards ?? []) {
        totalCards++
        if (c.nextReviewDate <= todayYmd) dueCards++
        if ((c.totalReviews ?? 0) > 0) reviewedCards++
        totalCorrect += c.correctReviews ?? 0
        totalAttempts += c.totalReviews ?? 0
      }
    }

    const accuracy = totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0

    return NextResponse.json({
      today: todayYmd,
      decks: decks.map(serializeDoc),
      analytics: { totalCards, dueCards, reviewedCards, accuracy },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load flashcard decks' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = flashcardDeckSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const created = await FlashcardDeck.create({
      ...parsed.data,
      semesterId:
        parsed.data.semesterId && isValidObjectId(parsed.data.semesterId)
          ? parsed.data.semesterId
          : null,
      subjectId:
        parsed.data.subjectId && isValidObjectId(parsed.data.subjectId)
          ? parsed.data.subjectId
          : null,
      userId,
      lifeFlowId,
    })
    return NextResponse.json({ deck: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to create flashcard deck' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const deck = await FlashcardDeck.findOne({ _id: id, userId })
    if (!deck) return NextResponse.json({ error: 'Deck not found' }, { status: 404 })

    // Review action on a specific card using SM-2 spaced repetition
    if (body?.action === 'review' && typeof body?.cardId === 'string') {
      const quality = Number(body.quality ?? 4)
      const user = await User.findById(userId).select('timezone').lean()
      const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
      const nowIso = new Date().toISOString()

      const updatedCards = deck.cards.map((c) => {
        if (c.id !== body.cardId) return c
        const next = computeNextSm2Schedule(
          { repetitions: c.repetitions, intervalDays: c.intervalDays, easeFactor: c.easeFactor },
          quality,
          todayYmd,
        )
        return {
          ...c,
          repetitions: next.repetitions,
          intervalDays: next.intervalDays,
          easeFactor: next.easeFactor,
          nextReviewDate: next.nextReviewDate,
          lastReviewedAt: nowIso,
          totalReviews: (c.totalReviews ?? 0) + 1,
          correctReviews: (c.correctReviews ?? 0) + (quality >= 3 ? 1 : 0),
        }
      })

      const saved = await FlashcardDeck.findOneAndUpdate(
        { _id: id, userId },
        { $set: { cards: updatedCards }, $inc: { serverRevision: 1 } },
        { returnDocument: 'after' },
      )
      return NextResponse.json({ deck: serializeDoc(saved!) })
    }

    const parsed = flashcardDeckSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const updated = await FlashcardDeck.findOneAndUpdate(
      { _id: id, userId },
      { $set: parsed.data, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    return NextResponse.json({ deck: serializeDoc(updated!) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update flashcard deck' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const removed = await FlashcardDeck.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'flashcardDeck', entityId: id })
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete flashcard deck' }, { status: 500 })
  }
}
