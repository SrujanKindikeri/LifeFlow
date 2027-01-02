import { NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess } from '@/lib/api-response'
import CinemaDataSourceStatus from '@/models/entertainment/CinemaDataSourceStatus'
import { runFullCinemaSync } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()
    const sources = await CinemaDataSourceStatus.find({}).sort({ providerKey: 1 }).lean()
    return apiSuccess({
      sources: sources.map((s) => ({ ...s, _id: String(s._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(): Promise<NextResponse> {
  try {
    const admin = await requirePermission('entertainment', 'edit')
    const summary = await runFullCinemaSync()
    const sources = await CinemaDataSourceStatus.find({}).sort({ providerKey: 1 }).lean()

    await writeAuditLog({
      actor: admin,
      action: 'entertainment_content_updated',
      module: 'entertainment',
      result: 'success',
      target: { type: 'cinema_sources', id: 'all' },
      metadata: { summary },
    })

    return apiSuccess({
      summary,
      sources: sources.map((s) => ({ ...s, _id: String(s._id) })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
