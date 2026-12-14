import mongoose, { Document, Schema } from 'mongoose'

export type AuthPlatform = 'web' | 'desktop' | 'android'

export interface IAuthSession extends Document {
  userId: string
  publicId?: string | null
  familyId: string
  refreshTokenHash: string
  previousRefreshTokenHash?: string | null
  rotatedAt?: Date | null
  persistent: boolean
  platform: AuthPlatform
  deviceName: string
  browser: string
  os: string
  ipAddress?: string | null
  userAgent?: string | null
  lastActiveAt: Date
  expiresAt: Date
  absoluteExpiresAt: Date
  revokedAt?: Date | null
  revokeReason?: string | null
  createdAt: Date
  updatedAt: Date
}

const AuthSessionSchema = new Schema<IAuthSession>(
  {
    userId: { type: String, required: true, index: true },
    publicId: { type: String, default: null },
    familyId: { type: String, required: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    previousRefreshTokenHash: { type: String, default: null, index: true },
    rotatedAt: { type: Date, default: null },
    persistent: { type: Boolean, default: false },
    platform: {
      type: String,
      enum: ['web', 'desktop', 'android'],
      default: 'web',
    },
    deviceName: { type: String, default: 'Unknown device' },
    browser: { type: String, default: 'Unknown' },
    os: { type: String, default: 'Unknown' },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
    lastActiveAt: { type: Date, default: () => new Date(), index: true },
    expiresAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null, index: true },
    revokeReason: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'auth_sessions',
  },
)

AuthSessionSchema.index({ userId: 1, revokedAt: 1, lastActiveAt: -1 })
// Auto-purge sessions 7 days after their absolute expiration
AuthSessionSchema.index({ absoluteExpiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 })

const AuthSession =
  mongoose.models.AuthSession ||
  mongoose.model<IAuthSession>('AuthSession', AuthSessionSchema)

export default AuthSession
