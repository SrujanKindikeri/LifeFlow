/**
 * models/VerificationUpload.ts
 *
 * Tracks each document file uploaded by a student as part of their academic
 * verification submission.
 *
 * VERSIONING POLICY
 * ─────────────────
 * Uploads are NEVER deleted.  When a student re-uploads a document of the same
 * type, a new document is created with versionNumber incremented.  The latest
 * version is retrieved via the compound index {requestId, documentType, versionNumber: -1}.
 *
 * STORAGE
 * ───────
 * storagePath is an opaque key returned by getStorageService() (lib/storage/index.ts).
 * The actual bytes live in whatever storage adapter is configured (S3, local, etc).
 * This model only stores metadata and the lookup key.
 *
 * SINGLETON GUARD
 * ───────────────
 * Uses the standard mongoose.models.X || mongoose.model(...) pattern.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Document type examples ─────────────────────────────────────────────────────
// 'resume_cv' | 'student_id_front' | 'student_id_back' | 'marksheet' | 'other'

// ── Document interface ─────────────────────────────────────────────────────────

export interface IVerificationUpload extends Document {
  _id: mongoose.Types.ObjectId

  /** ObjectId of the VerificationRequest this upload belongs to */
  requestId: mongoose.Types.ObjectId

  /** ObjectId of the User (student) who uploaded the file */
  userId: mongoose.Types.ObjectId

  /**
   * Logical document category, e.g. 'student_id_front', 'marksheet', 'resume_cv'.
   * Not an enum — the admin specifies required types in VerificationRequest.requiredDocuments.
   */
  documentType: string

  /** Opaque storage key returned by getStorageService().upload() */
  storagePath: string

  /** Original filename supplied at upload time */
  originalFilename?: string

  /** MIME type of the uploaded file, e.g. 'application/pdf', 'image/jpeg' */
  mimeType: string

  /** File size in bytes (always >= 0) */
  fileSize: number

  /** UTC timestamp when this upload record was created */
  uploadedAt: Date

  /**
   * Version number of this upload for the given (requestId, documentType) pair.
   * Starts at 1 and increments with each re-upload.  Old versions are retained.
   */
  versionNumber: number

  createdAt: Date
  updatedAt: Date
}

// ── Schema ─────────────────────────────────────────────────────────────────────

const VerificationUploadSchema = new Schema<IVerificationUpload>(
  {
    requestId: {
      type:     Schema.Types.ObjectId,
      ref:      'VerificationRequest',
      required: true,
      index:    true,
    },

    userId: {
      type:     Schema.Types.ObjectId,
      ref:      'User',
      required: true,
      index:    true,
    },

    documentType: {
      type:      String,
      required:  true,
      maxlength: 80,
    },

    storagePath: {
      type:      String,
      required:  true,
      maxlength: 500,
    },

    originalFilename: {
      type:      String,
      maxlength: 255,
    },

    mimeType: {
      type:      String,
      required:  true,
      maxlength: 100,
    },

    fileSize: {
      type:     Number,
      required: true,
      min:      0,
    },

    uploadedAt: {
      type:    Date,
      default: Date.now,
    },

    versionNumber: {
      type:    Number,
      default: 1,
      min:     1,
    },
  },
  {
    timestamps: true,
  },
)

// ── Indexes ────────────────────────────────────────────────────────────────────

// Fetch latest version per document type for a given request.
// Sort by versionNumber descending to get the most recent upload first.
VerificationUploadSchema.index({ requestId: 1, documentType: 1, versionNumber: -1 })

// ── Model ──────────────────────────────────────────────────────────────────────

const VerificationUpload: Model<IVerificationUpload> =
  mongoose.models.VerificationUpload ||
  mongoose.model<IVerificationUpload>('VerificationUpload', VerificationUploadSchema)

export default VerificationUpload
