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
export function validateStrongPassword(pw: string): string | null {
  if (pw.length < 12) return 'Password must be at least 12 characters.'
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter.'
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter.'
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number.'
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character.'
  return null
}
