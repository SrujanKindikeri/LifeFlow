import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { connectDB } from '@/lib/db'
import { maskEmail } from '@/lib/auth/email-templates'
import { hashActivationToken } from '@/lib/admin/staff-activation'
import { writeAuditLog } from '@/lib/admin-auth'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { validateStrongPassword } from '@/lib/auth/password'
import { checkActivationLimit } from '@/lib/auth/rate-limit'
import AdminUser from '@/models/AdminUser'
import StaffActivationToken from '@/models/StaffActivationToken'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const rawToken = req.nextUrl.searchParams.get('token')?.trim() ?? ''
    if (!rawToken || rawToken.length < 32) {
      return NextResponse.json({ error: 'Invalid activation token.' }, { status: 400 })
    }

    await connectDB()
    const tokenHash = hashActivationToken(rawToken)
    const now = new Date()

    const tokenDoc = await StaffActivationToken.findOne({ tokenHash }).lean()
    if (!tokenDoc || tokenDoc.used || tokenDoc.expiresAt <= now) {
      return NextResponse.json(
        { error: 'This activation link has expired or has already been used.' },
        { status: 400 },
      )
    }

    const admin = await AdminUser.findById(tokenDoc.adminId)
      .select('name email loginId role status')
      .lean()
    if (!admin || admin.status !== 'pending_activation') {
      return NextResponse.json(
        { error: 'This staff account is no longer pending activation.' },
        { status: 400 },
      )
    }

    return NextResponse.json({
      valid: true,
      name: admin.name,
      maskedEmail: maskEmail(admin.email),
      loginId: admin.loginId ?? tokenDoc.loginId,
      role: admin.role,
      expiresAt: tokenDoc.expiresAt.toISOString(),
    })
  } catch {
    return NextResponse.json({ error: 'Unable to validate activation link.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const ipRes = resolveClientIp(req)
    const clientIp = isValidIp(ipRes.ip) ? ipRes.ip : null

    const body = await req.json().catch(() => ({}))
    const rawToken = typeof body?.token === 'string' ? body.token.trim() : ''
    const password = typeof body?.password === 'string' ? body.password : ''

    if (!rawToken || rawToken.length < 32) {
      return NextResponse.json({ error: 'Invalid activation token.' }, { status: 400 })
    }

    const tokenHash = hashActivationToken(rawToken)
    // Rate-limit: per-IP when available, per-token-hash as fallback.
    const rateLimit = checkActivationLimit(clientIp, tokenHash)
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many activation attempts. Please try again later.' },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) },
        },
      )
    }

    const pwErr = validateStrongPassword(password)
    if (pwErr) {
      return NextResponse.json({ error: pwErr }, { status: 400 })
    }

    await connectDB()
    const now = new Date()

    const consumed = await StaffActivationToken.findOneAndUpdate(
      {
        tokenHash,
        used: false,
        expiresAt: { $gt: now },
      },
      {
        $set: { used: true, consumedAt: now },
      },
      { returnDocument: 'after' },
    )

    if (!consumed) {
      return NextResponse.json(
        { error: 'This activation link has expired or has already been used.' },
        { status: 400 },
      )
    }

    const admin = await AdminUser.findById(consumed.adminId)
    if (!admin || admin.email.toLowerCase() !== consumed.email.toLowerCase()) {
      return NextResponse.json({ error: 'Account mismatch.' }, { status: 400 })
    }

    if (admin.status === 'suspended' || admin.status === 'revoked') {
      return NextResponse.json(
        { error: 'This staff account has been suspended or revoked.' },
        { status: 403 },
      )
    }

    admin.passwordHash = await bcrypt.hash(password, 12)
    admin.status = 'active'
    admin.isActive = true
    admin.otpMandatory = true
    admin.activatedAt = now
    admin.sessionVersion = (admin.sessionVersion ?? 1) + 1
    await admin.save()

    await writeAuditLog({
      actor: {
        adminId: String(admin._id),
        name: admin.name,
        email: admin.email,
        role: admin.role,
      },
      action: 'staff_activated',
      module: 'staff_management',
      ipAddress: clientIp,
      result: 'success',
      target: { type: 'admin', id: String(admin._id) },
      metadata: { loginId: admin.loginId, role: admin.role },
    })

    return NextResponse.json({
      ok: true,
      message: 'Account activated. Sign in with your email/Login ID and Gmail OTP.',
      redirectTo: '/login',
    })
  } catch {
    return NextResponse.json({ error: 'Activation failed. Please try again.' }, { status: 500 })
  }
}
