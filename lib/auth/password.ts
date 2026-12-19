/**
 * lib/auth/password.ts — Shared password-strength validation for auth routes.
 *
 * SERVER-ONLY — never import from client components.
 */

/**
 * Validate that a plaintext password meets the LifeFlow strength requirements.
 *
 * Rules:
 *   - Minimum 12 characters
 *   - At least one uppercase letter (A-Z)
 *   - At least one lowercase letter (a-z)
 *   - At least one digit (0-9)
 *   - At least one special character (non-alphanumeric)
 *
 * Returns null when the password is valid, or a human-readable error string
 * describing the first failing rule.
 */
import bcrypt from 'bcryptjs'
import logger from '@/lib/logger'

const BCRYPT_ROUNDS = 12
const DUMMY_BCRYPT_HASH = '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234'

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, BCRYPT_ROUNDS)
}

/**
 * Constant-time dummy comparison used when no user record is found so
 * login response timing does not leak account existence.
 */
export async function dummyPasswordCompare(plaintext: string): Promise<void> {
  await bcrypt.compare(plaintext, DUMMY_BCRYPT_HASH)
}

export async function verifyPasswordHash(plaintext: string, storedHash: string): Promise<boolean> {
  if (!plaintext || typeof storedHash !== 'string' || storedHash.length < 20) {
    return false
  }
  const normalizedHash = storedHash.startsWith('$2y$')
    ? `$2a$${storedHash.slice(4)}`
    : storedHash
  if (
    !normalizedHash.startsWith('$2a$') &&
    !normalizedHash.startsWith('$2b$') &&
    !normalizedHash.startsWith('$2x$')
  ) {
    logger.warn('[password] Unrecognized hash prefix — rejecting comparison', {
      hashPrefix: normalizedHash.slice(0, 7),
    })
    return false
  }
  return bcrypt.compare(plaintext, normalizedHash)
}

export function validateStrongPassword(pw: string): string | null {
  if (pw.length < 12) return 'Password must be at least 12 characters.'
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.'
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.'
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number.'
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character.'
  return null
}
