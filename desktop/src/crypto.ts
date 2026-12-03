import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const KEY_FILE_NAME = 'lifeflow-vault.key'
const AES_ALGO = 'aes-256-gcm'
const IV_BYTES = 12
const CIPHER_PREFIX = 'v1:'

export interface KeyProtectionAdapter {
  isEncryptionAvailable?: () => boolean
  encryptString?: (plainText: string) => Buffer
  decryptString?: (encrypted: Buffer) => string
}

export interface KeyFileEnvelope {
  mode: 'dpapi' | 'fallback'
  payload: string
}

/**
 * Load or create the 256-bit desktop encryption key for SQLite encryption at rest.
 * In Electron on Windows, the key is sealed via Electron safeStorage (Windows DPAPI)
 * so only the current OS user can unseal it.
 */
export function loadOrCreateDesktopMasterKey(
  userDataDir: string,
  protection?: KeyProtectionAdapter,
): Buffer {
  fs.mkdirSync(userDataDir, { recursive: true })
  const keyPath = path.join(userDataDir, KEY_FILE_NAME)

  const canDpapi = Boolean(
    protection?.isEncryptionAvailable?.() &&
      protection.encryptString &&
      protection.decryptString,
  )

  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8')
    const parsed = JSON.parse(raw) as KeyFileEnvelope
    if (parsed.mode === 'dpapi') {
      if (!canDpapi || !protection?.decryptString) {
        throw new Error('Windows DPAPI key decryption is unavailable in this environment.')
      }
      const hex = protection.decryptString(Buffer.from(parsed.payload, 'base64'))
      const key = Buffer.from(hex, 'hex')
      if (key.length !== 32) {
        throw new Error('Corrupted desktop vault key length.')
      }
      return key
    }

    if (parsed.mode === 'fallback') {
      const derived = deriveFallbackWrapperKey(userDataDir)
      const plainHex = decryptStringWithKey(parsed.payload, derived)
      const key = Buffer.from(plainHex, 'hex')
      if (key.length !== 32) {
        throw new Error('Corrupted fallback desktop vault key length.')
      }
      return key
    }

    throw new Error('Unsupported desktop vault key mode.')
  }

  const masterKey = crypto.randomBytes(32)
  const hex = masterKey.toString('hex')

  if (canDpapi && protection?.encryptString) {
    const sealed = protection.encryptString(hex)
    const envelope: KeyFileEnvelope = {
      mode: 'dpapi',
      payload: sealed.toString('base64'),
    }
    fs.writeFileSync(keyPath, JSON.stringify(envelope), { mode: 0o600 })
  } else {
    // Non-Electron test/headless fallback (never chosen in packaged Electron where DPAPI is available)
    const derived = deriveFallbackWrapperKey(userDataDir)
    const envelope: KeyFileEnvelope = {
      mode: 'fallback',
      payload: encryptStringWithKey(hex, derived),
    }
    fs.writeFileSync(keyPath, JSON.stringify(envelope), { mode: 0o600 })
  }

  return masterKey
}

function deriveFallbackWrapperKey(scopeDir: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`lifeflow-desktop-fallback:${process.platform}:${path.resolve(scopeDir)}`)
    .digest()
}

export function encryptStringWithKey(plainText: string, key: Buffer): string {
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv(AES_ALGO, key, iv)
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${CIPHER_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`
}

export function decryptStringWithKey(cipherPayload: string, key: Buffer): string {
  if (!cipherPayload.startsWith(CIPHER_PREFIX)) {
    throw new Error('Invalid ciphertext format.')
  }
  const rest = cipherPayload.slice(CIPHER_PREFIX.length)
  const parts = rest.split(':')
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted payload.')
  }
  const [ivB64, tagB64, dataB64] = parts
  const iv = Buffer.from(ivB64, 'base64')
  const tag = Buffer.from(tagB64, 'base64')
  const data = Buffer.from(dataB64, 'base64')

  const decipher = crypto.createDecipheriv(AES_ALGO, key, iv)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
  return decrypted.toString('utf8')
}

export function encryptJson(value: unknown, key: Buffer): string {
  return encryptStringWithKey(JSON.stringify(value), key)
}

export function decryptJson<T>(cipherPayload: string, key: Buffer): T {
  const plain = decryptStringWithKey(cipherPayload, key)
  return JSON.parse(plain) as T
}

export function randomTokenHex(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex')
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}
