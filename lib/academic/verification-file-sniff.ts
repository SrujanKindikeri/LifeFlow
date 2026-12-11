/**
 * lib/academic/verification-file-sniff.ts
 *
 * Server-side content sniffing for verification document uploads.
 *
 * The upload route cannot trust the client-declared multipart MIME type: a
 * payload of any content can be renamed to application/pdf and would otherwise
 * be persisted as the document an admin later reviews.  These helpers read
 * the buffered bytes and detect the real format via magic numbers for the
 * four formats the flow accepts (PDF, JPEG, PNG, WEBP).
 *
 * SERVER-ONLY — never import from client components.
 */

import 'server-only'

export const VERIFICATION_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const

export type VerificationMimeType = (typeof VERIFICATION_ALLOWED_MIME_TYPES)[number]

/**
 * Detect the real content type of a buffer from its leading bytes.
 * Returns the detected MIME type, or null when no known signature matches.
 */
export function sniffVerificationMimeType(buffer: Buffer): VerificationMimeType | null {
  if (!buffer || buffer.length < 4) return null

  // PDF — literal "%PDF-" header
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d    // -
  ) {
    return 'application/pdf'
  }

  // JPEG — FF D8 FF
  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg'
  }

  // PNG — 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 && // P
    buffer[2] === 0x4e && // N
    buffer[3] === 0x47 && // G
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png'
  }

  // WEBP — "RIFF" magic followed by a "WEBP" format tag at offset 8
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8]  === 0x57 && // W
    buffer[9]  === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50    // P
  ) {
    return 'image/webp'
  }

  return null
}

/**
 * Whether the buffered bytes really are the format the client declared.
 * Both the declared type must be allow-listed and the sniffed signature must
 * match it exactly; any mismatch (renamed payload, unknown content) fails.
 */
export function matchesDeclaredVerificationMimeType(
  declaredMimeType: string,
  buffer: Buffer,
): boolean {
  const declared = declaredMimeType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!(VERIFICATION_ALLOWED_MIME_TYPES as readonly string[]).includes(declared)) {
    return false
  }
  return sniffVerificationMimeType(buffer) === declared
}
