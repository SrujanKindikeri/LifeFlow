import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IVaultSetting extends Document {
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  autoLockMinutes: number
  updatedAt: Date
}

const VaultSettingSchema = new Schema<IVaultSetting>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    lifeFlowId: { type: String, required: true },
    autoLockMinutes: { type: Number, default: 5, min: 1, max: 60 },
  },
  { timestamps: { createdAt: true, updatedAt: true }, collection: 'vaultsettings' },
)

const VaultSetting: Model<IVaultSetting> =
  mongoose.models.VaultSetting ||
  mongoose.model<IVaultSetting>('VaultSetting', VaultSettingSchema)

export default VaultSetting
