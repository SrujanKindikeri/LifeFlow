import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { studySessionSchema } from '@/lib/academic/validations'
import { summarizeStudyAnalytics, type StudySessionLike } from '@/lib/academic/engine'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import AcademicSubject from '@/models/AcademicSubject'
import StudySession from '@/models/StudySession'
import User from '@/models/User'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const user = await User.findById(userId).select('timezone').lean()
    const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
    const semesterId = req.nextUrl.searchParams.get('semesterId')

    const [sessions, subjects] = await Promise.all([
      StudySession.find({ userId }).sort({ date: -1, createdAt: -1 }).limit(300).lean(),
      AcademicSubject.find(semesterId && isValidObjectId(semesterId) ? { userId, semesterId } : { userId }).lean(),
    ])

    const serialized = sessions.map(serializeDoc)
    const analytics = summarizeStudyAnalytics(
      serialized as unknown as StudySessionLike[],
      subjects.map((s) => ({ _id: s._id.toString(), name: s.name, code: s.code })),
      todayYmd,
    )

    return NextResponse.json({ sessions: serialized, analytics })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load study sessions' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = studySessionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const data = parsed.data
    await connectDB()

    let resolvedSubjectName = data.subjectName
    if (data.subjectId && isValidObjectId(data.subjectId)) {
      const sub = await AcademicSubject.findOne({ _id: data.subjectId, userId }).select('name').lean()
      if (!sub) return NextResponse.json({ error: 'Subject not found' }, { status: 404 })
      resolvedSubjectName = sub.name
    }

    const created = await StudySession.create({
      ...data,
      semesterId: data.semesterId && isValidObjectId(data.semesterId) ? data.semesterId : null,
      subjectId: data.subjectId && isValidObjectId(data.subjectId) ? data.subjectId : null,
      subjectName: resolvedSubjectName || 'General Study',
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ session: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to save study session' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    await connectDB()
    const removed = await StudySession.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'studySession', entityId: id })
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete study session' }, { status: 500 })
  }
}
