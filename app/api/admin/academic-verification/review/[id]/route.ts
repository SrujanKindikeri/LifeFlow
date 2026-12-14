/**
 * GET /api/admin/academic-verification/review/[id]
 *
 * Fetches the complete Academic Verification review record for a single student
 * by either `profileId` (MongoDB ObjectId) or `submissionId` (e.g. SUB-V1-...).
 *
 * Designed for the dedicated new-tab review page:
 *   /admin/academic-verification/review/[id]
 *
 * SECURITY
 * ────────
 * - Requires authorized admin (`requirePermission('academic_verification', 'view')`).
 * - Generates authenticated, time-limited signed URLs for all documents & versions.
 * - Never exposes raw storage paths or public document URLs.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import { evaluateProfileChecklistFromDb } from '@/lib/academic/document-matching'
import { calculateWeightedGpa } from '@/lib/academic/engine'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile, {
  type AcademicDocType,
  type ISupportingAcademicDoc,
} from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import AcademicEmailDelivery from '@/models/AcademicEmailDelivery'
import AdminUser from '@/models/AdminUser'
import CareerItem from '@/models/CareerItem'
import EmailDeliveryEvent from '@/models/EmailDeliveryEvent'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationUpload from '@/models/VerificationUpload'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'view', {
      skipActivityUpdate: true,
    })
    const { id } = await params
    const rawId = decodeURIComponent(id || '').trim()
    if (!rawId) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Review ID is required.' } },
        { status: 400 },
      )
    }

    await connectDB()

    let profileId: mongoose.Types.ObjectId | null = null
    if (mongoose.Types.ObjectId.isValid(rawId)) {
      profileId = new mongoose.Types.ObjectId(rawId)
    } else {
      const subByStr = await AcademicSubmissionRecord.findOne({ submissionId: rawId })
        .select('profileId')
        .lean<{ profileId: mongoose.Types.ObjectId } | null>()
      if (subByStr) {
        profileId = subByStr.profileId
      }
    }

    if (!profileId) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Verification record not found.' } },
        { status: 404 },
      )
    }

    const profile = await AcademicProfile.findById(profileId).lean()
    if (!profile) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } },
        { status: 404 },
      )
    }

    const profileIdStr = String(profile._id)
    const signLinks = (docId: string, source: 'vault' | 'verification_upload' = 'vault') => ({
      docSource: source,
      signedPreviewUrl: buildSignedDocumentUrl({
        docId,
        profileId: profileIdStr,
        viewerRole: 'admin',
        viewerId: admin.adminId,
        mode: 'preview',
        source,
        ttlSeconds: 3600,
      }),
      signedDownloadUrl: buildSignedDocumentUrl({
        docId,
        profileId: profileIdStr,
        viewerRole: 'admin',
        viewerId: admin.adminId,
        mode: 'download',
        source,
        ttlSeconds: 3600,
      }),
      directPreviewUrl: `/api/admin/academic-verification/documents/${encodeURIComponent(docId)}?profileId=${encodeURIComponent(profileIdStr)}&source=${source}&mode=preview`,
      directDownloadUrl: `/api/admin/academic-verification/documents/${encodeURIComponent(docId)}?profileId=${encodeURIComponent(profileIdStr)}&source=${source}&mode=download`,
    })

    const [user, grades, careerItems, submissions, messages, verRequests, verSubmissions, verUploads, emailDeliveries] = await Promise.all([
      User.findById(profile.userId).select('_id email phone publicId name').lean(),
      AcademicGrade.find({ userId: profile.userId }).lean(),
      CareerItem.find({ userId: profile.userId, kind: { $in: ['skill', 'certification'] } })
        .select('kind title')
        .lean(),
      AcademicSubmissionRecord.find({ profileId: profile._id })
        .sort({ submissionVersion: 1, submittedAt: 1 })
        .lean(),
      AcademicVerificationMessage.find({ profileId: profile._id })
        .sort({ createdAt: 1 })
        .lean(),
      VerificationRequest.find({ profileId: profile._id })
        .sort({ createdAt: 1 })
        .lean(),
      VerificationSubmission.find({ userId: profile.userId })
        .sort({ submittedAt: 1 })
        .lean(),
      VerificationUpload.find({ userId: profile.userId })
        .sort({ uploadedAt: 1, versionNumber: 1 })
        .lean(),
      AcademicEmailDelivery.find({ profileId: profile._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .select('_id notificationType emailSubject status lastError attemptCount maxAttempts sentAt createdAt')
        .lean(),
    ])

    const reqIds = verRequests.map((vr) => vr._id)
    const deliveryEvents =
      reqIds.length > 0
        ? await EmailDeliveryEvent.find({ requestId: { $in: reqIds } })
            .sort({ timestamp: 1 })
            .lean()
        : []

    let reviewerName: string | null = profile.assignedReviewerName ?? null
    if (!reviewerName && profile.reviewedByAdminId && mongoose.Types.ObjectId.isValid(profile.reviewedByAdminId)) {
      const adm = await AdminUser.findById(profile.reviewedByAdminId).select('name').lean()
      reviewerName = adm?.name ?? null
    }

    // Collect all VaultDocument IDs across current profile + all versions
    const docIds = new Set<string>()
    const addId = (v: unknown) => {
      if (v) docIds.add(String(v))
    }
    addId(profile.profilePhotoDocId)
    addId(profile.cvVaultDocId)
    addId(profile.idCardFrontDocId)
    addId(profile.idCardBackDocId)
    for (const v of profile.profilePhotoVersionHistory ?? []) addId(v.vaultDocumentId)
    for (const v of profile.cvVersionHistory ?? []) addId(v.vaultDocumentId)
    for (const sd of profile.supportingDocuments ?? []) {
      addId(sd.vaultDocumentId)
      for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
    }
    if (profile.submittedSnapshot) {
      addId(profile.submittedSnapshot.profilePhotoDocId)
      addId(profile.submittedSnapshot.cvVaultDocId)
      addId(profile.submittedSnapshot.idCardFrontDocId)
      addId(profile.submittedSnapshot.idCardBackDocId)
      for (const sd of profile.submittedSnapshot.supportingDocuments ?? []) {
        addId(sd.vaultDocumentId)
        for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
      }
    }

    const validDocIds = Array.from(docIds).filter((x) => mongoose.Types.ObjectId.isValid(x))
    const vaultDocs =
      validDocIds.length > 0
        ? await VaultDocument.find({ _id: { $in: validDocIds } })
            .select('_id originalFilename mimeType sizeBytes deleted createdAt updatedAt')
            .lean()
        : []
    const docMap = new Map(vaultDocs.map((d) => [String(d._id), d]))
    const reviewMap = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))

    // Map vaultDocumentId -> submissionVersion(s) it appeared in
    const docToSubVersions = new Map<string, number[]>()
    for (const sub of submissions) {
      for (const sd of sub.documents ?? []) {
        const vid = String(sd.vaultDocumentId)
        const arr = docToSubVersions.get(vid) ?? []
        if (!arr.includes(sub.submissionVersion)) arr.push(sub.submissionVersion)
        docToSubVersions.set(vid, arr)
      }
    }

    const documents: Array<{
      docKey: string
      docType: AcademicDocType | string
      label: string
      vaultDocumentId: string
      originalFilename: string
      mimeType: string
      sizeBytes: number
      uploadedAt: string
      version: number
      reviewStatus: string
      reviewReason: string | null
      reviewedByAdminName: string | null
      reviewedAt: string | null
      signedPreviewUrl: string
      signedDownloadUrl: string
      submissionVersions: number[]
      versionHistory: Array<{
        vaultDocumentId: string
        originalFilename: string
        mimeType: string
        uploadedAt: string
        version: number
        submissionVersions: number[]
        signedPreviewUrl: string
        signedDownloadUrl: string
      }>
    }> = []

    const pushCore = (
      docKey: string,
      docType: AcademicDocType,
      label: string,
      idObj: unknown,
      rawHistory: Array<{ vaultDocumentId: unknown; filename: string; uploadedAt: Date | string }> = [],
    ) => {
      if (!idObj) return
      const idStr = String(idObj)
      const meta = docMap.get(idStr)
      if (!meta || meta.deleted) return
      const rev = reviewMap.get(docKey)
      const versionHistory = rawHistory
        .filter((hv) => String(hv.vaultDocumentId) !== idStr)
        .map((hv, idx) => {
          const hid = String(hv.vaultDocumentId)
          const hMeta = docMap.get(hid)
          return {
            vaultDocumentId: hid,
            originalFilename: hMeta?.originalFilename ?? hv.filename,
            mimeType: hMeta?.mimeType ?? meta.mimeType,
            uploadedAt: hv.uploadedAt instanceof Date ? hv.uploadedAt.toISOString() : String(hv.uploadedAt),
            version: idx + 1,
            submissionVersions: docToSubVersions.get(hid) ?? [],
            ...signLinks(hid),
          }
        })

      documents.push({
        docKey,
        docType,
        label,
        vaultDocumentId: idStr,
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        uploadedAt: (meta.createdAt ?? meta.updatedAt ?? new Date()).toISOString(),
        version: Math.max(rawHistory.length, versionHistory.length + 1, 1),
        reviewStatus: rev?.status ?? 'not_reviewed',
        reviewReason: rev?.reason ?? null,
        reviewedByAdminName: rev?.reviewedByAdminName ?? null,
        reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
        ...signLinks(idStr),
        submissionVersions: docToSubVersions.get(idStr) ?? [],
        versionHistory,
      })
    }

    pushCore('profile_photo', 'profile_photo', 'Profile Photograph', profile.profilePhotoDocId ?? profile.submittedSnapshot?.profilePhotoDocId, profile.profilePhotoVersionHistory ?? [])
    pushCore('resume', 'resume', 'Resume / CV', profile.cvVaultDocId ?? profile.submittedSnapshot?.cvVaultDocId, profile.cvVersionHistory ?? [])
    pushCore('id_card_front', 'id_card_front', 'Student ID Card (Front)', profile.idCardFrontDocId ?? profile.submittedSnapshot?.idCardFrontDocId)
    pushCore('id_card_back', 'id_card_back', 'Student ID Card (Back)', profile.idCardBackDocId ?? profile.submittedSnapshot?.idCardBackDocId)

    const effectiveSupportingDocs =
      (profile.supportingDocuments?.length ?? 0) > 0
        ? (profile.supportingDocuments ?? [])
        : (profile.submittedSnapshot?.supportingDocuments ?? [])

    for (const sd of effectiveSupportingDocs as ISupportingAcademicDoc[]) {
      const docKey = `supporting:${sd.id}`
      const idStr = String(sd.vaultDocumentId)
      const meta = docMap.get(idStr)
      if (meta?.deleted) continue
      const rev = reviewMap.get(docKey)
      documents.push({
        docKey,
        docType: sd.docType,
        label: sd.label,
        vaultDocumentId: idStr,
        originalFilename: meta?.originalFilename ?? sd.originalFilename,
        mimeType: meta?.mimeType ?? sd.mimeType,
        sizeBytes: meta?.sizeBytes ?? sd.sizeBytes,
        uploadedAt: (meta?.createdAt ?? sd.uploadedAt ?? new Date()).toISOString(),
        version: sd.version ?? 1,
        reviewStatus: rev?.status ?? 'not_reviewed',
        reviewReason: rev?.reason ?? null,
        reviewedByAdminName: rev?.reviewedByAdminName ?? null,
        reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
        ...signLinks(idStr),
        submissionVersions: docToSubVersions.get(idStr) ?? [],
        versionHistory: (sd.versionHistory ?? []).map((hv) => {
          const hid = String(hv.vaultDocumentId)
          const hMeta = docMap.get(hid)
          return {
            vaultDocumentId: hid,
            originalFilename: hMeta?.originalFilename ?? hv.originalFilename,
            mimeType: hMeta?.mimeType ?? sd.mimeType,
            uploadedAt: hv.uploadedAt instanceof Date ? hv.uploadedAt.toISOString() : String(hv.uploadedAt),
            version: hv.version ?? 1,
            submissionVersions: docToSubVersions.get(hid) ?? [],
            ...signLinks(hid),
          }
        }),
      })
    }

    // Also include documents uploaded via the token-based /verify/[token] VerificationUpload pipeline
    if (verUploads.length > 0) {
      const uploadsByType = new Map<string, typeof verUploads>()
      for (const up of verUploads) {
        const list = uploadsByType.get(up.documentType) ?? []
        list.push(up)
        uploadsByType.set(up.documentType, list)
      }
      const uploadLabelMap: Record<string, string> = {
        profile_photo: 'Profile Photograph',
        resume_cv: 'Resume / CV',
        resume: 'Resume / CV',
        student_id_front: 'Student ID Card (Front)',
        student_id_back: 'Student ID Card (Back)',
        marksheet: 'Mark Sheet',
        transcript: 'Transcript',
        certificate: 'Academic Certificate',
      }
      const subVersionByReqId = new Map<string, number>()
      verSubmissions.forEach((vs, idx) => {
        subVersionByReqId.set(String(vs.requestId), (submissions.length || 0) + idx + 1)
      })
      for (const [docType, list] of uploadsByType.entries()) {
        const sorted = [...list].sort((a, b) => (b.versionNumber ?? 1) - (a.versionNumber ?? 1))
        const latest = sorted[0]
        if (!latest) continue
        const docKey = `verification_upload:${docType}`
        const rev = reviewMap.get(docKey)
        const latestId = String(latest._id)
        const ext = latest.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
        const label = uploadLabelMap[docType] ?? docType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
        const latestSubVer = subVersionByReqId.get(String(latest.requestId))
        documents.push({
          docKey,
          docType,
          label,
          vaultDocumentId: latestId,
          originalFilename: `${docType}-v${latest.versionNumber ?? 1}.${ext}`,
          mimeType: latest.mimeType || 'application/octet-stream',
          sizeBytes: latest.fileSize ?? 0,
          uploadedAt: (latest.uploadedAt instanceof Date ? latest.uploadedAt : new Date(latest.uploadedAt)).toISOString(),
          version: latest.versionNumber ?? 1,
          reviewStatus: rev?.status ?? 'not_reviewed',
          reviewReason: rev?.reason ?? null,
          reviewedByAdminName: rev?.reviewedByAdminName ?? null,
          reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
          ...signLinks(latestId, 'verification_upload'),
          submissionVersions: latestSubVer ? [latestSubVer] : [],
          versionHistory: sorted.slice(1).map((prev) => {
            const pid = String(prev._id)
            const pExt = prev.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
            const pSubVer = subVersionByReqId.get(String(prev.requestId))
            return {
              vaultDocumentId: pid,
              originalFilename: `${docType}-v${prev.versionNumber ?? 1}.${pExt}`,
              mimeType: prev.mimeType || 'application/octet-stream',
              uploadedAt: (prev.uploadedAt instanceof Date ? prev.uploadedAt : new Date(prev.uploadedAt)).toISOString(),
              version: prev.versionNumber ?? 1,
              submissionVersions: pSubVer ? [pSubVer] : [],
              ...signLinks(pid, 'verification_upload'),
            }
          }),
        })
      }
    }

    let cgpa: number | null = null
    let totalCredits = 0
    if (grades.length > 0) {
      const summary = calculateWeightedGpa(
        grades.map((g) => ({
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

    // Build chronological Verification Timeline strictly from actual events
    const timeline: Array<{
      eventType: string
      label: string
      actor?: string
      detail?: string
      at: string
    }> = []

    for (const vr of verRequests) {
      if (vr.emailSentAt) {
        timeline.push({
          eventType: 'request_sent',
          label: 'Verification request email sent',
          at: new Date(vr.emailSentAt).toISOString(),
        })
      }
      if (vr.emailDeliveredAt) {
        timeline.push({
          eventType: 'email_delivered',
          label: 'Verification email delivered',
          at: new Date(vr.emailDeliveredAt).toISOString(),
        })
      }
      if (vr.linkOpenedAt) {
        timeline.push({
          eventType: 'link_opened',
          label: 'Student opened verification link',
          at: new Date(vr.linkOpenedAt).toISOString(),
        })
      }
    }

    for (const ev of deliveryEvents) {
      if (ev.eventType === 'delivered') {
        timeline.push({
          eventType: 'email_delivered',
          label: 'Email delivery confirmed by provider',
          at: new Date(ev.timestamp).toISOString(),
        })
      }
    }

    for (const h of profile.verificationHistory ?? []) {
      const statusLabelMap: Record<string, string> = {
        pending: `Student submitted documents (v${h.profileVersion ?? 1})`,
        resubmitted: `Student resubmitted corrected documents (v${h.profileVersion ?? 1})`,
        under_review: 'Admin started review',
        changes_requested: 'Admin requested corrections',
        verified: 'Admin verified submission',
        rejected: 'Admin rejected submission',
      }
      timeline.push({
        eventType: h.status,
        label: statusLabelMap[h.status] ?? `Status changed to ${h.status}`,
        actor: h.actorName || h.actionByRole,
        detail: h.reason || h.correctionsRequired || undefined,
        at: new Date(h.at).toISOString(),
      })
    }

    for (const vs of verSubmissions) {
      if ((profile.verificationHistory ?? []).length === 0) {
        timeline.push({
          eventType: 'pending',
          label: 'Student submitted verification via link',
          at: new Date(vs.submittedAt).toISOString(),
        })
        if (vs.reviewedAt) {
          timeline.push({
            eventType: vs.status === 'approved' ? 'verified' : vs.status,
            label: vs.status === 'approved' ? 'Admin verified submission' : `Admin marked submission ${vs.status.replace(/_/g, ' ')}`,
            detail: vs.reviewNote || undefined,
            at: new Date(vs.reviewedAt).toISOString(),
          })
        }
      }
    }

    timeline.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())

    const profilePhotoDoc =
      documents.find((d) => d.docKey === 'profile_photo' || d.docType === 'profile_photo') ?? null

    const serializedSubmissions = [
      ...submissions.map((sub) => ({
        _id: String(sub._id),
        submissionId: sub.submissionId,
        submissionVersion: sub.submissionVersion,
        submittedAt: sub.submittedAt instanceof Date ? sub.submittedAt.toISOString() : String(sub.submittedAt),
        statusAtSubmission: sub.statusAtSubmission,
        currentStatus: sub.currentStatus,
        adminRemarks: sub.adminRemarks ?? null,
        correctionsRequired: sub.correctionsRequired ?? null,
        reviewedAt: sub.reviewedAt ? new Date(sub.reviewedAt).toISOString() : null,
        reviewedByAdminName: sub.reviewedByAdminName ?? null,
        documents: (sub.documents ?? []).map((d) => {
          const did = String(d.vaultDocumentId)
          return {
            docKey: d.docKey,
            docType: d.docType,
            label: d.label,
            vaultDocumentId: did,
            originalFilename: d.originalFilename,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            uploadedAt: d.uploadedAt instanceof Date ? d.uploadedAt.toISOString() : String(d.uploadedAt),
            version: d.version ?? 1,
            reviewStatus: d.reviewStatus ?? 'not_reviewed',
            reviewReason: d.reviewReason ?? null,
            ...signLinks(did),
          }
        }),
      })),
      ...verSubmissions.map((vs, idx) => {
        const reqUploads = verUploads.filter((u) => String(u.requestId) === String(vs.requestId))
        return {
          _id: String(vs._id),
          submissionId: `VER-REQ-${String(vs._id).slice(-6).toUpperCase()}`,
          submissionVersion: submissions.length + idx + 1,
          submittedAt: vs.submittedAt instanceof Date ? vs.submittedAt.toISOString() : String(vs.submittedAt),
          statusAtSubmission: 'pending',
          currentStatus: vs.status === 'approved' ? 'verified' : vs.status,
          adminRemarks: vs.reviewNote ?? null,
          correctionsRequired: vs.status === 'changes_requested' ? (vs.reviewNote ?? null) : null,
          reviewedAt: vs.reviewedAt ? new Date(vs.reviewedAt).toISOString() : null,
          reviewedByAdminName: reviewerName,
          documents: reqUploads.map((u) => {
            const uid = String(u._id)
            const ext = u.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
            return {
              docKey: `verification_upload:${u.documentType}`,
              docType: u.documentType,
              label: u.documentType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
              vaultDocumentId: uid,
              originalFilename:
                (u as { originalFilename?: string }).originalFilename ||
                `${u.documentType}-v${u.versionNumber ?? 1}.${ext}`,
              mimeType: u.mimeType || 'application/octet-stream',
              sizeBytes: u.fileSize ?? 0,
              uploadedAt: u.uploadedAt instanceof Date ? u.uploadedAt.toISOString() : String(u.uploadedAt),
              version: u.versionNumber ?? 1,
              reviewStatus: vs.status === 'approved' ? 'approved' : 'not_reviewed',
              reviewReason: null,
              ...signLinks(uid, 'verification_upload'),
            }
          }),
        }
      }),
    ]

    const latestSubDate =
      profile.submittedAt ??
      (serializedSubmissions.length > 0
        ? serializedSubmissions[serializedSubmissions.length - 1].submittedAt
        : null)
    const effectiveSubmissionVersion =
      (profile.submissionVersion ?? 0) > 0
        ? profile.submissionVersion
        : serializedSubmissions.length
    const effectiveReviewedAt =
      profile.reviewedAt ??
      profile.verificationStatusUpdatedAt ??
      (verSubmissions.length > 0 ? verSubmissions[verSubmissions.length - 1].reviewedAt : null)

    const approvalChecklist = await evaluateProfileChecklistFromDb(profile)

    return NextResponse.json({
      student: {
        _id: profileIdStr,
        userId: String(profile.userId),
        lifeFlowId: profile.lifeFlowId,
        email: (user as { email?: string } | null)?.email ?? null,
        phone: (user as { phone?: string } | null)?.phone ?? null,
        fullName: profile.fullName,
        enrollmentNumber: profile.enrollmentNumber,
        universityName: profile.universityName,
        collegeName: profile.collegeName ?? null,
        campus: profile.campus ?? null,
        country: profile.country,
        state: profile.state,
        city: profile.city ?? null,
        degree: profile.degree,
        department: profile.department,
        branch: profile.branch ?? null,
        specialization: profile.specialization ?? null,
        admissionYear: profile.admissionYear,
        expectedGraduationYear: profile.expectedGraduationYear,
        academicYear: profile.academicYear,
        currentSemester: profile.currentSemester,
        studentStatus: profile.studentStatus,
        gradingSystem: profile.gradingSystem,
        maxGpaScale: profile.maxGpaScale,
        cgpa,
        totalCredits,
        skills: careerItems.filter((c) => c.kind === 'skill').map((c) => c.title),
        certifications: careerItems.filter((c) => c.kind === 'certification').map((c) => c.title),
        verificationStatus: profile.verificationStatus || 'not_submitted',
        submissionVersion: effectiveSubmissionVersion,
        verifiedVersion: profile.verifiedVersion ?? null,
        submittedAt: latestSubDate ? new Date(latestSubDate).toISOString() : null,
        reviewedAt: effectiveReviewedAt ? new Date(effectiveReviewedAt).toISOString() : null,
        reviewedByAdminId: profile.reviewedByAdminId ?? profile.verificationReviewedBy ?? null,
        reviewedByAdminName: reviewerName,
        verificationReason: profile.verificationReason ?? profile.verificationNote ?? null,
        correctionsRequired: profile.correctionsRequired ?? null,
        correctionItems: profile.correctionItems ?? [],
        reuploadRequest: profile.reuploadRequest ?? null,
        verificationChecklist: profile.verificationChecklist ?? {
          profileInfoReviewed: false,
          academicDetailsReviewed: false,
        },
        internalAdminNotes: profile.internalAdminNotes ?? '',
        profileLocked:
          typeof profile.profileLocked === 'boolean'
            ? profile.profileLocked
            : (profile.verificationStatus || 'not_submitted') !== 'not_submitted',
        profileLockedAt: profile.profileLockedAt ? new Date(profile.profileLockedAt).toISOString() : null,
        profileLockedByAdminName: profile.profileLockedByAdminName ?? null,
        profileLockReason: profile.profileLockReason ?? null,
        profileUnlockedAt: profile.profileUnlockedAt ? new Date(profile.profileUnlockedAt).toISOString() : null,
        profileUnlockedByAdminName: profile.profileUnlockedByAdminName ?? null,
        profilePhotoSignedUrl: profilePhotoDoc?.signedPreviewUrl ?? null,
        profilePhotoDownloadUrl: profilePhotoDoc?.signedDownloadUrl ?? null,
      },
      documents,
      approvalChecklist,
      submissions: serializedSubmissions,
      timeline,
      emailDeliveries: emailDeliveries.map((ed) => ({
        _id: String(ed._id),
        notificationType: ed.notificationType,
        emailSubject: ed.emailSubject,
        status: ed.status,
        lastError: ed.lastError ?? null,
        attemptCount: ed.attemptCount ?? 0,
        maxAttempts: ed.maxAttempts ?? 5,
        sentAt: ed.sentAt ? new Date(ed.sentAt).toISOString() : null,
        createdAt: ed.createdAt ? new Date(ed.createdAt).toISOString() : null,
      })),
      messages: messages.map((m) => ({
        _id: String(m._id),
        direction: m.direction,
        channel: m.channel,
        senderRole: m.senderRole,
        senderName: m.senderName,
        subject: m.subject,
        bodyText: m.bodyText,
        deliveryStatus: m.deliveryStatus ?? null,
        createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : String(m.createdAt),
        attachments: (m.attachments ?? []).map((att) => ({
          vaultDocumentId: String(att.vaultDocumentId),
          originalFilename: att.originalFilename,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          ...signLinks(String(att.vaultDocumentId)),
        })),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
