import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { academicGradeSchema } from '@/lib/academic/validations'
import {
  DEFAULT_GRADE_SCALE_10,
  calculateWeightedGpa,
  resolveGradeFromPercentage,
  type GradeRecordLike,
} from '@/lib/academic/engine'
import { serializeDoc } from '@/lib/academic/server'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicSemester from '@/models/AcademicSemester'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const [allGrades, semesters, inst] = await Promise.all([
      AcademicGrade.find({ userId }).sort({ createdAt: 1 }).lean(),
      AcademicSemester.find({ userId }).sort({ createdAt: 1 }).lean(),
      AcademicInstitution.findOne({ userId, isCurrent: true }).lean(),
    ])

    const serialized = allGrades.map(serializeDoc) as unknown as Array<GradeRecordLike & { _id: string }>
    const overallCgpa = calculateWeightedGpa(serialized)

    const semesterBreakdown = semesters.map((sem) => {
      const sid = sem._id.toString()
      const semGrades = serialized.filter((g) => g.semesterId === sid)
      return {
        semesterId: sid,
        semesterName: sem.name,
        academicYear: sem.academicYear,
        ...calculateWeightedGpa(semGrades),
      }
    })

    const filteredGrades =
      semesterId && isValidObjectId(semesterId)
        ? serialized.filter((g) => g.semesterId === semesterId)
        : serialized

    return NextResponse.json({
      grades: filteredGrades,
      overallCgpa,
      semesterBreakdown,
      maxGpaScale: inst?.maxGpaScale ?? 10,
      gradeScale: inst?.gradeScale?.length ? inst.gradeScale : DEFAULT_GRADE_SCALE_10,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load GPA data' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = academicGradeSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const data = parsed.data
    if (!isValidObjectId(data.semesterId)) {
      return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const [sem, inst] = await Promise.all([
      AcademicSemester.findOne({ _id: data.semesterId, userId }),
      AcademicInstitution.findOne({ userId, isCurrent: true }).lean(),
    ])
    if (!sem) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })

    let gradeLetter = data.gradeLetter
    let gradePoints = data.gradePoints
    if (
      !gradeLetter &&
      typeof data.marksObtained === 'number' &&
      typeof data.maxMarks === 'number' &&
      data.maxMarks > 0
    ) {
      const pct = (data.marksObtained / data.maxMarks) * 100
      const resolved = resolveGradeFromPercentage(
        pct,
        inst?.gradeScale?.length ? inst.gradeScale : DEFAULT_GRADE_SCALE_10,
      )
      gradeLetter = resolved.letter
      if (gradePoints === 0) gradePoints = resolved.points
    }

    const created = await AcademicGrade.create({
      ...data,
      subjectId: data.subjectId && isValidObjectId(data.subjectId) ? data.subjectId : null,
      gradeLetter,
      gradePoints,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ grade: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to save grade' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

    const parsed = academicGradeSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const updated = await AcademicGrade.findOneAndUpdate(
      { _id: id, userId },
      { $set: parsed.data, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    if (!updated) return NextResponse.json({ error: 'Grade not found' }, { status: 404 })
    return NextResponse.json({ grade: serializeDoc(updated) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update grade' }, { status: 500 })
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
    const removed = await AcademicGrade.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete grade' }, { status: 500 })
  }
}
