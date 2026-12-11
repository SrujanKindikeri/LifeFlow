import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { calculateWeightedGpa } from '@/lib/academic/engine'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'
import {
  buildChangesRequestedEmail,
  buildSecureCorrectionLoginLink,
  createCorrectionAccessToken,
  dispatchVerificationEmailAndInApp,
} from '@/lib/academic/verification-notifications'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile, {
  type AcademicDocType,
  type AcademicVerificationStatus,
  type DocumentReviewStatus,
  type ICorrectionItem,
  type ISupportingAcademicDoc,
} from '@/models/AcademicProfile'
import CareerItem from '@/models/CareerItem'
import VaultDocument from '@/models/VaultDocument'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const MANDATORY_DOC_KEYS = new Set(['resume', 'id_card_front', 'id_card_back'])
const BLOCKING_DOC_STATUSES = new Set<DocumentReviewStatus>([
  'invalid',
  'unreadable',
  'missing',
  'correction_required',
])

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'view', { skipActivityUpdate: true })
    await connectDB()

    const { searchParams } = req.nextUrl
    const previewDocId = searchParams.get('previewDocId')
    const profileId = searchParams.get('profileId')
    const isDownload = searchParams.get('download') === '1'

    // Securely stream decrypted document for authorized academic reviewers
    if (previewDocId && profileId) {
      if (!mongoose.Types.ObjectId.isValid(previewDocId) || !mongoose.Types.ObjectId.isValid(profileId)) {
        return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid IDs.' } }, { status: 400 })
      }
      const profile = await AcademicProfile.findById(profileId)
        .select('userId lifeFlowId cvVaultDocId idCardFrontDocId idCardBackDocId cvVersionHistory supportingDocuments submittedSnapshot')
        .lean()
      if (!profile) {
        return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Profile not found.' } }, { status: 404 })
      }

      const snap = profile.submittedSnapshot
      const allowedIds = new Set<string>()
      const addId = (val: unknown) => {
        if (val) allowedIds.add(String(val))
      }
      addId(profile.cvVaultDocId)
      addId(profile.idCardFrontDocId)
      addId(profile.idCardBackDocId)
      for (const v of profile.cvVersionHistory ?? []) addId(v.vaultDocumentId)
      for (const sd of profile.supportingDocuments ?? []) {
        addId(sd.vaultDocumentId)
        for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
      }
      if (snap) {
        addId(snap.cvVaultDocId)
        addId(snap.idCardFrontDocId)
        addId(snap.idCardBackDocId)
        for (const sd of snap.supportingDocuments ?? []) {
          addId(sd.vaultDocumentId)
          for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
        }
      }

      if (!allowedIds.has(previewDocId)) {
        return NextResponse.json(
          { error: { code: 'FORBIDDEN', message: 'Document does not belong to this profile.' } },
          { status: 403 },
        )
      }

      const doc = await VaultDocument.findOne({ _id: previewDocId, userId: profile.userId, deleted: false }).select(
        '+wrappedDek',
      )
      if (!doc || !doc.wrappedDek) {
        return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Document not found.' } }, { status: 404 })
      }

      const encryptedEnvelope = await readEncryptedVaultBlob({
        userId: String(profile.userId),
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      })
      const dek = unwrapDocumentDek(doc.wrappedDek)
      const plaintext = decryptVaultBuffer(encryptedEnvelope, dek)

      await writeAuditLog({
        actor: admin,
        action: isDownload ? 'academic_document_downloaded' : 'academic_document_viewed',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'vault_document', id: previewDocId },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          profileId: String(profile._id),
          mode: isDownload ? 'download' : 'preview',
        },
      })

      return new NextResponse(new Uint8Array(plaintext), {
        status: 200,
        headers: {
          'Content-Type': doc.mimeType,
          'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${encodeURIComponent(doc.originalFilename)}"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const statusParam = searchParams.get('status') || 'all'
    const q = (searchParams.get('q') || '').trim()
    const sortParam = searchParams.get('sort') || 'submittedAt'
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20))
    const skip = (page - 1) * limit

    const filter: Record<string, unknown> = {}
    if (statusParam !== 'all') {
      filter.verificationStatus = statusParam
    }
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [
        { lifeFlowId: rx },
        { fullName: rx },
        { enrollmentNumber: rx },
        { universityName: rx },
        { department: rx },
        { degree: rx },
      ]
    }

    const sortSpec: Record<string, 1 | -1> =
      sortParam === 'updatedAt'
        ? { updatedAt: -1 }
        : sortParam === 'name'
          ? { fullName: 1 }
          : { submittedAt: -1, updatedAt: -1 }

    const [
      rows,
      total,
      notSubmittedCount,
      pendingCount,
      underReviewCount,
      changesRequestedCount,
      resubmittedCount,
      verifiedCount,
      rejectedCount,
    ] = await Promise.all([
      AcademicProfile.find(filter).sort(sortSpec).skip(skip).limit(limit).lean(),
      AcademicProfile.countDocuments(filter),
      AcademicProfile.countDocuments({ verificationStatus: 'not_submitted' }),
      AcademicProfile.countDocuments({ verificationStatus: 'pending_verification' }),
      AcademicProfile.countDocuments({ verificationStatus: 'under_review' }),
      AcademicProfile.countDocuments({ verificationStatus: 'changes_requested' }),
      AcademicProfile.countDocuments({ verificationStatus: 'resubmitted' }),
      AcademicProfile.countDocuments({ verificationStatus: 'verified' }),
      AcademicProfile.countDocuments({ verificationStatus: 'rejected' }),
    ])

    const userIds = rows.map((r) => r.userId)
    const [users, allGrades, allCareerItems] = await Promise.all([
      User.find({ _id: { $in: userIds } }).select('_id email phone publicId name').lean(),
      AcademicGrade.find({ userId: { $in: userIds } }).lean(),
      CareerItem.find({ userId: { $in: userIds }, kind: { $in: ['skill', 'certification'] } })
        .select('userId kind title status')
        .lean(),
    ])

    const userMap = new Map(users.map((u) => [String(u._id), u]))

    const gradesByUser = new Map<string, typeof allGrades>()
    for (const g of allGrades) {
      const uid = String(g.userId)
      const list = gradesByUser.get(uid) ?? []
      list.push(g)
      gradesByUser.set(uid, list)
    }

    const careerByUser = new Map<string, { skills: string[]; certifications: string[]; achievements: string[] }>()
    for (const c of allCareerItems) {
      const uid = String(c.userId)
      const bucket = careerByUser.get(uid) ?? { skills: [], certifications: [], achievements: [] }
      if (c.kind === 'skill') bucket.skills.push(c.title)
      else if (c.kind === 'certification') bucket.certifications.push(c.title)
      careerByUser.set(uid, bucket)
    }

    const docIds = rows
      .flatMap((r) => {
        const snap = r.submittedSnapshot
        const cvId = snap ? snap.cvVaultDocId : r.cvVaultDocId
        const frontId = snap ? snap.idCardFrontDocId : r.idCardFrontDocId
        const backId = snap ? snap.idCardBackDocId : r.idCardBackDocId
        const supIds = (snap ? snap.supportingDocuments : r.supportingDocuments ?? []).map((sd) => sd.vaultDocumentId)
        return [cvId, frontId, backId, ...supIds]
      })
      .filter((id): id is mongoose.Types.ObjectId => Boolean(id))

    const docs =
      docIds.length > 0
        ? await VaultDocument.find({ _id: { $in: docIds }, deleted: false })
            .select('_id originalFilename mimeType sizeBytes updatedAt createdAt')
            .lean()
        : []
    const docMap = new Map(
      docs.map((d) => [
        String(d._id),
        {
          _id: String(d._id),
          originalFilename: d.originalFilename,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          uploadedAt: d.createdAt ?? d.updatedAt,
          updatedAt: d.updatedAt,
        },
      ]),
    )

    const profiles = rows.map((r) => {
      const uid = String(r.userId)
      const u = userMap.get(uid) as { email?: string; phone?: string } | undefined
      const snap = r.submittedSnapshot
      const source = snap ?? r

      const userGrades = gradesByUser.get(uid) ?? []
      let cgpa: number | null = null
      let totalCredits = 0
      if (userGrades.length > 0) {
        const summary = calculateWeightedGpa(
          userGrades.map((g) => ({
            semesterId: String(g.semesterId),
            subjectName: g.subjectName,
            credits: g.credits,
            gradePoints: g.gradePoints,
            gradeLetter: g.gradeLetter,
            includeInGpa: g.includeInGpa,
          })),
        )
        totalCredits = summary.totalCredits
        if (summary.totalCredits > 0) cgpa = summary.gpa
      }

      const career = careerByUser.get(uid) ?? { skills: [], certifications: [], achievements: [] }
      const reviewMap = new Map((r.documentReviews ?? []).map((rev) => [rev.docKey, rev]))

      const documents: Array<{
        docKey: string
        docType: AcademicDocType
        label: string
        vaultDocumentId: string
        originalFilename: string
        mimeType: string
        sizeBytes: number
        uploadedAt: Date | string
        version: number
        isMandatory: boolean
        reviewStatus: DocumentReviewStatus
        reviewReason: string | null
        reviewedByAdminName: string | null
        reviewedAt: Date | string | null
      }> = []

      const pushCoreDoc = (docKey: string, docType: AcademicDocType, label: string, idObj: unknown, version = 1) => {
        if (!idObj) return
        const idStr = String(idObj)
        const meta = docMap.get(idStr)
        if (!meta) return
        const rev = reviewMap.get(docKey)
        documents.push({
          docKey,
          docType,
          label,
          vaultDocumentId: idStr,
          originalFilename: meta.originalFilename,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          uploadedAt: meta.uploadedAt,
          version,
          isMandatory: true,
          reviewStatus: rev?.status ?? 'not_reviewed',
          reviewReason: rev?.reason ?? null,
          reviewedByAdminName: rev?.reviewedByAdminName ?? null,
          reviewedAt: rev?.reviewedAt ?? null,
        })
      }

      pushCoreDoc('resume', 'resume', 'Resume / CV', source.cvVaultDocId, (r.cvVersionHistory ?? []).length || 1)
      pushCoreDoc('id_card_front', 'id_card_front', 'Student ID Card (Front)', source.idCardFrontDocId, 1)
      pushCoreDoc('id_card_back', 'id_card_back', 'Student ID Card (Back)', source.idCardBackDocId, 1)

      for (const sd of (source.supportingDocuments ?? []) as ISupportingAcademicDoc[]) {
        const docKey = `supporting:${sd.id}`
        const rev = reviewMap.get(docKey)
        const idStr = String(sd.vaultDocumentId)
        const meta = docMap.get(idStr)
        documents.push({
          docKey,
          docType: sd.docType,
          label: sd.label,
          vaultDocumentId: idStr,
          originalFilename: meta?.originalFilename ?? sd.originalFilename,
          mimeType: meta?.mimeType ?? sd.mimeType,
          sizeBytes: meta?.sizeBytes ?? sd.sizeBytes,
          uploadedAt: meta?.uploadedAt ?? sd.uploadedAt,
          version: sd.version ?? 1,
          isMandatory: Boolean(sd.isMandatory),
          reviewStatus: rev?.status ?? 'not_reviewed',
          reviewReason: rev?.reason ?? null,
          reviewedByAdminName: rev?.reviewedByAdminName ?? null,
          reviewedAt: rev?.reviewedAt ?? null,
        })
      }

      const reviewedCount = documents.filter((d) => d.reviewStatus === 'verified').length
      const correctionRequiredDocs = documents.filter((d) => BLOCKING_DOC_STATUSES.has(d.reviewStatus)).length
      const pendingReviewDocs = documents.filter((d) => d.reviewStatus === 'not_reviewed').length

      return {
        _id: String(r._id),
        userId: uid,
        lifeFlowId: r.lifeFlowId,
        email: u?.email ?? null,
        phone: u?.phone ?? null,
        fullName: source.fullName,
        enrollmentNumber: source.enrollmentNumber,
        universityName: source.universityName,
        collegeName: source.collegeName ?? null,
        campus: source.campus ?? null,
        country: source.country,
        state: source.state,
        city: source.city ?? null,
        degree: source.degree,
        department: source.department,
        branch: source.branch ?? null,
        specialization: source.specialization ?? null,
        admissionYear: source.admissionYear,
        expectedGraduationYear: source.expectedGraduationYear,
        academicYear: source.academicYear,
        currentSemester: source.currentSemester,
        sectionOrBatch: source.sectionOrBatch ?? null,
        studentStatus: source.studentStatus,
        gradingSystem: source.gradingSystem,
        maxGpaScale: source.maxGpaScale,
        cgpa,
        totalCredits,
        skills: career.skills,
        certifications: career.certifications,
        achievements: career.achievements,
        previousRecords: source.previousRecords ?? [],
        verificationStatus: r.verificationStatus || 'not_submitted',
        submissionVersion: r.submissionVersion ?? 0,
        verifiedVersion: r.verifiedVersion ?? null,
        assignedReviewerId: r.assignedReviewerId ?? null,
        assignedReviewerName: r.assignedReviewerName ?? null,
        submittedAt: r.submittedAt ?? null,
        reviewedAt: r.reviewedAt ?? null,
        reviewedByAdminId: r.reviewedByAdminId ?? null,
        verificationReason: r.verificationReason ?? null,
        correctionsRequired: r.correctionsRequired ?? null,
        correctionItems: r.correctionItems ?? [],
        lastCorrectionRequest: r.lastCorrectionRequest ?? null,
        previousSubmittedSnapshot: r.previousSubmittedSnapshot
          ? {
              submissionVersion: r.previousSubmittedSnapshot.submissionVersion,
              submittedAt: r.previousSubmittedSnapshot.submittedAt,
              fullName: r.previousSubmittedSnapshot.fullName,
              enrollmentNumber: r.previousSubmittedSnapshot.enrollmentNumber,
              universityName: r.previousSubmittedSnapshot.universityName,
              degree: r.previousSubmittedSnapshot.degree,
              department: r.previousSubmittedSnapshot.department,
              branch: r.previousSubmittedSnapshot.branch,
              currentSemester: r.previousSubmittedSnapshot.currentSemester,
              expectedGraduationYear: r.previousSubmittedSnapshot.expectedGraduationYear,
              cvVaultDocId: r.previousSubmittedSnapshot.cvVaultDocId ? String(r.previousSubmittedSnapshot.cvVaultDocId) : null,
              idCardFrontDocId: r.previousSubmittedSnapshot.idCardFrontDocId ? String(r.previousSubmittedSnapshot.idCardFrontDocId) : null,
              idCardBackDocId: r.previousSubmittedSnapshot.idCardBackDocId ? String(r.previousSubmittedSnapshot.idCardBackDocId) : null,
            }
          : null,
        internalAdminNotes: r.internalAdminNotes ?? '',
        verificationChecklist: r.verificationChecklist ?? {
          profileInfoReviewed: false,
          academicDetailsReviewed: false,
        },
        documents,
        docSummary: {
          total: documents.length,
          reviewed: reviewedCount,
          pending: pendingReviewDocs,
          correctionRequired: correctionRequiredDocs,
        },
        verificationHistory: r.verificationHistory ?? [],
        cvVersionHistory: (r.cvVersionHistory ?? []).map((v) => ({
          vaultDocumentId: String(v.vaultDocumentId),
          filename: v.filename,
          uploadedAt: v.uploadedAt,
        })),
        cvDoc: source.cvVaultDocId ? (docMap.get(String(source.cvVaultDocId)) ?? null) : null,
        idCardFrontDoc: source.idCardFrontDocId ? (docMap.get(String(source.idCardFrontDocId)) ?? null) : null,
        idCardBackDoc: source.idCardBackDocId ? (docMap.get(String(source.idCardBackDocId)) ?? null) : null,
        updatedAt: r.updatedAt,
      }
    })

    return NextResponse.json({
      counts: {
        notSubmittedCount,
        pendingCount,
        underReviewCount,
        changesRequestedCount,
        resubmittedCount,
        verifiedCount,
        rejectedCount,
      },
      profiles,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

function isMeaningfulText(val: string): boolean {
  const cleaned = val.replace(/[^a-zA-Z0-9]/g, '')
  return cleaned.length >= 3
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const body = await req.json().catch(() => ({}))
    const profileId = String(body?.profileId ?? '')
    const action = String(body?.action ?? '') as
      | 'mark_under_review'
      | 'review_document'
      | 'update_checklist'
      | 'approve'
      | 'reject'
      | 'request_changes'
      | 'revoke'

    const requiredAction =
      action === 'approve'
        ? 'approve'
        : action === 'reject' || action === 'request_changes' || action === 'revoke'
          ? 'reject'
          : 'view'

    const admin = await requirePermission('academic_verification', requiredAction)

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } }, { status: 400 })
    }

    await connectDB()
    const profile = await AcademicProfile.findById(profileId)
    if (!profile) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } }, { status: 404 })
    }

    // Prevent an admin from approving/reviewing their own student profile
    const studentUser = await User.findById(profile.userId).select('email name').lean()
    if (
      String(profile.userId) === admin.adminId ||
      (studentUser?.email && studentUser.email.toLowerCase() === admin.email.toLowerCase())
    ) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Administrators cannot review or approve their own Academic Profile.' } },
        { status: 403 },
      )
    }

    const now = new Date()

    // ── Document-level verification review ────────────────────────────────────
    if (action === 'review_document') {
      const docKey = String(body?.docKey ?? '').trim()
      const status = String(body?.status ?? '') as DocumentReviewStatus
      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 600) : ''
      const validStatuses: DocumentReviewStatus[] = [
        'not_reviewed',
        'verified',
        'invalid',
        'unreadable',
        'missing',
        'correction_required',
      ]
      if (!docKey || !validStatuses.includes(status)) {
        return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid docKey or status.' } }, { status: 400 })
      }
      if (BLOCKING_DOC_STATUSES.has(status) && !reason) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'A correction reason is required for this document status.' } },
          { status: 400 },
        )
      }

      const reviews = profile.documentReviews ?? []
      const idx = reviews.findIndex((r) => r.docKey === docKey)
      if (idx >= 0) {
        reviews[idx].status = status
        reviews[idx].reason = reason || undefined
        reviews[idx].reviewedByAdminId = admin.adminId
        reviews[idx].reviewedByAdminName = admin.name
        reviews[idx].reviewedAt = now
      } else {
        reviews.push({
          docKey,
          docType: (body?.docType as AcademicDocType) || 'other',
          label: String(body?.label || docKey),
          vaultDocumentId: body?.vaultDocumentId ? String(body.vaultDocumentId) : null,
          status,
          reason: reason || undefined,
          reviewedByAdminId: admin.adminId,
          reviewedByAdminName: admin.name,
          reviewedAt: now,
        })
      }
      profile.documentReviews = reviews
      profile.assignedReviewerId = admin.adminId
      profile.assignedReviewerName = admin.name
      profile.serverRevision += 1
      await profile.save()

      await writeAuditLog({
        actor: admin,
        action: 'academic_document_reviewed',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: { lifeFlowId: profile.lifeFlowId, docKey, status, reason: reason || null },
      })

      return NextResponse.json({
        ok: true,
        documentReviews: profile.documentReviews,
      })
    }

    // ── Checklist update ──────────────────────────────────────────────────────
    if (action === 'update_checklist') {
      profile.verificationChecklist = {
        profileInfoReviewed:
          typeof body?.profileInfoReviewed === 'boolean'
            ? body.profileInfoReviewed
            : Boolean(profile.verificationChecklist?.profileInfoReviewed),
        academicDetailsReviewed:
          typeof body?.academicDetailsReviewed === 'boolean'
            ? body.academicDetailsReviewed
            : Boolean(profile.verificationChecklist?.academicDetailsReviewed),
      }
      profile.assignedReviewerId = admin.adminId
      profile.assignedReviewerName = admin.name
      profile.serverRevision += 1
      await profile.save()

      return NextResponse.json({
        ok: true,
        verificationChecklist: profile.verificationChecklist,
      })
    }

    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) : ''
    const internalAdminNotes =
      typeof body?.internalAdminNotes === 'string' ? body.internalAdminNotes.trim().slice(0, 2000) : undefined
    const rawCorrectionItems = Array.isArray(body?.correctionItems) ? body.correctionItems : []
    const parsedItems: ICorrectionItem[] = rawCorrectionItems.map((item: Record<string, unknown>) => {
      const field = String(item?.field ?? '').trim().slice(0, 80)
      const isDoc = MANDATORY_DOC_KEYS.has(field) || field.startsWith('supporting:')
      return {
        targetType: item?.targetType === 'document' || isDoc ? 'document' : 'field',
        field,
        label: String(item?.label ?? item?.field ?? '').trim().slice(0, 120),
        reason: String(item?.reason ?? '').trim().slice(0, 400),
        instruction: String(item?.instruction ?? '').trim().slice(0, 600),
        additionalNotes: item?.additionalNotes ? String(item.additionalNotes).trim().slice(0, 400) : undefined,
        resolved: false,
      }
    })

    if (action === 'request_changes') {
      if (parsedItems.length === 0) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Add at least one correction item before sending.' } },
          { status: 400 },
        )
      }
      for (let i = 0; i < parsedItems.length; i++) {
        const it = parsedItems[i]
        if (!it.field) {
          return NextResponse.json(
            { error: { code: 'VALIDATION_ERROR', message: `Correction item #${i + 1} must select a field or document.` } },
            { status: 400 },
          )
        }
        if (!isMeaningfulText(it.reason)) {
          return NextResponse.json(
            { error: { code: 'VALIDATION_ERROR', message: `Correction item "${it.label || it.field}" needs a clear reason (at least 3 alphanumeric characters).` } },
            { status: 400 },
          )
        }
        if (!isMeaningfulText(it.instruction)) {
          return NextResponse.json(
            { error: { code: 'VALIDATION_ERROR', message: `Correction item "${it.label || it.field}" needs clear instructions for the student.` } },
            { status: 400 },
          )
        }
      }
    }

    const correctionItems: ICorrectionItem[] = parsedItems.filter((c) => c.field && c.reason && c.instruction)

    const correctionsRequired =
      typeof body?.correctionsRequired === 'string' && body.correctionsRequired.trim()
        ? body.correctionsRequired.trim().slice(0, 1000)
        : correctionItems.map((c) => `${c.label}: ${c.instruction}`).join('; ').slice(0, 1000)

    if ((action === 'reject' || action === 'revoke') && !isMeaningfulText(reason)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'A clear reason is mandatory when rejecting or revoking verification.' } },
        { status: 400 },
      )
    }

    // ── Checklist & Document-level gate before final approval ─────────────────
    if (action === 'approve') {
      const blockingItems: string[] = []
      const checklist = profile.verificationChecklist ?? { profileInfoReviewed: false, academicDetailsReviewed: false }
      if (!checklist.profileInfoReviewed) blockingItems.push('Profile information reviewed')
      if (!checklist.academicDetailsReviewed) blockingItems.push('Academic details reviewed')

      const snap = profile.submittedSnapshot
      const supDocs = (snap ? snap.supportingDocuments : profile.supportingDocuments) ?? []
      const mandatoryKeys = new Set<string>()
      if (snap ? snap.cvVaultDocId : profile.cvVaultDocId) mandatoryKeys.add('resume')
      if (snap ? snap.idCardFrontDocId : profile.idCardFrontDocId) mandatoryKeys.add('id_card_front')
      if (snap ? snap.idCardBackDocId : profile.idCardBackDocId) mandatoryKeys.add('id_card_back')
      for (const sd of supDocs) {
        if (sd.isMandatory) mandatoryKeys.add(`supporting:${sd.id}`)
      }

      const reviewMap = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))
      for (const mKey of mandatoryKeys) {
        const rev = reviewMap.get(mKey)
        if (!rev || rev.status !== 'verified') {
          blockingItems.push(`${rev?.label || mKey} (${rev?.status ?? 'not_reviewed'})`)
        }
      }
      for (const rev of profile.documentReviews ?? []) {
        if (!mandatoryKeys.has(rev.docKey) && BLOCKING_DOC_STATUSES.has(rev.status)) {
          blockingItems.push(`${rev.label} (${rev.status})`)
        }
      }

      if (blockingItems.length > 0 && !body?.bypassChecklistForLegacy) {
        return NextResponse.json(
          {
            error: {
              code: 'CHECKLIST_INCOMPLETE',
              message: `Complete the verification checklist and mandatory document reviews before approving: ${blockingItems.join(', ')}.`,
            },
            blockingItems,
          },
          { status: 400 },
        )
      }
    }

    const statusMap: Record<'mark_under_review' | 'approve' | 'reject' | 'request_changes' | 'revoke', AcademicVerificationStatus> = {
      mark_under_review: 'under_review',
      approve: 'verified',
      reject: 'rejected',
      request_changes: 'changes_requested',
      revoke: 'rejected',
    }
    const nextStatus = statusMap[action]
    if (!nextStatus) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid action.' } }, { status: 400 })
    }

    const prevStatus = profile.verificationStatus
    const version = profile.submissionVersion || 1

    profile.verificationStatus = nextStatus
    profile.reviewedAt = now
    profile.reviewedByAdminId = admin.adminId
    profile.assignedReviewerId = admin.adminId
    profile.assignedReviewerName = admin.name
    if (internalAdminNotes !== undefined) {
      profile.internalAdminNotes = internalAdminNotes
    }

    if (action === 'approve') {
      profile.verifiedVersion = version
      profile.verificationReason = reason || 'Verified by LifeFlow Administration'
      profile.correctionsRequired = undefined
      profile.correctionItems = []
    } else if (action === 'request_changes') {
      // Prevent accidental duplicate submissions from rapid double-clicks
      if (
        prevStatus === 'changes_requested' &&
        profile.lastCorrectionRequest?.requestedAt &&
        now.getTime() - new Date(profile.lastCorrectionRequest.requestedAt).getTime() < 5000
      ) {
        return NextResponse.json(
          { error: { code: 'DUPLICATE_REQUEST', message: 'A correction request was just submitted. Please wait a moment.' } },
          { status: 409 },
        )
      }

      // Capture previous values for admin comparison after student resubmits
      const snap = profile.submittedSnapshot
      const enrichedItems: ICorrectionItem[] = correctionItems.map((ci) => {
        let prevVal = ''
        if (ci.field === 'resume') prevVal = String((snap ? snap.cvVaultDocId : profile.cvVaultDocId) ?? '')
        else if (ci.field === 'id_card_front') prevVal = String((snap ? snap.idCardFrontDocId : profile.idCardFrontDocId) ?? '')
        else if (ci.field === 'id_card_back') prevVal = String((snap ? snap.idCardBackDocId : profile.idCardBackDocId) ?? '')
        else if (ci.field.startsWith('supporting:')) {
          const sid = ci.field.replace('supporting:', '')
          const sd = (snap ? snap.supportingDocuments : profile.supportingDocuments ?? []).find((x) => x.id === sid)
          prevVal = sd ? `${sd.originalFilename} (v${sd.version ?? 1})` : ''
        } else {
          const src = (snap ?? profile) as unknown as Record<string, unknown>
          prevVal = src[ci.field] !== undefined && src[ci.field] !== null ? String(src[ci.field]) : ''
        }
        return { ...ci, previousValue: prevVal.slice(0, 400) }
      })

      profile.verifiedVersion = null
      profile.correctionsRequired = correctionsRequired
      profile.correctionItems = enrichedItems
      if (reason) profile.verificationReason = reason

      // Sync document-level review statuses for any requested document corrections
      const reviews = profile.documentReviews ?? []
      for (const ci of enrichedItems) {
        const isDocField = MANDATORY_DOC_KEYS.has(ci.field) || ci.field.startsWith('supporting:')
        if (isDocField) {
          const idx = reviews.findIndex((r) => r.docKey === ci.field)
          if (idx >= 0) {
            reviews[idx].status = 'correction_required'
            reviews[idx].reason = ci.reason
            reviews[idx].reviewedByAdminId = admin.adminId
            reviews[idx].reviewedByAdminName = admin.name
            reviews[idx].reviewedAt = now
          } else {
            reviews.push({
              docKey: ci.field,
              docType: (MANDATORY_DOC_KEYS.has(ci.field) ? ci.field : 'other') as AcademicDocType,
              label: ci.label,
              vaultDocumentId: null,
              status: 'correction_required',
              reason: ci.reason,
              reviewedByAdminId: admin.adminId,
              reviewedByAdminName: admin.name,
              reviewedAt: now,
            })
          }
        }
      }
      profile.documentReviews = reviews
      profile.lastCorrectionRequest = {
        requestedAt: now,
        requestedByAdminId: admin.adminId,
        requestedByAdminName: admin.name,
        itemCount: enrichedItems.length,
        emailSent: false,
        emailStatus: 'pending',
        resubmittedAt: null,
      }
    } else if (action === 'reject' || action === 'revoke') {
      profile.verifiedVersion = null
      profile.verificationReason = reason
    }

    profile.verificationHistory = [
      ...(profile.verificationHistory ?? []),
      {
        status: nextStatus,
        previousStatus: prevStatus,
        profileVersion: version,
        actionByRole: 'admin',
        actorId: admin.adminId,
        actorName: admin.name,
        reason: reason || undefined,
        correctionsRequired: action === 'request_changes' ? correctionsRequired || undefined : undefined,
        correctionItems: action === 'request_changes' ? correctionItems : undefined,
        at: now,
      },
    ]
    profile.serverRevision += 1
    await profile.save()

    const auditActionMap = {
      mark_under_review: 'academic_profile_verified',
      approve: 'academic_profile_verified',
      reject: 'academic_profile_rejected',
      request_changes: 'academic_profile_changes_requested',
      revoke: 'academic_verification_revoked',
    } as const

    let emailDelivery: { inAppSent: boolean; emailSent: boolean; emailError?: string } | null = null
    if (action !== 'mark_under_review') {
      await writeAuditLog({
        actor: admin,
        action: auditActionMap[action],
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          previousStatus: prevStatus,
          newStatus: nextStatus,
          profileVersion: version,
          reason: reason || null,
          correctionItemsCount: correctionItems.length,
        },
      })

      const loginLink = buildSecureCorrectionLoginLink()
      if (action === 'request_changes') {
        const correctionUrl = await createCorrectionAccessToken({
          userId: String(profile.userId),
          profileId: String(profile._id),
          submissionVersion: version,
        })
        const emailContent = buildChangesRequestedEmail({
          studentName: profile.fullName || studentUser?.name || 'Student',
          correctionItems: profile.correctionItems,
          correctionUrl,
          summaryNote: reason || undefined,
        })
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_CHANGES_REQUESTED',
          eventKey: `v${version}:${now.getTime()}`,
          title: emailContent.subject,
          message: `Corrections requested on your Academic Profile: ${correctionsRequired}. Sign in to update and resubmit.`,
          emailText: emailContent.text,
          emailHtml: emailContent.html,
        })
        await AcademicProfile.updateOne(
          { _id: profile._id },
          {
            $set: {
              'lastCorrectionRequest.emailSent': emailDelivery.emailSent,
              'lastCorrectionRequest.emailStatus': emailDelivery.emailSent ? 'sent' : 'failed',
              'lastCorrectionRequest.emailError': emailDelivery.emailError ?? null,
            },
          },
        )
      } else if (action === 'approve') {
        const msg = 'Your Academic Profile has been verified. Protected Academic and Placement features are now unlocked.'
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_APPROVED',
          eventKey: `v${version}:${now.getTime()}`,
          title: 'Academic Profile Verified',
          message: msg,
          emailText: `Hello ${profile.fullName},\n\n${msg}\n\nSign in to LifeFlow: ${loginLink}`,
          emailHtml: `<div style="font-family:sans-serif;line-height:1.5"><h2>Academic Profile Verified</h2><p>Hello <strong>${profile.fullName}</strong>,</p><p>${msg}</p><p><a href="${loginLink}">Open LifeFlow Academic</a></p></div>`,
        })
      } else {
        const title = action === 'revoke' ? 'Academic Verification Revoked' : 'Academic Profile Verification Rejected'
        const msg = `Your Academic Profile verification was ${action === 'revoke' ? 'revoked' : 'not approved'}: ${reason}. Sign in to review and resubmit.`
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_REJECTED',
          eventKey: `v${version}:${now.getTime()}`,
          title,
          message: msg,
          emailText: `Hello ${profile.fullName},\n\n${msg}\n\nSign in to LifeFlow to update and resubmit: ${loginLink}`,
          emailHtml: `<div style="font-family:sans-serif;line-height:1.5"><h2>${title}</h2><p>Hello <strong>${profile.fullName}</strong>,</p><p>${msg}</p><p><a href="${loginLink}">Sign In &amp; Update Profile</a></p></div>`,
        })
      }
    }

    return NextResponse.json({
      ok: true,
      profileId: String(profile._id),
      verificationStatus: profile.verificationStatus,
      submissionVersion: profile.submissionVersion,
      verifiedVersion: profile.verifiedVersion,
      reviewedAt: profile.reviewedAt,
      emailDelivery,
    })
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      const firstErr = Object.values(err.errors)[0]?.message || err.message
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: firstErr } },
        { status: 400 },
      )
    }
    return handleAdminAuthError(err)
  }
}
