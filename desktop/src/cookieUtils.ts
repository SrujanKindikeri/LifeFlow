export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!cookieHeader) return out
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

export function mergeCookieStrings(existing: string, setCookieHeaders: string[]): string {
  const map = new Map<string, string>()
  for (const [k, v] of Object.entries(parseCookies(existing))) {
    map.set(k, v)
  }
  for (const raw of setCookieHeaders) {
    const first = raw.split(';')[0]?.trim()
    if (!first) continue
    const eq = first.indexOf('=')
    if (eq <= 0) continue
    const k = first.slice(0, eq).trim()
    const v = first.slice(eq + 1).trim()
    if (!v || raw.toLowerCase().includes('max-age=0')) {
      map.delete(k)
    } else {
      map.set(k, v)
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

export function extractSetCookieList(headers: Headers): string[] {
  const anyHeaders = headers as unknown as { getSetCookie?: () => string[] }
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie()
  }
  const single = headers.get('set-cookie')
  return single ? [single] : []
}
