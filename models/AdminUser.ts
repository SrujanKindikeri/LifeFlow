/**
 * models/AdminUser.ts — Administrator account model.
 *
 * Stored in the same MongoDB database as regular User documents but in a
 * separate 'adminusers' collection so the two identity stores never mix.
 *
 * SECURITY INVARIANTS
 * ───────────────────
 * • passwordHash is NEVER returned to the client — use .select('-passwordHash').
 * • Only the bootstrap script (scripts/create-admin.mjs) may create the initial
 *   super_admin account.  All subsequent admins are created through the
 *   /api/admin/admins endpoint, which requires an authenticated super_admin.
 * • There must always be at least one active super_admin account.  The delete
 *   and deactivate endpoints enforce this invariant server-side.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

// ── Role hierarchy ────────────────────────────────────────────────────────────
// super_admin     — full access including admin management and global settings
// admin           — full operational access, cannot manage other admins
// placement_admin — placement portal management only (companies, drives, applications)
// support         — read access to user data, can view tickets and audit logs
// auditor         — read-only access to audit logs and system health
export type AdminRole =
  | 'super_admin'
  | 'admin'
  | 'placement_admin'
  | 'support'
  | 'auditor'
  | 'academic_reviewer'
  | 'entertainment_admin'
  | 'playflow_admin'
  | 'moderator'
  | (string & {})
export type AdminAccountStatus = 'pending_activation' | 'active' | 'suspended' | 'revoked'

export interface IAdminUser extends Document {
  _id: mongoose.Types.ObjectId
  name: string
  email: string
  /** Unique staff login ID (e.g. LF-STF-XXXXXX) */
  loginId?: string
  /** Department or team */
  department?: string
  /** bcryptjs hash — NEVER expose to clients; empty while pending_activation */
  passwordHash: string
  role: AdminRole
  /** Lifecycle status */
  status: AdminAccountStatus
  /** false = account is deactivated/suspended/pending; cannot log in */
  isActive: boolean
  /** Mandatory Gmail OTP flag (always enforced true for admin/support/staff) */
  otpMandatory: boolean
  /** Individual permission overrides on top of role permissions */
  permissionOverrides: {
    allow: string[]
    deny: string[]
  }
  /** Incremented on suspend/revoke/role-change to immediately invalidate existing sessions */
  sessionVersion: number
  /** UTC timestamp when staff completed activation */
  activatedAt?: Date | null
  /** UTC timestamp of last successful login */
  lastLoginAt: Date | null
  /** UTC timestamp of last failed login attempt (for display only, no lockout here) */
  lastFailedLoginAt: Date | null
  /** ISO string of the creator's admin ID, or 'bootstrap' for the first account */
  createdBy: string
  /** Optional profile avatar URL. Null until the admin sets one. */
  avatar: string | null
  acceptedTermsVersion?: string | null
  acceptedPrivacyVersion?: string | null
  latestConsentAt?: Date | null
  latestConsentId?: string | null
  createdAt: Date
  updatedAt: Date
}

const AdminUserSchema = new Schema<IAdminUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 255,
    },
    loginId: {
      type: String,
      unique: true,
      sparse: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
    },
    department: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    passwordHash: {
      type: String,
      default: '',
      // NEVER expose this field — always project it away with .select('-passwordHash')
    },
    role: {
      type: String,
      default: 'admin',
      lowercase: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['pending_activation', 'active', 'suspended', 'revoked'],
      default: 'active',
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    otpMandatory: {
      type: Boolean,
      default: true,
    },
    permissionOverrides: {
      type: new Schema(
        {
          allow: { type: [String], default: [] },
          deny: { type: [String], default: [] },
        },
        { _id: false },
      ),
      default: () => ({ allow: [], deny: [] }),
    },
    sessionVersion: {
      type: Number,
      default: 1,
    },
    activatedAt: {
      type: Date,
      default: null,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    lastFailedLoginAt: {
      type: Date,
      default: null,
    },
    createdBy: {
      type: String,
      required: true,
      default: 'bootstrap',
    },
    avatar: {
      type: String,
      default: null,
      maxlength: 2048,
    },
    acceptedTermsVersion: {
      type: String,
      default: null,
    },
    acceptedPrivacyVersion: {
      type: String,
      default: null,
    },
    latestConsentAt: {
      type: Date,
      default: null,
    },
    latestConsentId: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'adminusers',  // explicit collection name — never collides with 'users'
  }
)

// Fast lookup by email during login is handled by the unique index
// automatically created by `unique: true` on the email schema field above.
// Do NOT add a separate AdminUserSchema.index({ email: 1 }) here — that would
// create a duplicate non-unique index alongside the unique one, which Mongoose
// warns about and MongoDB stores as redundant overhead.

const AdminUser: Model<IAdminUser> =
  mongoose.models.AdminUser ||
  mongoose.model<IAdminUser>('AdminUser', AdminUserSchema)

export default AdminUser
