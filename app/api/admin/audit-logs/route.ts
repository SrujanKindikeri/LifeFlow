/**
 * GET /api/admin/audit-logs
 * Paginated, filterable, append-only audit log query & authorized CSV export.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import AuditLog from '@/models/AuditLog'

export const dynamic = 'force-dynamic'

function csvEscape(v: unknown): string {
  const s = String(v ?? '').replace(/"/g, '""')
  return `"${s}"`
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const { searchParams } = req.nextUrl
    const format = searchParams.get('format') ?? 'json'

    const actor =
      format === 'csv'
        ? await requirePermission('audit_logs', 'export')
        : await requirePermission('audit_logs', 'view', { skipActivityUpdate: true })

    await connectDB()

    const actorId = searchParams.get('actorId') ?? ''
    const role    = searchParams.get('role') ?? ''
    const action  = searchParams.get('action') ?? ''
    const moduleFilter = searchParams.get('module') ?? ''
    const result  = searchParams.get('result') ?? ''
    const search  = (searchParams.get('q') ?? '').trim()
    const from    = searchParams.get('from') ?? ''
    const to      = searchParams.get('to') ?? ''
    const page    = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const limit   = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '25', 10)))
    const skip    = (page - 1) * limit

    const filter: Record<string, unknown> = {}
    if (actorId) filter.actorId = actorId
    if (role) filter.actorRole = role
    if (action) filter.action = action
    if (moduleFilter) filter.module = moduleFilter
    if (result) filter.result = result
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      filter.$or = [
        { actorName: rx },
        { actorId: rx },
        { actorRole: rx },
        { action: rx },
        { module: rx },
        { 'target.id': rx },
      ]
    }
    if (from || to) {
      const dateFilter: Record<string, Date> = {}
      if (from) dateFilter.$gte = new Date(from)
      if (to)   dateFilter.$lte = new Date(to)
      filter.createdAt = dateFilter
    }

    if (format === 'csv') {
      const rows = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(1000).lean()
      await writeAuditLog({
        actor,
        action: 'data_exported',
        module: 'audit_logs',
        result: 'success',
        metadata: { count: rows.length },
      })
      const header = ['Timestamp', 'Actor ID', 'Actor Name', 'Role', 'Action', 'Module', 'Target Type', 'Target ID', 'Result', 'IP Address'].join(',')
      const lines = rows.map((r) =>
        [
          csvEscape(new Date(r.createdAt).toISOString()),
          csvEscape(r.actorId),
          csvEscape(r.actorName),
          csvEscape(r.actorRole),
          csvEscape(r.action),
          csvEscape(r.module ?? ''),
          csvEscape(r.target?.type ?? ''),
          csvEscape(r.target?.id ?? ''),
          csvEscape(r.result),
          csvEscape(r.ipAddress ?? ''),
        ].join(','),
      )
      return new NextResponse([header, ...lines].join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="lifeflow-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      })
    }

    const [logs, total] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ])

    return NextResponse.json({ logs, total, page, limit, hasMore: skip + logs.length < total })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(): Promise<NextResponse> {
  return NextResponse.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Audit logs are append-only.' } }, { status: 405 })
}

export async function DELETE(): Promise<NextResponse> {
  return NextResponse.json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Audit logs are append-only.' } }, { status: 405 })
}
