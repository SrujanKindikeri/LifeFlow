import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { calculateWeightedGpa } from '@/lib/academic/engine'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import { createEmailReplyToken, recordOutboundVerificationMessage } from '@/lib/academic/verification-messages'
import { syncLatestSubmissionOnAdminReview } from '@/lib/academic/submission-records'
import { evaluateProfileChecklistFromDb } from '@/lib/academic/document-matching'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { deleteEncryptedVaultBlob, readEncryptedVaultBlob } from '@/lib/vault/storage'
import { getStorageService } from '@/lib/storage'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import {
  buildAcademicApprovedEmail,
  buildAcademicRejectionEmail,
  buildAcademicReverificationEmail,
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
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AdminUser from '@/models/AdminUser'
import CareerItem from '@/models/CareerItem'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationUpload from '@/models/VerificationUpload'
import VaultDocument from '@/models/VaultDocument'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const MANDATORY_DOC_KEYS = new Set(['profile_photo', 'resume', 'id_card_front', 'id_card_back'])
const BLOCKING_DOC_STATUSES = new Set<DocumentReviewStatus>([
  'invalid',
  'unreadable',
  'missing',
  'correction_required',
])

function detachActiveDocumentFromProfile(
  profile: InstanceType<typeof AcademicProfile>,
  docKey: string,
  vaultDocumentId: string | null,
  filename: string,
  now: Date,
): string | null {
  let removedVaultDocId: string | null = vaultDocumentId

  if (docKey === 'profile_photo' || docKey === 'photo') {
    if (profile.profilePhotoDocId) {
      removedVaultDocId = removedVaultDocId || String(profile.profilePhotoDocId)
      profile.profilePhotoVersionHistory = [
        ...(profile.profilePhotoVersionHistory ?? []),
        {
          vaultDocumentId: new mongoose.Types.ObjectId(String(profile.profilePhotoDocId)),
          filename: filename || 'profile-photo',
          uploadedAt: profile.updatedAt || now,
        },
      ]
      profile.profilePhotoDocId = null
    }
  } else if (docKey === 'resume') {
    if (profile.cvVaultDocId) {
      removedVaultDocId = removedVaultDocId || String(profile.cvVaultDocId)
      profile.cvVersionHistory = [
        ...(profile.cvVersionHistory ?? []),
        {
          vaultDocumentId: new mongoose.Types.ObjectId(String(profile.cvVaultDocId)),
          filename: filename || 'resume.pdf',
          uploadedAt: profile.updatedAt || now,
        },
      ]
      profile.cvVaultDocId = null
    }
  } else if (docKey === 'id_card_front' || docKey === 'id_front') {
    if (profile.idCardFrontDocId) {
      removedVaultDocId = removedVaultDocId || String(profile.idCardFrontDocId)
      profile.idCardFrontDocId = null
    }
  } else if (docKey === 'id_card_back' || docKey === 'id_back') {
    if (profile.idCardBackDocId) {
      removedVaultDocId = removedVaultDocId || String(profile.idCardBackDocId)
      profile.idCardBackDocId = null
    }
  } else if (docKey.startsWith('supporting:')) {
    const sid = docKey.slice('supporting:'.length)
    const docs = profile.supportingDocuments ?? []
    const target = docs.find(
      (d) => d.id === sid || (vaultDocumentId && String(d.vaultDocumentId) === vaultDocumentId),
    )
    if (target) {
      removedVaultDocId = removedVaultDocId || String(target.vaultDocumentId)
      profile.supportingDocuments = docs.filter((d) => d.id !== target.id)
    }
  } else if (vaultDocumentId) {
    if (String(profile.profilePhotoDocId) === vaultDocumentId) profile.profilePhotoDocId = null
    if (String(profile.cvVaultDocId) === vaultDocumentId) profile.cvVaultDocId = null
    if (String(profile.idCardFrontDocId) === vaultDocumentId) profile.idCardFrontDocId = null
    if (String(profile.idCardBackDocId) === vaultDocumentId) profile.idCardBackDocId = null
    profile.supportingDocuments = (profile.supportingDocuments ?? []).filter(
      (d) => String(d.vaultDocumentId) !== vaultDocumentId,
    )
  }

  return removedVaultDocId
}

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
        .select('userId lifeFlowId profilePhotoDocId profilePhotoVersionHistory cvVaultDocId idCardFrontDocId idCardBackDocId cvVersionHistory supportingDocuments submittedSnapshot')
        .lean()
      if (!profile) {
        return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Profile not found.' } }, { status: 404 })
      }

      const snap = profile.submittedSnapshot
      const allowedIds = new Set<string>()
      const addId = (val: unknown) => {
        if (val) allowedIds.add(String(val))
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
      if (snap) {
        addId(snap.profilePhotoDocId)
        addId(snap.cvVaultDocId)
        addId(snap.idCardFrontDocId)
        addId(snap.idCardBackDocId)
        for (const sd of snap.supportingDocuments ?? []) {
          addId(sd.vaultDocumentId)
          for (const hv of sd.versionHistory ?? []) addId(hv.vaultDocumentId)
        }
      }
      if (!allowedIds.has(previewDocId)) {
        const msgMatch = await AcademicVerificationMessage.findOne({
          profileId: profile._id,
          'attachments.vaultDocumentId': new mongoose.Types.ObjectId(previewDocId),
        })
          .select('_id')
          .lean()
        if (msgMatch) allowedIds.add(previewDocId)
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
    const dateFromRaw = (searchParams.get('dateFrom') || '').trim()
    const dateToRaw = (searchParams.get('dateTo') || '').trim()
    const sortParam = searchParams.get('sort') || 'submittedAt'
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20))
    const skip = (page - 1) * limit

    const SUBMITTED_STATUSES = [
      'pending',
      'under_review',
      'changes_requested',
      'resubmitted',
      'verified',
      'rejected',
    ]

    const [subRecordProfileIds, verReqProfileIds] = await Promise.all([
      AcademicSubmissionRecord.distinct('profileId'),
      VerificationRequest.distinct('profileId', { status: { $ne: 'not_requested' } }),
    ])
    const submittedProfileIds = Array.from(
      new Set([...subRecordProfileIds.map(String), ...verReqProfileIds.map(String)]),
    ).map((id) => new mongoose.Types.ObjectId(id))

    const andConditions: Record<string, unknown>[] = [
      {
        $or: [
          { verificationStatus: { $in: SUBMITTED_STATUSES } },
          ...(submittedProfileIds.length > 0 ? [{ _id: { $in: submittedProfileIds } }] : []),
        ],
      },
    ]

    if (statusParam !== 'all') {
      andConditions.push({ verificationStatus: statusParam })
    }

    if (dateFromRaw || dateToRaw) {
      const dateCond: Record<string, Date> = {}
      if (dateFromRaw) {
        const dFrom = new Date(dateFromRaw)
        if (!Number.isNaN(dFrom.getTime())) dateCond.$gte = dFrom
      }
      if (dateToRaw) {
        const dTo = new Date(dateToRaw)
        if (!Number.isNaN(dTo.getTime())) {
          dTo.setHours(23, 59, 59, 999)
          dateCond.$lte = dTo
        }
      }
      if (Object.keys(dateCond).length > 0) {
        andConditions.push({ submittedAt: dateCond })
      }
    }

    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      const emailUsers = await User.find({ $or: [{ email: rx }, { publicId: rx }, { name: rx }] })
        .select('_id')
        .lean()
      const matchedUserIds = emailUsers.map((u) => u._id)
      andConditions.push({
        $or: [
          { lifeFlowId: rx },
          { fullName: rx },
          { enrollmentNumber: rx },
          { universityName: rx },
          { department: rx },
          { degree: rx },
          ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
        ],
      })
    }

    const filter: Record<string, unknown> =
      andConditions.length === 1 ? andConditions[0] : { $and: andConditions }

    const sortSpec: Record<string, 1 | -1> =
      sortParam === 'updatedAt'
        ? { updatedAt: -1 }
        : sortParam === 'name'
          ? { fullName: 1 }
          : { submittedAt: -1, updatedAt: -1 }

    const [
      rawRows,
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
      AcademicProfile.countDocuments({ verificationStatus: 'pending' }),
      AcademicProfile.countDocuments({ verificationStatus: 'under_review' }),
      AcademicProfile.countDocuments({ verificationStatus: 'changes_requested' }),
      AcademicProfile.countDocuments({ verificationStatus: 'resubmitted' }),
      AcademicProfile.countDocuments({ verificationStatus: 'verified' }),
      AcademicProfile.countDocuments({ verificationStatus: 'rejected' }),
    ])

    // Prioritize pending/resubmitted/under_review/changes_requested when viewing All Submissions
    const STATUS_PRIORITY: Record<string, number> = {
      pending: 0,
      resubmitted: 1,
      under_review: 2,
      changes_requested: 3,
      verified: 4,
      rejected: 5,
      not_submitted: 6,
    }
    const rows =
      statusParam === 'all' && sortParam === 'submittedAt'
        ? [...rawRows].sort((a, b) => {
            const pa = STATUS_PRIORITY[a.verificationStatus ?? 'not_submitted'] ?? 9
            const pb = STATUS_PRIORITY[b.verificationStatus ?? 'not_submitted'] ?? 9
            if (pa !== pb) return pa - pb
            const ta = a.submittedAt ? new Date(a.submittedAt).getTime() : 0
            const tb = b.submittedAt ? new Date(b.submittedAt).getTime() : 0
            return tb - ta
          })
        : rawRows

    const userIds = rows.map((r) => r.userId)
    const profileIds = rows.map((r) => r._id)
    const reviewerIds = Array.from(
      new Set(
        rows
          .map((r) => r.reviewedByAdminId)
          .filter((id): id is string => Boolean(id && mongoose.Types.ObjectId.isValid(id))),
      ),
    )
    const [users, allGrades, allCareerItems, allSubmissions, reviewerAdmins, allVerSubmissions, allVerUploads] = await Promise.all([
      User.find({ _id: { $in: userIds } }).select('_id email phone publicId name').lean(),
      AcademicGrade.find({ userId: { $in: userIds } }).lean(),
      CareerItem.find({ userId: { $in: userIds }, kind: { $in: ['skill', 'certification'] } })
        .select('userId kind title status')
        .lean(),
      AcademicSubmissionRecord.find({ profileId: { $in: profileIds } })
        .sort({ submissionVersion: -1, submittedAt: -1 })
        .lean(),
      reviewerIds.length > 0
        ? AdminUser.find({ _id: { $in: reviewerIds } }).select('_id name').lean()
        : Promise.resolve([]),
      userIds.length > 0
        ? VerificationSubmission.find({ userId: { $in: userIds } }).sort({ submittedAt: -1 }).lean()
        : Promise.resolve([]),
      userIds.length > 0
        ? VerificationUpload.find({ userId: { $in: userIds } }).sort({ uploadedAt: 1, versionNumber: 1 }).lean()
        : Promise.resolve([]),
    ])

    const verSubsByUser = new Map<string, typeof allVerSubmissions>()
    for (const vs of allVerSubmissions) {
      const uid = String(vs.userId)
      const list = verSubsByUser.get(uid) ?? []
      list.push(vs)
      verSubsByUser.set(uid, list)
    }
    const verUploadsByUser = new Map<string, typeof allVerUploads>()
    for (const vu of allVerUploads) {
      const uid = String(vu.userId)
      const list = verUploadsByUser.get(uid) ?? []
      list.push(vu)
      verUploadsByUser.set(uid, list)
    }

    const adminNameMap = new Map(reviewerAdmins.map((a) => [String(a._id), a.name]))
    const submissionsByProfile = new Map<string, typeof allSubmissions>()
    for (const sub of allSubmissions) {
      const pid = String(sub.profileId)
      const list = submissionsByProfile.get(pid) ?? []
      list.push(sub)
      submissionsByProfile.set(pid, list)
    }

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
        const photoId = snap ? snap.profilePhotoDocId : r.profilePhotoDocId
        const cvId = snap ? snap.cvVaultDocId : r.cvVaultDocId
        const frontId = snap ? snap.idCardFrontDocId : r.idCardFrontDocId
        const backId = snap ? snap.idCardBackDocId : r.idCardBackDocId
        const supList = snap ? snap.supportingDocuments : r.supportingDocuments ?? []
        const supIds = supList.flatMap((sd) => [
          sd.vaultDocumentId,
          ...(sd.versionHistory ?? []).map((hv) => hv.vaultDocumentId),
        ])
        const photoHistIds = (r.profilePhotoVersionHistory ?? []).map((v) => v.vaultDocumentId)
        const cvHistIds = (r.cvVersionHistory ?? []).map((v) => v.vaultDocumentId)
        return [photoId, cvId, frontId, backId, ...supIds, ...photoHistIds, ...cvHistIds]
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
        signedPreviewUrl: string
        signedDownloadUrl: string
        versionHistory?: Array<{
          vaultDocumentId: string
          originalFilename: string
          mimeType: string
          uploadedAt: Date | string
          version: number
          signedPreviewUrl: string
          signedDownloadUrl: string
        }>
      }> = []

      const signAdminLinks = (docIdStr: string) => ({
        signedPreviewUrl: buildSignedDocumentUrl({
          docId: docIdStr,
          profileId: String(r._id),
          viewerRole: 'admin',
          viewerId: admin.adminId,
          mode: 'preview',
        }),
        signedDownloadUrl: buildSignedDocumentUrl({
          docId: docIdStr,
          profileId: String(r._id),
          viewerRole: 'admin',
          viewerId: admin.adminId,
          mode: 'download',
        }),
      })

      const pushCoreDoc = (
        docKey: string,
        docType: AcademicDocType,
        label: string,
        idObj: unknown,
        version = 1,
        rawHistory: Array<{ vaultDocumentId: unknown; filename: string; uploadedAt: Date | string }> = [],
      ) => {
        if (!idObj) return
        const idStr = String(idObj)
        const meta = docMap.get(idStr)
        if (!meta) return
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
              uploadedAt: hv.uploadedAt,
              version: idx + 1,
              ...signAdminLinks(hid),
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
          uploadedAt: meta.uploadedAt,
          version,
          isMandatory: true,
          reviewStatus: rev?.status ?? 'not_reviewed',
          reviewReason: rev?.reason ?? null,
          reviewedByAdminName: rev?.reviewedByAdminName ?? null,
          reviewedAt: rev?.reviewedAt ?? null,
          ...signAdminLinks(idStr),
          versionHistory,
        })
      }

      pushCoreDoc(
        'profile_photo',
        'profile_photo',
        'Profile Photograph',
        source.profilePhotoDocId,
        (r.profilePhotoVersionHistory ?? []).length || 1,
        r.profilePhotoVersionHistory ?? [],
      )
      pushCoreDoc(
        'resume',
        'resume',
        'Resume / CV',
        source.cvVaultDocId,
        (r.cvVersionHistory ?? []).length || 1,
        r.cvVersionHistory ?? [],
      )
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
          ...signAdminLinks(idStr),
          versionHistory: (sd.versionHistory ?? []).map((hv) => {
            const hid = String(hv.vaultDocumentId)
            const hMeta = docMap.get(hid)
            return {
              vaultDocumentId: hid,
              originalFilename: hMeta?.originalFilename ?? hv.originalFilename,
              mimeType: hMeta?.mimeType ?? sd.mimeType,
              uploadedAt: hv.uploadedAt,
              version: hv.version ?? 1,
              ...signAdminLinks(hid),
            }
          }),
        })
      }

      const uVerUploads = verUploadsByUser.get(uid) ?? []
      if (uVerUploads.length > 0) {
        const byType = new Map<string, typeof uVerUploads>()
        for (const up of uVerUploads) {
          const arr = byType.get(up.documentType) ?? []
          arr.push(up)
          byType.set(up.documentType, arr)
        }
        for (const [docType, list] of byType.entries()) {
          const sorted = [...list].sort((a, b) => (b.versionNumber ?? 1) - (a.versionNumber ?? 1))
          const latest = sorted[0]
          if (!latest) continue
          const docKey = `verification_upload:${docType}`
          const rev = reviewMap.get(docKey)
          const lid = String(latest._id)
          const ext = latest.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
          documents.push({
            docKey,
            docType: docType as AcademicDocType,
            label: docType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            vaultDocumentId: lid,
            originalFilename: `${docType}-v${latest.versionNumber ?? 1}.${ext}`,
            mimeType: latest.mimeType || 'application/octet-stream',
            sizeBytes: latest.fileSize ?? 0,
            uploadedAt: latest.uploadedAt,
            version: latest.versionNumber ?? 1,
            isMandatory: false,
            reviewStatus: rev?.status ?? 'not_reviewed',
            reviewReason: rev?.reason ?? null,
            reviewedByAdminName: rev?.reviewedByAdminName ?? null,
            reviewedAt: rev?.reviewedAt ?? null,
            signedPreviewUrl: buildSignedDocumentUrl({
              docId: lid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'preview',
              source: 'verification_upload',
            }),
            signedDownloadUrl: buildSignedDocumentUrl({
              docId: lid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'download',
              source: 'verification_upload',
            }),
            versionHistory: sorted.slice(1).map((prev) => {
              const pid = String(prev._id)
              const pExt = prev.mimeType?.split('/')?.[1]?.replace(/[^a-z0-9]/gi, '') || 'bin'
              return {
                vaultDocumentId: pid,
                originalFilename: `${docType}-v${prev.versionNumber ?? 1}.${pExt}`,
                mimeType: prev.mimeType || 'application/octet-stream',
                uploadedAt: prev.uploadedAt,
                version: prev.versionNumber ?? 1,
                signedPreviewUrl: buildSignedDocumentUrl({
                  docId: pid,
                  profileId: String(r._id),
                  viewerRole: 'admin',
                  viewerId: admin.adminId,
                  mode: 'preview',
                  source: 'verification_upload',
                }),
                signedDownloadUrl: buildSignedDocumentUrl({
                  docId: pid,
                  profileId: String(r._id),
                  viewerRole: 'admin',
                  viewerId: admin.adminId,
                  mode: 'download',
                  source: 'verification_upload',
                }),
              }
            }),
          })
        }
      }

      const uVerSubs = verSubsByUser.get(uid) ?? []
      const effectiveSubVersion =
        (r.submissionVersion ?? 0) > 0
          ? r.submissionVersion
          : (submissionsByProfile.get(String(r._id))?.length ?? 0) + uVerSubs.length
      const effectiveSubmittedAt = r.submittedAt ?? uVerSubs[0]?.submittedAt ?? null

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
        submissionVersion: effectiveSubVersion,
        verifiedVersion: r.verifiedVersion ?? null,
        assignedReviewerId: r.assignedReviewerId ?? null,
        assignedReviewerName: r.assignedReviewerName ?? null,
        submittedAt: effectiveSubmittedAt,
        reviewedAt: r.reviewedAt ?? null,
        reviewedByAdminId: r.reviewedByAdminId ?? null,
        reviewedByAdminName:
          (r.reviewedByAdminId ? adminNameMap.get(r.reviewedByAdminId) : null) ??
          r.assignedReviewerName ??
          null,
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
        profilePhotoVersionHistory: (r.profilePhotoVersionHistory ?? []).map((v) => {
          const vid = String(v.vaultDocumentId)
          return {
            vaultDocumentId: vid,
            filename: v.filename,
            uploadedAt: v.uploadedAt,
            signedPreviewUrl: buildSignedDocumentUrl({
              docId: vid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'preview',
            }),
            signedDownloadUrl: buildSignedDocumentUrl({
              docId: vid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'download',
            }),
          }
        }),
        cvVersionHistory: (r.cvVersionHistory ?? []).map((v) => {
          const vid = String(v.vaultDocumentId)
          return {
            vaultDocumentId: vid,
            filename: v.filename,
            uploadedAt: v.uploadedAt,
            signedPreviewUrl: buildSignedDocumentUrl({
              docId: vid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'preview',
            }),
            signedDownloadUrl: buildSignedDocumentUrl({
              docId: vid,
              profileId: String(r._id),
              viewerRole: 'admin',
              viewerId: admin.adminId,
              mode: 'download',
            }),
          }
        }),
        latestSubmissionId: (submissionsByProfile.get(String(r._id)) ?? [])[0]?.submissionId ?? null,
        submissions: (submissionsByProfile.get(String(r._id)) ?? []).map((sub) => ({
          _id: String(sub._id),
          submissionId: sub.submissionId,
          submissionVersion: sub.submissionVersion,
          submittedAt: sub.submittedAt,
          statusAtSubmission: sub.statusAtSubmission,
          currentStatus: sub.currentStatus,
          adminRemarks: sub.adminRemarks ?? null,
          correctionsRequired: sub.correctionsRequired ?? null,
          reviewedAt: sub.reviewedAt ?? null,
          reviewedByAdminName: sub.reviewedByAdminName ?? null,
          reviewTimeline: sub.reviewTimeline ?? [],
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
              uploadedAt: d.uploadedAt,
              version: d.version ?? 1,
              reviewStatus: d.reviewStatus ?? 'not_reviewed',
              reviewReason: d.reviewReason ?? null,
              signedPreviewUrl: buildSignedDocumentUrl({
                docId: did,
                profileId: String(r._id),
                viewerRole: 'admin',
                viewerId: admin.adminId,
                mode: 'preview',
              }),
              signedDownloadUrl: buildSignedDocumentUrl({
                docId: did,
                profileId: String(r._id),
                viewerRole: 'admin',
                viewerId: admin.adminId,
                mode: 'download',
              }),
            }
          }),
        })),
        cvDoc: source.cvVaultDocId ? (docMap.get(String(source.cvVaultDocId)) ?? null) : null,
        idCardFrontDoc: source.idCardFrontDocId ? (docMap.get(String(source.idCardFrontDocId)) ?? null) : null,
        idCardBackDoc: source.idCardBackDocId ? (docMap.get(String(source.idCardBackDocId)) ?? null) : null,
        updatedAt: r.updatedAt,
      }
    })

    return NextResponse.json({
      counts: {
        totalSubmitted:
          pendingCount +
          underReviewCount +
          changesRequestedCount +
          resubmittedCount +
          verifiedCount +
          rejectedCount,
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
      | 'revoke_document'
      | 'delete_document'
      | 'update_checklist'
      | 'approve'
      | 'reject'
      | 'request_changes'
      | 'revoke'
      | 'request_reverification'
      | 'lock_profile'
      | 'unlock_profile'

    const requiredAction =
      action === 'approve'
        ? 'approve'
        : action === 'delete_document'
          ? 'delete'
          : action === 'reject' ||
              action === 'request_changes' ||
              action === 'revoke' ||
              action === 'request_reverification' ||
              action === 'revoke_document' ||
              action === 'lock_profile' ||
              action === 'unlock_profile'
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
      await syncLatestSubmissionOnAdminReview({
        profile,
        adminId: admin.adminId,
        adminName: admin.name,
        now,
      })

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

    // ── Revoke / remove an uploaded document (preserves audit + version history) ──
    if (action === 'revoke_document') {
      const docKey = String(body?.docKey ?? '').trim()
      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 600) : ''
      const confirmRevoke = Boolean(body?.confirmRevoke)
      if (!docKey || !confirmRevoke || !isMeaningfulText(reason)) {
        return NextResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Explicit confirmation, docKey, and a clear reason (at least 3 alphanumeric characters) are required to revoke a document.',
            },
          },
          { status: 400 },
        )
      }

      const prevStatus = profile.verificationStatus
      const docLabel = String(body?.label || docKey)
      const resolvedVaultDocId = detachActiveDocumentFromProfile(
        profile,
        docKey,
        body?.vaultDocumentId ? String(body.vaultDocumentId) : null,
        docLabel,
        now,
      )
      const reviews = profile.documentReviews ?? []
      const idx = reviews.findIndex((r) => r.docKey === docKey)
      if (idx >= 0) {
        reviews[idx].status = 'invalid'
        reviews[idx].reason = reason
        reviews[idx].vaultDocumentId = resolvedVaultDocId ?? reviews[idx].vaultDocumentId ?? null
        reviews[idx].reviewedByAdminId = admin.adminId
        reviews[idx].reviewedByAdminName = admin.name
        reviews[idx].reviewedAt = now
      } else {
        reviews.push({
          docKey,
          docType: (body?.docType as AcademicDocType) || 'other',
          label: docLabel,
          vaultDocumentId: resolvedVaultDocId,
          status: 'invalid',
          reason,
          reviewedByAdminId: admin.adminId,
          reviewedByAdminName: admin.name,
          reviewedAt: now,
        })
      }
      profile.documentReviews = reviews

      const existingItems = profile.correctionItems ?? []
      const filteredItems = existingItems.filter((ci) => ci.field !== docKey)
      filteredItems.push({
        targetType: 'document',
        field: docKey,
        label: docLabel,
        reason,
        instruction: `Document revoked by administration: ${reason}. Please upload a valid replacement document.`,
        resolved: false,
      })
      profile.correctionItems = filteredItems
      profile.correctionsRequired = `${docLabel}: ${reason}`

      if (prevStatus === 'verified' || body?.requireReplacement !== false) {
        profile.verificationStatus = 'changes_requested'
        profile.verifiedVersion = null
      }
      profile.reviewedAt = now
      profile.reviewedByAdminId = admin.adminId
      profile.assignedReviewerId = admin.adminId
      profile.assignedReviewerName = admin.name
      profile.verificationHistory = [
        ...(profile.verificationHistory ?? []),
        {
          status: profile.verificationStatus,
          previousStatus: prevStatus,
          profileVersion: profile.submissionVersion || 1,
          actionByRole: 'admin',
          actorId: admin.adminId,
          actorName: admin.name,
          reason: `Revoked document "${docLabel}": ${reason}`,
          correctionsRequired: profile.correctionsRequired,
          at: now,
        },
      ]
      profile.serverRevision += 1
      await profile.save()

      await syncLatestSubmissionOnAdminReview({
        profile,
        adminId: admin.adminId,
        adminName: admin.name,
        previousStatus: prevStatus,
        newStatus: profile.verificationStatus,
        remarks: `Document "${docLabel}" revoked: ${reason}`,
        correctionsRequired: profile.correctionsRequired,
        now,
      })

      await writeAuditLog({
        actor: admin,
        action: 'academic_document_revoked',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          docKey,
          docLabel,
          previousStatus: prevStatus,
          newStatus: profile.verificationStatus,
          reason,
        },
      })

      const correctionUrl = await createCorrectionAccessToken({
        userId: String(profile.userId),
        profileId: String(profile._id),
        submissionVersion: profile.submissionVersion || 1,
      })
      const emailContent = buildChangesRequestedEmail({
        studentName: profile.fullName || studentUser?.name || 'Student',
        correctionItems: profile.correctionItems,
        correctionUrl,
        summaryNote: `Document "${docLabel}" was revoked and requires a replacement: ${reason}`,
      })
      const emailDelivery = await dispatchVerificationEmailAndInApp({
        userId: String(profile.userId),
        lifeFlowId: profile.lifeFlowId,
        logType: 'ACADEMIC_VERIFICATION_CHANGES_REQUESTED',
        eventKey: `doc-revoke:${docKey}:${now.getTime()}`,
        title: emailContent.subject,
        message: `Document "${docLabel}" was revoked (${reason}). Please upload a replacement in your Academic Profile.`,
        emailText: emailContent.text,
        emailHtml: emailContent.html,
      })

      return NextResponse.json({
        ok: true,
        revoked: true,
        docKey,
        verificationStatus: profile.verificationStatus,
        documentReviews: profile.documentReviews,
        correctionItems: profile.correctionItems,
        emailDelivery,
      })
    }

    // ── Permanent Document Delete ─────────────────────────────────────────────
    if (action === 'delete_document') {
      const docKey = String(body?.docKey ?? '').trim()
      const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 600) : ''
      const confirmDelete = Boolean(body?.confirmDelete)
      const allowVerifiedDelete = Boolean(body?.allowVerifiedDelete)
      const docSource = String(body?.docSource ?? 'vault').trim()
      const docLabel = String(body?.label || docKey)
      let targetVaultDocId = body?.vaultDocumentId ? String(body.vaultDocumentId).trim() : null

      if (!docKey || !confirmDelete || !isMeaningfulText(reason)) {
        return NextResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message:
                'Explicit confirmation, docKey, and a clear reason (at least 3 alphanumeric characters) are required to permanently delete a document.',
            },
          },
          { status: 400 },
        )
      }

      const prevStatus = profile.verificationStatus
      if (prevStatus === 'verified' && !allowVerifiedDelete) {
        return NextResponse.json(
          {
            error: {
              code: 'RETENTION_POLICY_BLOCKED',
              message:
                'This student is currently verified. Retention policy blocks permanent deletion of verified documents unless you revoke the document first or explicitly override retention.',
            },
          },
          { status: 409 },
        )
      }

      let deletedFilename = docLabel
      if (docSource === 'verification_upload' || docKey.startsWith('verification_upload:')) {
        const uploadDocType = docKey.startsWith('verification_upload:')
          ? docKey.slice('verification_upload:'.length)
          : docKey
        const uploadDoc =
          targetVaultDocId && mongoose.isValidObjectId(targetVaultDocId)
            ? await VerificationUpload.findOne({ _id: targetVaultDocId, userId: profile.userId })
            : await VerificationUpload.findOne({ userId: profile.userId, docType: uploadDocType }).sort({
                uploadedAt: -1,
              })

        if (!uploadDoc) {
          return NextResponse.json(
            { error: { code: 'DOCUMENT_NOT_FOUND', message: 'Verification upload record could not be found.' } },
            { status: 404 },
          )
        }

        deletedFilename = uploadDoc.documentType || docLabel
        try {
          const storage = await getStorageService()
          await storage.delete(uploadDoc.storagePath)
        } catch (storageErr) {
          return NextResponse.json(
            {
              error: {
                code: 'STORAGE_DELETE_FAILED',
                message:
                  storageErr instanceof Error
                    ? `Storage deletion failed: ${storageErr.message}. Database record was preserved so you can retry.`
                    : 'Storage deletion failed. Database record was preserved so you can retry.',
              },
            },
            { status: 502 },
          )
        }

        await VerificationUpload.deleteOne({ _id: uploadDoc._id })
      } else {
        if (!targetVaultDocId) {
          if (docKey === 'profile_photo' || docKey === 'photo') {
            targetVaultDocId = profile.profilePhotoDocId ? String(profile.profilePhotoDocId) : null
          } else if (docKey === 'resume') {
            targetVaultDocId = profile.cvVaultDocId ? String(profile.cvVaultDocId) : null
          } else if (docKey === 'id_card_front' || docKey === 'id_front') {
            targetVaultDocId = profile.idCardFrontDocId ? String(profile.idCardFrontDocId) : null
          } else if (docKey === 'id_card_back' || docKey === 'id_back') {
            targetVaultDocId = profile.idCardBackDocId ? String(profile.idCardBackDocId) : null
          } else if (docKey.startsWith('supporting:')) {
            const sid = docKey.slice('supporting:'.length)
            const sd = (profile.supportingDocuments ?? []).find((d) => d.id === sid)
            targetVaultDocId = sd?.vaultDocumentId ? String(sd.vaultDocumentId) : null
          }
        }

        if (!targetVaultDocId || !mongoose.isValidObjectId(targetVaultDocId)) {
          return NextResponse.json(
            { error: { code: 'DOCUMENT_NOT_FOUND', message: 'Document ID could not be resolved for deletion.' } },
            { status: 404 },
          )
        }

        const vaultDoc = await VaultDocument.findOne({ _id: targetVaultDocId, userId: profile.userId })
        if (!vaultDoc || vaultDoc.deleted) {
          return NextResponse.json(
            { error: { code: 'DOCUMENT_NOT_FOUND', message: 'Document does not exist or has already been deleted.' } },
            { status: 404 },
          )
        }

        deletedFilename = vaultDoc.originalFilename || docLabel
        try {
          await deleteEncryptedVaultBlob({
            userId: String(profile.userId),
            storageKey: vaultDoc.storageKey,
            provider: vaultDoc.storageProvider,
            strict: true,
          })
        } catch (storageErr) {
          return NextResponse.json(
            {
              error: {
                code: 'STORAGE_DELETE_FAILED',
                message:
                  storageErr instanceof Error
                    ? `Storage deletion failed: ${storageErr.message}. Database record was preserved so you can retry.`
                    : 'Storage deletion failed. Database record was preserved so you can retry.',
              },
            },
            { status: 502 },
          )
        }

        vaultDoc.deleted = true
        vaultDoc.deletedAt = now
        await vaultDoc.save()
      }

      detachActiveDocumentFromProfile(profile, docKey, targetVaultDocId, deletedFilename, now)

      const reviews = profile.documentReviews ?? []
      const idx = reviews.findIndex((r) => r.docKey === docKey)
      if (idx >= 0) {
        reviews[idx].status = 'missing'
        reviews[idx].reason = `Permanently deleted: ${reason}`
        reviews[idx].vaultDocumentId = null
        reviews[idx].reviewedByAdminId = admin.adminId
        reviews[idx].reviewedByAdminName = admin.name
        reviews[idx].reviewedAt = now
      } else {
        reviews.push({
          docKey,
          docType: (body?.docType as AcademicDocType) || 'other',
          label: docLabel,
          vaultDocumentId: null,
          status: 'missing',
          reason: `Permanently deleted: ${reason}`,
          reviewedByAdminId: admin.adminId,
          reviewedByAdminName: admin.name,
          reviewedAt: now,
        })
      }
      profile.documentReviews = reviews

      if (prevStatus === 'verified' || MANDATORY_DOC_KEYS.has(docKey)) {
        profile.verificationStatus = 'changes_requested'
        profile.verifiedVersion = null
      }
      profile.reviewedAt = now
      profile.reviewedByAdminId = admin.adminId
      profile.assignedReviewerId = admin.adminId
      profile.assignedReviewerName = admin.name
      profile.verificationHistory = [
        ...(profile.verificationHistory ?? []),
        {
          status: profile.verificationStatus,
          previousStatus: prevStatus,
          profileVersion: profile.submissionVersion || 1,
          actionByRole: 'admin',
          actorId: admin.adminId,
          actorName: admin.name,
          reason: `Permanently deleted document "${deletedFilename}" (${docKey}): ${reason}`,
          correctionsRequired: profile.correctionsRequired,
          at: now,
        },
      ]
      profile.serverRevision += 1
      await profile.save()

      await syncLatestSubmissionOnAdminReview({
        profile,
        adminId: admin.adminId,
        adminName: admin.name,
        previousStatus: prevStatus,
        newStatus: profile.verificationStatus,
        remarks: `Document "${deletedFilename}" permanently deleted: ${reason}`,
        correctionsRequired: profile.correctionsRequired,
        now,
      })

      await writeAuditLog({
        actor: admin,
        action: 'academic_document_deleted',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          docKey,
          docLabel,
          filename: deletedFilename,
          vaultDocumentId: targetVaultDocId,
          docSource,
          previousStatus: prevStatus,
          newStatus: profile.verificationStatus,
          reason,
        },
      })

      return NextResponse.json({
        ok: true,
        deleted: true,
        docKey,
        vaultDocumentId: targetVaultDocId,
        filename: deletedFilename,
        verificationStatus: profile.verificationStatus,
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

    // ── Admin Profile Access: Lock / Unlock Profile ──────────────────────────
    if (action === 'lock_profile' || action === 'unlock_profile') {
      const lockReason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : ''
      if (action === 'lock_profile') {
        profile.profileLocked = true
        profile.profileLockedAt = now
        profile.profileLockedByAdminId = admin.adminId
        profile.profileLockedByAdminName = admin.name
        profile.profileLockReason = lockReason || 'Locked by administrator'
      } else {
        profile.profileLocked = false
        profile.profileUnlockedAt = now
        profile.profileUnlockedByAdminId = admin.adminId
        profile.profileUnlockedByAdminName = admin.name
        profile.profileLockReason = lockReason || 'Unlocked by administrator'
      }

      profile.verificationHistory = [
        ...(profile.verificationHistory ?? []),
        {
          status: profile.verificationStatus || 'not_submitted',
          previousStatus: profile.verificationStatus || 'not_submitted',
          profileVersion: profile.submissionVersion ?? 0,
          actionByRole: 'admin',
          actorId: admin.adminId,
          actorName: admin.name,
          reason:
            action === 'lock_profile'
              ? `Academic profile locked${lockReason ? `: ${lockReason}` : ''}`
              : `Academic profile unlocked${lockReason ? `: ${lockReason}` : ''}`,
          at: now,
        },
      ]
      profile.serverRevision += 1
      await profile.save()

      await writeAuditLog({
        actor: admin,
        action: action === 'lock_profile' ? 'academic_profile_locked' : 'academic_profile_unlocked',
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: {
          lifeFlowId: profile.lifeFlowId,
          reason: lockReason || null,
          profileLocked: profile.profileLocked,
        },
      })

      return NextResponse.json({
        ok: true,
        profileLocked: profile.profileLocked,
        profileLockedAt: profile.profileLockedAt ? profile.profileLockedAt.toISOString() : null,
        profileLockedByAdminName: profile.profileLockedByAdminName ?? null,
        profileLockReason: profile.profileLockReason ?? null,
        profileUnlockedAt: profile.profileUnlockedAt ? profile.profileUnlockedAt.toISOString() : null,
        profileUnlockedByAdminName: profile.profileUnlockedByAdminName ?? null,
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
      const evalResult = await evaluateProfileChecklistFromDb(profile)

      if (!evalResult.canApprove && !body?.bypassChecklistForLegacy) {
        return NextResponse.json(
          {
            error: {
              code: 'CHECKLIST_INCOMPLETE',
              message: `Complete the verification checklist and mandatory document reviews before approving: ${evalResult.blockingItems.join(', ')}.`,
            },
            blockingItems: evalResult.blockingItems,
            checklistSummary: evalResult.checklistSummary,
          },
          { status: 400 },
        )
      }
    }

    const statusMap: Record<
      'mark_under_review' | 'approve' | 'reject' | 'request_changes' | 'revoke' | 'request_reverification',
      AcademicVerificationStatus
    > = {
      mark_under_review: 'under_review',
      approve: 'verified',
      reject: 'rejected',
      request_changes: 'changes_requested',
      revoke: 'rejected',
      request_reverification: 'under_review',
    }
    const nextStatus = statusMap[action]
    if (!nextStatus) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid action.' } }, { status: 400 })
    }

    if (action === 'request_reverification') {
      if (profile.verificationStatus !== 'verified') {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Re-verification can only be initiated on a verified profile.' } },
          { status: 400 },
        )
      }
      if (!isMeaningfulText(reason)) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'Provide a clear reason for initiating re-verification.' } },
          { status: 400 },
        )
      }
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
        if (ci.field === 'profile_photo') prevVal = String((snap ? snap.profilePhotoDocId : profile.profilePhotoDocId) ?? '')
        else if (ci.field === 'resume') prevVal = String((snap ? snap.cvVaultDocId : profile.cvVaultDocId) ?? '')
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
      const rawItems = Array.isArray(body?.correctionItems) ? (body.correctionItems as Array<Record<string, unknown>>) : []
      const reviews = profile.documentReviews ?? []
      for (const ci of enrichedItems) {
        const isDocField =
          MANDATORY_DOC_KEYS.has(ci.field) ||
          ci.field.startsWith('supporting:') ||
          ci.field.startsWith('verification_upload:')
        if (isDocField) {
          const rawMatch = rawItems.find((item) => String(item?.field ?? '') === ci.field)
          let resolvedDocId = rawMatch?.vaultDocumentId ? String(rawMatch.vaultDocumentId) : null
          if (!resolvedDocId) {
            if (ci.field === 'profile_photo' && profile.profilePhotoDocId) resolvedDocId = String(profile.profilePhotoDocId)
            else if (ci.field === 'resume' && profile.cvVaultDocId) resolvedDocId = String(profile.cvVaultDocId)
            else if (ci.field === 'id_card_front' && profile.idCardFrontDocId) resolvedDocId = String(profile.idCardFrontDocId)
            else if (ci.field === 'id_card_back' && profile.idCardBackDocId) resolvedDocId = String(profile.idCardBackDocId)
            else if (ci.field.startsWith('supporting:')) {
              const sid = ci.field.slice('supporting:'.length)
              const sd = (profile.supportingDocuments ?? []).find((x) => x.id === sid)
              if (sd?.vaultDocumentId) resolvedDocId = String(sd.vaultDocumentId)
            }
          }
          const resolvedDocType = (
            rawMatch?.docType
              ? String(rawMatch.docType)
              : MANDATORY_DOC_KEYS.has(ci.field)
                ? ci.field
                : 'other'
          ) as AcademicDocType

          const idx = reviews.findIndex((r) => r.docKey === ci.field)
          if (idx >= 0) {
            reviews[idx].status = 'correction_required'
            reviews[idx].reason = ci.reason
            if (resolvedDocId) reviews[idx].vaultDocumentId = resolvedDocId
            reviews[idx].reviewedByAdminId = admin.adminId
            reviews[idx].reviewedByAdminName = admin.name
            reviews[idx].reviewedAt = now
          } else {
            reviews.push({
              docKey: ci.field,
              docType: resolvedDocType,
              label: ci.label,
              vaultDocumentId: resolvedDocId,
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
    } else if (action === 'reject' || action === 'revoke' || action === 'request_reverification') {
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
    await syncLatestSubmissionOnAdminReview({
      profile,
      adminId: admin.adminId,
      adminName: admin.name,
      previousStatus: prevStatus,
      newStatus: nextStatus,
      remarks: reason || null,
      correctionsRequired: action === 'request_changes' ? correctionsRequired || null : null,
      now,
    })

    const auditActionMap = {
      mark_under_review: 'academic_profile_verified',
      approve: 'academic_profile_verified',
      reject: 'academic_profile_rejected',
      request_changes: 'academic_profile_changes_requested',
      revoke: 'academic_verification_revoked',
      request_reverification: 'academic_verification_status_changed',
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
        const replyToken = createEmailReplyToken({
          userId: String(profile.userId),
          profileId: String(profile._id),
        })
        await recordOutboundVerificationMessage({
          userId: String(profile.userId),
          profileId: String(profile._id),
          lifeFlowId: profile.lifeFlowId,
          adminId: admin.adminId,
          adminName: admin.name,
          studentEmail: studentUser?.email ?? null,
          subject: emailContent.subject,
          bodyText: emailContent.text,
          bodyHtml: emailContent.html,
          deliveryStatus: emailDelivery.emailSent ? 'sent' : 'failed',
          replyToken,
          channel: 'email',
        }).catch(() => {})
      } else if (action === 'approve') {
        const msg = 'Your Academic Profile has been verified. Protected Academic and Placement features are now unlocked.'
        const emailContent = buildAcademicApprovedEmail({
          studentName: profile.fullName || studentUser?.name || 'Student',
          verifiedAtLabel: now.toLocaleDateString('en-IN', {
            dateStyle: 'medium',
            timeZone: 'Asia/Kolkata',
          }),
          academicHubUrl: loginLink,
        })
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_APPROVED',
          eventKey: `v${version}:${now.getTime()}`,
          title: emailContent.subject,
          message: msg,
          emailText: emailContent.text,
          emailHtml: emailContent.html,
        })
      } else if (action === 'request_reverification') {
        const msg = `An administrator placed your Academic Profile under re-verification: ${reason}`
        const emailContent = buildAcademicReverificationEmail({
          studentName: profile.fullName || studentUser?.name || 'Student',
          reason,
          academicHubUrl: loginLink,
        })
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_CHANGES_REQUESTED',
          eventKey: `reverify:v${version}:${now.getTime()}`,
          title: emailContent.subject,
          message: msg,
          emailText: emailContent.text,
          emailHtml: emailContent.html,
        })
      } else {
        const flaggedDocs = (profile.documentReviews ?? [])
          .filter((d) => BLOCKING_DOC_STATUSES.has(d.status))
          .map((d) => d.label || d.docKey)
        const emailContent = buildAcademicRejectionEmail({
          studentName: profile.fullName || studentUser?.name || 'Student',
          rejectionReason: reason,
          documentsRequiringCorrection: flaggedDocs,
          academicHubUrl: loginLink,
        })
        const msg = `Your Academic Profile verification was ${action === 'revoke' ? 'revoked' : 'not approved'}: ${reason}. Sign in to review and resubmit.`
        emailDelivery = await dispatchVerificationEmailAndInApp({
          userId: String(profile.userId),
          lifeFlowId: profile.lifeFlowId,
          logType: 'ACADEMIC_VERIFICATION_REJECTED',
          eventKey: `v${version}:${now.getTime()}`,
          title: emailContent.subject,
          message: msg,
          emailText: emailContent.text,
          emailHtml: emailContent.html,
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
