import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { DEFAULT_GRADE_SCALE_4, DEFAULT_GRADE_SCALE_10 } from '@/lib/academic/engine'
import { serializeDoc } from '@/lib/academic/server'
import {
  academicProfileCompleteSchema,
  academicProfileDraftSchema,
  academicSemesterSchema,
  previousAcademicRecordSchema,
} from '@/lib/academic/validations'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicProfile, { type IAcademicProfile } from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import IndianInstitution from '@/models/IndianInstitution'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

function buildInstitutionDisplayName(universityName: string, collegeName?: string): string {
  const uni = universityName.trim()
  const col = (collegeName ?? '').trim()
  if (col && col.toLowerCase() !== uni.toLowerCase()) {
    return `${col} (${uni})`
  }
  return uni || col || 'My Institution'
}

function getGradeScaleForSystem(gradingSystem: string, maxGpaScale: number) {
  if (gradingSystem === 'cgpa_4' || maxGpaScale === 4) return DEFAULT_GRADE_SCALE_4
  return DEFAULT_GRADE_SCALE_10
}

async function resolveIdCardMeta(userId: string, profile: Record<string, unknown> | null) {
  if (!profile) return { front: null, back: null }
  const frontId = profile.idCardFrontDocId ? String(profile.idCardFrontDocId) : null
  const backId = profile.idCardBackDocId ? String(profile.idCardBackDocId) : null
  const ids = [frontId, backId].filter((id): id is string => Boolean(id && isValidObjectId(id)))
  if (ids.length === 0) return { front: null, back: null }

  const docs = await VaultDocument.find({ _id: { $in: ids }, userId, deleted: false })
    .select('_id title originalFilename mimeType extension sizeBytes updatedAt')
    .lean()
  const map = new Map(docs.map((d) => [String(d._id), serializeDoc(d)]))
  return {
    front: frontId ? (map.get(frontId) ?? null) : null,
    back: backId ? (map.get(backId) ?? null) : null,
  }
}

async function syncFoundationForProfile(
  userId: string,
  lifeFlowId: string,
  profile: IAcademicProfile,
) {
  const instName = buildInstitutionDisplayName(profile.universityName, profile.collegeName)
  const scale = getGradeScaleForSystem(profile.gradingSystem, profile.maxGpaScale)

  let inst =
    profile.currentInstitutionId && isValidObjectId(profile.currentInstitutionId)
      ? await AcademicInstitution.findOne({ _id: profile.currentInstitutionId, userId })
      : null

  if (!inst && instName) {
    inst = await AcademicInstitution.findOne({ userId, isCurrent: true })
  }

  if (inst) {
    inst.name = instName
    inst.department = profile.department || inst.department
    inst.program = profile.degree || inst.program
    inst.enrollmentNumber = profile.enrollmentNumber || inst.enrollmentNumber
    inst.maxGpaScale = profile.maxGpaScale || inst.maxGpaScale
    inst.attendanceTargetPercent = profile.attendanceTargetPercent || inst.attendanceTargetPercent
    if (profile.academicYear && !inst.academicYears.includes(profile.academicYear)) {
      inst.academicYears = [...inst.academicYears, profile.academicYear]
    }
    inst.isCurrent = true
    await inst.save()
  } else {
    await AcademicInstitution.updateMany({ userId }, { $set: { isCurrent: false } })
    inst = await AcademicInstitution.create({
      userId,
      lifeFlowId,
      name: instName,
      department: profile.department,
      program: profile.degree,
      courseDurationYears: Math.max(1, Math.min(12, (profile.expectedGraduationYear || 2028) - (profile.admissionYear || 2024))),
      enrollmentNumber: profile.enrollmentNumber,
      academicYears: profile.academicYear ? [profile.academicYear] : [],
      isCurrent: true,
      attendanceTargetPercent: profile.attendanceTargetPercent || 75,
      countExcusedAsPresent: false,
      maxGpaScale: profile.maxGpaScale || 10,
      gradeScale: scale,
    })
  }

  let sem =
    profile.currentSemesterId && isValidObjectId(profile.currentSemesterId)
      ? await AcademicSemester.findOne({ _id: profile.currentSemesterId, userId })
      : null

  if (!sem && profile.academicYear && profile.currentSemester) {
    sem = await AcademicSemester.findOne({
      userId,
      academicYear: profile.academicYear,
      name: profile.currentSemester,
    })
  }

  if (sem) {
    sem.institutionId = inst._id
    sem.academicYear = profile.academicYear || sem.academicYear
    sem.name = profile.currentSemester || sem.name
    sem.isActive = true
    sem.status = 'active'
    await sem.save()
  } else if (profile.academicYear && profile.currentSemester) {
    await AcademicSemester.updateMany({ userId }, { $set: { isActive: false } })
    sem = await AcademicSemester.create({
      userId,
      lifeFlowId,
      institutionId: inst._id,
      academicYear: profile.academicYear,
      name: profile.currentSemester,
      status: 'active',
      isActive: true,
    })
  }

  profile.currentInstitutionId = inst._id
  if (sem) profile.currentSemesterId = sem._id
  await profile.save()
  return { institution: inst, semester: sem }
}

export async function GET() {
  try {
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const [profileDoc, existingInst, existingSem] = await Promise.all([
      AcademicProfile.findOne({ userId }).lean(),
      AcademicInstitution.findOne({ userId, isCurrent: true }).lean(),
      AcademicSemester.findOne({ userId, isActive: true }).lean(),
    ])

    const serializedProfile = profileDoc ? serializeDoc(profileDoc) : null
    const idCards = await resolveIdCardMeta(userId, serializedProfile)

    return NextResponse.json({
      profile: serializedProfile,
      idCards,
      hasLegacyFoundation: Boolean(existingInst),
      legacyPrefill: existingInst
        ? {
            universityName: existingInst.name,
            department: existingInst.department ?? '',
            degree: existingInst.program ?? '',
            enrollmentNumber: existingInst.enrollmentNumber ?? '',
            maxGpaScale: existingInst.maxGpaScale ?? 10,
            attendanceTargetPercent: existingInst.attendanceTargetPercent ?? 75,
            academicYear: existingSem?.academicYear ?? existingInst.academicYears?.[0] ?? '',
            currentSemester: existingSem?.name ?? '',
          }
        : null,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load academic profile' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const finalize = Boolean(body?.onboardingCompleted)

    const parsed = finalize
      ? academicProfileCompleteSchema.safeParse(body)
      : academicProfileDraftSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const data = parsed.data

    let directoryInstitutionId = null
    let parentUniversityId = null
    let institutionVerified = Boolean(data.institutionVerified)
    let isManualInstitution = Boolean(data.isManualInstitution)

    if (data.directoryInstitutionId && isValidObjectId(data.directoryInstitutionId)) {
      const dirInst = await IndianInstitution.findById(data.directoryInstitutionId).lean()
      if (dirInst) {
        directoryInstitutionId = dirInst._id
        parentUniversityId = dirInst.affiliatedUniversityId ?? null
        institutionVerified = dirInst.verificationStatus !== 'manual_unverified'
        isManualInstitution = dirInst.verificationStatus === 'manual_unverified'
      }
    }

    const existing = await AcademicProfile.findOne({ userId })
    const now = new Date()

    const updateFields: Record<string, unknown> = {
      ...data,
      lifeFlowId,
      directoryInstitutionId,
      parentUniversityId,
      institutionVerified,
      isManualInstitution,
      onboardingCompleted: finalize ? true : Boolean(existing?.onboardingCompleted),
      completedAt: finalize ? (existing?.completedAt ?? now) : existing?.completedAt ?? null,
    }

    const profile = await AcademicProfile.findOneAndUpdate(
      { userId },
      {
        $set: updateFields,
        $inc: { serverRevision: 1 },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    )

    let foundation = null
    if (finalize) {
      foundation = await syncFoundationForProfile(userId, lifeFlowId, profile)
    }

    const serializedProfile = serializeDoc(profile)
    const idCards = await resolveIdCardMeta(userId, serializedProfile)

    return NextResponse.json({
      profile: serializedProfile,
      idCards,
      institution: foundation?.institution ? serializeDoc(foundation.institution) : null,
      semester: foundation?.semester ? serializeDoc(foundation.semester) : null,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[academic profile PUT]', error)
    return NextResponse.json({ error: 'Failed to save academic profile' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const action = String(body?.action ?? '')
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId })
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found' }, { status: 404 })
    }

    if (action === 'update_details') {
      const parsed = academicProfileDraftSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      Object.assign(profile, parsed.data)
      profile.serverRevision += 1
      await profile.save()
      await syncFoundationForProfile(userId, lifeFlowId, profile)
      const serializedProfile = serializeDoc(profile)
      return NextResponse.json({
        profile: serializedProfile,
        idCards: await resolveIdCardMeta(userId, serializedProfile),
      })
    }

    if (action === 'change_institution') {
      if (!body.confirmChange) {
        return NextResponse.json({ error: 'Institution change confirmation is required' }, { status: 400 })
      }
      const parsed = academicProfileDraftSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      const nextUni = String(parsed.data.universityName ?? '').trim()
      if (!nextUni) {
        return NextResponse.json({ error: 'University name is required' }, { status: 400 })
      }

      // Preserve current institution in history & mark old AcademicInstitution non-current without deleting any records
      if (profile.universityName) {
        profile.institutionHistory.push({
          institutionId: profile.currentInstitutionId ?? null,
          universityName: profile.universityName,
          collegeName: profile.collegeName || undefined,
          state: profile.state || undefined,
          degree: profile.degree || undefined,
          department: profile.department || undefined,
          changedAt: new Date(),
          reason: typeof body.reason === 'string' ? body.reason.slice(0, 240) : 'Institution updated',
        })
      }

      await AcademicInstitution.updateMany({ userId }, { $set: { isCurrent: false } })
      profile.currentInstitutionId = null
      Object.assign(profile, parsed.data)
      if (parsed.data.directoryInstitutionId && isValidObjectId(parsed.data.directoryInstitutionId)) {
        const dirInst = await IndianInstitution.findById(parsed.data.directoryInstitutionId).lean()
        if (dirInst) {
          profile.directoryInstitutionId = dirInst._id
          profile.parentUniversityId = dirInst.affiliatedUniversityId ?? null
          profile.institutionVerified = dirInst.verificationStatus !== 'manual_unverified'
          profile.isManualInstitution = dirInst.verificationStatus === 'manual_unverified'
        }
      }
      profile.serverRevision += 1
      await profile.save()
      await syncFoundationForProfile(userId, lifeFlowId, profile)

      const serializedProfile = serializeDoc(profile)
      return NextResponse.json({
        profile: serializedProfile,
        idCards: await resolveIdCardMeta(userId, serializedProfile),
      })
    }

    if (action === 'add_previous_semester') {
      const parsed = academicSemesterSchema.safeParse({
        ...body.data,
        institutionId: body.data?.institutionId || (profile.currentInstitutionId ? String(profile.currentInstitutionId) : null),
        status: 'completed',
        isActive: false,
      })
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      const dup = await AcademicSemester.findOne({
        userId,
        academicYear: parsed.data.academicYear,
        name: parsed.data.name,
      })
      if (dup) {
        return NextResponse.json({ error: 'This semester already exists in your records' }, { status: 409 })
      }
      const created = await AcademicSemester.create({
        ...parsed.data,
        institutionId:
          parsed.data.institutionId && isValidObjectId(parsed.data.institutionId)
            ? parsed.data.institutionId
            : profile.currentInstitutionId ?? null,
        userId,
        lifeFlowId,
      })
      return NextResponse.json({ semester: serializeDoc(created) }, { status: 201 })
    }

    if (action === 'add_previous_record') {
      const parsed = previousAcademicRecordSchema.safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      profile.previousRecords.push(parsed.data)
      profile.serverRevision += 1
      await profile.save()
      return NextResponse.json({ profile: serializeDoc(profile) })
    }

    if (action === 'remove_previous_record') {
      const recordId = String(body.recordId ?? '')
      profile.previousRecords = profile.previousRecords.filter((r) => r.id !== recordId)
      profile.serverRevision += 1
      await profile.save()
      return NextResponse.json({ profile: serializeDoc(profile) })
    }

    if (action === 'mark_graduated') {
      profile.studentStatus = 'graduated'
      profile.serverRevision += 1
      await profile.save()
      return NextResponse.json({ profile: serializeDoc(profile) })
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update academic profile' }, { status: 500 })
  }
}
