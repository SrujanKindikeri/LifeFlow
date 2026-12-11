import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { createAndSendStaffActivation, generateStaffLoginId } from '@/lib/admin/staff-activation'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import AdminUser from '@/models/AdminUser'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'

export const dynamic = 'force-dynamic'

const createStaffSchema = z.object({
  name: z.string().min(2).max(100).trim(),
  email: z.string().email().max(255).toLowerCase().trim(),
  loginId: z.string().trim().min(4).max(40).optional(),
  role: z.string().min(2).max(64).toLowerCase().trim(),
  department: z.string().max(100).trim().optional(),
  permissionOverrides: z
    .object({
      allow: z.array(z.string()).optional(),
      deny: z.array(z.string()).optional(),
    })
    .optional(),
})

export async function GET(): Promise<NextResponse> {
  try {
    await requirePermission('staff_management', 'view', { skipActivityUpdate: true })
    await connectDB()
    await ensureDefaultRolesSeeded()

    const [staff, roles] = await Promise.all([
      AdminUser.find()
        .select('-passwordHash')
        .sort({ createdAt: -1 })
        .lean(),
      RoleDefinition.find().sort({ isSystem: -1, name: 1 }).lean(),
    ])

    return NextResponse.json({ staff, roles })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const actor = await requirePermission('staff_management', 'create')
    await connectDB()
    await ensureDefaultRolesSeeded()

    const body = await req.json().catch(() => ({}))
    const parsed = createStaffSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: parsed.error.issues[0]?.message ?? 'Invalid input.' } },
        { status: 400 },
      )
    }

    const { name, email, role, department, permissionOverrides } = parsed.data

    // Only super_admin may provision another super_admin
    if (role === 'super_admin' && actor.role !== 'super_admin') {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Only Super Admin can create a Super Admin account.' } },
        { status: 403 },
      )
    }

    const roleExists = await RoleDefinition.findOne({ slug: role }).select('slug').lean()
    if (!roleExists) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: `Role "${role}" does not exist.` } },
        { status: 400 },
      )
    }

    const loginId = (parsed.data.loginId || generateStaffLoginId()).toUpperCase()

    const [dupEmail, dupLoginId] = await Promise.all([
      AdminUser.findOne({ email }).select('_id').lean(),
      AdminUser.findOne({ loginId }).select('_id').lean(),
    ])
    if (dupEmail) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'A staff account with this email already exists.' } },
        { status: 409 },
      )
    }
    if (dupLoginId) {
      return NextResponse.json(
        { error: { code: 'CONFLICT', message: 'This Login ID is already in use.' } },
        { status: 409 },
      )
    }

    const created = await AdminUser.create({
      name,
      email,
      loginId,
      department: department || undefined,
      passwordHash: '',
      role,
      status: 'pending_activation',
      isActive: false,
      otpMandatory: true,
      permissionOverrides: {
        allow: permissionOverrides?.allow ?? [],
        deny: permissionOverrides?.deny ?? [],
      },
      sessionVersion: 1,
      createdBy: actor.adminId,
    })

    const origin = req.nextUrl.origin
    const emailDelivery = await createAndSendStaffActivation({
      adminId: String(created._id),
      name: created.name,
      email: created.email,
      loginId,
      role,
      createdByAdminId: actor.adminId,
      origin,
    })

    const ipRes = resolveClientIp(req)
    const ipAddress = isValidIp(ipRes.ip) ? ipRes.ip : null

    await writeAuditLog({
      actor,
      action: 'staff_created',
      module: 'staff_management',
      ipAddress,
      result: 'success',
      target: { type: 'admin', id: String(created._id) },
      metadata: {
        email: created.email,
        loginId,
        role,
        department: department || null,
        emailDelivered: emailDelivery.ok,
      },
    })

    return NextResponse.json(
      {
        ok: true,
        staff: {
          _id: String(created._id),
          name: created.name,
          email: created.email,
          loginId: created.loginId,
          role: created.role,
          department: created.department,
          status: created.status,
          isActive: created.isActive,
          otpMandatory: created.otpMandatory,
        },
        emailDelivery: {
          ok: emailDelivery.ok,
          error: emailDelivery.error,
          expiresAt: emailDelivery.expiresAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
