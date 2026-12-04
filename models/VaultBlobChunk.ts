import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IVaultBlobChunk extends Document {
  userId: mongoose.Types.ObjectId
  storageKey: string
  chunkIndex: number
  data: Buffer
  createdAt: Date
}

const VaultBlobChunkSchema = new Schema<IVaultBlobChunk>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    storageKey: { type: String, required: true, maxlength: 120 },
    chunkIndex: { type: Number, required: true, min: 0 },
    data: { type: Buffer, required: true, select: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'vaultblobchunks' },
)

VaultBlobChunkSchema.index({ storageKey: 1, chunkIndex: 1 }, { unique: true })
VaultBlobChunkSchema.index({ userId: 1, storageKey: 1 })

const VaultBlobChunk: Model<IVaultBlobChunk> =
  mongoose.models.VaultBlobChunk ||
  mongoose.model<IVaultBlobChunk>('VaultBlobChunk', VaultBlobChunkSchema)

export default VaultBlobChunk
