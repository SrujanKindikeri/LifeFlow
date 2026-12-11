import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission } from '@/lib/admin-auth'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requirePermission('dashboard', 'view', { skipActivityUpdate: true })
    await connectDB()

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const [
      totalStaff,
      activeAdmins,
      activeSupport,
      pendingActivations,
      suspendedAccounts,
      otpMandatoryCount,
      recentFailedLogins,
      recentOtpFailures,
      recentPermissionChanges,
      recentActivations,
      suspendedLoginAttempts,
      recentActivity,
    ] = await Promise.all([
      AdminUser.countDocuments({}),
      AdminUser.countDocuments({
        role: { $in: ['super_admin', 'admin'] },
        isActive: true,
        status: { $ne: 'pending_activation' },
      }),
      AdminUser.countDocuments({ role: 'support', isActive: true }),
      AdminUser.countDocuments({ status: 'pending_activation' }),
      AdminUser.countDocuments({
        $or: [{ status: { $in: ['suspended', 'revoked'] } }, { isActive: false, status: { $ne: 'pending_activation' } }],
      }),
      AdminUser.countDocuments({ otpMandatory: { $ne: false } }),
      AuditLog.countDocuments({ action: 'admin_login_failed', createdAt: { $gte: since24h } }),
      AuditLog.countDocuments({ action: 'admin_otp_failed', createdAt: { $gte: since24h } }),
      AuditLog.countDocuments({
        action: { $in: ['permission_changed', 'admin_role_changed', 'role_created', 'role_updated'] },
        createdAt: { $gte: since7d },
      }),
      AuditLog.countDocuments({ action: 'staff_activated', createdAt: { $gte: since7d } }),
      AuditLog.countDocuments({
        action: 'admin_login_failed',
        'metadata.reason': { $in: ['account_suspended', 'account_revoked', 'account_inactive'] },
        createdAt: { $gte: since7d },
      }),
      AuditLog.find({})
        .sort({ createdAt: -1 })
        .limit(12)
        .lean(),
    ])

    const alerts: Array<{ severity: 'warning' | 'critical' | 'info'; title: string; count: number }> = []
    if (recentFailedLogins >= 3) {
      alerts.push({ severity: 'critical', title: 'Repeated failed staff login attempts (24h)', count: recentFailedLogins })
    }
    if (recentOtpFailures >= 3) {
      alerts.push({ severity: 'warning', title: 'Elevated OTP verification failures (24h)', count: recentOtpFailures })
    }
    if (suspendedLoginAttempts > 0) {
      alerts.push({ severity: 'critical', title: 'Login attempts on suspended/revoked accounts (7d)', count: suspendedLoginAttempts })
    }
    if (recentPermissionChanges > 0) {
      alerts.push({ severity: 'info', title: 'Role or permission changes (7d)', count: recentPermissionChanges })
    }
    if (recentActivations > 0) {
      alerts.push({ severity: 'info', title: 'New staff accounts activated (7d)', count: recentActivations })
    }

    return NextResponse.json({
      metrics: {
        totalStaff,
        activeAdmins,
        activeSupport,
        pendingActivations,
        suspendedAccounts,
        otpMandatoryCount,
        recentFailedLogins,
        recentPermissionChanges,
      },
      alerts,
      recentActivity: recentActivity.map((a) => ({ ...a, _id: String(a._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
