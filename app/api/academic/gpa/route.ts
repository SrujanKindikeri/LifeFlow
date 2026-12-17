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
  resolvePointsFromGradeLetter,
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

    if (data.lastMutationId) {
      const existingDup = await AcademicGrade.findOne({ userId, lastMutationId: data.lastMutationId }).lean()
      if (existingDup) {
        return NextResponse.json({ grade: serializeDoc(existingDup), deduplicated: true }, { status: 200 })
      }
    }

    const scale = inst?.gradeScale?.length ? inst.gradeScale : DEFAULT_GRADE_SCALE_10
    const maxMarks = typeof data.maxMarks === 'number' && data.maxMarks > 0 ? data.maxMarks : 100
    const marksObtained = typeof data.marksObtained === 'number' ? data.marksObtained : undefined
    if (typeof marksObtained === 'number' && marksObtained > maxMarks) {
      return NextResponse.json({ error: `Marks (${marksObtained}) cannot exceed max marks (${maxMarks})` }, { status: 400 })
    }

    let gradeLetter = data.gradeLetter?.trim() || undefined
    let gradePoints = typeof data.gradePoints === 'number' ? data.gradePoints : undefined

    if (typeof marksObtained === 'number') {
      const pct = (marksObtained / maxMarks) * 100
      const resolved = resolveGradeFromPercentage(pct, scale)
      gradeLetter = resolved.letter
      gradePoints = resolved.points
    } else if (gradeLetter) {
      const pts = resolvePointsFromGradeLetter(gradeLetter, scale)
      if (pts !== null) gradePoints = pts
    }

    if (typeof gradePoints !== 'number') {
      return NextResponse.json({ error: 'Enter valid marks or select a grade' }, { status: 400 })
    }

    const created = await AcademicGrade.create({
      ...data,
      marksObtained,
      maxMarks: typeof marksObtained === 'number' ? maxMarks : data.maxMarks,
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

    const inst = await AcademicInstitution.findOne({ userId, isCurrent: true }).lean()
    const scale = inst?.gradeScale?.length ? inst.gradeScale : DEFAULT_GRADE_SCALE_10
    const setFields: Record<string, unknown> = { ...parsed.data }
    const unsetFields: Record<string, 1> = {}

    if (parsed.data.marksObtained === null) {
      delete setFields.marksObtained
      unsetFields.marksObtained = 1
      if (parsed.data.gradeLetter) {
        const pts = resolvePointsFromGradeLetter(parsed.data.gradeLetter, scale)
        if (pts !== null) setFields.gradePoints = pts
      }
    } else if (typeof parsed.data.marksObtained === 'number') {
      const maxMarks = typeof parsed.data.maxMarks === 'number' && parsed.data.maxMarks > 0 ? parsed.data.maxMarks : 100
      if (parsed.data.marksObtained > maxMarks) {
        return NextResponse.json({ error: `Marks cannot exceed max marks (${maxMarks})` }, { status: 400 })
      }
      const resolved = resolveGradeFromPercentage((parsed.data.marksObtained / maxMarks) * 100, scale)
      setFields.gradeLetter = resolved.letter
      setFields.gradePoints = resolved.points
      setFields.maxMarks = maxMarks
    } else if (parsed.data.gradeLetter) {
      const pts = resolvePointsFromGradeLetter(parsed.data.gradeLetter, scale)
      if (pts !== null) setFields.gradePoints = pts
    }

    const updateOp: Record<string, unknown> = { $set: setFields, $inc: { serverRevision: 1 } }
    if (Object.keys(unsetFields).length > 0) updateOp.$unset = unsetFields

    const updated = await AcademicGrade.findOneAndUpdate(
      { _id: id, userId },
      updateOp,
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
    const resetTerm = req.nextUrl.searchParams.get('resetTerm') === 'true'
    const semesterId = req.nextUrl.searchParams.get('semesterId') ?? ''
    const id = req.nextUrl.searchParams.get('id') ?? ''

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    if (resetTerm) {
      if (!isValidObjectId(semesterId)) {
        return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
      }
      const sem = await AcademicSemester.findOne({ _id: semesterId, userId })
      if (!sem) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
      const res = await AcademicGrade.deleteMany({ userId, semesterId })
      return NextResponse.json({ message: 'Term reset', deletedCount: res.deletedCount ?? 0 })
    }

    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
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
