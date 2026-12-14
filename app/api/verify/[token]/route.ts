/**
 * GET /api/verify/[token]
 *
 * Public endpoint — no authentication required.
 * Validates a student verification token and returns the safe fields
 * the student needs to complete their verification form.
 *
 * SECURITY RULES
 * ──────────────
 * - Raw token is NEVER logged.
 * - Response never includes: userId, tokenHash, passwordHash, other students' data.
 * - Invalid/expired/revoked tokens all return 404 with the same body — no detail
 *   that reveals which condition failed.
 * - Rate-limited per tokenHash (10/15 min) and per IP (20/hr).
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB }                 from '@/lib/db'
import VerificationToken             from '@/models/VerificationToken'
import VerificationRequest           from '@/models/VerificationRequest'
import AcademicProfile               from '@/models/AcademicProfile'
import User                          from '@/models/User'
import {
  hashVerificationToken,
  isTokenValid,
}                                    from '@/lib/academic/verification-token'
import {
  checkVerificationTokenValidateLimit,
  getClientIp,
}                                    from '@/lib/auth/rate-limit'
import {
  isSafeProfileField,
}                                    from '@/lib/academic/verification-profile-fields'
import logger                        from '@/lib/logger'
import type mongoose                 from 'mongoose'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token: rawToken } = await params

  // Hash before any logging — raw token is never persisted or logged
  const tokenHash = hashVerificationToken(rawToken)
  if (!tokenHash) {
    return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 404 })
  }

  // Rate limiting — apply before DB query
  const ip = getClientIp(req)
  const rateLimitResult = checkVerificationTokenValidateLimit(ip, tokenHash)
  if (!rateLimitResult.allowed) {
    return NextResponse.json({ code: 'RATE_LIMITED' }, { status: 429 })
  }

  try {
    await connectDB()

    // Look up the token by hash — never by raw token
    const tokenDoc = await VerificationToken.findOne({ tokenHash })
      .select('requestId userId expiresAt consumed revoked')
      .lean<{
        requestId: mongoose.Types.ObjectId
        userId:    mongoose.Types.ObjectId
        expiresAt: Date
        consumed:  boolean
        revoked:   boolean
      } | null>()

    if (!tokenDoc || !isTokenValid(tokenDoc)) {
      if (tokenDoc && !tokenDoc.consumed && !tokenDoc.revoked && tokenDoc.expiresAt <= new Date()) {
        await VerificationRequest.updateOne(
          { _id: tokenDoc.requestId, status: { $nin: ['submitted_pending_review', 'under_review', 'verified', 'rejected', 'revoked'] } },
          { $set: { status: 'expired', expiredAt: new Date() } },
        ).catch(() => undefined)
      }
      // All invalid conditions return the same 404 — no detail revealed
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 404 })
    }

    // Load the VerificationRequest
    const verRequest = await VerificationRequest.findById(tokenDoc.requestId)
      .select('profileId userId requiredProfileFields requiredDocuments adminInstructions status linkOpenedAt')
      .lean<{
        _id:                   mongoose.Types.ObjectId
        profileId:             mongoose.Types.ObjectId
        userId:                mongoose.Types.ObjectId
        requiredProfileFields: string[]
        requiredDocuments:     string[]
        adminInstructions:     string
        status:                string
        linkOpenedAt:          Date | null
      } | null>()

    if (!verRequest) {
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 404 })
    }

    // Load the AcademicProfile — only safe fields
    const profile = await AcademicProfile.findById(verRequest.profileId)
      .select('fullName universityName degree department enrollmentNumber admissionYear expectedGraduationYear currentSemester userId')
      .lean<{
        fullName:               string
        universityName:         string
        degree:                 string
        department:             string
        enrollmentNumber:       string
        admissionYear:          number
        expectedGraduationYear: number
        currentSemester:        string
        userId:                 mongoose.Types.ObjectId
      } | null>()

    if (!profile) {
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 404 })
    }

    // Resolve student name: profile fullName or fallback to User.name
    let studentName = profile.fullName
    if (!studentName) {
      const user = await User.findById(profile.userId)
        .select('name')
        .lean<{ name: string } | null>()
      studentName = user?.name ?? ''
    }

    // Update linkOpenedAt and status on first access (non-fatal)
    if (!verRequest.linkOpenedAt) {
      try {
        await VerificationRequest.findByIdAndUpdate(verRequest._id, {
          $set: {
            linkOpenedAt: new Date(),
            status:       'link_opened',
          },
        })
      } catch (updateErr) {
        logger.warn('[verify/GET] Failed to update linkOpenedAt', {
          requestId:    String(verRequest._id),
          errorMessage: updateErr instanceof Error ? updateErr.message : String(updateErr),
        })
      }
    }

    // Build currentProfileValues — only allow-listed fields named by the request
    const safeRequiredFields = verRequest.requiredProfileFields.filter(isSafeProfileField)
    const currentProfileValues: Record<string, unknown> = {}
    for (const field of safeRequiredFields) {
      currentProfileValues[field] = (profile as Record<string, unknown>)[field] ?? null
    }

    logger.info('[verify/GET] Token validated', {
      requestId: String(verRequest._id),
    })

    return NextResponse.json({
      requestId:            String(verRequest._id),
      expiresAt:            tokenDoc.expiresAt.toISOString(),
      studentName,
      universityName:       profile.universityName,
      degree:               profile.degree,
      department:           profile.department,
      requiredProfileFields: safeRequiredFields,
      requiredDocuments:    verRequest.requiredDocuments,
      adminInstructions:    verRequest.adminInstructions,
      currentProfileValues,
    })
  } catch (err) {
    logger.error('[verify/GET] Unexpected error', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json(
      { code: 'SERVER_ERROR' },
      { status: 500 },
    )
  }
}
