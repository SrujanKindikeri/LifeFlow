/**
 * models/VerificationToken.ts
 *
 * Secure one-time tokens for the student-facing academic verification link.
 *
 * SECURITY MODEL
 * ──────────────
 * 1. A cryptographically secure random token (32 bytes, base64url) is generated
 *    at link-send time.  ONLY the SHA-256 hash is stored here — the raw token
 *    lives only in the email URL and is discarded immediately after sending.
 *
 * 2. The URL contains the raw token:
 *      /academic-verification/verify/<rawToken>
 *    The server hashes the incoming token for DB lookup.
 *
 * 3. Tokens expire exactly 24 hours from creation.
 *    The TTL index removes documents 7 days AFTER expiry (not at expiry), so
 *    recently-expired tokens are still available for audit and debugging.
 *    Functional expiry is enforced in application logic via isTokenValid().
 *
 * 4. Each token belongs to exactly one VerificationRequest.  When a new link
 *    is generated, the old token is revoked (revoked: true) and a new document
 *    is created.  Old documents are retained until MongoDB's TTL index sweeps them.
 *
 * SINGLETON GUARD
 * ───────────────
 * Follows the GroupBillReminderToken.ts hash-only pattern.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Document interface ─────────────────────────────────────────────────────────

export interface IVerificationToken extends Document {
  _id: mongoose.Types.ObjectId

  /** ObjectId of the VerificationRequest this token unlocks */
  requestId: mongoose.Types.ObjectId

  /** ObjectId of the User (student) this token was issued to */
  userId: mongoose.Types.ObjectId

  /**
   * SHA-256 hex digest of the raw URL token.
   * Unique index — the raw token is NEVER stored here.
   */
  tokenHash: string

  /**
   * UTC timestamp after which this token is no longer valid.
   * Set to exactly 24 hours from creation.
   */
  expiresAt: Date

  /**
   * True once the student has successfully submitted their verification form.
   * A consumed token cannot be reused.
   */
  consumed: boolean

  /**
   * True if an admin explicitly revoked this token (e.g. by regenerating the
   * verification link).  A revoked token cannot be used even before expiry.
   */
  revoked: boolean

  createdAt: Date
  updatedAt: Date
}

// ── Schema ─────────────────────────────────────────────────────────────────────

const VerificationTokenSchema = new Schema<IVerificationToken>(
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

    tokenHash: {
      type:     String,
      required: true,
      // Unique index declared below (with explicit name for clarity)
    },

    expiresAt: {
      type:     Date,
      required: true,
      index:    true,
    },

    consumed: {
      type:    Boolean,
      default: false,
    },

    revoked: {
      type:    Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  },
)

// ── Indexes ────────────────────────────────────────────────────────────────────

// Primary lookup: hash the raw token from the URL → find the document.
VerificationTokenSchema.index({ tokenHash: 1 }, { unique: true })

// Compound index for "find latest active token for a request".
VerificationTokenSchema.index({ requestId: 1, revoked: 1 })

// TTL index: MongoDB removes documents 7 days AFTER expiresAt.
// Functional expiry is enforced in application code — this is just collection housekeeping.
VerificationTokenSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 7 * 24 * 3600 },   // remove 7 days after expiresAt
)

// ── Model ──────────────────────────────────────────────────────────────────────

const VerificationToken: Model<IVerificationToken> =
  mongoose.models.VerificationToken ||
  mongoose.model<IVerificationToken>('VerificationToken', VerificationTokenSchema)

export default VerificationToken
