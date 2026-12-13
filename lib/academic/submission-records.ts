/**
 * lib/academic/submission-records.ts
 *
 * Helpers to create immutable AcademicSubmissionRecord snapshots on every
 * student submission/resubmission and keep their review state synchronized
 * with admin review actions.
 */

import 'server-only'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import type { IAcademicProfile, AcademicDocType, DocumentReviewStatus } from '@/models/AcademicProfile'
import AcademicSubmissionRecord, { type ISubmissionDocumentSnapshot } from '@/models/AcademicSubmissionRecord'
import VaultDocument from '@/models/VaultDocument'

export async function createSubmissionRecordFromProfile(params: {
  profile: IAcademicProfile
  actorId: string
  statusAtSubmission: 'pending' | 'resubmitted'
  now: Date
}) {
  const { profile, actorId, statusAtSubmission, now } = params
  const coreIds = [
    profile.profilePhotoDocId,
    profile.cvVaultDocId,
    profile.idCardFrontDocId,
    profile.idCardBackDocId,
    ...(profile.supportingDocuments ?? []).map((sd) => sd.vaultDocumentId),
  ].filter((id): id is mongoose.Types.ObjectId => Boolean(id))

  const vaultDocs =
    coreIds.length > 0
      ? await VaultDocument.find({ _id: { $in: coreIds }, deleted: false })
          .select('_id originalFilename mimeType sizeBytes createdAt updatedAt')
          .lean()
      : []

  const docMap = new Map(vaultDocs.map((d) => [String(d._id), d]))
  const reviewMap = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))
  const documents: ISubmissionDocumentSnapshot[] = []

  const pushCore = (docKey: string, docType: AcademicDocType, label: string, idObj: unknown, version: number) => {
    if (!idObj) return
    const meta = docMap.get(String(idObj))
    if (!meta) return
    const rev = reviewMap.get(docKey)
    documents.push({
      docKey,
      docType,
      label,
      vaultDocumentId: meta._id as mongoose.Types.ObjectId,
      originalFilename: meta.originalFilename,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      uploadedAt: meta.createdAt ?? meta.updatedAt ?? now,
      version,
      reviewStatus: (rev?.status ?? 'not_reviewed') as DocumentReviewStatus,
      reviewReason: rev?.reason ?? null,
      reviewedByAdminName: rev?.reviewedByAdminName ?? null,
      reviewedAt: rev?.reviewedAt ?? null,
    })
  }

  pushCore(
    'profile_photo',
    'profile_photo',
    'Profile Photograph',
    profile.profilePhotoDocId,
    (profile.profilePhotoVersionHistory ?? []).length || 1,
  )
  pushCore(
    'resume',
    'resume',
    'Resume / CV',
    profile.cvVaultDocId,
    (profile.cvVersionHistory ?? []).length || 1,
  )
  pushCore('id_card_front', 'id_card_front', 'Student ID Card (Front)', profile.idCardFrontDocId, 1)
  pushCore('id_card_back', 'id_card_back', 'Student ID Card (Back)', profile.idCardBackDocId, 1)

  for (const sd of profile.supportingDocuments ?? []) {
    const docKey = `supporting:${sd.id}`
    const meta = docMap.get(String(sd.vaultDocumentId))
    const rev = reviewMap.get(docKey)
    documents.push({
      docKey,
      docType: sd.docType,
      label: sd.label,
      vaultDocumentId: sd.vaultDocumentId,
      originalFilename: meta?.originalFilename ?? sd.originalFilename,
      mimeType: meta?.mimeType ?? sd.mimeType,
      sizeBytes: meta?.sizeBytes ?? sd.sizeBytes,
      uploadedAt: meta?.createdAt ?? sd.uploadedAt ?? now,
      version: sd.version ?? 1,
      reviewStatus: (rev?.status ?? 'not_reviewed') as DocumentReviewStatus,
      reviewReason: rev?.reason ?? null,
      reviewedByAdminName: rev?.reviewedByAdminName ?? null,
      reviewedAt: rev?.reviewedAt ?? null,
    })
  }

  const version = profile.submissionVersion || 1
  const submissionId = `SUB-V${version}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`

  return AcademicSubmissionRecord.create({
    submissionId,
    userId: profile.userId,
    profileId: profile._id,
    lifeFlowId: profile.lifeFlowId,
    submissionVersion: version,
    submittedAt: now,
    statusAtSubmission,
    currentStatus: statusAtSubmission,
    profileSnapshot: {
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
      academicYear: profile.academicYear,
      currentSemester: profile.currentSemester,
      expectedGraduationYear: profile.expectedGraduationYear,
    },
    documents,
    correctionItems: [],
    reviewTimeline: [
      {
        status: statusAtSubmission,
        actorRole: 'student',
        actorId,
        actorName: profile.fullName,
        remarks:
          statusAtSubmission === 'resubmitted'
            ? `Resubmitted updated academic verification (v${version})`
            : `Submitted academic verification (v${version})`,
        at: now,
      },
    ],
  })
}

export async function syncLatestSubmissionOnAdminReview(params: {
  profile: IAcademicProfile
  adminId: string
  adminName: string
  previousStatus?: string
  newStatus?: string
  remarks?: string | null
  correctionsRequired?: string | null
  now: Date
}) {
  const { profile, adminId, adminName, previousStatus, newStatus, remarks, correctionsRequired, now } = params
  const latest = await AcademicSubmissionRecord.findOne({ profileId: profile._id })
    .sort({ submissionVersion: -1, createdAt: -1 })

  if (!latest) return

  const reviewMap = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))
  latest.documents = latest.documents.map((doc) => {
    const rev = reviewMap.get(doc.docKey)
    if (!rev) return doc
    return {
      ...doc,
      reviewStatus: rev.status,
      reviewReason: rev.reason ?? null,
      reviewedByAdminName: rev.reviewedByAdminName ?? null,
      reviewedAt: rev.reviewedAt ?? null,
    }
  })

  if (newStatus) {
    latest.currentStatus = newStatus as IAcademicProfile['verificationStatus']
    latest.reviewedAt = now
    latest.reviewedByAdminId = adminId
    latest.reviewedByAdminName = adminName
    if (remarks !== undefined) latest.adminRemarks = remarks
    if (correctionsRequired !== undefined) latest.correctionsRequired = correctionsRequired
    if (newStatus === 'changes_requested') {
      latest.correctionItems = profile.correctionItems ?? []
    }
    latest.reviewTimeline = [
      ...(latest.reviewTimeline ?? []),
      {
        status: newStatus,
        previousStatus,
        actorRole: 'admin',
        actorId: adminId,
        actorName: adminName,
        remarks: remarks || correctionsRequired || undefined,
        at: now,
      },
    ]
  }

  await latest.save()
}
