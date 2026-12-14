import fs from 'fs/promises'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'
import { requirePlacementAdmin } from '@/lib/admin-auth'
import { PLACEMENT_STORAGE_DIR } from '@/lib/academic/placement-url'
import { requireAuth } from '@/lib/session'

interface FileMeta {
  fileId: string
  originalName: string
  mimeType: string
  sizeBytes: number
  kind: 'logo' | 'document'
  storedFileName: string
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> },
) {
  let authorized = false
  try {
    await requireAuth()
    authorized = true
  } catch {
    try {
      await requirePlacementAdmin({ skipActivityUpdate: true })
      authorized = true
    } catch {
      authorized = false
    }
  }

  if (!authorized) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { fileId } = await context.params
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(fileId)) {
    return NextResponse.json({ error: 'Invalid file identifier' }, { status: 400 })
  }

  try {
    const metaPath = path.join(PLACEMENT_STORAGE_DIR, `${fileId}.meta.json`)
    const metaRaw = await fs.readFile(metaPath, 'utf8')
    const meta = JSON.parse(metaRaw) as FileMeta
    const safeStored = path.basename(meta.storedFileName)
    const fileBuffer = await fs.readFile(path.join(PLACEMENT_STORAGE_DIR, safeStored))

    const isDownload = req.nextUrl.searchParams.get('download') === '1'
    const disposition = isDownload ? 'attachment' : 'inline'
    const safeName = meta.originalName.replace(/["\r\n]/g, '_')

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        'Content-Type': meta.mimeType || 'application/octet-stream',
        'Content-Disposition': `${disposition}; filename="${safeName}"`,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 })
  }
}
