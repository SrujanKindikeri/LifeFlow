import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { createAndSendStaffActivation } from '@/lib/admin/staff-activation'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import AdminUser from '@/models/AdminUser'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import StaffActivationToken from '@/models/StaffActivationToken'

export const dynamic = 'force-dynamic'

const patchStaffSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  department: z.string().trim().max(100).optional(),
  role: z.string().trim().min(2).max(64).toLowerCase().optional(),
  status: z.enum(['pending_activation', 'active', 'suspended', 'revoked']).optional(),
  permissionOverrides: z
    .object({
      allow: z.array(z.string()).default([]),
      deny: z.array(z.string()).default([]),
    })
    .optional(),
  action: z.enum(['resend_activation', 'reset_activation', 'suspend', 'activate', 'revoke']).optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePermission('staff_management', 'edit')
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Staff account not found.' } }, { status: 404 })
    }

    // Prevent staff from elevating or modifying their own privileges/status
    if (id === actor.adminId) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'You cannot modify your own role, permissions, or status.' } },
        { status: 403 },
      )
    }

    const body = await req.json().catch(() => ({}))
    const parsed = patchStaffSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input.' } },
        { status: 400 },
      )
    }

    await connectDB()
    await ensureDefaultRolesSeeded()
    const target = await AdminUser.findById(id)
    if (!target) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Staff account not found.' } }, { status: 404 })
    }

    const ipRes = resolveClientIp(req)
    const ipAddress = isValidIp(ipRes.ip) ? ipRes.ip : null

    // Handle resend / reset activation
    if (parsed.data.action === 'resend_activation' || parsed.data.action === 'reset_activation') {
      if (parsed.data.action === 'reset_activation') {
        if (target.role === 'super_admin') {
          const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true, status: 'active' })
          if (activeSupers <= 1) {
            return NextResponse.json(
              { error: { code: 'CONFLICT', message: 'Cannot reset activation for the last active Super Admin.' } },
              { status: 409 },
            )
          }
        }
        target.status = 'pending_activation'
        target.isActive = false
        target.passwordHash = ''
        target.sessionVersion = (target.sessionVersion ?? 1) + 1
        await target.save()
      }

      const emailDelivery = await createAndSendStaffActivation({
        adminId: String(target._id),
        name: target.name,
        email: target.email,
        loginId: target.loginId || `LF-STF-${String(target._id).slice(-6).toUpperCase()}`,
        role: target.role,
        createdByAdminId: actor.adminId,
        origin: req.nextUrl.origin,
      })

      await writeAuditLog({
        actor,
        action: 'staff_activation_resent',
        module: 'staff_management',
        ipAddress,
        result: emailDelivery.ok ? 'success' : 'failure',
        target: { type: 'admin', id },
        metadata: { action: parsed.data.action, email: target.email, error: emailDelivery.error },
      })

      return NextResponse.json({
        ok: true,
        staff: {
          _id: String(target._id),
          status: target.status,
          isActive: target.isActive,
        },
        emailDelivery,
      })
    }

    const nextRole = parsed.data.role
    if (nextRole) {
      if (nextRole === 'super_admin' && actor.role !== 'super_admin') {
        return NextResponse.json(
          { error: { code: 'FORBIDDEN', message: 'Only Super Admin can assign the Super Admin role.' } },
          { status: 403 },
        )
      }
      const roleDoc = await RoleDefinition.findOne({ slug: nextRole }).select('slug').lean()
      if (!roleDoc) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: `Role "${nextRole}" does not exist.` } },
          { status: 400 },
        )
      }
    }

    const nextStatus =
      parsed.data.action === 'suspend'
        ? 'suspended'
        : parsed.data.action === 'revoke'
          ? 'revoked'
          : parsed.data.action === 'activate'
            ? 'active'
            : parsed.data.status

    // Safeguard last active Super Admin
    if (target.role === 'super_admin') {
      const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true, status: { $ne: 'revoked' } })
      const wouldDowngrade = nextRole !== undefined && nextRole !== 'super_admin'
      const wouldDisable = nextStatus !== undefined && nextStatus !== 'active'
      if ((wouldDowngrade || wouldDisable) && activeSupers <= 1) {
        return NextResponse.json(
          { error: { code: 'CONFLICT', message: 'Cannot demote, suspend, or revoke the last active Super Admin.' } },
          { status: 409 },
        )
      }
    }

    if (parsed.data.name !== undefined) target.name = parsed.data.name
    if (parsed.data.department !== undefined) target.department = parsed.data.department
    if (nextRole !== undefined) target.role = nextRole
    if (nextStatus !== undefined) {
      target.status = nextStatus
      target.isActive = nextStatus === 'active'
    }
    if (parsed.data.permissionOverrides !== undefined) {
      target.permissionOverrides = parsed.data.permissionOverrides
    }

    // Increment sessionVersion so any active session reflects permission/status change immediately
    target.sessionVersion = (target.sessionVersion ?? 1) + 1
    await target.save()

    const auditAction =
      nextStatus === 'suspended'
        ? 'staff_suspended'
        : nextStatus === 'revoked'
          ? 'staff_revoked'
          : nextStatus === 'active'
            ? 'admin_activated'
            : parsed.data.permissionOverrides !== undefined
              ? 'permission_changed'
              : nextRole !== undefined
                ? 'admin_role_changed'
                : 'staff_updated'

    await writeAuditLog({
      actor,
      action: auditAction,
      module: 'staff_management',
      ipAddress,
      result: 'success',
      target: { type: 'admin', id },
      metadata: {
        name: target.name,
        role: target.role,
        status: target.status,
        permissionOverrides: parsed.data.permissionOverrides,
      },
    })

    return NextResponse.json({
      ok: true,
      staff: {
        _id: String(target._id),
        name: target.name,
        email: target.email,
        loginId: target.loginId,
        department: target.department,
        role: target.role,
        status: target.status,
        isActive: target.isActive,
        permissionOverrides: target.permissionOverrides,
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePermission('staff_management', 'delete')
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Staff account not found.' } }, { status: 404 })
    }
    if (id === actor.adminId) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'You cannot delete your own account.' } },
        { status: 403 },
      )
    }

    await connectDB()
    const target = await AdminUser.findById(id)
    if (!target) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Staff account not found.' } }, { status: 404 })
    }
    if (target.role === 'super_admin') {
      const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true, status: { $ne: 'revoked' } })
      if (activeSupers <= 1) {
        return NextResponse.json(
          { error: { code: 'CONFLICT', message: 'Cannot delete the last active Super Admin.' } },
          { status: 409 },
        )
      }
    }

    await AdminUser.findByIdAndDelete(id)
    await StaffActivationToken.deleteMany({ adminId: id })

    const ipRes = resolveClientIp(req)
    await writeAuditLog({
      actor,
      action: 'staff_deleted',
      module: 'staff_management',
      ipAddress: isValidIp(ipRes.ip) ? ipRes.ip : null,
      result: 'success',
      target: { type: 'admin', id },
      metadata: { email: target.email, role: target.role },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
