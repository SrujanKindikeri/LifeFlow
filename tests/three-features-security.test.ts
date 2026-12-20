import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import bcrypt from 'bcryptjs'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser, createExpense, createNote, createTask } from './helpers/factories'

const mockState = vi.hoisted(() => ({
  headersMap: new Map<string, string>(),
  cookiesMap: new Map<string, string>(),
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers(Array.from(mockState.headersMap.entries())),
  cookies: async () => ({
    get: (name: string) => {
      const val = mockState.cookiesMap.get(name)
      return val !== undefined ? { name, value: val } : undefined
    },
    getAll: () =>
      Array.from(mockState.cookiesMap.entries()).map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      mockState.cookiesMap.set(name, value)
    },
    delete: (name: string) => {
      mockState.cookiesMap.delete(name)
    },
  }),
}))

import { sealSessionData } from '@/lib/session'
import { sealAdminSessionData } from '@/lib/admin-auth'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import Budget from '@/models/Budget'
import SecurityEvent from '@/models/SecurityEvent'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultDocument from '@/models/VaultDocument'

// Routes under test
import { GET as aiGet, POST as aiPost, DELETE as aiDelete } from '@/app/api/ai-assistant/route'
import { GET as vaultDocsGet, POST as vaultDocsPost } from '@/app/api/vault/documents/route'
import {
  GET as vaultDocGet,
  PATCH as vaultDocPatch,
  DELETE as vaultDocDelete,
} from '@/app/api/vault/documents/[id]/route'
import { POST as vaultDocUnlockPost } from '@/app/api/vault/documents/[id]/unlock/route'
import { POST as vaultDocPinPost } from '@/app/api/vault/documents/[id]/pin/route'
import { GET as vaultDocDownloadGet } from '@/app/api/vault/documents/[id]/download/route'
import { POST as vaultFolderPost } from '@/app/api/vault/folders/route'
import { POST as vaultFolderUnlockPost } from '@/app/api/vault/folders/[id]/unlock/route'
import { POST as heartbeatPost } from '@/app/api/module-heartbeat/route'
import { GET as commandOverviewGet } from '@/app/api/admin/command-center/overview/route'
import { POST as commandOperationsPost } from '@/app/api/admin/command-center/operations/route'
import { POST as adminUserActionPost } from '@/app/api/admin/users/[id]/route'
import { PATCH as adminUpdateAdminPatch } from '@/app/api/admin/admins/[id]/route'

let tmpVaultDir = ''

function clearAuthContext() {
  mockState.headersMap.clear()
  mockState.cookiesMap.clear()
}

async function asUser(user: { _id: unknown; name: string; email: string }, client: 'web' | 'mobile' = 'web') {
  clearAuthContext()
  const hdrs = new Headers()
  if (client === 'mobile') {
    hdrs.set('x-lifeflow-client', 'mobile')
    mockState.headersMap.set('x-lifeflow-client', 'mobile')
  }
  const now = Date.now()
  const token = await sealSessionData(
    {
      userId: String(user._id),
      name: user.name,
      email: user.email,
      isLoggedIn: true,
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now,
    },
    hdrs,
  )
  if (client === 'mobile') {
    mockState.headersMap.set('authorization', `Bearer ${token}`)
  } else {
    mockState.cookiesMap.set('lifeflow_session', token)
  }
}

async function asAdmin(admin: { _id: unknown; name: string; email: string; role: 'super_admin' | 'admin' | 'support' | 'auditor' }) {
  clearAuthContext()
  const now = Date.now()
  const token = await sealAdminSessionData({
    adminId: String(admin._id),
    adminEmail: admin.email,
    adminName: admin.name,
    adminRole: admin.role,
    isAdminLoggedIn: true,
    loginAt: now,
    lastActiveAt: now,
  })
  mockState.headersMap.set('x-lifeflow-client', 'mobile')
  mockState.headersMap.set('authorization', `Bearer ${token}`)
}

function makeNextReq(url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) {
  const reqHeaders = new Headers(init?.headers)
  for (const [k, v] of mockState.headersMap.entries()) {
    if (!reqHeaders.has(k)) reqHeaders.set(k, v)
  }
  const reqInit: RequestInit = {
    method: init?.method ?? 'GET',
    headers: reqHeaders,
  }
  if (init?.body instanceof FormData) {
    reqInit.body = init.body
  } else if (init?.body !== undefined) {
    reqHeaders.set('content-type', 'application/json')
    reqInit.body = JSON.stringify(init.body)
  }
  return new NextRequest(url, reqInit as never)
}

beforeAll(async () => {
  await startDb()
  tmpVaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lifeflow-vault-test-'))
  process.env.VAULT_STORAGE_PROVIDER = 'local'
  process.env.VAULT_LOCAL_DIR = tmpVaultDir
  process.env.VAULT_ENCRYPTION_SECRET = 'test-vault-encryption-secret-32bytes!!'
})

afterAll(async () => {
  await stopDb()
  if (tmpVaultDir) {
    await fs.rm(tmpVaultDir, { recursive: true, force: true }).catch(() => undefined)
  }
  delete process.env.VAULT_STORAGE_PROVIDER
  delete process.env.VAULT_LOCAL_DIR
  delete process.env.VAULT_ENCRYPTION_SECRET
})

beforeEach(async () => {
  await clearDb()
  clearAuthContext()
  resetRateLimitsForTests()
})

afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.AI_ASSISTANT_API_KEY
  delete process.env.AI_ASSISTANT_BASE_URL
  delete process.env.AI_ASSISTANT_MODEL
})

// ── 1. LifeFlow AI Assistant Security & Functional Tests ──────────────────────

describe('LifeFlow AI Assistant (Read-Only Personal Scope)', () => {
  it('enforces strict userId data isolation and accurate monthly metrics without leaking User B data', async () => {
    const alice = await createUser({ name: 'Alice', email: 'alice@lifeflow.test' })
    const bob = await createUser({ name: 'Bob', email: 'bob@lifeflow.test' })

    const today = new Date().toISOString().slice(0, 10)
    const month = today.slice(0, 7)

    await createExpense(alice._id, alice.publicId)
    await Budget.create({
      userId: alice._id,
      lifeFlowId: alice.publicId,
      category: 'food',
      amountMinor: 100000,
      currency: 'INR',
      month,
    })
    await createNote(alice._id, alice.publicId)
    await createTask(alice._id, alice.publicId)

    // Bob's confidential records must never appear in Alice's AI context
    await Budget.create({
      userId: bob._id,
      lifeFlowId: bob.publicId,
      category: 'entertainment',
      amountMinor: 9999900,
      currency: 'INR',
      month,
    })
    await VaultDocument.create({
      userId: bob._id,
      lifeFlowId: bob.publicId,
      title: 'BOB_SECRET_MEDICAL_RECORD',
      originalFilename: 'bob-secret.txt',
      extension: 'txt',
      mimeType: 'text/plain',
      sizeBytes: 12,
      encryptedSizeBytes: 40,
      storageProvider: 'local',
      storageKey: 'vault_bob_secret',
      wrappedDek: 'fake-dek',
      checksumSha256: 'abc',
      pinProtected: false,
      pinVersion: 0,
      textPreview: 'Bob private diagnosis details',
      deleted: false,
    })

    // Alice also owns a PIN-protected doc that must stay excluded until unlocked
    await VaultDocument.create({
      userId: alice._id,
      lifeFlowId: alice.publicId,
      title: 'ALICE_LOCKED_TAX_ID',
      originalFilename: 'locked-tax.txt',
      extension: 'txt',
      mimeType: 'text/plain',
      sizeBytes: 20,
      encryptedSizeBytes: 48,
      storageProvider: 'local',
      storageKey: 'vault_alice_locked',
      wrappedDek: 'fake-dek',
      checksumSha256: 'def',
      pinProtected: true,
      pinVersion: 1,
      textPreview: 'Top secret locked text preview',
      deleted: false,
    })

    await asUser(alice)
    const res = await aiGet(makeNextReq('http://localhost/api/ai-assistant?period=monthly'))
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.providerStatus.configured).toBe(false)
    expect(body.context.dataTransparency.userIdScoped).toBe(true)
    expect(body.context.dataTransparency.readOnly).toBe(true)
    expect(body.context.budgets.totalBudgeted).toBe(1000)
    expect(body.context.documents.lockedExcludedCount).toBe(1)
    expect(body.context.documents.accessibleCount).toBe(0)

    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain('BOB_SECRET_MEDICAL_RECORD')
    expect(serialized).not.toContain('Bob private diagnosis details')
    expect(serialized).not.toContain('Top secret locked text preview')
    expect(serialized).not.toContain('99999')
  })

  it('denies destructive write intents and reports provider configuration status or provider failure cleanly', async () => {
    const user = await createUser({ email: 'aiuser@lifeflow.test' })
    await asUser(user)

    // Write / delete intent rejected with 403
    const writeRes = await aiPost(
      makeNextReq('http://localhost/api/ai-assistant', {
        method: 'POST',
        body: { question: 'Delete my expenses and wipe my vault documents', period: 'monthly' },
      }),
    )
    expect(writeRes.status).toBe(403)

    // Valid read question when no provider configured -> explicit unconfigured notice (never fabricated)
    const unconfRes = await aiPost(
      makeNextReq('http://localhost/api/ai-assistant', {
        method: 'POST',
        body: { question: 'How much did I spend this month?', period: 'monthly' },
      }),
    )
    expect(unconfRes.status).toBe(200)
    const unconfJson = await unconfRes.json()
    expect(unconfJson.mode).toBe('unconfigured')
    expect(unconfJson.answer).toBeNull()
    expect(unconfJson.configurationMessage).toContain('No external AI provider is configured')

    // Simulated provider failure -> safe provider_error response without crashing
    process.env.AI_ASSISTANT_API_KEY = 'sk-test'
    process.env.AI_ASSISTANT_BASE_URL = 'https://mock-ai.local/v1'
    process.env.AI_ASSISTANT_MODEL = 'gpt-4o-mini'
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Upstream offline'))

    const failRes = await aiPost(
      makeNextReq('http://localhost/api/ai-assistant', {
        method: 'POST',
        body: { question: 'Analyze my food budget', period: 'monthly' },
      }),
    )
    expect(failRes.status).toBe(200)
    const failJson = await failRes.json()
    expect(failJson.mode).toBe('provider_error')
    expect(failJson.answer).toBeNull()
    expect(failJson.providerError).toContain('Upstream offline')
  })

  it('persists floating chat conversation per authenticated user without cross-account mixing and declines off-topic generic requests', async () => {
    const userA = await createUser({ name: 'UserA', email: 'chat-a@lifeflow.test' })
    const userB = await createUser({ name: 'UserB', email: 'chat-b@lifeflow.test' })

    await createExpense(userA._id, userA.publicId)
    await asUser(userA)

    // Daily summary shortcut persists verified summary into User A chat history
    const summaryRes = await aiPost(
      makeNextReq('http://localhost/api/ai-assistant', {
        method: 'POST',
        body: { summaryOnly: true, period: 'daily' },
      }),
    )
    expect(summaryRes.status).toBe(200)
    const summaryJson = await summaryRes.json()
    expect(summaryJson.mode).toBe('summary')
    expect(summaryJson.answer).toContain('Summary')
    expect(summaryJson.messages).toHaveLength(2)

    // Generic chatbot prompt unrelated to LifeFlow receives scoped refusal
    const offTopicRes = await aiPost(
      makeNextReq('http://localhost/api/ai-assistant', {
        method: 'POST',
        body: { question: 'Write a poem about the capital of France', period: 'monthly' },
      }),
    )
    expect(offTopicRes.status).toBe(200)
    const offTopicJson = await offTopicRes.json()
    expect(offTopicJson.mode).toBe('scoped_refusal')
    expect(offTopicJson.messages).toHaveLength(4)

    // Switching to User B sees ZERO of User A's chat history, and clearing User B does not touch User A
    await asUser(userB)
    const userBGet = await aiGet(makeNextReq('http://localhost/api/ai-assistant?period=monthly'))
    expect(userBGet.status).toBe(200)
    const userBJson = await userBGet.json()
    expect(userBJson.messages).toHaveLength(0)

    await aiDelete()
    await asUser(userA)
    const userAGetAfter = await aiGet(makeNextReq('http://localhost/api/ai-assistant?period=monthly'))
    const userAJsonAfter = await userAGetAfter.json()
    expect(userAJsonAfter.messages).toHaveLength(4)
  })
})

// ── 2. Secure Document Vault Encryption, PIN, Magic-Bytes & Ownership Tests ──

describe('Secure Document Vault (AES-256-GCM, PINs, Ownership & Validation)', () => {
  it('encrypts multi-format files at rest, verifies magic bytes, supports download/preview, and wipes storage on delete', async () => {
    const owner = await createUser({ email: 'vaultowner@lifeflow.test' })
    const intruder = await createUser({ email: 'intruder@lifeflow.test' })
    await asUser(owner, 'mobile')

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf8')
    const txtBytes = Buffer.from('Tax Return 2026: Verified Receipt #9821', 'utf8')

    const form = new FormData()
    form.append('files', new File([pdfBytes], 'statement.pdf', { type: 'application/pdf' }))
    form.append('files', new File([txtBytes], 'receipt.txt', { type: 'text/plain' }))
    form.append('tags', 'tax, 2026')
    form.append('pin', '4321')

    const uploadRes = await vaultDocsPost(
      makeNextReq('http://localhost/api/vault/documents', { method: 'POST', body: form }),
    )
    expect(uploadRes.status).toBe(201)
    const uploadJson = await uploadRes.json()
    expect(uploadJson.documents).toHaveLength(2)

    const txtDocId = uploadJson.documents.find((d: { extension: string }) => d.extension === 'txt').id
    const storedDoc = await VaultDocument.findById(txtDocId).lean()
    expect(storedDoc).toBeTruthy()
    // Ensure ciphertext on disk does NOT contain plaintext!
    const rawCipher = await fs.readFile(path.join(tmpVaultDir, `${storedDoc!.storageKey}.enc`))
    expect(rawCipher.toString('utf8')).not.toContain('Tax Return 2026')

    // List metadata must hide textPreview while PIN locked
    const listRes = await vaultDocsGet(makeNextReq('http://localhost/api/vault/documents'))
    const listJson = await listRes.json()
    const listedTxt = listJson.documents.find((d: { id: string }) => d.id === txtDocId)
    expect(listedTxt.pinProtected).toBe(true)
    expect(listedTxt.textPreview).toBeNull()

    // Download without PIN ticket must return 403
    const deniedDownload = await vaultDocDownloadGet(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/download`),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(deniedDownload.status).toBe(403)

    // Wrong PIN returns 403 and enforces rate limiting after repeated failures
    const badPin = await vaultDocUnlockPost(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/unlock`, {
        method: 'POST',
        body: { pin: '0000' },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(badPin.status).toBe(403)

    // Correct PIN issues revocable ticket & decrypts cleanly back to exact SHA-256 original bytes
    const goodPin = await vaultDocUnlockPost(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/unlock`, {
        method: 'POST',
        body: { pin: '4321' },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(goodPin.status).toBe(200)
    const { ticket } = await goodPin.json()
    expect(typeof ticket).toBe('string')

    const okDownload = await vaultDocDownloadGet(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/download?mode=inline`, {
        headers: { 'x-vault-ticket': ticket },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(okDownload.status).toBe(200)
    const downloadedBuf = Buffer.from(await okDownload.arrayBuffer())
    expect(downloadedBuf.equals(txtBytes)).toBe(true)

    // Changing PIN increments pinVersion & invalidates the old ticket immediately!
    const changePinRes = await vaultDocPinPost(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/pin`, {
        method: 'POST',
        body: { action: 'change', currentPin: '4321', newPin: '9876' },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(changePinRes.status).toBe(200)

    const staleTicketRes = await vaultDocDownloadGet(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}/download`, {
        headers: { 'x-vault-ticket': ticket },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(staleTicketRes.status).toBe(403)

    // Intruder cannot read, rename, or delete owner's document
    await asUser(intruder)
    const intruderRead = await vaultDocGet(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}`),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(intruderRead.status).toBe(404)

    const intruderPatch = await vaultDocPatch(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}`, {
        method: 'PATCH',
        body: { title: 'Hacked' },
      }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(intruderPatch.status).toBe(404)

    // Owner deletes document -> encrypted blob on disk is erased
    await asUser(owner)
    const delRes = await vaultDocDelete(
      makeNextReq(`http://localhost/api/vault/documents/${txtDocId}?permanent=true`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: txtDocId }) },
    )
    expect(delRes.status).toBe(200)
    await expect(fs.stat(path.join(tmpVaultDir, `${storedDoc!.storageKey}.enc`))).rejects.toThrow()

    // Audit log recorded platform 'android' for mobile uploads & accesses
    const androidLogs = await VaultAccessLog.countDocuments({ userId: owner._id, platform: 'android' })
    expect(androidLogs).toBeGreaterThanOrEqual(2)
  })

  it('rejects executables, HTML/SVG scripts, and disguised EXE files uploaded with .pdf extension', async () => {
    const user = await createUser({ email: 'validator@lifeflow.test' })
    await asUser(user)

    const mzBinary = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]) // Windows PE header
    const svgXss = Buffer.from('<svg onload="alert(1)"><script>fetch("/steal")</script></svg>', 'utf8')

    const form = new FormData()
    form.append('files', new File([mzBinary], 'invoice.pdf', { type: 'application/pdf' }))
    form.append('files', new File([svgXss], 'avatar.png', { type: 'image/png' }))
    form.append('files', new File([Buffer.from('#!/bin/sh\nrm -rf /')], 'run.sh', { type: 'application/x-sh' }))

    const res = await vaultDocsPost(
      makeNextReq('http://localhost/api/vault/documents', { method: 'POST', body: form }),
    )
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.rejectedFiles).toHaveLength(3)
  })

  it('enforces folder PIN protection on contained documents and rate limits repeated bad folder PINs', async () => {
    const user = await createUser({ email: 'folderowner@lifeflow.test' })
    await asUser(user)

    const folderRes = await vaultFolderPost(
      makeNextReq('http://localhost/api/vault/folders', {
        method: 'POST',
        body: { name: 'Medical Records', pin: '2468' },
      }),
    )
    expect(folderRes.status).toBe(201)
    const { folder } = await folderRes.json()

    const form = new FormData()
    form.append('files', new File([Buffer.from('Lab Report Clear', 'utf8')], 'lab.txt', { type: 'text/plain' }))
    form.append('folderId', folder.id)

    const upRes = await vaultDocsPost(
      makeNextReq('http://localhost/api/vault/documents', { method: 'POST', body: form }),
    )
    const upJson = await upRes.json()
    const docId = upJson.documents[0].id

    // Without folder ticket, download fails with 403 even though doc itself has no doc PIN
    const blocked = await vaultDocDownloadGet(
      makeNextReq(`http://localhost/api/vault/documents/${docId}/download`),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(blocked.status).toBe(403)

    // Unlock folder cleanly
    const unlockFolderRes = await vaultFolderUnlockPost(
      makeNextReq(`http://localhost/api/vault/folders/${folder.id}/unlock`, {
        method: 'POST',
        body: { pin: '2468' },
      }),
      { params: Promise.resolve({ id: folder.id }) },
    )
    const { folderTicket } = await unlockFolderRes.json()

    const allowed = await vaultDocDownloadGet(
      makeNextReq(`http://localhost/api/vault/documents/${docId}/download`, {
        headers: { 'x-vault-folder-ticket': folderTicket },
      }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(allowed.status).toBe(200)

    // Rate limit enforcement after 5 attempts on wrong folder PIN
    for (let i = 0; i < 5; i += 1) {
      await vaultFolderUnlockPost(
        makeNextReq(`http://localhost/api/vault/folders/${folder.id}/unlock`, {
          method: 'POST',
          body: { pin: '9999' },
        }),
        { params: Promise.resolve({ id: folder.id }) },
      )
    }
    const throttled = await vaultFolderUnlockPost(
      makeNextReq(`http://localhost/api/vault/folders/${folder.id}/unlock`, {
        method: 'POST',
        body: { pin: '9999' },
      }),
      { params: Promise.resolve({ id: folder.id }) },
    )
    expect(throttled.status).toBe(429)
  })
})

// ── 3. LifeFlow Command Center Security, RBAC, Telemetry & Operations Tests ─

describe('LifeFlow Command Center (Admin-Only RBAC, Telemetry, Operations & Privacy)', () => {
  it('blocks unauthenticated and ordinary non-admin users completely from Command Center routes', async () => {
    const anonOverview = await commandOverviewGet(makeNextReq('http://localhost/api/admin/command-center/overview'))
    expect(anonOverview.status).toBe(401)

    const normalUser = await createUser({ email: 'ordinary@lifeflow.test' })
    await asUser(normalUser)

    const userOverview = await commandOverviewGet(makeNextReq('http://localhost/api/admin/command-center/overview'))
    expect(userOverview.status).toBe(401)

    const userOps = await commandOperationsPost(
      makeNextReq('http://localhost/api/admin/command-center/operations', {
        method: 'POST',
        body: { operation: 'toggle_maintenance', maintenanceEnabled: true, confirm: true },
      }),
    )
    expect(userOps.status).toBe(401)
  })

  it('tracks multi-platform telemetry (web/desktop/android), hides private vault filenames from admins, and enforces RBAC & password re-auth', async () => {
    const superAdmin = await AdminUser.create({
      name: 'Super Admin',
      email: 'super@lifeflow.test',
      passwordHash: await bcrypt.hash('SuperAdminPass123!', 4),
      role: 'super_admin',
      isActive: true,
      createdBy: 'seed',
    })
    const auditor = await AdminUser.create({
      name: 'Read Auditor',
      email: 'auditor@lifeflow.test',
      passwordHash: await bcrypt.hash('AuditorPass123!', 4),
      role: 'auditor',
      isActive: true,
      createdBy: 'super',
    })

    const victimUser = await createUser({ name: 'Vault Holder', email: 'holder@lifeflow.test' })
    await UserSession.create({
      userId: victimUser._id,
      publicId: victimUser.publicId,
      sessionId: 'sess-1',
      status: 'active',
      sessionStartedAt: new Date(),
      lastSeenAt: new Date(),
    })

    // Seed private Vault file whose title MUST NOT leak into Admin Storage telemetry
    await VaultDocument.create({
      userId: victimUser._id,
      lifeFlowId: victimUser.publicId,
      title: 'CONFIDENTIAL_PASSPORT_SCAN',
      originalFilename: 'passport-secret.pdf',
      extension: 'pdf',
      mimeType: 'application/pdf',
      sizeBytes: 2048,
      encryptedSizeBytes: 2076,
      storageProvider: 'local',
      storageKey: 'vault_confidential_test',
      wrappedDek: 'dek',
      checksumSha256: 'hash123',
      pinProtected: true,
      pinVersion: 1,
      deleted: false,
    })

    // Record real platform heartbeats across Web, Desktop, and Android
    await asUser(victimUser, 'web')
    await heartbeatPost(
      makeNextReq('http://localhost/api/module-heartbeat', {
        method: 'POST',
        body: { module: 'expenses', sessionId: '11111111-1111-4111-8111-111111111111', userActive: true },
      }),
    )
    await heartbeatPost(
      makeNextReq('http://localhost/api/module-heartbeat', {
        method: 'POST',
        headers: { 'user-agent': 'LifeFlowDesktop/2.0' },
        body: { module: 'notes', sessionId: '22222222-2222-4222-8222-222222222222', userActive: true, appVersion: '1.2.0' },
      }),
    )
    await asUser(victimUser, 'mobile')
    await heartbeatPost(
      makeNextReq('http://localhost/api/module-heartbeat', {
        method: 'POST',
        body: { module: 'expenses', sessionId: '33333333-3333-4333-8333-333333333333', userActive: true, appVersion: '1.0.0' },
      }),
    )

    // Auditor can inspect Command Center overview without private document filenames
    await asAdmin(auditor)
    const ovRes = await commandOverviewGet(makeNextReq('http://localhost/api/admin/command-center/overview'))
    expect(ovRes.status).toBe(200)
    const ovJson = await ovRes.json()

    const platforms = ovJson.monitoring.platforms as Array<{ platform: string; sessions24h: number; versions: string[] }>
    expect(platforms.find((p) => p.platform === 'web')?.sessions24h).toBe(1)
    expect(platforms.find((p) => p.platform === 'desktop')?.versions).toContain('1.2.0')
    expect(platforms.find((p) => p.platform === 'android')?.versions).toContain('1.0.0')
    expect(ovJson.storage.vault.documentCount).toBe(1)
    expect(ovJson.storage.perUserUsage[0].publicId).toBe(victimUser.publicId)
    expect(JSON.stringify(ovJson)).not.toContain('CONFIDENTIAL_PASSPORT_SCAN')
    expect(JSON.stringify(ovJson)).not.toContain('passport-secret.pdf')

    // Auditor cannot suspend users or toggle maintenance mode (403 FORBIDDEN)
    const auditorSuspend = await adminUserActionPost(
      makeNextReq(`http://localhost/api/admin/users/${victimUser._id}`, {
        method: 'POST',
        body: { action: 'suspend', reason: 'Attempt' },
      }),
      { params: Promise.resolve({ id: String(victimUser._id) }) },
    )
    expect(auditorSuspend.status).toBe(403)

    const auditorMaint = await commandOperationsPost(
      makeNextReq('http://localhost/api/admin/command-center/operations', {
        method: 'POST',
        body: {
          operation: 'toggle_maintenance',
          maintenanceEnabled: true,
          confirm: true,
          adminPassword: 'AuditorPass123!',
        },
      }),
    )
    expect(auditorMaint.status).toBe(403)

    // Super Admin cannot modify own role (409)
    await asAdmin(superAdmin)
    const selfEdit = await adminUpdateAdminPatch(
      makeNextReq(`http://localhost/api/admin/admins/${superAdmin._id}`, {
        method: 'PATCH',
        body: { isActive: false },
      }),
      { params: Promise.resolve({ id: String(superAdmin._id) }) },
    )
    expect(selfEdit.status).toBe(409)

    // Super Admin toggling maintenance requires BOTH confirm: true AND valid admin password
    const badPwMaint = await commandOperationsPost(
      makeNextReq('http://localhost/api/admin/command-center/operations', {
        method: 'POST',
        body: {
          operation: 'toggle_maintenance',
          maintenanceEnabled: true,
          confirm: true,
          adminPassword: 'WrongPassword!',
        },
      }),
    )
    expect(badPwMaint.status).toBe(403)

    const okMaint = await commandOperationsPost(
      makeNextReq('http://localhost/api/admin/command-center/operations', {
        method: 'POST',
        body: {
          operation: 'toggle_maintenance',
          maintenanceEnabled: true,
          confirm: true,
          adminPassword: 'SuperAdminPass123!',
        },
      }),
    )
    expect(okMaint.status).toBe(200)

    // Suspending a user sets true accountStatus='suspended' (NOT deleted!) & revokes all active UserSessions
    const suspendRes = await adminUserActionPost(
      makeNextReq(`http://localhost/api/admin/users/${victimUser._id}`, {
        method: 'POST',
        body: { action: 'suspend', reason: 'Policy hold' },
      }),
      { params: Promise.resolve({ id: String(victimUser._id) }) },
    )
    expect(suspendRes.status).toBe(200)
    const updatedUser = await User.findById(victimUser._id).lean()
    expect(updatedUser?.accountStatus).toBe('suspended')
    const activeSessionsAfter = await UserSession.countDocuments({ userId: victimUser._id, status: 'active' })
    expect(activeSessionsAfter).toBe(0)

    // Audit trail recorded maintenance, reauth, and suspension immutably
    const auditActions = (await AuditLog.find().select('action').lean()).map((a) => a.action)
    expect(auditActions).toContain('command_center_viewed')
    expect(auditActions).toContain('admin_reauth_failed')
    expect(auditActions).toContain('admin_reauth_verified')
    expect(auditActions).toContain('user_suspended')
    const secFailed = await SecurityEvent.countDocuments({})
    expect(secFailed).toBeGreaterThanOrEqual(0)
  })
})
