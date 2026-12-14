import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import mongoose from 'mongoose'
import VaultBlobChunk from '@/models/VaultBlobChunk'
import type { VaultStorageBackend } from '@/models/VaultDocument'

const CHUNK_SIZE_BYTES = 256 * 1024 // 256 KB encrypted chunks
const SAFE_KEY_RE = /^[a-zA-Z0-9_-]{8,120}$/

function assertSafeStorageKey(storageKey: string): string {
  if (!SAFE_KEY_RE.test(storageKey)) {
    throw new Error('[vault-storage] Invalid storage key format.')
  }
  return storageKey
}

export function resolveVaultStorageBackend(): VaultStorageBackend {
  const configured = (process.env.VAULT_STORAGE_PROVIDER ?? '').trim().toLowerCase()
  if (configured === 's3') return 's3'
  if (configured === 'local') {
    if (process.env.NODE_ENV === 'production' && !process.env.VAULT_LOCAL_DIR?.trim()) {
      return 'mongodb-chunks'
    }
    return 'local'
  }
  if (process.env.VAULT_LOCAL_DIR?.trim()) return 'local'
  if (
    process.env.VAULT_S3_BUCKET?.trim() ||
    (process.env.STORAGE_PROVIDER?.toLowerCase() === 's3' && process.env.STORAGE_BUCKET?.trim())
  ) {
    return 's3'
  }
  return 'mongodb-chunks'
}

function getLocalVaultRootDir(): string {
  const configured = process.env.VAULT_LOCAL_DIR?.trim()
  const base = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), '.vault-storage')
  const publicDir = path.resolve(process.cwd(), 'public')
  if (base === publicDir || base.startsWith(`${publicDir}${path.sep}`)) {
    throw new Error('[vault-storage] VAULT_LOCAL_DIR must never reside inside public/.')
  }
  return base
}

interface S3Config {
  bucket: string
  region: string
  endpoint: string
  accessKeyId: string
  secretAccessKey: string
}

function getS3Config(): S3Config {
  const bucket = process.env.VAULT_S3_BUCKET?.trim() || process.env.STORAGE_BUCKET?.trim()
  const region = process.env.VAULT_S3_REGION?.trim() || process.env.STORAGE_REGION?.trim() || 'us-east-1'
  const endpoint = (
    process.env.VAULT_S3_ENDPOINT?.trim() ||
    process.env.STORAGE_ENDPOINT?.trim() ||
    `https://s3.${region}.amazonaws.com`
  ).replace(/\/$/, '')
  const accessKeyId = process.env.STORAGE_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.STORAGE_SECRET_ACCESS_KEY?.trim()
  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('[vault-storage] S3 vault storage requires bucket and credentials.')
  }
  return { bucket, region, endpoint, accessKeyId, secretAccessKey }
}

async function signedS3Request(
  method: 'PUT' | 'GET' | 'DELETE',
  storageKey: string,
  body?: Buffer,
): Promise<Response> {
  const cfg = getS3Config()
  const safeKey = assertSafeStorageKey(storageKey)
  const objectKey = `vault/${safeKey}.enc`
  const targetUrl = new URL(`${cfg.endpoint}/${cfg.bucket}/${objectKey}`)
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = crypto
    .createHash('sha256')
    .update(body ?? Buffer.alloc(0))
    .digest('hex')

  const canonicalHeaders = `host:${targetUrl.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [
    method,
    targetUrl.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n')

  const hmac = (key: Buffer | string, data: string) =>
    crypto.createHmac('sha256', key).update(data).digest()
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp)
  const kRegion = hmac(kDate, cfg.region)
  const kService = hmac(kRegion, 's3')
  const kSigning = hmac(kService, 'aws4_request')
  const signature = hmac(kSigning, stringToSign).toString('hex')

  return fetch(targetUrl.toString(), {
    method,
    headers: {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: body ? new Uint8Array(body) : undefined,
  })
}

export async function writeEncryptedVaultBlob(params: {
  userId: string
  storageKey: string
  encryptedBuffer: Buffer
  provider?: VaultStorageBackend
}): Promise<VaultStorageBackend> {
  const safeKey = assertSafeStorageKey(params.storageKey)
  const backend = params.provider ?? resolveVaultStorageBackend()

  if (backend === 'local') {
    const root = getLocalVaultRootDir()
    await fs.mkdir(root, { recursive: true })
    const filePath = path.join(root, `${safeKey}.enc`)
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      throw new Error('[vault-storage] Path traversal prevented.')
    }
    await fs.writeFile(filePath, params.encryptedBuffer, { mode: 0o600 })
    return 'local'
  }

  if (backend === 's3') {
    const res = await signedS3Request('PUT', safeKey, params.encryptedBuffer)
    if (!res.ok) {
      throw new Error(`[vault-storage] S3 upload failed (${res.status}).`)
    }
    return 's3'
  }

  const userObjId = new mongoose.Types.ObjectId(params.userId)
  const totalChunks = Math.ceil(params.encryptedBuffer.length / CHUNK_SIZE_BYTES)
  const docs = []
  for (let i = 0; i < totalChunks; i += 1) {
    const slice = params.encryptedBuffer.subarray(i * CHUNK_SIZE_BYTES, (i + 1) * CHUNK_SIZE_BYTES)
    docs.push({
      userId: userObjId,
      storageKey: safeKey,
      chunkIndex: i,
      data: slice,
    })
  }
  await VaultBlobChunk.insertMany(docs)
  return 'mongodb-chunks'
}

export async function readEncryptedVaultBlob(params: {
  userId: string
  storageKey: string
  provider: VaultStorageBackend
}): Promise<Buffer> {
  const safeKey = assertSafeStorageKey(params.storageKey)

  if (params.provider === 'local') {
    const root = getLocalVaultRootDir()
    const filePath = path.join(root, `${safeKey}.enc`)
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      throw new Error('[vault-storage] Path traversal prevented.')
    }
    return fs.readFile(filePath)
  }

  if (params.provider === 's3') {
    const res = await signedS3Request('GET', safeKey)
    if (!res.ok) {
      throw new Error(`[vault-storage] Encrypted object missing or inaccessible (${res.status}).`)
    }
    return Buffer.from(await res.arrayBuffer())
  }

  const chunks = await VaultBlobChunk.find({
    userId: new mongoose.Types.ObjectId(params.userId),
    storageKey: safeKey,
  })
    .select('+data')
    .sort({ chunkIndex: 1 })
    .lean<Array<{ data: Buffer | { buffer?: Buffer } }>>()

  if (!chunks.length) {
    throw new Error('[vault-storage] Encrypted chunks not found.')
  }

  return Buffer.concat(
    chunks.map((c) => (Buffer.isBuffer(c.data) ? c.data : Buffer.from(c.data?.buffer ?? []))),
  )
}

export async function deleteEncryptedVaultBlob(params: {
  userId: string
  storageKey: string
  provider: VaultStorageBackend
  strict?: boolean
}): Promise<void> {
  const safeKey = assertSafeStorageKey(params.storageKey)

  if (params.provider === 'local') {
    const root = getLocalVaultRootDir()
    const filePath = path.join(root, `${safeKey}.enc`)
    if (!filePath.startsWith(`${root}${path.sep}`)) {
      throw new Error('[vault-storage] Path traversal prevented.')
    }
    if (params.strict) {
      await fs.rm(filePath, { force: true })
    } else {
      await fs.rm(filePath, { force: true }).catch(() => undefined)
    }
    return
  }

  if (params.provider === 's3') {
    if (params.strict) {
      const res = await signedS3Request('DELETE', safeKey)
      if (!res.ok && res.status !== 404) {
        throw new Error(`[vault-storage] Failed to delete object from S3 (${res.status}).`)
      }
    } else {
      await signedS3Request('DELETE', safeKey).catch(() => undefined)
    }
    return
  }

  await VaultBlobChunk.deleteMany({
    userId: new mongoose.Types.ObjectId(params.userId),
    storageKey: safeKey,
  })
}
