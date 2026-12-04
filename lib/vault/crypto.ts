import crypto from 'node:crypto'

const CIPHER_ALGO = 'aes-256-gcm'
const IV_LENGTH = 12
const AUTH_TAG_LENGTH = 16
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const

function getVaultMasterKey(): Buffer {
  const raw =
    process.env.VAULT_ENCRYPTION_KEY?.trim() ||
    process.env.TOTP_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim()

  if (!raw || raw.length < 16) {
    throw new Error(
      '[vault-crypto] VAULT_ENCRYPTION_KEY (or TOTP_ENCRYPTION_KEY / SESSION_SECRET) is required.',
    )
  }

  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(raw, 'utf8'), 'lifeflow-vault-salt-v1', 'vault-master-v1', 32),
  )
}

function getTicketSigningKey(): Buffer {
  const master = getVaultMasterKey()
  return Buffer.from(
    crypto.hkdfSync('sha256', master, 'lifeflow-vault-ticket-salt', 'vault-ticket-v1', 32),
  )
}

export function generateDocumentDek(): Buffer {
  return crypto.randomBytes(32)
}

export function wrapDocumentDek(dek: Buffer): string {
  const master = getVaultMasterKey()
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(CIPHER_ALGO, master, iv)
  const enc = Buffer.concat([cipher.update(dek), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`
}

export function unwrapDocumentDek(wrapped: string): Buffer {
  const parts = wrapped.split(':')
  if (parts.length !== 3) {
    throw new Error('[vault-crypto] Invalid wrapped DEK format.')
  }
  const [ivHex, tagHex, encHex] = parts
  const iv = Buffer.from(ivHex, 'hex')
  const tag = Buffer.from(tagHex, 'hex')
  const enc = Buffer.from(encHex, 'hex')
  if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
    throw new Error('[vault-crypto] Malformed wrapped DEK.')
  }
  const master = getVaultMasterKey()
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, master, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(enc), decipher.final()])
}

/**
 * Encrypts plaintext bytes using the document's DEK into a self-contained binary
 * envelope: [12-byte IV][16-byte GCM authTag][ciphertext bytes].
 */
export function encryptVaultBuffer(plaintext: Buffer, dek: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(CIPHER_ALGO, dek, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, encrypted])
}

export function decryptVaultBuffer(envelope: Buffer, dek: Buffer): Buffer {
  if (envelope.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('[vault-crypto] Corrupted encrypted blob envelope.')
  }
  const iv = envelope.subarray(0, IV_LENGTH)
  const tag = envelope.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH)
  const ciphertext = envelope.subarray(IV_LENGTH + AUTH_TAG_LENGTH)
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, dek, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

export function validateVaultPinFormat(pin: string): string | null {
  if (typeof pin !== 'string') return 'PIN is required.'
  const trimmed = pin.trim()
  if (!/^\d{4,12}$/.test(trimmed)) {
    return 'Document PIN must be 4 to 12 digits.'
  }
  return null
}

export function hashVaultPin(pin: string): string {
  const err = validateVaultPinFormat(pin)
  if (err) throw new Error(err)
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(pin.trim(), salt, 64, SCRYPT_OPTIONS).toString('hex')
  return `scrypt$${salt}$${derived}`
}

export function verifyVaultPin(pin: string, storedHash: string): boolean {
  if (typeof pin !== 'string' || typeof storedHash !== 'string') return false
  const parts = storedHash.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, expectedHex] = parts
  try {
    const derived = crypto.scryptSync(pin.trim(), salt, 64, SCRYPT_OPTIONS)
    const expected = Buffer.from(expectedHex, 'hex')
    if (derived.length !== expected.length) return false
    return crypto.timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

export interface VaultTicketPayload {
  userId: string
  docId?: string
  folderId?: string
  pinVersion: number
  exp: number
}

export function signVaultAccessTicket(payload: {
  userId: string
  docId?: string
  folderId?: string
  pinVersion: number
  ttlSeconds?: number
}): string {
  const ttl = Math.max(30, Math.min(payload.ttlSeconds ?? 300, 3600))
  const fullPayload: VaultTicketPayload = {
    userId: payload.userId,
    ...(payload.docId ? { docId: payload.docId } : {}),
    ...(payload.folderId ? { folderId: payload.folderId } : {}),
    pinVersion: payload.pinVersion,
    exp: Math.floor(Date.now() / 1000) + ttl,
  }
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url')
  const sig = crypto
    .createHmac('sha256', getTicketSigningKey())
    .update(encoded)
    .digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyVaultAccessTicket(
  token: string | null | undefined,
  expected: {
    userId: string
    docId?: string
    folderId?: string
    pinVersion: number
  },
): boolean {
  if (!token || typeof token !== 'string') return false
  const dot = token.indexOf('.')
  if (dot <= 0) return false
  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)

  try {
    const expectedSig = crypto
      .createHmac('sha256', getTicketSigningKey())
      .update(encoded)
      .digest('base64url')
    const sigBuf = Buffer.from(sig)
    const expBuf = Buffer.from(expectedSig)
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return false
    }
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as VaultTicketPayload
    if (!parsed || parsed.userId !== expected.userId) return false
    if (expected.docId && parsed.docId !== expected.docId) return false
    if (expected.folderId && parsed.folderId !== expected.folderId) return false
    if (parsed.pinVersion !== expected.pinVersion) return false
    if (!parsed.exp || Math.floor(Date.now() / 1000) > parsed.exp) return false
    return true
  } catch {
    return false
  }
}
