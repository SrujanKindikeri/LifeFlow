import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { DEFAULT_GRADE_SCALE_4, DEFAULT_GRADE_SCALE_10 } from '@/lib/academic/engine'
import { serializeDoc } from '@/lib/academic/server'
import {
  dispatchVerificationEmailAndInApp,
  notifyAcademicReviewersOfSubmission,
} from '@/lib/academic/verification-notifications'
import { createSubmissionRecordFromProfile } from '@/lib/academic/submission-records'
import {
  academicProfileCompleteSchema,
  academicProfileDraftSchema,
  academicSemesterSchema,
  previousAcademicRecordSchema,
} from '@/lib/academic/validations'
import AcademicInstitution from '@/models/AcademicInstitution'
import { assertStudentUploadAllowed, isProfileLocked } from '@/lib/academic/submission-lock'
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

function sanitizeStudentProfileView(serialized: Record<string, unknown> | null) {
  if (!serialized) return null
  const copy = { ...serialized }
  delete copy.internalAdminNotes
  return copy
}

const VERIFICATION_SENSITIVE_FIELDS = [
  'fullName',
  'enrollmentNumber',
  'universityName',
  'degree',
  'department',
  'branch',
  'idCardFrontDocId',
  'cvVaultDocId',
] as const

function hasVerificationSensitiveChanges(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): boolean {
  for (const field of VERIFICATION_SENSITIVE_FIELDS) {
    if (incoming[field] === undefined) continue
    const prevVal = existing[field] ? String(existing[field]).trim() : ''
    const nextVal = incoming[field] ? String(incoming[field]).trim() : ''
    if (prevVal !== nextVal) return true
  }
  return false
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

    const serializedProfile = profileDoc
      ? {
          ...sanitizeStudentProfileView(serializeDoc(profileDoc)),
          profileLocked:
            typeof profileDoc.profileLocked === 'boolean'
              ? profileDoc.profileLocked
              : (profileDoc.verificationStatus || 'not_submitted') !== 'not_submitted',
        }
      : null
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
    if (existing && isProfileLocked(existing)) {
      return NextResponse.json(
        { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
        { status: 403 },
      )
    }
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
    delete updateFields.verificationStatus
    delete updateFields.submissionVersion
    delete updateFields.verifiedVersion
    delete updateFields.reviewedAt
    delete updateFields.reviewedByAdminId
    delete updateFields.verificationHistory
    delete updateFields.internalAdminNotes
    delete updateFields.correctionItems
    delete updateFields.assignedReviewerId
    delete updateFields.assignedReviewerName
    delete updateFields.profileLocked
    delete updateFields.profileLockedAt
    delete updateFields.profileLockedByAdminId
    delete updateFields.profileLockedByAdminName
    delete updateFields.profileLockReason

    if (
      existing &&
      existing.verificationStatus === 'verified' &&
      hasVerificationSensitiveChanges(existing.toObject() as unknown as Record<string, unknown>, updateFields)
    ) {
      updateFields.verificationStatus = 'pending_verification'
      updateFields.verifiedVersion = null
      updateFields.verificationHistory = [
        ...(existing.verificationHistory ?? []),
        {
          status: 'pending_verification',
          previousStatus: 'verified',
          profileVersion: existing.submissionVersion ?? 1,
          actionByRole: 'student',
          actorId: userId,
          actorName: String(updateFields.fullName ?? existing.fullName),
          reason: 'Verification-sensitive profile details were updated',
          at: now,
        },
      ]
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

    const serializedProfile = sanitizeStudentProfileView(serializeDoc(profile))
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

    if (action === 'submit_for_verification' || action === 'resubmit') {
      if (['pending', 'under_review', 'resubmitted'].includes(profile.verificationStatus)) {
        return NextResponse.json(
          { error: 'Your Academic Profile is already submitted and awaiting review.' },
          { status: 409 },
        )
      }
      const lock = await assertStudentUploadAllowed(profile)
      if (!lock.allowed) {
        return NextResponse.json({ error: lock.reason, code: 'SUBMISSION_LOCKED' }, { status: 403 })
      }

      const missingFields: string[] = []
      if (!profile.fullName?.trim()) missingFields.push('Full Name')
      if (!profile.enrollmentNumber?.trim()) missingFields.push('Enrollment Number')
      if (!profile.universityName?.trim()) missingFields.push('University Name')
      if (!profile.degree?.trim()) missingFields.push('Degree / Course')
      if (!profile.department?.trim()) missingFields.push('Department / Branch')
      if (!profile.idCardFrontDocId && !profile.cvVaultDocId) {
        missingFields.push('Supporting Document (Student ID Card or CV)')
      }

      if (missingFields.length > 0) {
        return NextResponse.json(
          {
            error: `Please complete required information before submitting: ${missingFields.join(', ')}.`,
            missingFields,
          },
          { status: 400 },
        )
      }

      const prevStatus = profile.verificationStatus
      const isResubmission = prevStatus === 'changes_requested' || prevStatus === 'rejected'
      const nextStatus = isResubmission ? 'resubmitted' : 'pending'
      const nextVersion = (profile.submissionVersion ?? 0) + 1
      const now = new Date()

      // Validate that requested correction items have been addressed on resubmission
      if (prevStatus === 'changes_requested' && profile.correctionItems && profile.correctionItems.length > 0) {
        const unaddressed: string[] = []
        for (const item of profile.correctionItems) {
          if (item.field === 'profile_photo') {
            if (!profile.profilePhotoDocId || (item.previousValue && String(profile.profilePhotoDocId) === item.previousValue)) {
              unaddressed.push(`${item.label} (upload a replacement profile photograph)`)
            }
          } else if (item.field === 'resume') {
            if (!profile.cvVaultDocId || (item.previousValue && String(profile.cvVaultDocId) === item.previousValue)) {
              unaddressed.push(`${item.label} (upload a replacement CV)`)
            }
          } else if (item.field === 'id_card_front') {
            if (!profile.idCardFrontDocId || (item.previousValue && String(profile.idCardFrontDocId) === item.previousValue)) {
              unaddressed.push(`${item.label} (upload a replacement image)`)
            }
          } else if (item.field === 'id_card_back') {
            if (!profile.idCardBackDocId || (item.previousValue && String(profile.idCardBackDocId) === item.previousValue)) {
              unaddressed.push(`${item.label} (upload a replacement image)`)
            }
          } else if (item.field.startsWith('supporting:')) {
            const sid = item.field.replace('supporting:', '')
            const sd = (profile.supportingDocuments ?? []).find((x) => x.id === sid)
            const curVal = sd ? `${sd.originalFilename} (v${sd.version ?? 1})` : ''
            if (!sd || (item.previousValue && curVal === item.previousValue)) {
              unaddressed.push(`${item.label} (upload an updated document)`)
            }
          } else {
            const val = (profile as unknown as Record<string, unknown>)[item.field]
            if (val === undefined || val === null || String(val).trim() === '') {
              unaddressed.push(item.label)
            }
          }
        }
        if (unaddressed.length > 0) {
          return NextResponse.json(
            {
              error: `Please address all requested corrections before resubmitting: ${unaddressed.join(', ')}.`,
              unaddressedItems: unaddressed,
            },
            { status: 400 },
          )
        }
      }

      if (profile.reuploadRequest && !profile.reuploadRequest.fulfilledAt) {
        const missingReuploads: string[] = []
        const keys = profile.reuploadRequest.requiredDocKeys ?? []
        if (keys.includes('photo') && !profile.profilePhotoDocId) missingReuploads.push('Profile Photograph')
        if (keys.includes('resume') && !profile.cvVaultDocId) missingReuploads.push('CV / Resume')
        if (keys.includes('id_front') && !profile.idCardFrontDocId) missingReuploads.push('Student ID Card (Front)')
        if (keys.includes('id_back') && !profile.idCardBackDocId) missingReuploads.push('Student ID Card (Back)')
        if (missingReuploads.length > 0) {
          return NextResponse.json(
            {
              error: `Please upload all requested replacement documents before resubmitting: ${missingReuploads.join(', ')}.`,
              unaddressedItems: missingReuploads,
            },
            { status: 400 },
          )
        }
        profile.reuploadRequest = {
          ...profile.reuploadRequest,
          fulfilledAt: now,
        }
      }

      profile.verificationStatus = nextStatus
      profile.submissionVersion = nextVersion
      profile.submittedAt = now
      profile.correctionsRequired = undefined
      if (profile.correctionItems && profile.correctionItems.length > 0) {
        for (const item of profile.correctionItems) {
          item.resolved = true
          item.resolvedAt = now
          if (item.field === 'profile_photo') item.newValue = String(profile.profilePhotoDocId ?? '')
          else if (item.field === 'resume') item.newValue = String(profile.cvVaultDocId ?? '')
          else if (item.field === 'id_card_front') item.newValue = String(profile.idCardFrontDocId ?? '')
          else if (item.field === 'id_card_back') item.newValue = String(profile.idCardBackDocId ?? '')
          else if (item.field.startsWith('supporting:')) {
            const sid = item.field.replace('supporting:', '')
            const sd = (profile.supportingDocuments ?? []).find((x) => x.id === sid)
            item.newValue = sd ? `${sd.originalFilename} (v${sd.version ?? 1})` : ''
          } else {
            const val = (profile as unknown as Record<string, unknown>)[item.field]
            item.newValue = val !== undefined && val !== null ? String(val).slice(0, 400) : ''
          }
        }
      }
      if (profile.lastCorrectionRequest) {
        profile.lastCorrectionRequest = {
          ...profile.lastCorrectionRequest,
          resubmittedAt: now,
        }
      }
      if (profile.submittedSnapshot) {
        profile.previousSubmittedSnapshot = profile.submittedSnapshot
      }

      // Sync documentReviews with submitted documents; reset status to not_reviewed if file changed
      const existingReviews = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))
      const syncedReviews: NonNullable<IAcademicProfile['documentReviews']> = []
      const syncDocReview = (
        docKey: string,
        docType: 'resume' | 'id_card_front' | 'id_card_back' | IAcademicProfile['supportingDocuments'][number]['docType'],
        label: string,
        vaultId?: string | null,
      ) => {
        if (!vaultId) return
        const prev = existingReviews.get(docKey)
        if (prev && prev.vaultDocumentId === vaultId && prev.status !== 'correction_required') {
          syncedReviews.push(prev)
        } else {
          syncedReviews.push({
            docKey,
            docType,
            label,
            vaultDocumentId: vaultId,
            status: 'not_reviewed',
          })
        }
      }

      if (profile.profilePhotoDocId) syncDocReview('profile_photo', 'profile_photo', 'Profile Photograph', String(profile.profilePhotoDocId))
      if (profile.cvVaultDocId) syncDocReview('resume', 'resume', 'Resume / CV', String(profile.cvVaultDocId))
      if (profile.idCardFrontDocId) syncDocReview('id_card_front', 'id_card_front', 'Student ID Card (Front)', String(profile.idCardFrontDocId))
      if (profile.idCardBackDocId) syncDocReview('id_card_back', 'id_card_back', 'Student ID Card (Back)', String(profile.idCardBackDocId))
      for (const sd of profile.supportingDocuments ?? []) {
        syncDocReview(`supporting:${sd.id}`, sd.docType, sd.label, String(sd.vaultDocumentId))
      }
      profile.documentReviews = syncedReviews
      profile.verificationChecklist = {
        profileInfoReviewed: false,
        academicDetailsReviewed: false,
      }
      profile.submittedSnapshot = {
        submissionVersion: nextVersion,
        submittedAt: now,
        fullName: profile.fullName,
        enrollmentNumber: profile.enrollmentNumber,
        universityName: profile.universityName,
        collegeName: profile.collegeName,
        campus: profile.campus,
        country: profile.country,
        state: profile.state,
        city: profile.city,
        degree: profile.degree,
        department: profile.department,
        branch: profile.branch,
        specialization: profile.specialization,
        admissionYear: profile.admissionYear,
        expectedGraduationYear: profile.expectedGraduationYear,
        academicYear: profile.academicYear,
        currentSemester: profile.currentSemester,
        sectionOrBatch: profile.sectionOrBatch,
        studentStatus: profile.studentStatus,
        gradingSystem: profile.gradingSystem,
        maxGpaScale: profile.maxGpaScale,
        profilePhotoDocId: profile.profilePhotoDocId ?? null,
        cvVaultDocId: profile.cvVaultDocId ?? null,
        idCardFrontDocId: profile.idCardFrontDocId ?? null,
        idCardBackDocId: profile.idCardBackDocId ?? null,
        supportingDocuments: profile.supportingDocuments ?? [],
        previousRecords: profile.previousRecords ?? [],
      }

      profile.verificationHistory = [
        ...(profile.verificationHistory ?? []),
        {
          status: nextStatus,
          previousStatus: prevStatus,
          profileVersion: nextVersion,
          actionByRole: 'student',
          actorId: userId,
          actorName: profile.fullName,
          at: now,
        },
      ]
      profile.profileLocked = true
      profile.profileLockedAt = now
      profile.profileLockReason = 'Locked after academic verification submission'
      profile.serverRevision += 1
      await profile.save()
      await createSubmissionRecordFromProfile({
        profile,
        actorId: userId,
        statusAtSubmission: nextStatus,
        now,
      })

      const ackTitle = isResubmission ? 'Academic Profile Resubmitted' : 'Academic Profile Submitted for Verification'
      const ackMsg = isResubmission
        ? `Your updated Academic Profile (v${nextVersion}) has been resubmitted for verification.`
        : `Your Academic Profile (v${nextVersion}) has been submitted and is pending verification.`

      await Promise.all([
        dispatchVerificationEmailAndInApp({
          userId,
          lifeFlowId,
          logType: isResubmission ? 'ACADEMIC_VERIFICATION_RESUBMITTED' : 'ACADEMIC_VERIFICATION_SUBMITTED',
          eventKey: `v${nextVersion}`,
          title: ackTitle,
          message: ackMsg,
          emailText: `Hello ${profile.fullName},\n\n${ackMsg}\n\nYou will receive an email once an academic reviewer updates your verification status.`,
          emailHtml: `<div style="font-family:sans-serif;line-height:1.5"><h2>${ackTitle}</h2><p>Hello <strong>${profile.fullName}</strong>,</p><p>${ackMsg}</p></div>`,
        }),
        notifyAcademicReviewersOfSubmission({
          studentLifeFlowId: lifeFlowId,
          studentName: profile.fullName,
          version: nextVersion,
          isResubmission,
          assignedReviewerId: profile.assignedReviewerId ?? null,
        }),
      ])

      return NextResponse.json({
        profile: sanitizeStudentProfileView(serializeDoc(profile)),
      })
    }

    if (action === 'update_details') {
      if (isProfileLocked(profile)) {
        return NextResponse.json(
          { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
          { status: 403 },
        )
      }
      const parsed = academicProfileDraftSchema.partial().safeParse(body.data)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }
      const rawKeys = new Set(Object.keys((body.data ?? {}) as Record<string, unknown>))
      const safeData: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(parsed.data as Record<string, unknown>)) {
        if (rawKeys.has(k)) safeData[k] = v
      }
      delete safeData.verificationStatus
      delete safeData.submissionVersion
      delete safeData.verifiedVersion
      delete safeData.reviewedAt
      delete safeData.reviewedByAdminId
      delete safeData.verificationHistory
      delete safeData.internalAdminNotes
      delete safeData.correctionItems
      delete safeData.assignedReviewerId
      delete safeData.assignedReviewerName

      const sensitiveChanged =
        profile.verificationStatus === 'verified' &&
        hasVerificationSensitiveChanges(profile.toObject() as unknown as Record<string, unknown>, safeData)

      Object.assign(profile, safeData)
      if (sensitiveChanged) {
        const now = new Date()
        profile.verificationStatus = 'pending'
        profile.verifiedVersion = null
        profile.verificationHistory = [
          ...(profile.verificationHistory ?? []),
          {
            status: 'pending',
            previousStatus: 'verified',
            profileVersion: profile.submissionVersion ?? 1,
            actionByRole: 'student',
            actorId: userId,
            actorName: profile.fullName,
            reason: 'Verification-sensitive profile details updated; re-verification required',
            at: now,
          },
        ]
      }
      profile.serverRevision += 1
      await profile.save()
      await syncFoundationForProfile(userId, lifeFlowId, profile)
      const serializedProfile = sanitizeStudentProfileView(serializeDoc(profile))
      return NextResponse.json({
        profile: serializedProfile,
        idCards: await resolveIdCardMeta(userId, serializedProfile),
      })
    }

    if (action === 'change_institution') {
      if (isProfileLocked(profile)) {
        return NextResponse.json(
          { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
          { status: 403 },
        )
      }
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
      if (isProfileLocked(profile)) {
        return NextResponse.json(
          { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
          { status: 403 },
        )
      }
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
    console.error('[academic profile PATCH]', error)
    return NextResponse.json({ error: 'Failed to update academic profile' }, { status: 500 })
  }
}
