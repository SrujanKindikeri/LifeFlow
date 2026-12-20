/**
 * Vitest-only test fixture default for legal consent versions.
 *
 * Production models (`User.ts`, `AdminUser.ts`) intentionally default
 * `acceptedTermsVersion` and `acceptedPrivacyVersion` to `null` so unconsented
 * users/admins are gated by `ConsentRequired` / `AdminConsentRequired`.
 *
 * Legacy unit/integration test suites that seed `User.create(...)` or
 * `AdminUser.create(...)` directly without legal consent fields are testing
 * downstream APIs (Academic, Admin, RBAC, Vault, Notifications, etc.), not the
 * consent gate itself. Setting current consent versions in this Vitest-only
 * pre-validate hook keeps production security 100% intact while allowing
 * `legal-consent.test.ts` (and any explicit `null` override) to test the gate.
 */
import { expect } from 'vitest'
import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'

function shouldSkipConsentDefault(): boolean {
  const testPath = expect.getState()?.testPath ?? ''
  return testPath.includes('legal-consent.test')
}

User.schema.path('acceptedTermsVersion').default(() =>
  shouldSkipConsentDefault() ? null : CURRENT_TERMS_VERSION,
)
User.schema.path('acceptedPrivacyVersion').default(() =>
  shouldSkipConsentDefault() ? null : CURRENT_PRIVACY_VERSION,
)
AdminUser.schema.path('acceptedTermsVersion').default(() =>
  shouldSkipConsentDefault() ? null : CURRENT_TERMS_VERSION,
)
AdminUser.schema.path('acceptedPrivacyVersion').default(() =>
  shouldSkipConsentDefault() ? null : CURRENT_PRIVACY_VERSION,
)
