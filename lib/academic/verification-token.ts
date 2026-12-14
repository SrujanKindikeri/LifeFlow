/**
 * lib/academic/verification-token.ts
 *
 * Token generation and validation helpers for the student-facing academic
 * verification link.
 *
 * SECURITY RULES
 * ──────────────
 * - Raw tokens are NEVER stored; only their SHA-256 hashes are persisted.
 * - generateVerificationRequestToken() wraps lib/auth/crypto.ts so that
 *   the same proven random-bytes → base64url → sha256-hex pipeline is used.
 * - isTokenValid() must be checked on EVERY token use; a consumed or revoked
 *   token MUST NOT be honoured even if it hasn't expired yet.
 *
 * SERVER-ONLY — never import from client components.
 */

import 'server-only'

import { generateVerificationToken, hashToken } from '../auth/crypto'

// ── Expiry constant ────────────────────────────────────────────────────────────

/** Default token lifetime: 6 hours in milliseconds */
export const DEFAULT_EXPIRY_HOURS = 6
export const TOKEN_EXPIRY_MS = DEFAULT_EXPIRY_HOURS * 60 * 60 * 1000

// ── Token generation ───────────────────────────────────────────────────────────

/**
 * Generate a new verification request token pair.
 *
 * Returns:
 *   rawToken  — URL-safe base64url string.  Embed in the email URL only.
 *               Discard immediately after constructing the URL — NEVER persist.
 *   tokenHash — SHA-256 hex digest.  Store ONLY this in VerificationToken.tokenHash.
 *
 * The URL form:
 *   /academic-verification/verify/<rawToken>
 */
export function generateVerificationRequestToken(): { rawToken: string; tokenHash: string } {
  const { token, tokenHash } = generateVerificationToken()
  return { rawToken: token, tokenHash }
}

// ── Token hashing ──────────────────────────────────────────────────────────────

/**
 * Hash an incoming raw token (from a URL path segment) for safe DB lookup.
 *
 * Returns null if the input is empty, not a string, or cannot be decoded.
 * A null result MUST be treated as "token not found" — never expose error detail.
 */
export function hashVerificationToken(raw: string | null | undefined): string | null {
  return hashToken(raw)
}

// ── Expiry calculation ─────────────────────────────────────────────────────────

/**
 * Compute the expiry Date for a newly issued token.
 *
 * @param now — Base time for the calculation.  Defaults to the current instant.
 *              Override in tests to get a deterministic expiry.
 * @returns   A Date exactly TOKEN_EXPIRY_MS (24 h) in the future.
 */
export function computeTokenExpiry(now?: Date, expiryHours = DEFAULT_EXPIRY_HOURS): Date {
  const safeHours = Number.isFinite(expiryHours) ? Math.min(168, Math.max(0.5, expiryHours)) : DEFAULT_EXPIRY_HOURS
  const base = now ? now.getTime() : Date.now()
  return new Date(base + safeHours * 60 * 60 * 1000)
}

// ── Token validation ───────────────────────────────────────────────────────────

/**
 * Determine whether a token document represents a currently valid, usable token.
 *
 * A token is valid when ALL of the following are true:
 *   - It has not been consumed (the student has not already submitted with it).
 *   - It has not been explicitly revoked by an admin.
 *   - Its expiry timestamp is in the future.
 *
 * @param token — a partial token document containing the three guard fields.
 * @returns true only when the token is safe to honour.
 */
export function isTokenValid(token: {
  expiresAt: Date
  consumed: boolean
  revoked: boolean
}): boolean {
  return !token.consumed && !token.revoked && token.expiresAt > new Date()
}
