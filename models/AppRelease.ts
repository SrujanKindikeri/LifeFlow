import mongoose, { Document, Model, Schema } from 'mongoose'

export type ReleasePlatform = 'windows' | 'android'
export type ReleaseStatus = 'draft' | 'published' | 'disabled' | 'rolled_back'
export type ArtifactVerificationStatus = 'unverified' | 'verified' | 'failed'

export interface IAppRelease extends Document {
  _id: mongoose.Types.ObjectId
  platform: ReleasePlatform
  version: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  releaseDate: Date
  downloadUrl: string
  minimumSupportedVersion: string
  mandatory: boolean
  mandatoryReason?: string
  status: ReleaseStatus
  sha256?: string
  sha512?: string
  fileSizeBytes?: number
  applicationId?: string
  signingCertSha256?: string
  artifactVerifiedAt?: Date
  artifactVerificationStatus?: ArtifactVerificationStatus
  artifactVerificationError?: string
  publishedAt?: Date
  publishedByAdminId: string
  publishedByName: string
  updatedByAdminId?: string
  updatedByName?: string
  notificationsSentCount: number
  notificationsFailedCount: number
  createdAt: Date
  updatedAt: Date
}

const AppReleaseSchema = new Schema<IAppRelease>(
  {
    platform: {
      type: String,
      enum: ['windows', 'android'],
      required: true,
      index: true,
    },
    version: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
    },
    buildNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    releaseNotes: {
      type: [String],
      default: [],
    },
    releaseDate: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    downloadUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 512,
    },
    minimumSupportedVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
      default: '0.1.0',
    },
    mandatory: {
      type: Boolean,
      default: false,
    },
    mandatoryReason: {
      type: String,
      trim: true,
      maxlength: 400,
    },
    status: {
      type: String,
      enum: ['draft', 'published', 'disabled', 'rolled_back'],
      default: 'published',
      index: true,
    },
    sha256: {
      type: String,
      trim: true,
      maxlength: 128,
    },
    sha512: {
      type: String,
      trim: true,
      maxlength: 256,
    },
    fileSizeBytes: {
      type: Number,
      min: 0,
    },
    applicationId: {
      type: String,
      trim: true,
      maxlength: 128,
    },
    signingCertSha256: {
      type: String,
      trim: true,
      maxlength: 128,
    },
    artifactVerifiedAt: {
      type: Date,
    },
    artifactVerificationStatus: {
      type: String,
      enum: ['unverified', 'verified', 'failed'],
      default: 'unverified',
    },
    artifactVerificationError: {
      type: String,
      trim: true,
      maxlength: 300,
    },
    publishedAt: {
      type: Date,
    },
    publishedByAdminId: {
      type: String,
      required: true,
      maxlength: 64,
    },
    publishedByName: {
      type: String,
      required: true,
      maxlength: 120,
    },
    updatedByAdminId: {
      type: String,
      maxlength: 64,
    },
    updatedByName: {
      type: String,
      maxlength: 120,
    },
    notificationsSentCount: {
      type: Number,
      default: 0,
    },
    notificationsFailedCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true, collection: 'appreleases' },
)

AppReleaseSchema.index({ platform: 1, status: 1, releaseDate: -1 })
AppReleaseSchema.index({ platform: 1, version: 1 }, { unique: true })

const AppRelease: Model<IAppRelease> =
  mongoose.models.AppRelease || mongoose.model<IAppRelease>('AppRelease', AppReleaseSchema)

export default AppRelease
