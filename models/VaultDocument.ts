import mongoose, { Document, Model, Schema } from 'mongoose'

export type VaultStorageBackend = 's3' | 'local' | 'mongodb-chunks'

export interface IVaultDocument extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  folderId: mongoose.Types.ObjectId | null
  title: string
  originalFilename: string
  extension: string
  mimeType: string
  sizeBytes: number
  encryptedSizeBytes: number
  checksumSha256: string
  storageProvider: VaultStorageBackend
  storageKey: string
  wrappedDek?: string
  tags: string[]
  description: string
  textPreview?: string | null
  pinProtected: boolean
  pinHash?: string | null
  pinVersion: number
  isFavorite: boolean
  deleted: boolean
  deletedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const VaultDocumentSchema = new Schema<IVaultDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    folderId: { type: Schema.Types.ObjectId, ref: 'VaultFolder', default: null },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    originalFilename: { type: String, required: true, trim: true, maxlength: 220 },
    extension: { type: String, required: true, lowercase: true, trim: true, maxlength: 16 },
    mimeType: { type: String, required: true, trim: true, maxlength: 140 },
    sizeBytes: { type: Number, required: true, min: 0 },
    encryptedSizeBytes: { type: Number, required: true, min: 0 },
    checksumSha256: { type: String, required: true, maxlength: 64 },
    storageProvider: {
      type: String,
      enum: ['s3', 'local', 'mongodb-chunks'],
      required: true,
    },
    storageKey: { type: String, required: true, unique: true, maxlength: 120 },
    wrappedDek: { type: String, required: true, select: false },
    tags: { type: [String], default: [] },
    description: { type: String, default: '', trim: true, maxlength: 1000 },
    textPreview: { type: String, default: null, select: false, maxlength: 6000 },
    pinProtected: { type: Boolean, default: false, index: true },
    pinHash: { type: String, default: null, select: false },
    pinVersion: { type: Number, default: 0 },
    isFavorite: { type: Boolean, default: false, index: true },
    deleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'vaultdocuments' },
)

VaultDocumentSchema.index({ userId: 1, deleted: 1, updatedAt: -1 })
VaultDocumentSchema.index({ userId: 1, deleted: 1, folderId: 1 })
VaultDocumentSchema.index({ userId: 1, deleted: 1, tags: 1 })

const VaultDocument: Model<IVaultDocument> =
  mongoose.models.VaultDocument ||
  mongoose.model<IVaultDocument>('VaultDocument', VaultDocumentSchema)

export default VaultDocument
