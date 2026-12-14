/**
 * lib/academic/verification-profile-fields.ts
 *
 * Single authoritative allow-list of AcademicProfile field names that the
 * verification flow may expose to students and write from a public
 * verification link.
 *
 * SECURITY RULES
 * ──────────────
 * - requiredProfileFields originates from an admin request body and is later
 *   replayed onto AcademicProfile by the PUBLIC submit route.  Every consumer
 *   (admin create route, public GET route, public page loader, admin
 *   submission view, public submit route) MUST intersect the stored list with
 *   SAFE_PROFILE_FIELDS before reading or writing profile documents.
 * - Fields such as verificationStatus, verificationReviewedBy,
 *   verificationNote, userId, and lifeFlowId are deliberately absent: a
 *   crafted request must never let a public-link visitor set them.
 *
 * SERVER-ONLY — never import from client components.
 */

import 'server-only'

export const SAFE_PROFILE_FIELDS = [
  'fullName',
  'universityName',
  'degree',
  'department',
  'enrollmentNumber',
  'admissionYear',
  'expectedGraduationYear',
  'currentSemester',
  'academicYear',
  'cgpa',
] as const

export type SafeProfileField = (typeof SAFE_PROFILE_FIELDS)[number]

const SAFE_FIELD_SET: ReadonlySet<string> = new Set(SAFE_PROFILE_FIELDS)

/** Maximum number of required profile fields a single request may carry. */
export const MAX_REQUIRED_PROFILE_FIELDS = 20

/**
 * Whether a raw value names a profile field the verification flow may touch.
 */
export function isSafeProfileField(field: unknown): boolean {
  return typeof field === 'string' && SAFE_FIELD_SET.has(field.trim())
}

/**
 * Reduce an arbitrary list of candidate field names (admin-supplied request
 * body values) to the safe, unique, allow-listed subset — capped at
 * MAX_REQUIRED_PROFILE_FIELDS entries.  Unknown names are silently dropped so
 * they can never reach a public write path.
 */
export function filterSafeProfileFields(fields: readonly unknown[]): SafeProfileField[] {
  const seen   = new Set<string>()
  const result: string[] = []
  for (const field of fields) {
    if (typeof field !== 'string') continue
    const name = field.trim()
    if (!name || !SAFE_FIELD_SET.has(name) || seen.has(name)) continue
    seen.add(name)
    result.push(name)
    if (result.length >= MAX_REQUIRED_PROFILE_FIELDS) break
  }
  return result as SafeProfileField[]
}
