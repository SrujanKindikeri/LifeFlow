import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import AiAttachment from '@/models/AiAttachment'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'

export const dynamic = 'force-dynamic'

const MAX_FILES_PER_REQUEST = 5
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB

const ALLOWED_EXTENSION_MIMES: Record<string, string[]> = {
  png: ['image/png'],
  jpg: ['image/jpeg', 'image/pjpeg'],
  jpeg: ['image/jpeg', 'image/pjpeg'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  doc: ['application/msword', 'application/octet-stream'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'],
  txt: ['text/plain'],
  xls: ['application/vnd.ms-excel', 'application/octet-stream'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip'],
  csv: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
  ppt: ['application/vnd.ms-powerpoint', 'application/octet-stream'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip'],
}

const DEFAULT_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[/\\?%*:|"<>]/g, '_').trim()
  return base.slice(0, 180) || 'attachment'
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const formData = await req.formData().catch(() => null)
    if (!formData) {
      return NextResponse.json({ error: 'Invalid multipart form data.' }, { status: 400 })
    }

    const rawFiles = formData.getAll('files')
    const files = rawFiles.filter((f): f is File => typeof File !== 'undefined' ? f instanceof File : Boolean(f && typeof (f as File).arrayBuffer === 'function'))
    if (files.length === 0) {
      return NextResponse.json({ error: 'Please select at least one file to attach.' }, { status: 400 })
    }
    if (files.length > MAX_FILES_PER_REQUEST) {
      return NextResponse.json(
        { error: `You can attach up to ${MAX_FILES_PER_REQUEST} files at once.` },
        { status: 400 },
      )
    }

    const conversationIdRaw = formData.get('conversationId')
    const conversationId =
      typeof conversationIdRaw === 'string' && mongoose.Types.ObjectId.isValid(conversationIdRaw)
        ? new mongoose.Types.ObjectId(conversationIdRaw)
        : undefined

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const createdMeta = []

    for (const file of files) {
      const safeName = sanitizeFileName(file.name || 'file')
      const dotIdx = safeName.lastIndexOf('.')
      const ext = dotIdx >= 0 ? safeName.slice(dotIdx + 1).toLowerCase() : ''
      const allowedMimes = ALLOWED_EXTENSION_MIMES[ext]
      if (!allowedMimes) {
        return NextResponse.json(
          { error: `Unsupported file type ".${ext || 'unknown'}". Allowed: PNG, JPG, JPEG, WEBP, PDF, DOC, DOCX, TXT, XLS, XLSX, CSV, PPT, PPTX.` },
          { status: 400 },
        )
      }

      const mime = (file.type || DEFAULT_MIME_BY_EXT[ext] || '').toLowerCase()
      if (mime && !allowedMimes.includes(mime)) {
        return NextResponse.json(
          { error: `File "${safeName}" has an unsupported MIME type (${mime}).` },
          { status: 400 },
        )
      }

      if (file.size <= 0) {
        return NextResponse.json({ error: `File "${safeName}" is empty.` }, { status: 400 })
      }
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { error: `File "${safeName}" exceeds the 10 MB limit.` },
          { status: 413 },
        )
      }

      const buffer = Buffer.from(await file.arrayBuffer())
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
      const storageKey = `aiatt_${crypto.randomBytes(16).toString('hex')}`
      const backend = await writeEncryptedVaultBlob({
        userId: auth.userId,
        storageKey,
        encryptedBuffer: buffer,
      })

      let extractedText: string | undefined
      if (ext === 'txt' || ext === 'csv') {
        extractedText = buffer.toString('utf8').slice(0, 16_000)
      }

      const saved = await AiAttachment.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        ...(conversationId ? { conversationId } : {}),
        originalName: safeName,
        extension: ext,
        mimeType: mime || DEFAULT_MIME_BY_EXT[ext],
        sizeBytes: buffer.length,
        storageKey,
        storageBackend: backend,
        sha256,
        ...(extractedText ? { extractedText } : {}),
      })

      createdMeta.push({
        id: String(saved._id),
        name: saved.originalName,
        extension: saved.extension,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
      })
    }

    return NextResponse.json({ attachments: createdMeta }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
