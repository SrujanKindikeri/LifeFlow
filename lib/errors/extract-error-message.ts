export function extractErrorMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (typeof err === 'string') {
    const trimmed = err.trim()
    if (trimmed && trimmed !== '[object Object]') return trimmed
    return fallback
  }

  if (err instanceof Error) {
    const anyErr = err as Error & {
      response?: { data?: unknown }
      data?: unknown
      cause?: unknown
    }
    if (anyErr.response?.data) {
      const fromResp = extractErrorMessage(anyErr.response.data, '')
      if (fromResp) return fromResp
    }
    if (anyErr.data) {
      const fromData = extractErrorMessage(anyErr.data, '')
      if (fromData) return fromData
    }
    const msg = err.message?.trim()
    if (msg && msg !== '[object Object]') return msg
    if (anyErr.cause) {
      const fromCause = extractErrorMessage(anyErr.cause, '')
      if (fromCause) return fromCause
    }
    return fallback
  }

  if (Array.isArray(err)) {
    for (const item of err) {
      const extracted = extractErrorMessage(item, '')
      if (extracted) return extracted
    }
    return fallback
  }

  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>

    // Check common nested API error structures
    const candidates = [
      obj.error,
      obj.message,
      obj.detail,
      obj.details,
      obj.reason,
      obj.msg,
      obj.errors,
      obj.issues,
      obj.data,
    ]
    for (const c of candidates) {
      if (c !== undefined && c !== null) {
        const extracted = extractErrorMessage(c, '')
        if (extracted) return extracted
      }
    }
  }

  return fallback
}

export async function parseApiError(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return fallback
    try {
      const json = JSON.parse(text) as unknown
      return extractErrorMessage(json, fallback)
    } catch {
      const trimmed = text.trim()
      if (trimmed && !trimmed.startsWith('<')) return trimmed.slice(0, 240)
      return fallback
    }
  } catch {
    return fallback
  }
}
