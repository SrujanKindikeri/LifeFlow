import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IVaultFolder extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  name: string
  parentId: mongoose.Types.ObjectId | null
  color: string
  pinProtected: boolean
  pinHash?: string | null
  pinVersion: number
  deleted: boolean
  createdAt: Date
  updatedAt: Date
}

const VaultFolderSchema = new Schema<IVaultFolder>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    parentId: { type: Schema.Types.ObjectId, ref: 'VaultFolder', default: null },
    color: { type: String, default: '#2563EB', maxlength: 20 },
    pinProtected: { type: Boolean, default: false },
    pinHash: { type: String, default: null, select: false },
    pinVersion: { type: Number, default: 0 },
    deleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true, collection: 'vaultfolders' },
)

VaultFolderSchema.index({ userId: 1, deleted: 1, parentId: 1, name: 1 })

const VaultFolder: Model<IVaultFolder> =
  mongoose.models.VaultFolder || mongoose.model<IVaultFolder>('VaultFolder', VaultFolderSchema)

export default VaultFolder
