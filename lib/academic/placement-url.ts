import path from 'path'

export const PLACEMENT_STORAGE_DIR = path.join(process.cwd(), 'storage', 'placements')
export const MAX_PLACEMENT_LOGO_BYTES = 2 * 1024 * 1024 // 2 MB
export const MAX_PLACEMENT_DOC_BYTES = 10 * 1024 * 1024 // 10 MB

export const ALLOWED_LOGO_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
])

export const ALLOWED_DOC_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'image/jpg',
])

const BLOCKED_PROTOCOLS = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'about:'])

export function validatePublicApplicationUrl(
  raw: string | undefined | null,
): { ok: true; url: string; host: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) {
    return { ok: false, error: 'Application URL is required for external application links.' }
  }
  if (trimmed.length > 500) {
    return { ok: false, error: 'Application URL must be 500 characters or fewer.' }
  }
  if (/[\s\u0000-\u001F]/.test(trimmed)) {
    return { ok: false, error: 'Application URL contains invalid whitespace or control characters.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Please enter a valid HTTPS application URL (e.g. https://careers.company.com/apply).' }
  }

  const protocol = parsed.protocol.toLowerCase()
  if (BLOCKED_PROTOCOLS.has(protocol)) {
    return { ok: false, error: 'Unsafe URL protocol is not allowed.' }
  }
  if (protocol !== 'https:') {
    return { ok: false, error: 'Public external application links must use HTTPS (https://...).' }
  }
  if (!parsed.hostname || parsed.hostname.length < 3 || !parsed.hostname.includes('.')) {
    return { ok: false, error: 'Please provide a valid public domain name for the application URL.' }
  }

  return { ok: true, url: parsed.toString(), host: parsed.hostname.toLowerCase() }
}

export function validateOptionalWebsiteUrl(
  raw: string | undefined | null,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return { ok: true, url: '' }
  if (trimmed.length > 300) {
    return { ok: false, error: 'Company website URL must be 300 characters or fewer.' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Company website must be a valid URL starting with https:// or http://.' }
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol !== 'https:' && protocol !== 'http:') {
    return { ok: false, error: 'Company website must use https:// or http://.' }
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'Company website must include a valid hostname.' }
  }
  return { ok: true, url: parsed.toString() }
}

export function validatePlacementFile(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
  kind: 'logo' | 'document',
): { ok: true; ext: string } | { ok: false; error: string } {
  const ext = path.extname(fileName || '').toLowerCase()
  if (kind === 'logo') {
    if (sizeBytes <= 0 || sizeBytes > MAX_PLACEMENT_LOGO_BYTES) {
      return { ok: false, error: 'Company logo must be between 1 byte and 2 MB.' }
    }
    if (!ALLOWED_LOGO_MIME_TYPES.has(mimeType) || !['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      return { ok: false, error: 'Company logo must be PNG, JPG, JPEG, or WebP.' }
    }
    return { ok: true, ext }
  }

  if (sizeBytes <= 0 || sizeBytes > MAX_PLACEMENT_DOC_BYTES) {
    return { ok: false, error: 'Attachment must be between 1 byte and 10 MB.' }
  }
  if (
    !ALLOWED_DOC_MIME_TYPES.has(mimeType) ||
    !['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg'].includes(ext)
  ) {
    return { ok: false, error: 'Attachments must be PDF, DOC, DOCX, PNG, JPG, or JPEG.' }
  }
  return { ok: true, ext }
}

export function sanitizeOriginalFileName(name: string): string {
  const base = path.basename(name || 'document').replace(/[^a-zA-Z0-9._-]/g, '_')
  return base.slice(0, 120) || 'document'
}

export function extractPlacementFileId(url: string | undefined | null): string | null {
  if (!url) return null
  const match = String(url).match(/\/api\/academic\/placement\/files\/([a-zA-Z0-9_-]+)/)
  return match ? match[1] : null
}
