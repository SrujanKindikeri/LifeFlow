/**
 * lib/academic/verification-status.ts
 *
 * Single authoritative source for academic profile verification status
 * definitions, label mapping, and colour codes.
 *
 * Used by:
 *   - Dashboard counters  (api/admin/academic-verification/stats)
 *   - Student table       (api/admin/academic-verification/students)
 *   - Status filter chips (admin UI)
 *   - Student-facing academic profile status display
 *   - Admin verification detail view
 *
 * Legacy / missing values are mapped to 'not_submitted' so the UI never
 * shows an unknown state.
 */

// ── Canonical status values ────────────────────────────────────────────────────

export const VERIFICATION_STATUSES = [
  'not_submitted',
  'pending',
  'under_review',
  'changes_requested',
  'resubmitted',
  'verified',
  'rejected',
] as const

export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number]

// ── Status labels (UI copy) ────────────────────────────────────────────────────

export const VERIFICATION_STATUS_LABELS: Record<VerificationStatus, string> = {
  not_submitted:     'Not Submitted',
  pending:           'Pending',
  under_review:      'Under Review',
  changes_requested: 'Changes Requested',
  resubmitted:       'Resubmitted',
  verified:          'Verified',
  rejected:          'Rejected',
}

// ── Tailwind colour tokens (badge styling) ─────────────────────────────────────

export const VERIFICATION_STATUS_COLORS: Record<VerificationStatus, string> = {
  not_submitted:     'bg-gray-100 text-gray-700',
  pending:           'bg-yellow-100 text-yellow-800',
  under_review:      'bg-blue-100 text-blue-800',
  changes_requested: 'bg-orange-100 text-orange-800',
  resubmitted:       'bg-purple-100 text-purple-800',
  verified:          'bg-green-100 text-green-800',
  rejected:          'bg-red-100 text-red-800',
}

// ── Normaliser ─────────────────────────────────────────────────────────────────

/**
 * Convert any raw string coming from the database or API into a canonical
 * VerificationStatus.  Unknown / null / undefined values map to 'not_submitted'
 * so the UI never enters an undefined state.
 */
export function normaliseVerificationStatus(raw: unknown): VerificationStatus {
  if (typeof raw !== 'string') return 'not_submitted'
  const lower = raw.toLowerCase().trim().replace(/\s+/g, '_')
  if ((VERIFICATION_STATUSES as readonly string[]).includes(lower)) {
    return lower as VerificationStatus
  }
  // Legacy / alternate spellings
  if (lower === 'changes_required') return 'changes_requested'
  if (lower === 'approved')          return 'verified'
  if (lower === 'declined')          return 'rejected'
  return 'not_submitted'
}

/**
 * Returns the human-readable label for a raw status string.
 * Safe to call with any value — falls back to 'Not Submitted'.
 */
export function getVerificationStatusLabel(raw: unknown): string {
  return VERIFICATION_STATUS_LABELS[normaliseVerificationStatus(raw)]
}

/**
 * Returns the Tailwind colour classes for a raw status string.
 */
export function getVerificationStatusColor(raw: unknown): string {
  return VERIFICATION_STATUS_COLORS[normaliseVerificationStatus(raw)]
}
