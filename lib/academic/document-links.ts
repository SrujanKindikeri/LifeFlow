/**
 * lib/academic/document-links.ts
 *
 * Generates and verifies short-lived, HMAC-SHA256 signed download/preview tokens
 * for private academic verification documents.
 *
 * SECURITY INVARIANT
 * ──────────────────
 * A signed token NEVER replaces authentication — the endpoint that consumes
 * the token STILL requires an active authenticated session (student or admin)
 * and verifies that the session actor matches `viewerId` and `viewerRole`.
 */

import 'server-only'
import crypto from 'node:crypto'

export interface SignedDocumentTokenPayload {
  docId: string
  profileId: string
  viewerRole: 'student' | 'admin'
  viewerId: string
  mode: 'preview' | 'download'
  source?: 'vault' | 'verification_upload'
  exp: number
}

function getSigningSecret(): string {
  const secret =
    process.env.DOCUMENT_LINK_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ADMIN_SESSION_SECRET ||
    ''
  if (!secret || secret.length < 16) {
    // Fallback deterministic dev-only key if env is unset in unit tests
    return 'lifeflow-dev-document-link-signing-key-32c'
  }
  return secret
}

export function createSignedDocumentToken(
  input: Omit<SignedDocumentTokenPayload, 'exp'> & { ttlSeconds?: number },
): string {
  const ttl = Math.max(30, Math.min(7200, input.ttlSeconds ?? 3600))
  const payload: SignedDocumentTokenPayload = {
    docId: input.docId,
    profileId: input.profileId,
    viewerRole: input.viewerRole,
    viewerId: input.viewerId,
    mode: input.mode,
    ...(input.source === 'verification_upload' ? { source: 'verification_upload' } : {}),
    exp: Date.now() + ttl * 1000,
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url')
  return `${encoded}.${sig}`
}

export function verifySignedDocumentToken(token: string): SignedDocumentTokenPayload | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  if (!encoded || !sig) return null

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url')

  const sigBuf = Buffer.from(sig, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (sigBuf.length !== expectedBuf.length) return null
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedDocumentTokenPayload
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null
    }
    if (!parsed.docId || !parsed.profileId || !parsed.viewerId) return null
    if (parsed.viewerRole !== 'student' && parsed.viewerRole !== 'admin') return null
    if (parsed.mode !== 'preview' && parsed.mode !== 'download') return null
    if (parsed.source && parsed.source !== 'vault' && parsed.source !== 'verification_upload') return null
    return parsed
  } catch {
    return null
  }
}

export function buildSignedDocumentUrl(
  input: Omit<SignedDocumentTokenPayload, 'exp'> & { ttlSeconds?: number },
): string {
  const token = createSignedDocumentToken(input)
  return `/api/academic/documents/signed?token=${encodeURIComponent(token)}`
}
