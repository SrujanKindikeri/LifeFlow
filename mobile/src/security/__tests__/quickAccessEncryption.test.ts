import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'

/**
 * Mirrors LifeFlowSecureStoreModule.kt encrypt() and FloatingLauncherPrefs.kt decryptEncodedValue()
 * to verify cross-format compatibility between SecureStore and the native Quick Access launcher.
 */
function encryptSecureStoreV1(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  const combined = Buffer.concat([Buffer.from([iv.length]), iv, ciphertext])
  return combined.toString('base64')
}

function encryptLegacyColonFormat(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return `${iv.toString('base64')}:${ciphertext.toString('base64')}`
}

function decryptFloatingLauncherValue(encoded: string, key: Buffer): string | null {
  const trimmed = encoded.trim()
  if (!trimmed) return null

  try {
    if (trimmed.includes(':')) {
      const idx = trimmed.indexOf(':')
      const iv = Buffer.from(trimmed.slice(0, idx), 'base64')
      const payload = Buffer.from(trimmed.slice(idx + 1), 'base64')
      if (iv.length === 0 || payload.length <= 16) return null
      const tag = payload.subarray(payload.length - 16)
      const ciphertext = payload.subarray(0, payload.length - 16)
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    }

    const combined = Buffer.from(trimmed, 'base64')
    if (combined.length < 2) return null
    const ivLen = combined[0] & 0xff
    if (ivLen <= 0 || combined.length <= 1 + ivLen + 16) return null
    const iv = combined.subarray(1, 1 + ivLen)
    const payload = combined.subarray(1 + ivLen)
    const tag = payload.subarray(payload.length - 16)
    const ciphertext = payload.subarray(0, payload.length - 16)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

describe('FloatingLauncherPrefs SecureStore compatibility', () => {
  const key = crypto.randomBytes(32)

  it('decrypts LifeFlowSecureStoreModule Base64 [IV length][IV][ciphertext] tokens', () => {
    const token = 'lf_sess_v1_abc123.xyz789'
    const encoded = encryptSecureStoreV1(token, key)
    expect(encoded.includes(':')).toBe(false)
    expect(decryptFloatingLauncherValue(encoded, key)).toBe(token)
  })

  it('retains compatibility with legacy IV:ciphertext colon-separated tokens', () => {
    const token = 'lf_sess_legacy_token_456'
    const encoded = encryptLegacyColonFormat(token, key)
    expect(encoded.includes(':')).toBe(true)
    expect(decryptFloatingLauncherValue(encoded, key)).toBe(token)
  })

  it('returns null safely on malformed or wrong-key payloads without throwing', () => {
    const encoded = encryptSecureStoreV1('secret', key)
    const wrongKey = crypto.randomBytes(32)
    expect(decryptFloatingLauncherValue(encoded, wrongKey)).toBeNull()
    expect(decryptFloatingLauncherValue('invalid-base64', key)).toBeNull()
    expect(decryptFloatingLauncherValue('', key)).toBeNull()
  })
})
