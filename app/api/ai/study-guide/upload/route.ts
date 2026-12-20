/**
 * app/api/ai/study-guide/upload/route.ts
 *
 * POST — Upload a text/PDF file for AI Study Guide processing.
 *
 * Accepts multipart/form-data with field "file" (text, PDF, markdown).
 * Performs server-side text extraction (plain text and markdown are read
 * directly; binary formats get a size/format error).
 * Content is stored temporarily in-memory and returned as processedText
 * for the client to pass to downstream study-guide AI actions.
 *
 * NOT stored in Document Vault — temporary processing only.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { sanitizeUntrustedDocumentText } from '@/lib/ai/ai-client'

export const dynamic = 'force-dynamic'

/** Maximum file size accepted for study guide upload (5 MB). */
const MAX_BYTES = 5 * 1024 * 1024

/** MIME types we can read as plain text. */
const TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/markdown',
  'text/csv',
  'text/x-rst',
])

export async function POST(req: NextRequest) {
  try {
    await requireAuth()

    const contentType = req.headers.get('content-type') ?? ''
    if (!contentType.includes('multipart/form-data')) {
      return NextResponse.json(
        { error: 'Request must be multipart/form-data with a "file" field.' },
        { status: 400 },
      )
    }

    const formData = await req.formData()
    const file = formData.get('file')
    if (!file || typeof file === 'string') {
      return NextResponse.json({ error: 'No file provided.' }, { status: 400 })
    }

    const blob = file as File
    const mimeType = blob.type || 'application/octet-stream'
    const filename = blob.name || 'upload'

    if (blob.size > MAX_BYTES) {
      return NextResponse.json(
        { error: `File too large. Maximum allowed size is 5 MB.` },
        { status: 413 },
      )
    }

    let extractedText: string

    if (TEXT_MIME_TYPES.has(mimeType) || filename.match(/\.(txt|md|markdown|csv|rst)$/i)) {
      // Plain text — read directly
      extractedText = await blob.text()
    } else if (mimeType === 'application/pdf' || filename.match(/\.pdf$/i)) {
      // PDF: attempt extraction via pdf-parse if available, otherwise return error
      let pdfParse: ((data: ArrayBuffer) => Promise<{ text: string }>) | null = null
      try {
        // Dynamic import — only works if pdf-parse is installed
        const mod = await import('pdf-parse' as string)
        pdfParse = mod.default ?? mod
      } catch {
        pdfParse = null
      }

      if (!pdfParse) {
        return NextResponse.json(
          {
            error:
              'PDF extraction is not available. Please copy and paste the text directly instead.',
          },
          { status: 422 },
        )
      }

      const arrayBuffer = await blob.arrayBuffer()
      const result = await pdfParse(arrayBuffer)
      extractedText = result.text
    } else {
      return NextResponse.json(
        {
          error: `Unsupported file type "${mimeType}". Upload a .txt, .md, or .pdf file.`,
        },
        { status: 415 },
      )
    }

    if (!extractedText || extractedText.trim().length < 20) {
      return NextResponse.json(
        { error: 'The file appears to be empty or contains no readable text.' },
        { status: 422 },
      )
    }

    // Sanitize to neutralize any embedded prompt-injection attempts
    const safeText = sanitizeUntrustedDocumentText(extractedText, 14_000)

    return NextResponse.json({
      filename,
      mimeType,
      originalSize: blob.size,
      charCount: safeText.length,
      processedText: safeText,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
