import crypto from 'node:crypto'

export const ALLOWED_VAULT_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'heic',
  'txt',
  'zip',
] as const

export type AllowedVaultExtension = (typeof ALLOWED_VAULT_EXTENSIONS)[number]

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'so', 'dylib', 'msi', 'bat', 'cmd', 'ps1', 'sh', 'bash', 'zsh',
  'vbs', 'vbe', 'js', 'mjs', 'cjs', 'ts', 'jar', 'apk', 'ipa', 'deb', 'rpm',
  'com', 'scr', 'pif', 'hta', 'html', 'htm', 'svg', 'xhtml', 'php', 'py', 'rb', 'pl',
])

const EXTENSION_TO_MIME: Record<AllowedVaultExtension, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  txt: 'text/plain; charset=utf-8',
  zip: 'application/zip',
}

export function getVaultMaxFileBytes(): number {
  const raw = parseInt(process.env.VAULT_MAX_FILE_BYTES ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? raw : 15 * 1024 * 1024
}

export function getVaultUserQuotaBytes(): number {
  const raw = parseInt(process.env.VAULT_USER_QUOTA_BYTES ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? raw : 250 * 1024 * 1024
}

export function sanitizeVaultFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? 'document'
  const cleaned = base.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').trim()
  return cleaned.slice(0, 200) || 'document'
}

export function hasExecutableSignature(buf: Buffer): boolean {
  if (buf.length < 2) return false
  // Windows PE/MZ executable or DLL
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true
  // Linux ELF executable
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true
  // macOS Mach-O binaries
  if (
    buf.length >= 4 &&
    ((buf[0] === 0xcf && buf[1] === 0xfa && buf[2] === 0xed && buf[3] === 0xfe) ||
      (buf[0] === 0xfe && buf[1] === 0xed && buf[2] === 0xfa && buf[3] === 0xce) ||
      (buf[0] === 0xca && buf[1] === 0xfe && buf[2] === 0xba && buf[3] === 0xbe))
  ) {
    return true
  }
  // Shell script shebang
  if (buf[0] === 0x23 && buf[1] === 0x21) return true
  return false
}

function isZipSignature(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
  )
}

function isOle2Signature(buf: Buffer): boolean {
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
  return buf.length >= 8 && sig.every((b, idx) => buf[idx] === b)
}

function isHeicSignature(buf: Buffer): boolean {
  if (buf.length < 12) return false
  if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false
  const brand = buf.subarray(8, 12).toString('ascii').toLowerCase()
  return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)
}

function isSafeTextBuffer(buf: Buffer): boolean {
  if (buf.includes(0x00)) return false
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString('utf8').toLowerCase()
  if (
    head.includes('<script') ||
    head.includes('<!doctype html') ||
    head.includes('<html') ||
    head.includes('<svg')
  ) {
    return false
  }
  return true
}

export interface ValidatedVaultFile {
  filename: string
  extension: AllowedVaultExtension
  mimeType: string
  checksumSha256: string
  textPreview: string | null
}

export function validateVaultUploadFile(
  rawFilename: string,
  buffer: Buffer,
  declaredMime?: string,
): ValidatedVaultFile {
  const filename = sanitizeVaultFilename(rawFilename)
  const parts = filename.split('.')
  if (parts.length < 2) {
    throw new Error('File must include a supported extension.')
  }
  const ext = parts[parts.length - 1].toLowerCase()
  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new Error(`Executable or script file type (.${ext}) is not allowed in the Document Vault.`)
  }
  if (!(ALLOWED_VAULT_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(`Unsupported document type (.${ext}). Allowed: ${ALLOWED_VAULT_EXTENSIONS.join(', ')}.`)
  }

  const maxBytes = getVaultMaxFileBytes()
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file cannot be empty.')
  }
  if (buffer.length > maxBytes) {
    throw new Error(`File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`)
  }

  if (hasExecutableSignature(buffer)) {
    throw new Error('Rejected file: binary content matches an executable signature.')
  }

  const typedExt = ext as AllowedVaultExtension
  let validSignature = false

  switch (typedExt) {
    case 'pdf':
      validSignature = buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-'
      break
    case 'png':
      validSignature =
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      break
    case 'jpg':
    case 'jpeg':
      validSignature = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      break
    case 'webp':
      validSignature =
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      break
    case 'heic':
      validSignature = isHeicSignature(buffer)
      break
    case 'zip':
    case 'docx':
    case 'xlsx':
    case 'pptx':
      validSignature = isZipSignature(buffer)
      break
    case 'doc':
    case 'xls':
    case 'ppt':
      validSignature = isOle2Signature(buffer)
      break
    case 'txt':
      validSignature = isSafeTextBuffer(buffer)
      break
  }

  if (!validSignature) {
    throw new Error(`File signature does not match .${typedExt} format.`)
  }

  // Reject HTML/script-masquerading MIME types explicitly
  const cleanDeclared = declaredMime?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (cleanDeclared.includes('html') || cleanDeclared.includes('svg') || cleanDeclared.includes('javascript')) {
    throw new Error('Unsafe content type is not permitted.')
  }

  const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  const textPreview =
    typedExt === 'txt' ? buffer.subarray(0, 4000).toString('utf8').replace(/\r\n/g, '\n') : null

  return {
    filename,
    extension: typedExt,
    mimeType: EXTENSION_TO_MIME[typedExt],
    checksumSha256,
    textPreview,
  }
}
