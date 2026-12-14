import 'server-only'
import mongoose from 'mongoose'
import type { IAcademicProfile, ISupportingAcademicDoc } from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import VaultDocument from '@/models/VaultDocument'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationUpload from '@/models/VerificationUpload'

export type CanonicalDocType =
  | 'profile_photo'
  | 'resume_cv'
  | 'student_id_front'
  | 'student_id_back'
  | 'marksheet_latest'
  | 'marksheet_semester'
  | 'marksheet_10th'
  | 'marksheet_12th'
  | 'marksheet_all'
  | 'certificate'
  | 'other'

export interface NormalizedActiveDoc {
  docKey: string
  canonicalType: CanonicalDocType
  label: string
  source: 'vault' | 'verification_upload'
  vaultDocumentId: string
  uploadedAt: Date
  version: number
  submissionVersion: number | null
  reviewStatus: string
  reviewedAt: Date | null
}

export interface ChecklistRequirementStatus {
  canonicalType: CanonicalDocType
  docKey: string | null
  label: string
  mandatory: boolean
  uploaded: boolean
  reviewStatus: string
  submissionVersion: number | null
  blockingReason: string | null
}

export interface ApprovalChecklistEvaluation {
  canApprove: boolean
  blockingItems: string[]
  checklistSummary: ChecklistRequirementStatus[]
}

const BLOCKING_DOC_STATUSES = new Set([
  'invalid',
  'unreadable',
  'missing',
  'correction_required',
])

const CANONICAL_LABELS: Record<CanonicalDocType, string> = {
  profile_photo: 'Profile Photograph',
  resume_cv: 'Resume / CV',
  student_id_front: 'Student ID Card (Front)',
  student_id_back: 'Student ID Card (Back)',
  marksheet_latest: 'Marksheet Latest',
  marksheet_semester: 'Semester Marksheet',
  marksheet_10th: '10th Marksheet',
  marksheet_12th: '12th Marksheet',
  marksheet_all: 'All Mark Sheets',
  certificate: 'Academic Certificate',
  other: 'Supporting Document',
}

export function normalizeCanonicalDocType(rawType?: string | null, rawLabel?: string | null): CanonicalDocType {
  const cleaned = (rawType ?? '')
    .trim()
    .toLowerCase()
    .replace(/^verification_upload:/, '')
    .replace(/[\s/-]+/g, '_')

  if (cleaned === 'profile_photo' || cleaned === 'photo') return 'profile_photo'
  if (cleaned === 'resume' || cleaned === 'resume_cv' || cleaned === 'cv') return 'resume_cv'
  if (cleaned === 'id_card_front' || cleaned === 'student_id_front' || cleaned === 'student_id_card_front') {
    return 'student_id_front'
  }
  if (cleaned === 'id_card_back' || cleaned === 'student_id_back' || cleaned === 'student_id_card_back') {
    return 'student_id_back'
  }
  if (cleaned === 'marksheet_latest') return 'marksheet_latest'
  if (cleaned === 'marksheet_semester') return 'marksheet_semester'
  if (cleaned === 'marksheet_10th') return 'marksheet_10th'
  if (cleaned === 'marksheet_12th') return 'marksheet_12th'
  if (cleaned === 'marksheet_all') return 'marksheet_all'
  if (cleaned === 'marksheet' || cleaned === 'transcript') return 'marksheet_latest'
  if (cleaned === 'certificate' || cleaned === 'bonafide_certificate' || cleaned === 'degree_certificate') {
    return 'certificate'
  }

  const lbl = (rawLabel ?? '').trim().toLowerCase()
  if (lbl.includes('marksheet') || lbl.includes('mark sheet') || lbl.includes('transcript')) {
    return 'marksheet_latest'
  }
  if (lbl.includes('resume') || lbl === 'cv') return 'resume_cv'
  if (lbl.includes('id card') && lbl.includes('front')) return 'student_id_front'
  if (lbl.includes('id card') && lbl.includes('back')) return 'student_id_back'
  if (lbl.includes('profile photo')) return 'profile_photo'

  return 'other'
}

export function isMarksheetCanonicalType(t: CanonicalDocType): boolean {
  return (
    t === 'marksheet_latest' ||
    t === 'marksheet_semester' ||
    t === 'marksheet_10th' ||
    t === 'marksheet_12th' ||
    t === 'marksheet_all'
  )
}

export function canonicalTypesMatch(required: CanonicalDocType, candidate: CanonicalDocType): boolean {
  if (required === candidate) return true
  if (required === 'marksheet_latest' && isMarksheetCanonicalType(candidate)) return true
  if (isMarksheetCanonicalType(required) && candidate === 'marksheet_latest') return true
  return false
}

export function labelForCanonicalType(t: CanonicalDocType): string {
  return CANONICAL_LABELS[t] ?? 'Academic Document'
}

export function resolveEffectiveReview(params: {
  docKey: string
  canonicalType: CanonicalDocType
  uploadedAt: Date
  reviews: Array<{
    docKey: string
    status: string
    label?: string
    reason?: string | null
    reviewedByAdminName?: string | null
    reviewedAt?: Date | null
  }>
}): {
  status: string
  reason?: string | null
  reviewedByAdminName?: string | null
  reviewedAt?: Date | null
} {
  const exact = params.reviews.find((r) => r.docKey === params.docKey)
  if (exact) {
    // If a newer upload occurred after the admin flagged it missing, treat it as awaiting review
    if (
      exact.status === 'missing' &&
      exact.reviewedAt &&
      params.uploadedAt.getTime() > new Date(exact.reviewedAt).getTime()
    ) {
      return { status: 'not_reviewed' }
    }
    return exact
  }

  // Fallback: match by canonical type across reviews (e.g. verification_upload:resume_cv <-> resume)
  const matching = params.reviews.filter(
    (r) => normalizeCanonicalDocType(r.docKey, r.label) === params.canonicalType,
  )
  if (matching.length > 0) {
    const sorted = [...matching].sort((a, b) => {
      const ta = a.reviewedAt ? new Date(a.reviewedAt).getTime() : 0
      const tb = b.reviewedAt ? new Date(b.reviewedAt).getTime() : 0
      return tb - ta
    })
    const best = sorted[0]
    if (
      best.status === 'missing' &&
      best.reviewedAt &&
      params.uploadedAt.getTime() > new Date(best.reviewedAt).getTime()
    ) {
      return { status: 'not_reviewed' }
    }
    return best
  }

  return { status: 'not_reviewed' }
}

export function evaluateAcademicVerificationChecklist(params: {
  checklist: { profileInfoReviewed?: boolean; academicDetailsReviewed?: boolean }
  activeDocs: NormalizedActiveDoc[]
  documentReviews: Array<{
    docKey: string
    status: string
    label?: string
    reason?: string
    reviewedAt?: Date | null
  }>
  mandatorySupportingDocs?: Array<{ id: string; docType: string; label: string; isMandatory?: boolean }>
  requestedDocTypes?: string[]
}): ApprovalChecklistEvaluation {
  const blockingItems: string[] = []
  if (!params.checklist.profileInfoReviewed) {
    blockingItems.push('Profile information reviewed')
  }
  if (!params.checklist.academicDetailsReviewed) {
    blockingItems.push('Academic details reviewed')
  }

  // Build mandatory requirements list keyed by canonical type (or supporting id for 'other')
  const requiredMap = new Map<string, { canonicalType: CanonicalDocType; label: string; docKeyHint?: string }>()

  // Any uploaded core mandatory doc (resume, id front, id back) is part of the mandatory checklist
  for (const doc of params.activeDocs) {
    if (
      doc.canonicalType === 'resume_cv' ||
      doc.canonicalType === 'student_id_front' ||
      doc.canonicalType === 'student_id_back'
    ) {
      requiredMap.set(doc.canonicalType, {
        canonicalType: doc.canonicalType,
        label: labelForCanonicalType(doc.canonicalType),
        docKeyHint: doc.docKey,
      })
    }
  }

  for (const sd of params.mandatorySupportingDocs ?? []) {
    if (!sd.isMandatory) continue
    const ct = normalizeCanonicalDocType(sd.docType, sd.label)
    const mapKey = ct === 'other' ? `supporting:${sd.id}` : ct
    requiredMap.set(mapKey, {
      canonicalType: ct,
      label: sd.label || labelForCanonicalType(ct),
      docKeyHint: `supporting:${sd.id}`,
    })
  }

  for (const reqDoc of params.requestedDocTypes ?? []) {
    const ct = normalizeCanonicalDocType(reqDoc)
    const mapKey = ct === 'other' ? `req:${reqDoc}` : ct
    if (!requiredMap.has(mapKey)) {
      requiredMap.set(mapKey, {
        canonicalType: ct,
        label: labelForCanonicalType(ct),
      })
    }
  }

  const checklistSummary: ChecklistRequirementStatus[] = []

  for (const req of requiredMap.values()) {
    // Find all active uploaded documents matching this canonical requirement
    const candidates = params.activeDocs.filter((d) => {
      if (req.docKeyHint && d.docKey === req.docKeyHint) return true
      return canonicalTypesMatch(req.canonicalType, d.canonicalType)
    })

    // Pick the newest / verified candidate if multiple exist (e.g. older vault doc + newer email upload)
    candidates.sort((a, b) => {
      if (a.reviewStatus === 'verified' && b.reviewStatus !== 'verified') return -1
      if (b.reviewStatus === 'verified' && a.reviewStatus !== 'verified') return 1
      return b.uploadedAt.getTime() - a.uploadedAt.getTime()
    })

    const matched = candidates[0] ?? null

    if (!matched) {
      const reason = 'Missing'
      blockingItems.push(`${req.label} (Missing)`)
      checklistSummary.push({
        canonicalType: req.canonicalType,
        docKey: req.docKeyHint ?? null,
        label: req.label,
        mandatory: true,
        uploaded: false,
        reviewStatus: 'missing',
        submissionVersion: null,
        blockingReason: reason,
      })
      continue
    }

    let blockingReason: string | null = null
    if (matched.reviewStatus === 'verified') {
      blockingReason = null
    } else if (matched.reviewStatus === 'not_reviewed') {
      blockingReason = 'Awaiting review'
      blockingItems.push(`${req.label} (Awaiting review)`)
    } else {
      const formatted = matched.reviewStatus.replace(/_/g, ' ')
      blockingReason = formatted.charAt(0).toUpperCase() + formatted.slice(1)
      blockingItems.push(`${req.label} (${formatted})`)
    }

    checklistSummary.push({
      canonicalType: req.canonicalType,
      docKey: matched.docKey,
      label: req.label,
      mandatory: true,
      uploaded: true,
      reviewStatus: matched.reviewStatus,
      submissionVersion: matched.submissionVersion,
      blockingReason,
    })
  }

  // Also block if any uploaded non-mandatory document is explicitly flagged
  const matchedDocKeys = new Set(checklistSummary.map((c) => c.docKey).filter(Boolean))
  for (const doc of params.activeDocs) {
    if (matchedDocKeys.has(doc.docKey)) continue
    if (BLOCKING_DOC_STATUSES.has(doc.reviewStatus)) {
      const formatted = doc.reviewStatus.replace(/_/g, ' ')
      blockingItems.push(`${doc.label} (${formatted})`)
    }
  }

  return {
    canApprove: blockingItems.length === 0,
    blockingItems,
    checklistSummary,
  }
}

export async function evaluateProfileChecklistFromDb(
  profile: Pick<
    IAcademicProfile,
    | '_id'
    | 'userId'
    | 'profilePhotoDocId'
    | 'cvVaultDocId'
    | 'idCardFrontDocId'
    | 'idCardBackDocId'
    | 'supportingDocuments'
    | 'submittedSnapshot'
    | 'documentReviews'
    | 'verificationChecklist'
  >,
): Promise<ApprovalChecklistEvaluation> {
  const snap = profile.submittedSnapshot
  const reviews = (profile.documentReviews ?? []).map((r) => ({
    docKey: r.docKey,
    status: r.status,
    label: r.label,
    reason: r.reason,
    reviewedByAdminName: r.reviewedByAdminName,
    reviewedAt: r.reviewedAt ?? null,
  }))

  const photoId = profile.profilePhotoDocId ?? snap?.profilePhotoDocId ?? null
  const cvId = profile.cvVaultDocId ?? snap?.cvVaultDocId ?? null
  const idFrontId = profile.idCardFrontDocId ?? snap?.idCardFrontDocId ?? null
  const idBackId = profile.idCardBackDocId ?? snap?.idCardBackDocId ?? null
  const supDocs = (
    (profile.supportingDocuments?.length ?? 0) > 0
      ? profile.supportingDocuments
      : (snap?.supportingDocuments ?? [])
  ) as ISupportingAcademicDoc[]

  const candidateVaultIds = [
    photoId,
    cvId,
    idFrontId,
    idBackId,
    ...supDocs.map((s) => s.vaultDocumentId),
  ]
    .filter(Boolean)
    .map((x) => String(x))
    .filter((x) => mongoose.Types.ObjectId.isValid(x))

  const [vaultDocs, verRequests, verSubmissions, verUploads, submissions] = await Promise.all([
    candidateVaultIds.length > 0
      ? VaultDocument.find({ _id: { $in: candidateVaultIds } })
          .select('_id deleted createdAt updatedAt')
          .lean()
      : Promise.resolve([]),
    VerificationRequest.find({ profileId: profile._id })
      .select('_id status requiredDocuments')
      .sort({ createdAt: 1 })
      .lean(),
    VerificationSubmission.find({ userId: profile.userId })
      .select('_id requestId submittedAt')
      .sort({ submittedAt: 1 })
      .lean(),
    VerificationUpload.find({ userId: profile.userId })
      .sort({ uploadedAt: 1, versionNumber: 1 })
      .lean(),
    AcademicSubmissionRecord.find({ profileId: profile._id })
      .select('submissionVersion documents')
      .sort({ submissionVersion: 1 })
      .lean(),
  ])

  const vaultMap = new Map(vaultDocs.map((d) => [String(d._id), d]))
  const docToSubVer = new Map<string, number>()
  for (const sub of submissions) {
    for (const sd of sub.documents ?? []) {
      docToSubVer.set(String(sd.vaultDocumentId), sub.submissionVersion)
    }
  }

  const activeDocs: NormalizedActiveDoc[] = []

  const addVaultDoc = (
    docKey: string,
    canonicalType: CanonicalDocType,
    label: string,
    idObj: unknown,
    version = 1,
  ) => {
    if (!idObj) return
    const idStr = String(idObj)
    const meta = vaultMap.get(idStr)
    if (!meta || meta.deleted) return
    const uploadedAt = new Date(meta.createdAt ?? meta.updatedAt ?? Date.now())
    const rev = resolveEffectiveReview({ docKey, canonicalType, uploadedAt, reviews })
    activeDocs.push({
      docKey,
      canonicalType,
      label,
      source: 'vault',
      vaultDocumentId: idStr,
      uploadedAt,
      version,
      submissionVersion: docToSubVer.get(idStr) ?? null,
      reviewStatus: rev.status,
      reviewedAt: rev.reviewedAt ? new Date(rev.reviewedAt) : null,
    })
  }

  addVaultDoc('profile_photo', 'profile_photo', 'Profile Photograph', photoId)
  addVaultDoc('resume', 'resume_cv', 'Resume / CV', cvId)
  addVaultDoc('id_card_front', 'student_id_front', 'Student ID Card (Front)', idFrontId)
  addVaultDoc('id_card_back', 'student_id_back', 'Student ID Card (Back)', idBackId)

  for (const sd of supDocs) {
    const idStr = String(sd.vaultDocumentId)
    const meta = vaultMap.get(idStr)
    if (!meta || meta.deleted) continue
    const ct = normalizeCanonicalDocType(sd.docType, sd.label)
    const docKey = `supporting:${sd.id}`
    const uploadedAt = new Date(meta.createdAt ?? sd.uploadedAt ?? Date.now())
    const rev = resolveEffectiveReview({ docKey, canonicalType: ct, uploadedAt, reviews })
    activeDocs.push({
      docKey,
      canonicalType: ct,
      label: sd.label,
      source: 'vault',
      vaultDocumentId: idStr,
      uploadedAt,
      version: sd.version ?? 1,
      submissionVersion: docToSubVer.get(idStr) ?? null,
      reviewStatus: rev.status,
      reviewedAt: rev.reviewedAt ? new Date(rev.reviewedAt) : null,
    })
  }

  const revokedReqIds = new Set(
    verRequests.filter((r) => r.status === 'revoked').map((r) => String(r._id)),
  )
  const subVerByReqId = new Map<string, number>()
  verSubmissions.forEach((vs, idx) => {
    subVerByReqId.set(String(vs.requestId), submissions.length + idx + 1)
  })

  const latestUploadsByType = new Map<string, (typeof verUploads)[number]>()
  for (const up of verUploads) {
    if (revokedReqIds.has(String(up.requestId))) continue
    const existing = latestUploadsByType.get(up.documentType)
    if (!existing || (up.versionNumber ?? 1) >= (existing.versionNumber ?? 1)) {
      latestUploadsByType.set(up.documentType, up)
    }
  }

  for (const [docType, up] of latestUploadsByType.entries()) {
    const ct = normalizeCanonicalDocType(docType)
    const docKey = `verification_upload:${docType}`
    const uploadedAt = up.uploadedAt instanceof Date ? up.uploadedAt : new Date(up.uploadedAt)
    const rev = resolveEffectiveReview({ docKey, canonicalType: ct, uploadedAt, reviews })
    activeDocs.push({
      docKey,
      canonicalType: ct,
      label: labelForCanonicalType(ct),
      source: 'verification_upload',
      vaultDocumentId: String(up._id),
      uploadedAt,
      version: up.versionNumber ?? 1,
      submissionVersion: subVerByReqId.get(String(up.requestId)) ?? null,
      reviewStatus: rev.status,
      reviewedAt: rev.reviewedAt ? new Date(rev.reviewedAt) : null,
    })
  }

  const latestActiveOrSubmittedReq = [...verRequests]
    .reverse()
    .find((r) => r.status !== 'revoked' && r.status !== 'expired')

  return evaluateAcademicVerificationChecklist({
    checklist: profile.verificationChecklist ?? { profileInfoReviewed: false, academicDetailsReviewed: false },
    activeDocs,
    documentReviews: reviews,
    mandatorySupportingDocs: supDocs.map((sd) => ({
      id: sd.id,
      docType: sd.docType,
      label: sd.label,
      isMandatory: sd.isMandatory,
    })),
    requestedDocTypes: latestActiveOrSubmittedReq?.requiredDocuments ?? [],
  })
}
