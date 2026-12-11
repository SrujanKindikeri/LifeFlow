import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IStaffActivationToken extends Document {
  _id: mongoose.Types.ObjectId
  adminId: mongoose.Types.ObjectId
  email: string
  loginId: string
  tokenHash: string
  expiresAt: Date
  used: boolean
  consumedAt?: Date | null
  createdByAdminId: string
  createdAt: Date
  updatedAt: Date
}

const StaffActivationTokenSchema = new Schema<IStaffActivationToken>(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      ref: 'AdminUser',
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    loginId: {
      type: String,
      required: true,
      trim: true,
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    used: {
      type: Boolean,
      default: false,
      index: true,
    },
    consumedAt: {
      type: Date,
      default: null,
    },
    createdByAdminId: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'staffactivationtokens',
  },
)

const StaffActivationToken: Model<IStaffActivationToken> =
  mongoose.models.StaffActivationToken ||
  mongoose.model<IStaffActivationToken>('StaffActivationToken', StaffActivationTokenSchema)

export default StaffActivationToken
