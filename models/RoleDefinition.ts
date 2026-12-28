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
    DEFAULT_ROLES.map(async (r) => {
      const res = await RoleDefinition.updateOne(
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
      )
      // For existing built-in system roles (e.g. admin, support), ensure newly added
      // module permissions (support, entertainment, playflow) are merged in safely.
      if (res.matchedCount > 0 && r.isSystem && !r.permissions.includes('*')) {
        const newModulePerms = r.permissions.filter(
          (p) =>
            p.startsWith('support:') ||
            p.startsWith('entertainment:') ||
            p.startsWith('playflow:'),
        )
        if (newModulePerms.length > 0) {
          await RoleDefinition.updateOne(
            { slug: r.slug, isSystem: true },
            { $addToSet: { permissions: { $each: newModulePerms } } },
          )
        }
      }
    }),
  )
}

export default RoleDefinition
