/**
 * lib/receiptVision/index.ts
 *
 * Provider factory for the context-aware receipt scanner.
 *
 * Two-tier provider selection (falls through on failure):
 *
 *   Tier 1 — External AI Vision API      (if GROUP_BILL_AI_* env vars are set)
 *   Tier 2 — Tesseract.js + HOCR parser  (always available — zero config)
 *
 * The factory tries each tier in order. A tier is skipped when:
 *   - Its configuration env vars are absent/blank (Tier 1).
 *
 * Both providers return the same ReceiptExtraction type, so the scan
 * route does not need to know which provider was used.
 *
 * Security:
 *   - GROUP_BILL_AI_API_KEY is server-side only.
 *   - It is NEVER returned to the client or logged.
 *   - The API key is read by the AiReceiptProvider at call time and never
 *     stored in any exported value.
 */

import { AiReceiptProvider, isAiProviderConfigured } from './aiProvider.provider'
import { TesseractReceiptProvider } from './tesseract.provider'
import type { ReceiptVisionProvider } from './types'

// Re-export everything consumers need
export * from './types'
export * from './validator'
export * from './reconciler'
export * from './imagePreprocessor'
export * from './server-preprocess'
export { TesseractReceiptProvider }
export { AiReceiptProvider, isAiProviderConfigured }
export { runTesseract, runTesseractHocr, RECOVERY_PSM, RECOVERY_OEM } from './tesseract.provider'

// ─── Provider names ────────────────────────────────────────────────────────────

export const PROVIDER_NAMES = {
  AI:        'ai',
  TESSERACT: 'tesseract',
} as const

// ─── Provider factory ──────────────────────────────────────────────────────────

export interface ProviderSelection {
  provider:           ReceiptVisionProvider
  /** Short name for the response payload — never includes config details. */
  name:               string
  /**
   * Human-readable message shown to the user when a higher-priority tier was
   * bypassed and a fallback was used instead.
   * null when the preferred / only available provider was used directly.
   */
  fallbackMessage:    string | null
}

/**
 * Get the best available receipt vision provider.
 *
 * Selection order:
 *   1. AI Vision API  — used when GROUP_BILL_AI_API_KEY, GROUP_BILL_AI_MODEL,
 *                       and GROUP_BILL_AI_BASE_URL are all non-empty.
 *   2. Tesseract      — always available, no configuration required.
 *
 * Returns a ProviderSelection so the scan route can:
 *   - Call the provider without knowing its implementation.
 *   - Surface a human-readable fallbackMessage to the user when appropriate.
 *   - Report the provider tier name without exposing config secrets.
 */
export async function getReceiptVisionProvider(): Promise<ProviderSelection> {
  // ── Tier 1: AI Vision API ──────────────────────────────────────────────────
  if (isAiProviderConfigured()) {
    return {
      provider:        new AiReceiptProvider(),
      name:            PROVIDER_NAMES.AI,
      fallbackMessage: null,
    }
  }

  // Tier 1 is not configured — log once per request so operators know which
  // path is active. Safe: does NOT print the key value.
  console.info(
    '[receiptVision] Group Bill AI provider not configured ' +
    '(GROUP_BILL_AI_API_KEY / MODEL / BASE_URL missing or blank); ' +
    'using OCR fallback.',
  )

  // ── Tier 2: Tesseract (always available) ───────────────────────────────────
  return {
    provider:        new TesseractReceiptProvider(),
    name:            PROVIDER_NAMES.TESSERACT,
    // The scan route will decide whether to surface a fallback message to the
    // user based on whether a higher tier was configured at all.
    fallbackMessage: null,
  }
}

/**
 * Get the Tesseract provider directly, bypassing the tier check.
 * Used for recovery passes when the primary provider already ran.
 */
export function getTesseractProvider(): TesseractReceiptProvider {
  return new TesseractReceiptProvider()
}
