import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { handleAdminAuthError, requirePlacementAdmin } from '@/lib/admin-auth'
import {
  PLACEMENT_STORAGE_DIR,
  sanitizeOriginalFileName,
  validatePlacementFile,
} from '@/lib/academic/placement-url'

export async function POST(req: NextRequest) {
  try {
    const admin = await requirePlacementAdmin()
    const formData = await req.formData()
    const file = formData.get('file')
    const kindRaw = String(formData.get('kind') || 'document')
    const kind: 'logo' | 'document' = kindRaw === 'logo' ? 'logo' : 'document'

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided.' }, { status: 400 })
    }

    const originalName = sanitizeOriginalFileName(file.name)
    const validation = validatePlacementFile(originalName, file.type, file.size, kind)
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 })
    }

    await fs.mkdir(PLACEMENT_STORAGE_DIR, { recursive: true })
    const fileId = crypto.randomBytes(12).toString('hex')
    const storedFileName = `${fileId}${validation.ext}`
    const buffer = Buffer.from(await file.arrayBuffer())

    await fs.writeFile(path.join(PLACEMENT_STORAGE_DIR, storedFileName), buffer)
    await fs.writeFile(
      path.join(PLACEMENT_STORAGE_DIR, `${fileId}.meta.json`),
      JSON.stringify(
        {
          fileId,
          originalName,
          mimeType: file.type,
          sizeBytes: file.size,
          kind,
          storedFileName,
          uploadedBy: admin.adminId,
          uploadedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )

    return NextResponse.json(
      {
        fileId,
        url: `/api/academic/placement/files/${fileId}`,
        name: originalName,
        mimeType: file.type,
        sizeBytes: file.size,
        kind,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
