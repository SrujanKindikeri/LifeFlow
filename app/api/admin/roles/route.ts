import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { ADMIN_MODULES, PERMISSION_ACTIONS, allPermissionKeys } from '@/lib/admin/permissions'
import AdminUser from '@/models/AdminUser'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'

export const dynamic = 'force-dynamic'

const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .toLowerCase()
    .regex(/^[a-z0-9_]+$/, 'Slug may only contain lowercase letters, numbers, and underscores.')
    .optional(),
  description: z.string().trim().max(500).optional(),
  permissions: z.array(z.string()).default([]),
})

export async function GET(): Promise<NextResponse> {
  try {
    await requirePermission('role_management', 'view', { skipActivityUpdate: true })
    await connectDB()
    await ensureDefaultRolesSeeded()

    const [roles, counts] = await Promise.all([
      RoleDefinition.find().sort({ isSystem: -1, name: 1 }).lean(),
      AdminUser.aggregate([
        { $group: { _id: '$role', count: { $sum: 1 } } },
      ]),
    ])
    const countMap = new Map(counts.map((c) => [String(c._id), c.count as number]))

    return NextResponse.json({
      roles: roles.map((r) => ({
        ...r,
        _id: String(r._id),
        userCount: countMap.get(r.slug) ?? 0,
      })),
      modules: ADMIN_MODULES,
      actions: PERMISSION_ACTIONS,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const actor = await requirePermission('role_management', 'create')
    await connectDB()
    await ensureDefaultRolesSeeded()

    const body = await req.json().catch(() => ({}))
    const parsed = createRoleSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid role input.' } },
        { status: 400 },
      )
    }

    const slug =
      parsed.data.slug ||
      parsed.data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64)

    if (!slug || slug === 'super_admin') {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid or reserved role slug.' } },
        { status: 400 },
      )
    }

    const exists = await RoleDefinition.findOne({ slug }).select('_id').lean()
    if (exists) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: `Role "${slug}" already exists.` } },
        { status: 409 },
      )
    }

    const validKeys = new Set(allPermissionKeys())
    const cleanPermissions = parsed.data.permissions.filter((p) => validKeys.has(p))

    const role = await RoleDefinition.create({
      slug,
      name: parsed.data.name,
      description: parsed.data.description ?? '',
      isSystem: false,
      permissions: cleanPermissions,
      createdBy: actor.adminId,
    })

    await writeAuditLog({
      actor,
      action: 'role_created',
      module: 'role_management',
      result: 'success',
      target: { type: 'role', id: slug },
      metadata: { name: role.name, permissionsCount: cleanPermissions.length },
    })

    return NextResponse.json({ ok: true, role: { ...role.toObject(), _id: String(role._id) } }, { status: 201 })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
