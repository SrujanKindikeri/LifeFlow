import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { allPermissionKeys } from '@/lib/admin/permissions'
import AdminUser from '@/models/AdminUser'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'

export const dynamic = 'force-dynamic'

const patchRoleSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional(),
  permissions: z.array(z.string()).optional(),
})

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    await requirePermission('role_management', 'view', { skipActivityUpdate: true })
    const { slug } = await params
    await connectDB()
    await ensureDefaultRolesSeeded()

    const [role, users] = await Promise.all([
      RoleDefinition.findOne({ slug }).lean(),
      AdminUser.find({ role: slug })
        .select('name email loginId status isActive department lastLoginAt')
        .lean(),
    ])
    if (!role) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Role not found.' } }, { status: 404 })
    }

    return NextResponse.json({
      role: { ...role, _id: String(role._id) },
      users: users.map((u) => ({ ...u, _id: String(u._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePermission('role_management', 'edit')
    const { slug } = await params
    if (slug === 'super_admin') {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Super Admin role permissions cannot be restricted.' } },
        { status: 403 },
      )
    }

    const body = await req.json().catch(() => ({}))
    const parsed = patchRoleSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input.' } },
        { status: 400 },
      )
    }

    await connectDB()
    await ensureDefaultRolesSeeded()
    const role = await RoleDefinition.findOne({ slug })
    if (!role) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Role not found.' } }, { status: 404 })
    }

    if (parsed.data.name !== undefined) role.name = parsed.data.name
    if (parsed.data.description !== undefined) role.description = parsed.data.description
    if (parsed.data.permissions !== undefined) {
      const validKeys = new Set(allPermissionKeys())
      role.permissions = parsed.data.permissions.filter((p) => validKeys.has(p))
    }
    role.updatedBy = actor.adminId
    await role.save()

    // Invalidate cached sessions for staff assigned to this role when permissions change
    if (parsed.data.permissions !== undefined) {
      await AdminUser.updateMany({ role: slug }, { $inc: { sessionVersion: 1 } })
    }

    await writeAuditLog({
      actor,
      action: parsed.data.permissions !== undefined ? 'permission_changed' : 'role_updated',
      module: 'role_management',
      result: 'success',
      target: { type: 'role', id: slug },
      metadata: {
        name: role.name,
        permissionsCount: role.permissions.length,
      },
    })

    return NextResponse.json({ ok: true, role: { ...role.toObject(), _id: String(role._id) } })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePermission('role_management', 'delete')
    const { slug } = await params
    await connectDB()
    await ensureDefaultRolesSeeded()

    const role = await RoleDefinition.findOne({ slug })
    if (!role) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Role not found.' } }, { status: 404 })
    }
    if (role.isSystem) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'Built-in system roles cannot be deleted.' } },
        { status: 409 },
      )
    }

    const assignedCount = await AdminUser.countDocuments({ role: slug })
    if (assignedCount > 0) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: `Reassign ${assignedCount} staff account(s) before deleting this role.` } },
        { status: 409 },
      )
    }

    await RoleDefinition.deleteOne({ _id: role._id })

    await writeAuditLog({
      actor,
      action: 'role_deleted',
      module: 'role_management',
      result: 'success',
      target: { type: 'role', id: slug },
      metadata: { name: role.name },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
