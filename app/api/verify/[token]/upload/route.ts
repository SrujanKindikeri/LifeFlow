/**
 * POST /api/verify/[token]/upload
 *
 * Public endpoint — no authentication required.
 * Uploads a verification document file for a student.
 *
 * SECURITY RULES
 * ──────────────
 * - Token re-validated on every request — no trust from prior checks.
 * - Raw token is NEVER logged.
 * - File size capped at 10 MB; MIME type restricted to PDF/JPEG/PNG/WEBP.
 * - VerificationUpload document is NOT created if storage.upload() throws.
 * - Rate-limited: 30 uploads/hr per tokenHash + 60/hr per IP.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose                      from 'mongoose'
import { connectDB }                 from '@/lib/db'
import VerificationToken             from '@/models/VerificationToken'
import VerificationRequest           from '@/models/VerificationRequest'
import VerificationUpload            from '@/models/VerificationUpload'
import { getStorageService }         from '@/lib/storage'
import {
  hashVerificationToken,
  isTokenValid,
}                                    from '@/lib/academic/verification-token'
import {
  checkVerificationUploadLimit,
  getClientIp,
}                                    from '@/lib/auth/rate-limit'
import {
  VERIFICATION_ALLOWED_MIME_TYPES,
  matchesDeclaredVerificationMimeType,
}                                    from '@/lib/academic/verification-file-sniff'
import logger                        from '@/lib/logger'

export const dynamic = 'force-dynamic'

const ALLOWED_MIME_TYPES = VERIFICATION_ALLOWED_MIME_TYPES

const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token: rawToken } = await params

  // Hash before any use — raw token never logged
  const tokenHash = hashVerificationToken(rawToken)
  if (!tokenHash) {
    return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
  }

  // Rate limiting
  const ip = getClientIp(req)
  const rateLimitResult = checkVerificationUploadLimit(ip, tokenHash)
  if (!rateLimitResult.allowed) {
    return NextResponse.json({ code: 'RATE_LIMITED' }, { status: 429 })
  }

  try {
    await connectDB()

    // Always re-validate — do not trust any prior check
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
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
    }

    // Load the VerificationRequest
    const verRequest = await VerificationRequest.findById(tokenDoc.requestId)
      .select('profileId userId requiredDocuments status')
      .lean<{
        _id:               mongoose.Types.ObjectId
        profileId:         mongoose.Types.ObjectId
        userId:            mongoose.Types.ObjectId
        requiredDocuments: string[]
        status:            string
      } | null>()

    if (!verRequest) {
      return NextResponse.json({ code: 'TOKEN_INVALID' }, { status: 403 })
    }

    // Parse multipart form data
    let formData: FormData
    try {
      formData = await req.formData()
    } catch {
      return NextResponse.json(
        { code: 'VALIDATION_ERROR', message: 'Invalid multipart form data.' },
        { status: 400 },
      )
    }

    const file         = formData.get('file')
    const documentType = formData.get('documentType')

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { code: 'VALIDATION_ERROR', message: 'file is required.' },
        { status: 400 },
      )
    }

    if (!documentType || typeof documentType !== 'string' || !documentType.trim()) {
      return NextResponse.json(
        { code: 'VALIDATION_ERROR', message: 'documentType is required.' },
        { status: 400 },
      )
    }

    const cleanDocumentType = documentType.trim()

    // documentType must be in requiredDocuments for this request
    if (!verRequest.requiredDocuments.includes(cleanDocumentType)) {
      return NextResponse.json(
        { code: 'VALIDATION_ERROR', message: 'documentType is not in the required documents for this request.' },
        { status: 400 },
      )
    }

    // MIME type validation
    const mimeType = file.type
    if (!(ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json(
        { code: 'UNSUPPORTED_MEDIA_TYPE', message: `File type '${mimeType}' is not allowed. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}.` },
        { status: 415 },
      )
    }

    // File size validation
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { code: 'FILE_TOO_LARGE', message: `File size ${file.size} bytes exceeds the 10 MB limit.` },
        { status: 413 },
      )
    }

    // Empty file check
    if (file.size === 0) {
      return NextResponse.json(
        { code: 'VALIDATION_ERROR', message: 'File must not be empty.' },
        { status: 400 },
      )
    }

    // Read file bytes
    const buffer = Buffer.from(await file.arrayBuffer())

    // Content sniffing — the client-declared MIME type is not trusted.  The
    // buffered bytes must carry the magic signature of the declared format;
    // a renamed payload of any other content is rejected before storage.
    if (!matchesDeclaredVerificationMimeType(mimeType, buffer)) {
      return NextResponse.json(
        {
          code:    'UNSUPPORTED_MEDIA_TYPE',
          message: `File content does not match its declared type '${mimeType}'. Allowed content: ${ALLOWED_MIME_TYPES.join(', ')}.`,
        },
        { status: 415 },
      )
    }

    // Determine version number: find existing uploads for this requestId+documentType
    const existingUploads = await VerificationUpload.find({
      requestId:    verRequest._id,
      documentType: cleanDocumentType,
    }).select('versionNumber').lean<{ versionNumber: number }[]>()

    const maxVersion = existingUploads.reduce((max, u) => Math.max(max, u.versionNumber), 0)
    const versionNumber = maxVersion + 1

    // Generate storage file ID
    const fileId = new mongoose.Types.ObjectId().toString()
    const originalFilename = file.name || `${cleanDocumentType}-${fileId}`

    // Upload to storage — do NOT create VerificationUpload if this throws
    let storagePath: string
    try {
      const storage = await getStorageService()
      const uploadResult = await storage.upload(fileId, buffer, mimeType, originalFilename)
      storagePath = uploadResult.fileId || uploadResult.key
      if (!storagePath) {
        throw new Error('Storage adapter returned empty storage reference')
      }
    } catch (storageErr) {
      logger.error('[verify/upload] Storage upload failed', {
        requestId:    String(verRequest._id),
        documentType: cleanDocumentType,
        errorMessage: storageErr instanceof Error ? storageErr.message : String(storageErr),
      })
      return NextResponse.json({ code: 'UPLOAD_FAILED' }, { status: 500 })
    }

    // Create VerificationUpload document (only after successful storage upload)
    const upload = await VerificationUpload.create({
      requestId:        verRequest._id,
      userId:           verRequest.userId,
      documentType:     cleanDocumentType,
      storagePath,
      originalFilename: originalFilename.slice(0, 255),
      mimeType,
      fileSize:         file.size,
      versionNumber,
    })

    // Update VerificationRequest.status to 'in_progress' once the student
    // starts uploading — reachable from every pre-submission status.
    const inProgressStatuses = [
      'request_sent',
      'email_delivery_unconfirmed',
      'email_delivered',
      'link_opened',
    ]
    if (inProgressStatuses.includes(verRequest.status)) {
      try {
        await VerificationRequest.findByIdAndUpdate(verRequest._id, {
          $set: { status: 'in_progress' },
        })
      } catch (updateErr) {
        logger.warn('[verify/upload] Failed to update request status to in_progress', {
          requestId:    String(verRequest._id),
          errorMessage: updateErr instanceof Error ? updateErr.message : String(updateErr),
        })
      }
    }

    logger.info('[verify/upload] Document uploaded', {
      requestId:    String(verRequest._id),
      documentType: cleanDocumentType,
      versionNumber,
    })

    return NextResponse.json(
      {
        uploadId:     String(upload._id),
        documentType: cleanDocumentType,
        versionNumber,
        fileSize:     file.size,
        mimeType,
      },
      { status: 201 },
    )
  } catch (err) {
    logger.error('[verify/upload] Unexpected error', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json(
      { code: 'SERVER_ERROR' },
      { status: 500 },
    )
  }
}
