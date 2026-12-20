import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import {
  academicInstitutionSchema,
  academicSemesterSchema,
  academicSubjectSchema,
} from '@/lib/academic/validations'
import { DEFAULT_GRADE_SCALE_10 } from '@/lib/academic/engine'
import { serializeDoc } from '@/lib/academic/server'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import { normalizeSubjectCode, normalizeSubjectName } from '@/lib/academic/subject-sync'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const [institutions, semesters, subjects] = await Promise.all([
      AcademicInstitution.find({ userId }).sort({ isCurrent: -1, createdAt: -1 }).lean(),
      AcademicSemester.find({ userId }).sort({ isActive: -1, createdAt: -1 }).lean(),
      AcademicSubject.find(
        semesterId && isValidObjectId(semesterId) ? { userId, semesterId } : { userId },
      )
        .sort({ createdAt: 1 })
        .lean(),
    ])

    return NextResponse.json({
      institutions: institutions.map(serializeDoc),
      semesters: semesters.map(serializeDoc),
      subjects: subjects.map(serializeDoc),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load academic foundation' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const entity = body?.entity as 'institution' | 'semester' | 'subject'
    await connectDB()

    if (entity === 'institution') {
      const parsed = academicInstitutionSchema.safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      if (parsed.data.isCurrent) {
        await AcademicInstitution.updateMany({ userId }, { $set: { isCurrent: false } })
      }
      const created = await AcademicInstitution.create({
        ...parsed.data,
        gradeScale: parsed.data.gradeScale.length > 0 ? parsed.data.gradeScale : DEFAULT_GRADE_SCALE_10,
        userId,
        lifeFlowId,
      })
      return NextResponse.json({ institution: serializeDoc(created) }, { status: 201 })
    }

    if (entity === 'semester') {
      const parsed = academicSemesterSchema.safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      if (parsed.data.isActive) {
        await AcademicSemester.updateMany({ userId }, { $set: { isActive: false } })
      }
      const created = await AcademicSemester.create({
        ...parsed.data,
        institutionId:
          parsed.data.institutionId && isValidObjectId(parsed.data.institutionId)
            ? parsed.data.institutionId
            : null,
        userId,
        lifeFlowId,
      })
      return NextResponse.json({ semester: serializeDoc(created) }, { status: 201 })
    }

    if (entity === 'subject') {
      const parsed = academicSubjectSchema.safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      if (!isValidObjectId(parsed.data.semesterId)) {
        return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
      }
      const sem = await AcademicSemester.findOne({ _id: parsed.data.semesterId, userId })
      if (!sem) {
        return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
      }
      const normalizedCode = normalizeSubjectCode(parsed.data.code)
      const normalizedName = normalizeSubjectName(parsed.data.name)
      const cleanName = parsed.data.name.trim().replace(/\s+/g, ' ')
      const existingList = await AcademicSubject.find({
        userId,
        semesterId: parsed.data.semesterId,
      })
        .select('code name')
        .lean()
      const dup = existingList.find(
        (s) =>
          normalizeSubjectCode(s.code) === normalizedCode ||
          (normalizedName && normalizeSubjectName(s.name) === normalizedName),
      )
      if (dup) {
        return NextResponse.json(
          { error: `Subject ${dup.code} (${dup.name}) already exists in this semester` },
          { status: 409 },
        )
      }
      const created = await AcademicSubject.create({
        ...parsed.data,
        name: cleanName,
        code: normalizedCode,
        userId,
        lifeFlowId,
      })
      return NextResponse.json({ subject: serializeDoc(created) }, { status: 201 })
    }

    return NextResponse.json({ error: 'Invalid entity type' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[academic foundation POST]', error)
    return NextResponse.json({ error: 'Failed to create academic record' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    const entity = body?.entity as 'institution' | 'semester' | 'subject'
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid record ID' }, { status: 400 })
    }
    await connectDB()

    if (entity === 'institution') {
      const parsed = academicInstitutionSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      if (parsed.data.isCurrent) {
        await AcademicInstitution.updateMany({ userId }, { $set: { isCurrent: false } })
      }
      const updated = await AcademicInstitution.findOneAndUpdate(
        { _id: id, userId },
        { $set: parsed.data, $inc: { serverRevision: 1 } },
        { returnDocument: 'after' },
      )
      if (!updated) return NextResponse.json({ error: 'Institution not found' }, { status: 404 })
      return NextResponse.json({ institution: serializeDoc(updated) })
    }

    if (entity === 'semester') {
      const parsed = academicSemesterSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      if (parsed.data.isActive) {
        await AcademicSemester.updateMany({ userId }, { $set: { isActive: false } })
      }
      const updated = await AcademicSemester.findOneAndUpdate(
        { _id: id, userId },
        { $set: parsed.data, $inc: { serverRevision: 1 } },
        { returnDocument: 'after' },
      )
      if (!updated) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
      return NextResponse.json({ semester: serializeDoc(updated) })
    }

    if (entity === 'subject') {
      const parsed = academicSubjectSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      const existing = await AcademicSubject.findOne({ _id: id, userId })
      if (!existing) return NextResponse.json({ error: 'Subject not found' }, { status: 404 })
      const nextCode = parsed.data.code ? parsed.data.code.trim().toUpperCase() : existing.code
      if (nextCode !== existing.code) {
        const dup = await AcademicSubject.findOne({
          userId,
          semesterId: existing.semesterId,
          code: nextCode,
          _id: { $ne: id },
        })
        if (dup) {
          return NextResponse.json(
            { error: `Subject code ${nextCode} already exists in this semester` },
            { status: 409 },
          )
        }
      }
      const updated = await AcademicSubject.findOneAndUpdate(
        { _id: id, userId },
        { $set: { ...parsed.data, code: nextCode }, $inc: { serverRevision: 1 } },
        { returnDocument: 'after' },
      )
      return NextResponse.json({ subject: serializeDoc(updated!) })
    }

    return NextResponse.json({ error: 'Invalid entity type' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update academic record' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const entity = req.nextUrl.searchParams.get('entity')
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()

    if (entity === 'institution') {
      const del = await AcademicInstitution.findOneAndDelete({ _id: id, userId })
      if (!del) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return NextResponse.json({ message: 'Deleted' })
    }
    if (entity === 'semester') {
      const del = await AcademicSemester.findOneAndDelete({ _id: id, userId })
      if (!del) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return NextResponse.json({ message: 'Deleted' })
    }
    if (entity === 'subject') {
      const del = await AcademicSubject.findOneAndDelete({ _id: id, userId })
      if (!del) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return NextResponse.json({ message: 'Deleted' })
    }
    return NextResponse.json({ error: 'Invalid entity' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete academic record' }, { status: 500 })
  }
}
