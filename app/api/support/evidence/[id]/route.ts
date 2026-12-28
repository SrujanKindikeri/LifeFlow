import fs from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { requirePermission, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { forbidden, notFound } from '@/lib/api-response'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

const EVIDENCE_ROOT = path.join(process.cwd(), 'storage', 'support-evidence')

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params
  if (!id || !/^[a-zA-Z0-9-]{8,80}$/.test(id)) {
    return notFound('Evidence not found')
  }

  let viewerType: 'admin' | 'user' | null = null
  let userId: string | null = null
  let adminActor: Awaited<ReturnType<typeof requirePermission>> | null = null

  try {
    adminActor = await requirePermission('support', 'view', { skipActivityUpdate: true })
    viewerType = 'admin'
  } catch {
    try {
      const auth = await requireAuth({ skipActivityUpdate: true })
      userId = auth.userId
      viewerType = 'user'
    } catch {
      return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, { status: 401 })
    }
  }

  await connectDB()
  const ticket = await SupportTicket.findOne({ 'evidence.id': id })
    .select('_id userId evidence module')
    .lean()

  if (!ticket) {
    return notFound('Evidence not found')
  }

  if (viewerType === 'user' && ticket.userId.toString() !== userId) {
    return forbidden('Access denied')
  }

  const evidenceItem = (ticket.evidence ?? []).find((e) => e.id === id)
  if (!evidenceItem) {
    return notFound('Evidence not found')
  }

  // Path traversal guard
  const safeKey = path.basename(evidenceItem.storageKey)
  const filePath = path.join(EVIDENCE_ROOT, safeKey)
  if (!filePath.startsWith(EVIDENCE_ROOT)) {
    return forbidden('Invalid evidence path')
  }

  let fileBuffer: Buffer
  try {
    fileBuffer = await fs.readFile(filePath)
  } catch {
    return notFound('Evidence file not found on storage')
  }

  if (viewerType === 'admin' && adminActor) {
    await writeAuditLog({
      actor: adminActor,
      action: 'ticket_evidence_viewed',
      module: 'support',
      result: 'success',
      target: { type: 'ticket', id: ticket._id.toString() },
      metadata: { evidenceId: id, fileName: evidenceItem.fileName },
    })
  }

  return new NextResponse(new Uint8Array(fileBuffer), {
    status: 200,
    headers: {
      'Content-Type': evidenceItem.mimeType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${evidenceItem.fileName.replace(/"/g, '')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  })
}
