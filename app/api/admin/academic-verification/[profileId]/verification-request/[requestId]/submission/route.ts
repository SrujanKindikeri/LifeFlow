/**
 * GET /api/admin/academic-verification/[profileId]/verification-request/[requestId]/submission
 *
 * Returns the full submission detail for admin review:
 *   - the VerificationSubmission (if the student has submitted)
 *   - all uploaded documents with their latest version per documentType
 *   - the required documents / profile fields / admin instructions
 *   - the current field values stored on the AcademicProfile
 *
 * Returns:
 *   200 { submission, uploads, request }
 *   404 when the VerificationRequest does not exist for this profile
 *
 * Access: admin, super_admin only.
 */

import { NextRequest, NextResponse }                     from 'next/server'
import mongoose                                           from 'mongoose'
import { requireAdmin, handleAdminAuthError, hasRole }   from '@/lib/admin-auth'
import { connectDB }                                      from '@/lib/db'
import AcademicProfile                                    from '@/models/AcademicProfile'
import VerificationRequest                                from '@/models/VerificationRequest'
import VerificationSubmission                             from '@/models/VerificationSubmission'
import VerificationUpload                                 from '@/models/VerificationUpload'
import { SAFE_PROFILE_FIELDS, isSafeProfileField }         from '@/lib/academic/verification-profile-fields'
import { markVerificationRequestUnderReview }             from '@/lib/academic/verification-request-status'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string; requestId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()

    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Admin role required to view verification submissions.' } },
        { status: 403 },
      )
    }

    const { profileId, requestId } = await params

    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } },
        { status: 400 },
      )
    }
    if (!mongoose.Types.ObjectId.isValid(requestId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid requestId.' } },
        { status: 400 },
      )
    }

    await connectDB()

    // ── a) Load + verify the VerificationRequest ───────────────────────────
    const verRequest = await VerificationRequest.findOne({
      _id:       new mongoose.Types.ObjectId(requestId),
      profileId: new mongoose.Types.ObjectId(profileId),
    }).lean<{
      _id:                   mongoose.Types.ObjectId
      userId:               mongoose.Types.ObjectId
      profileId:            mongoose.Types.ObjectId
      requiredDocuments:    string[]
      requiredProfileFields: string[]
      adminInstructions:    string
      status:              string
      assignedAdminId:      string | null
      attemptCount:         number
      emailSentAt:          Date | null
      emailDeliveredAt:     Date | null
      linkOpenedAt:         Date | null
      submissionStartedAt:  Date | null
      submissionCompletedAt: Date | null
      expiredAt:            Date | null
    } | null>()

    if (!verRequest) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Verification request not found.' } },
        { status: 404 },
      )
    }

    // ── b) Load the submission (may be null before the student submits) ────
    const submission = await VerificationSubmission.findOne({
      requestId: verRequest._id,
    }).lean().catch(() => null)

    // ── c) Load all uploads — every version is retained for review ─────────
    const uploads = await VerificationUpload.find({ requestId: verRequest._id })
      .sort({ documentType: 1, versionNumber: -1 })
      .select('_id documentType storagePath mimeType fileSize versionNumber uploadedAt')
      .lean<{
        _id: mongoose.Types.ObjectId
        documentType: string
        storagePath:  string
        mimeType:     string
        fileSize:     number
        versionNumber: number
        uploadedAt:   Date
      }[]>()
      .catch(() => [])

    // Latest version per documentType
    const latestByDocumentType: Record<string, typeof uploads[number]> = {}
    for (const upload of uploads) {
      if (!latestByDocumentType[upload.documentType]) {
        latestByDocumentType[upload.documentType] = upload
      }
    }

    // ── e) Opening the submission starts the review ────────────────────────
    // A submitted request moves to under_review the first time an admin opens
    // it for review; earlier states are left untouched.
    const requestStatus =
      (await markVerificationRequestUnderReview(verRequest._id)) ?? verRequest.status

    // ── d) Current field values from the AcademicProfile ──────────────────
    const profile = await AcademicProfile.findById(verRequest.profileId)
      .select('fullName universityName degree department enrollmentNumber admissionYear expectedGraduationYear currentSemester verificationStatus')
      .lean<{
        fullName:               string
        universityName:         string
        degree:                 string
        department:             string
        enrollmentNumber:       string
        admissionYear:          number
        expectedGraduationYear: number
        currentSemester:       string
        verificationStatus:    string
      } | null>()

    const currentFieldValues: Record<string, unknown> = {}
    if (profile) {
      for (const field of SAFE_PROFILE_FIELDS) {
        currentFieldValues[field] = (profile as Record<string, unknown>)[field] ?? null
      }
    }

    return NextResponse.json({
      submission: submission
        ? {
            id:               String(submission._id),
            status:           submission.status,
            submittedAt:      (submission as { submittedAt?: Date }).submittedAt
              ? (submission as { submittedAt: Date }).submittedAt.toISOString()
              : null,
            reviewedAt:       (submission as { reviewedAt?: Date | null }).reviewedAt
              ? (submission as { reviewedAt: Date }).reviewedAt.toISOString()
              : null,
            reviewedByAdminId: (submission as { reviewedByAdminId?: string | null }).reviewedByAdminId ?? null,
            reviewNote:       (submission as { reviewNote?: string | null }).reviewNote ?? null,
          }
        : null,
      uploads: uploads.map((u) => ({
        documentType:  u.documentType,
        storagePath:   u.storagePath,
        mimeType:      u.mimeType,
        fileSize:      u.fileSize,
        versionNumber: u.versionNumber,
        uploadedAt:    u.uploadedAt.toISOString(),
        isLatest:      latestByDocumentType[u.documentType]?._id?.toString() === u._id?.toString(),
      })),
      request: {
        id:                    String(verRequest._id),
        status:                requestStatus,
        requiredDocuments:     verRequest.requiredDocuments,
        requiredProfileFields: verRequest.requiredProfileFields.filter(isSafeProfileField),
        adminInstructions:     verRequest.adminInstructions,
        assignedAdminId:       verRequest.assignedAdminId,
        attemptCount:          verRequest.attemptCount,
        emailSentAt:           verRequest.emailSentAt ? verRequest.emailSentAt.toISOString() : null,
        emailDeliveredAt:      verRequest.emailDeliveredAt ? verRequest.emailDeliveredAt.toISOString() : null,
        linkOpenedAt:          verRequest.linkOpenedAt ? verRequest.linkOpenedAt.toISOString() : null,
        submissionStartedAt:   verRequest.submissionStartedAt ? verRequest.submissionStartedAt.toISOString() : null,
        submissionCompletedAt: verRequest.submissionCompletedAt ? verRequest.submissionCompletedAt.toISOString() : null,
        expiredAt:             verRequest.expiredAt ? verRequest.expiredAt.toISOString() : null,
        profileVerificationStatus: profile?.verificationStatus ?? null,
        currentFieldValues,
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
