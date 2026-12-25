import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import AiAttachment from '@/models/AiAttachment'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { id } = await context.params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid attachment ID' }, { status: 400 })
    }

    await connectDB()
    const attachment = await AiAttachment.findById(id).lean()
    if (!attachment) {
      return NextResponse.json({ error: 'Attachment not found' }, { status: 404 })
    }
    if (String(attachment.userId) !== auth.userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const buffer = await readEncryptedVaultBlob({
      userId: auth.userId,
      storageKey: attachment.storageKey,
      provider: attachment.storageBackend,
    })

    const forceDownload = req.nextUrl.searchParams.get('download') === '1'
    const safeName = attachment.originalName.replace(/"/g, '')
    const disposition = forceDownload ? 'attachment' : 'inline'

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': attachment.mimeType || 'application/octet-stream',
        'Content-Disposition': `${disposition}; filename="${safeName}"`,
        'Content-Length': String(buffer.length),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
