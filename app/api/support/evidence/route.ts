import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import {
  apiSuccess,
  badRequest,
  forbidden,
  handleRouteError,
  notFound,
} from '@/lib/api-response'
import { checkRateLimit, getClientIp } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import SupportTicket from '@/models/SupportTicket'
import {
  EVIDENCE_ALLOWED_MIME_TYPES,
  EVIDENCE_MAX_FILES_PER_TICKET,
  EVIDENCE_MAX_SIZE_BYTES,
  sanitizeEvidenceFileName,
} from '@/lib/support/constants'

export const dynamic = 'force-dynamic'

const EVIDENCE_ROOT = path.join(process.cwd(), 'storage', 'support-evidence')

function validateMagicBytes(mime: string, buf: Buffer): boolean {
  if (mime === 'image/png') {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  }
  if (mime === 'image/webp') {
    return buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
  }
  if (mime === 'application/pdf') {
    return buf.length >= 4 && buf.toString('ascii', 0, 4) === '%PDF'
  }
  if (mime === 'text/plain') {
    // Reject binary/null bytes in text/plain
    return !buf.includes(0x00)
  }
  return false
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const ip = getClientIp(req)
    const rl = checkRateLimit({
      key: `support-evidence:${auth.userId}:${ip}`,
      limit: 15,
      windowMs: 10 * 60 * 1000,
    })
    if (!rl.allowed) {
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many evidence uploads. Please wait.' } },
        { status: 429 },
      )
    }

    const formData = await req.formData().catch(() => null)
    if (!formData) return badRequest('Invalid multipart form data')

    const file = formData.get('file')
    if (!(file instanceof File)) {
      return badRequest('File is required')
    }

    if (!EVIDENCE_ALLOWED_MIME_TYPES.has(file.type)) {
      return badRequest('Unsupported file type. Allowed: PNG, JPEG, WEBP, PDF, TXT')
    }

    if (file.size <= 0 || file.size > EVIDENCE_MAX_SIZE_BYTES) {
      return badRequest('File size must be between 1 byte and 5 MB')
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    if (!validateMagicBytes(file.type, buffer)) {
      return badRequest('File content does not match its declared MIME type')
    }

    const ticketId = formData.get('ticketId')
    let existingTicket = null
    if (typeof ticketId === 'string' && ticketId.trim()) {
      if (!mongoose.Types.ObjectId.isValid(ticketId.trim())) {
        return badRequest('Invalid ticketId')
      }
      await connectDB()
      existingTicket = await SupportTicket.findById(ticketId.trim())
      if (!existingTicket) return notFound('Ticket not found')
      if (existingTicket.userId.toString() !== auth.userId) {
        return forbidden('Access denied')
      }
      if ((existingTicket.evidence?.length ?? 0) >= EVIDENCE_MAX_FILES_PER_TICKET) {
        return badRequest(`Maximum ${EVIDENCE_MAX_FILES_PER_TICKET} evidence files per ticket`)
      }
    }

    await fs.mkdir(EVIDENCE_ROOT, { recursive: true })
    const evidenceId = crypto.randomUUID()
    const ext = MIME_TO_EXT[file.type] ?? 'bin'
    const storageKey = `${evidenceId}.${ext}`
    const targetPath = path.join(EVIDENCE_ROOT, storageKey)
    await fs.writeFile(targetPath, buffer, { flag: 'wx' })

    const item = {
      id: evidenceId,
      fileName: sanitizeEvidenceFileName(file.name),
      mimeType: file.type,
      sizeBytes: buffer.length,
      storageKey,
      uploadedBy: auth.userId,
      uploadedAt: new Date(),
    }

    if (existingTicket) {
      await SupportTicket.updateOne(
        { _id: existingTicket._id },
        { $push: { evidence: item } },
      )
    }

    return apiSuccess(
      {
        evidence: {
          id: item.id,
          fileName: item.fileName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          storageKey: item.storageKey,
          uploadedAt: item.uploadedAt.toISOString(),
        },
      },
      201,
    )
  } catch (err) {
    return handleRouteError(err, '[support/evidence POST]')
  }
}
