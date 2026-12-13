/**
 * GET /api/academic/verification/history
 *
 * Returns the authenticated student's complete Academic Verification overview,
 * current uploaded documents (with version history), and chronological
 * submission history — with authenticated, time-limited signed preview and
 * download URLs for every document and image.
 *
 * SECURITY
 * ────────
 * - Protected by requireAuth(); strictly scoped to auth.userId.
 * - Never exposes internalAdminNotes or public storage URLs.
 */

import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import { normaliseVerificationStatus } from '@/lib/academic/verification-status'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import VaultDocument from '@/models/VaultDocument'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationUpload from '@/models/VerificationUpload'

export const dynamic = 'force-dynamic'

const CORRECTION_DOC_STATUSES = new Set([
  'correction_required',
  'invalid',
  'unreadable',
  'missing',
])

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select(
        'userId lifeFlowId fullName enrollmentNumber universityName degree department verificationStatus submissionVersion verifiedVersion submittedAt reviewedAt verificationStatusUpdatedAt verificationReason correctionsRequired correctionItems profilePhotoDocId profilePhotoVersionHistory cvVaultDocId cvVersionHistory idCardFrontDocId idCardBackDocId supportingDocuments documentReviews submittedSnapshot verificationHistory',
      )
      .lean()

    if (!profile) {
      return NextResponse.json({
        overview: {
          overallStatus: 'not_submitted',
          totalSubmissions: 0,
          pendingSubmissions: 0,
          verifiedDocuments: 0,
          correctionRequiredDocuments: 0,
          lastSubmissionDate: null,
          latestReviewDate: null,
          adminRemarks: null,
          correctionsRequired: null,
          correctionItems: [],
        },
        currentDocuments: [],
        submissions: [],
      })
    }

    const profileIdStr = String(profile._id)

    const signPair = (docId: string, source: 'vault' | 'verification_upload' = 'vault') => ({
      signedPreviewUrl: buildSignedDocumentUrl({
        docId,
        profileId: profileIdStr,
        viewerRole: 'student',
        viewerId: auth.userId,
        mode: 'preview',
        source,
      }),
      signedDownloadUrl: buildSignedDocumentUrl({
        docId,
        profileId: profileIdStr,
        viewerRole: 'student',
        viewerId: auth.userId,
        mode: 'download',
        source,
      }),
    })

    // Collect all VaultDocument IDs referenced by current profile + versions
    const currentVaultIds = new Set<string>()
    const addId = (v: unknown) => {
      if (v) currentVaultIds.add(String(v))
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

    const validIds = Array.from(currentVaultIds).filter((id) => mongoose.Types.ObjectId.isValid(id))
    const vaultDocs =
      validIds.length > 0
        ? await VaultDocument.find({ _id: { $in: validIds }, userId: auth.userId, deleted: false })
            .select('_id originalFilename mimeType sizeBytes createdAt updatedAt')
            .lean()
        : []
    const vaultMap = new Map(vaultDocs.map((d) => [String(d._id), d]))
    const reviewMap = new Map((profile.documentReviews ?? []).map((r) => [r.docKey, r]))

    interface CurrentDocItem {
      docKey: string
      docType: string
      label: string
      vaultDocumentId: string
      originalFilename: string
      mimeType: string
      sizeBytes: number
      uploadedAt: string
      version: number
      reviewStatus: string
      reviewReason: string | null
      reviewedAt: string | null
      signedPreviewUrl: string
      signedDownloadUrl: string
      versionHistory: Array<{
        vaultDocumentId: string
        originalFilename: string
        mimeType: string
        uploadedAt: string
        version: number
        signedPreviewUrl: string
        signedDownloadUrl: string
      }>
    }

    const currentDocuments: CurrentDocItem[] = []

    const pushCore = (
      docKey: string,
      docType: string,
      label: string,
      idObj: unknown,
      rawHistory: Array<{ vaultDocumentId: unknown; filename: string; uploadedAt: Date | string }>,
    ) => {
      if (!idObj) return
      const idStr = String(idObj)
      const meta = vaultMap.get(idStr)
      if (!meta) return
      const rev = reviewMap.get(docKey)
      const links = signPair(idStr)

      const versions = rawHistory
        .filter((h) => String(h.vaultDocumentId) !== idStr)
        .map((h, idx) => {
          const hid = String(h.vaultDocumentId)
          const hMeta = vaultMap.get(hid)
          const hLinks = signPair(hid)
          return {
            vaultDocumentId: hid,
            originalFilename: hMeta?.originalFilename ?? h.filename,
            mimeType: hMeta?.mimeType ?? meta.mimeType,
            uploadedAt: h.uploadedAt instanceof Date ? h.uploadedAt.toISOString() : String(h.uploadedAt),
            version: idx + 1,
            ...hLinks,
          }
        })

      currentDocuments.push({
        docKey,
        docType,
        label,
        vaultDocumentId: idStr,
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        uploadedAt: (meta.createdAt ?? meta.updatedAt ?? new Date()).toISOString(),
        version: rawHistory.length || 1,
        reviewStatus: rev?.status ?? 'not_reviewed',
        reviewReason: rev?.reason ?? null,
        reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
        ...links,
        versionHistory: versions,
      })
    }

    pushCore('profile_photo', 'profile_photo', 'Profile Photograph', profile.profilePhotoDocId ?? profile.submittedSnapshot?.profilePhotoDocId, profile.profilePhotoVersionHistory ?? [])
    pushCore('resume', 'resume', 'Resume / CV', profile.cvVaultDocId ?? profile.submittedSnapshot?.cvVaultDocId, profile.cvVersionHistory ?? [])
    pushCore('id_card_front', 'id_card_front', 'Student ID Card (Front)', profile.idCardFrontDocId ?? profile.submittedSnapshot?.idCardFrontDocId, [])
    pushCore('id_card_back', 'id_card_back', 'Student ID Card (Back)', profile.idCardBackDocId ?? profile.submittedSnapshot?.idCardBackDocId, [])

    for (const sd of profile.supportingDocuments ?? []) {
      const docKey = `supporting:${sd.id}`
      const idStr = String(sd.vaultDocumentId)
      const meta = vaultMap.get(idStr)
      const rev = reviewMap.get(docKey)
      const links = signPair(idStr)

      const versions = (sd.versionHistory ?? []).map((hv) => {
        const hid = String(hv.vaultDocumentId)
        const hMeta = vaultMap.get(hid)
        const hLinks = signPair(hid)
        return {
          vaultDocumentId: hid,
          originalFilename: hMeta?.originalFilename ?? hv.originalFilename,
          mimeType: hMeta?.mimeType ?? sd.mimeType,
          uploadedAt: hv.uploadedAt instanceof Date ? hv.uploadedAt.toISOString() : String(hv.uploadedAt),
          version: hv.version ?? 1,
          ...hLinks,
        }
      })

      currentDocuments.push({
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
        reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
        ...links,
        versionHistory: versions,
      })
    }

    // Load submission records (chronological newest-first)
    const records = await AcademicSubmissionRecord.find({
      userId: auth.userId,
      profileId: profile._id,
    })
      .sort({ submissionVersion: -1, submittedAt: -1 })
      .lean()

    const submissions = records.map((rec) => ({
      _id: String(rec._id),
      submissionId: rec.submissionId,
      submissionVersion: rec.submissionVersion,
      submittedAt: rec.submittedAt instanceof Date ? rec.submittedAt.toISOString() : String(rec.submittedAt),
      statusAtSubmission: normaliseVerificationStatus(rec.statusAtSubmission),
      currentStatus: normaliseVerificationStatus(rec.currentStatus),
      profileSnapshot: rec.profileSnapshot,
      adminRemarks: rec.adminRemarks ?? null,
      correctionsRequired: rec.correctionsRequired ?? null,
      correctionItems: rec.correctionItems ?? [],
      reviewedAt: rec.reviewedAt ? new Date(rec.reviewedAt).toISOString() : null,
      reviewedByAdminName: rec.reviewedByAdminName ?? null,
      reviewTimeline: (rec.reviewTimeline ?? []).map((t) => ({
        ...t,
        at: t.at instanceof Date ? t.at.toISOString() : String(t.at),
      })),
      documents: (rec.documents ?? []).map((d) => {
        const docIdStr = String(d.vaultDocumentId)
        const links = signPair(docIdStr)
        return {
          docKey: d.docKey,
          docType: d.docType,
          label: d.label,
          vaultDocumentId: docIdStr,
          originalFilename: d.originalFilename,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          uploadedAt: d.uploadedAt instanceof Date ? d.uploadedAt.toISOString() : String(d.uploadedAt),
          version: d.version ?? 1,
          reviewStatus: d.reviewStatus ?? 'not_reviewed',
          reviewReason: d.reviewReason ?? null,
          reviewedByAdminName: d.reviewedByAdminName ?? null,
          reviewedAt: d.reviewedAt ? new Date(d.reviewedAt).toISOString() : null,
          ...links,
        }
      }),
    }))

    const [verSubmissions, verUploads] = await Promise.all([
      VerificationSubmission.find({ userId: auth.userId }).sort({ submittedAt: -1 }).lean(),
      VerificationUpload.find({ userId: auth.userId }).sort({ uploadedAt: 1, versionNumber: 1 }).lean(),
    ])

    if (verUploads.length > 0) {
      const uploadsByType = new Map<string, typeof verUploads>()
      for (const up of verUploads) {
        const arr = uploadsByType.get(up.documentType) ?? []
        arr.push(up)
        uploadsByType.set(up.documentType, arr)
      }
      for (const [docType, list] of uploadsByType.entries()) {
        const sorted = [...list].sort((a, b) => (b.versionNumber ?? 1) - (a.versionNumber ?? 1))
        const latest = sorted[0]
        if (!latest) continue
        const docKey = `verification_upload:${docType}`
        const rev = reviewMap.get(docKey)
        const lid = String(latest._id)
        const ext = latest.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
        currentDocuments.push({
          docKey,
          docType,
          label: docType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
          vaultDocumentId: lid,
          originalFilename: `${docType}-v${latest.versionNumber ?? 1}.${ext}`,
          mimeType: latest.mimeType || 'application/octet-stream',
          sizeBytes: latest.fileSize ?? 0,
          uploadedAt: (latest.uploadedAt instanceof Date ? latest.uploadedAt : new Date(latest.uploadedAt)).toISOString(),
          version: latest.versionNumber ?? 1,
          reviewStatus: rev?.status ?? 'not_reviewed',
          reviewReason: rev?.reason ?? null,
          reviewedAt: rev?.reviewedAt ? new Date(rev.reviewedAt).toISOString() : null,
          ...signPair(lid, 'verification_upload'),
          versionHistory: sorted.slice(1).map((prev) => {
            const pid = String(prev._id)
            const pExt = prev.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
            return {
              vaultDocumentId: pid,
              originalFilename: `${docType}-v${prev.versionNumber ?? 1}.${pExt}`,
              mimeType: prev.mimeType || 'application/octet-stream',
              uploadedAt: (prev.uploadedAt instanceof Date ? prev.uploadedAt : new Date(prev.uploadedAt)).toISOString(),
              version: prev.versionNumber ?? 1,
              ...signPair(pid, 'verification_upload'),
            }
          }),
        })
      }
    }

    const overallStatus = normaliseVerificationStatus(profile.verificationStatus)
    const serializedVerSubmissions = verSubmissions.map((vs, idx) => {
      const reqUploads = verUploads.filter((u) => String(u.requestId) === String(vs.requestId))
      return {
        _id: String(vs._id),
        submissionId: `VER-REQ-${String(vs._id).slice(-6).toUpperCase()}`,
        submissionVersion: idx + 1,
        submittedAt: vs.submittedAt instanceof Date ? vs.submittedAt.toISOString() : String(vs.submittedAt),
        statusAtSubmission: 'pending',
        currentStatus: normaliseVerificationStatus(vs.status === 'approved' ? 'verified' : vs.status),
        profileSnapshot: {
          fullName: profile.fullName,
          enrollmentNumber: profile.enrollmentNumber,
          universityName: profile.universityName,
          degree: profile.degree,
          department: profile.department,
          currentSemester: profile.currentSemester,
        },
        adminRemarks: vs.reviewNote ?? null,
        correctionsRequired: vs.status === 'changes_requested' ? (vs.reviewNote ?? null) : null,
        correctionItems: [],
        reviewedAt: vs.reviewedAt ? new Date(vs.reviewedAt).toISOString() : null,
        reviewedByAdminName: null,
        reviewTimeline: [],
        documents: reqUploads.map((u) => {
          const uid = String(u._id)
          const ext = u.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
          return {
            docKey: `verification_upload:${u.documentType}`,
            docType: u.documentType,
            label: u.documentType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            vaultDocumentId: uid,
            originalFilename: `${u.documentType}-v${u.versionNumber ?? 1}.${ext}`,
            mimeType: u.mimeType || 'application/octet-stream',
            sizeBytes: u.fileSize ?? 0,
            uploadedAt: (u.uploadedAt instanceof Date ? u.uploadedAt : new Date(u.uploadedAt)).toISOString(),
            version: u.versionNumber ?? 1,
            reviewStatus: vs.status === 'approved' ? 'verified' : 'not_reviewed',
            reviewReason: null,
            reviewedByAdminName: null,
            reviewedAt: vs.reviewedAt ? new Date(vs.reviewedAt).toISOString() : null,
            ...signPair(uid, 'verification_upload'),
          }
        }),
      }
    })
    const allSubmissions = [...submissions, ...serializedVerSubmissions]
    const pendingStatuses = new Set(['pending', 'under_review', 'resubmitted'])
    const pendingSubmissions = allSubmissions.filter((s) => pendingStatuses.has(s.currentStatus)).length
    const verifiedDocuments = currentDocuments.filter((d) => d.reviewStatus === 'verified').length
    const correctionRequiredDocuments = currentDocuments.filter((d) =>
      CORRECTION_DOC_STATUSES.has(d.reviewStatus),
    ).length
    const lastSubDate =
      profile.submittedAt
        ? new Date(profile.submittedAt).toISOString()
        : allSubmissions[0]?.submittedAt ?? null
    const latestRevDate =
      profile.reviewedAt ?? profile.verificationStatusUpdatedAt
        ? new Date((profile.reviewedAt ?? profile.verificationStatusUpdatedAt)!).toISOString()
        : null

    return NextResponse.json({
      overview: {
        overallStatus,
        totalSubmissions: allSubmissions.length || (profile.submissionVersion ?? 0),
        pendingSubmissions,
        verifiedDocuments,
        correctionRequiredDocuments,
        lastSubmissionDate: lastSubDate,
        latestReviewDate: latestRevDate,
        adminRemarks: profile.verificationReason ?? null,
        correctionsRequired: profile.correctionsRequired ?? null,
        correctionItems: profile.correctionItems ?? [],
      },
      currentDocuments,
      submissions: allSubmissions,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
