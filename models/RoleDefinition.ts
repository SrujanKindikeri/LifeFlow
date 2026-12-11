import mongoose, { Document, Model, Schema } from 'mongoose'
import { DEFAULT_ROLES } from '@/lib/admin/permissions'

export interface IRoleDefinition extends Document {
  _id: mongoose.Types.ObjectId
  slug: string
  name: string
  description: string
  isSystem: boolean
  permissions: string[]
  createdBy: string
  updatedBy?: string
  createdAt: Date
  updatedAt: Date
}

const RoleDefinitionSchema = new Schema<IRoleDefinition>(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 64,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
    isSystem: {
      type: Boolean,
      default: false,
      index: true,
    },
    permissions: {
      type: [String],
      default: [],
    },
    createdBy: {
      type: String,
      required: true,
      default: 'system',
    },
    updatedBy: {
      type: String,
    },
  },
  {
    timestamps: true,
    collection: 'adminroles',
  },
)

const RoleDefinition: Model<IRoleDefinition> =
  mongoose.models.RoleDefinition ||
  mongoose.model<IRoleDefinition>('RoleDefinition', RoleDefinitionSchema)

export async function ensureDefaultRolesSeeded(): Promise<void> {
  await Promise.all(
    DEFAULT_ROLES.map((r) =>
      RoleDefinition.updateOne(
        { slug: r.slug },
        {
          $setOnInsert: {
            slug: r.slug,
            name: r.name,
            description: r.description,
            isSystem: r.isSystem,
            permissions: r.permissions,
            createdBy: 'system',
          },
        },
        { upsert: true },
      ),
    ),
  )
}

export default RoleDefinition
