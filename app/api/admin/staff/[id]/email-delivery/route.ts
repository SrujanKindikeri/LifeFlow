import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requirePermission } from '@/lib/admin-auth'
import StaffEmailDelivery from '@/models/StaffEmailDelivery'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await requirePermission('staff_management', 'view', { skipActivityUpdate: true })
    const { id } = await params

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Staff account not found.' } },
        { status: 404 },
      )
    }

    await connectDB()

    const deliveries = await StaffEmailDelivery.find({ adminId: id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean()

    return NextResponse.json({ deliveries })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
