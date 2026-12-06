import 'server-only'

export interface PaddleOcrResponsePayload {
  processingId: string
  documentId: string
  status: 'completed' | 'partial' | 'failed'
  engine: string
  pageCount: number
  pages: Array<{
    pageNumber: number
    text: string
    regions: Array<{ text: string; bbox: number[][]; confidence?: number | null }>
    averageConfidence?: number | null
    warnings?: string[]
  }>
  fullText: string
  averageConfidence?: number | null
  warnings: string[]
  error?: string | null
  elapsedMs: number
}

export interface PaddleOcrCallResult {
  available: boolean
  ok: boolean
  statusCode?: number
  payload?: PaddleOcrResponsePayload
  error?: string
}

export function isPaddleOcrConfigured(): boolean {
  return Boolean(
    process.env.PADDLE_OCR_SERVICE_URL?.trim() &&
      process.env.PADDLE_OCR_SERVICE_TOKEN?.trim(),
  )
}

export async function callPaddleOcrService(params: {
  documentId: string
  filename: string
  mimeType: string
  buffer: Buffer
}): Promise<PaddleOcrCallResult> {
  const baseUrl = process.env.PADDLE_OCR_SERVICE_URL?.trim().replace(/\/$/, '') || ''
  const token = process.env.PADDLE_OCR_SERVICE_TOKEN?.trim() || ''

  if (!baseUrl || !token) {
    return { available: false, ok: false, error: 'PaddleOCR service not configured' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35_000)

  try {
    const fd = new FormData()
    fd.append('documentId', params.documentId)
    fd.append(
      'file',
      new Blob([new Uint8Array(params.buffer)], { type: params.mimeType || 'application/octet-stream' }),
      params.filename,
    )

    const res = await fetch(`${baseUrl}/v1/ocr/process`, {
      method: 'POST',
      headers: {
        'X-OCR-Service-Token': token,
      },
      body: fd,
      signal: controller.signal,
    })

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { detail?: string }
      return {
        available: true,
        ok: false,
        statusCode: res.status,
        error: errBody?.detail || `PaddleOCR HTTP ${res.status}`,
      }
    }

    const payload = (await res.json()) as PaddleOcrResponsePayload
    return {
      available: true,
      ok: true,
      statusCode: 200,
      payload,
    }
  } catch (err) {
    return {
      available: false,
      ok: false,
      error: err instanceof Error ? err.message : 'PaddleOCR service unreachable',
    }
  } finally {
    clearTimeout(timer)
  }
}
