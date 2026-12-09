import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import VaultBlobChunk from '@/models/VaultBlobChunk'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultSetting from '@/models/VaultSetting'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import { GET as listDocsGet, POST as uploadDocsPost } from '@/app/api/vault/documents/route'
import { PATCH as patchDoc, DELETE as deleteDoc } from '@/app/api/vault/documents/[id]/route'
import { POST as restoreDocPost } from '@/app/api/vault/documents/[id]/restore/route'
import { GET as downloadDocGet } from '@/app/api/vault/documents/[id]/download/route'
import { POST as unlockDocPost } from '@/app/api/vault/documents/[id]/unlock/route'
import { POST as createFolderPost } from '@/app/api/vault/folders/route'
import { GET as usageGet, PATCH as usagePatch } from '@/app/api/vault/usage/route'

let mongod: MongoMemoryServer
let userA: { id: string; lifeFlowId: string; name: string }
let userB: { id: string; lifeFlowId: string; name: string }

beforeAll(async () => {
  process.env.VAULT_MASTER_KEY = 'a'.repeat(64)
  process.env.VAULT_STORAGE_BACKEND = 'mongodb-chunks'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  resetRateLimitsForTests()
  await Promise.all([
    User.deleteMany({}),
    VaultDocument.deleteMany({}),
    VaultFolder.deleteMany({}),
    VaultBlobChunk.deleteMany({}),
    VaultAccessLog.deleteMany({}),
    VaultSetting.deleteMany({}),
  ])

  const [a, b] = await User.create([
    { name: 'Alice', email: 'alice@vault.test', passwordHash: 'h', publicId: 'LF-VLT001', emailVerified: true },
    { name: 'Bob', email: 'bob@vault.test', passwordHash: 'h', publicId: 'LF-VLT002', emailVerified: true },
  ])
  userA = { id: String(a._id), lifeFlowId: a.publicId, name: a.name }
  userB = { id: String(b._id), lifeFlowId: b.publicId, name: b.name }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Secure Document Vault — Apple Files Redesign & Security', () => {
  it('renders Apple Files UI components without Shared or permanent loading text', () => {
    const sidebarSrc = fs.readFileSync(path.join(process.cwd(), 'components/vault/VaultSidebar.tsx'), 'utf8')
    const clientSrc = fs.readFileSync(path.join(process.cwd(), 'components/vault/VaultClient.tsx'), 'utf8')
    const toolbarSrc = fs.readFileSync(path.join(process.cwd(), 'components/vault/VaultToolbar.tsx'), 'utf8')

    expect(sidebarSrc).toContain('All Documents')
    expect(sidebarSrc).toContain('Recents')
    expect(sidebarSrc).toContain('Favorites')
    expect(sidebarSrc).toContain('Recently Deleted')
    expect(sidebarSrc).toContain('My Folders')
    expect(sidebarSrc).not.toContain("'Shared'")
    expect(clientSrc).not.toContain('Loading encrypted vault records...')
    expect(toolbarSrc).toContain('New Folder')
    expect(toolbarSrc).toContain('Grid view')
    expect(toolbarSrc).toContain('List view')
  })

  it('supports encrypted upload, favorites, soft-delete, restore, permanent delete, and accurate storage', async () => {
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })

    // Create folder
    const folderReq = new NextRequest('http://localhost/api/vault/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Mine Things' }),
    })
    const folderRes = await createFolderPost(folderReq)
    expect(folderRes.status).toBe(201)
    const { folder } = await folderRes.json()

    // Upload TXT file with PIN
    const form = new FormData()
    form.append('files', new File(['Confidential vault note'], 'secret.txt', { type: 'text/plain' }))
    form.append('folderId', folder.id)
    form.append('pin', '4321')
    form.append('tags', 'private, tax')

    const uploadReq = new NextRequest('http://localhost/api/vault/documents', {
      method: 'POST',
      body: form,
    })
    const uploadRes = await uploadDocsPost(uploadReq)
    expect(uploadRes.status).toBe(201)
    const uploadData = await uploadRes.json()
    const docId = uploadData.documents[0].id as string
    expect(uploadData.usage.documentCount).toBe(1)
    expect(uploadData.usage.usedBytes).toBeGreaterThan(0)

    // Download without PIN fails with 403
    const deniedDl = await downloadDocGet(
      new NextRequest(`http://localhost/api/vault/documents/${docId}/download?mode=inline`),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(deniedDl.status).toBe(403)

    // Unlock with PIN then download succeeds
    const unlockRes = await unlockDocPost(
      new NextRequest(`http://localhost/api/vault/documents/${docId}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '4321' }),
      }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(unlockRes.status).toBe(200)
    const { ticket } = await unlockRes.json()

    const okDl = await downloadDocGet(
      new NextRequest(`http://localhost/api/vault/documents/${docId}/download?mode=inline`, {
        headers: { 'x-vault-ticket': ticket },
      }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(okDl.status).toBe(200)
    expect(await okDl.text()).toBe('Confidential vault note')

    // Favorite toggle & view=favorites
    const favRes = await patchDoc(
      new NextRequest(`http://localhost/api/vault/documents/${docId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFavorite: true }),
      }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(favRes.status).toBe(200)
    expect((await favRes.json()).document.isFavorite).toBe(true)

    const favListRes = await listDocsGet(
      new NextRequest('http://localhost/api/vault/documents?view=favorites&sort=name&order=asc'),
    )
    expect(favListRes.status).toBe(200)
    expect((await favListRes.json()).documents).toHaveLength(1)

    // Soft-delete moves to Recently Deleted and updates active usage
    const softDelRes = await deleteDoc(
      new NextRequest(`http://localhost/api/vault/documents/${docId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(softDelRes.status).toBe(200)
    expect((await softDelRes.json()).usage.documentCount).toBe(0)

    const trashRes = await listDocsGet(new NextRequest('http://localhost/api/vault/documents?view=trash'))
    expect((await trashRes.json()).documents).toHaveLength(1)

    // Cross-user isolation: User B cannot restore or read User A's document
    mockRequireAuth.mockResolvedValue({ userId: userB.id, lifeFlowId: userB.lifeFlowId, name: userB.name })
    const crossRestore = await restoreDocPost(
      new NextRequest(`http://localhost/api/vault/documents/${docId}/restore`, { method: 'POST' }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(crossRestore.status).toBe(404)

    // User A restores document
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })
    const restoreRes = await restoreDocPost(
      new NextRequest(`http://localhost/api/vault/documents/${docId}/restore`, { method: 'POST' }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(restoreRes.status).toBe(200)
    expect((await restoreRes.json()).usage.documentCount).toBe(1)

    // Permanent delete removes record and chunk
    const permDelRes = await deleteDoc(
      new NextRequest(`http://localhost/api/vault/documents/${docId}?permanent=true`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: docId }) },
    )
    expect(permDelRes.status).toBe(200)
    expect(await VaultDocument.countDocuments({ _id: new mongoose.Types.ObjectId(docId) })).toBe(0)

    // Auto-lock duration update + audit logs
    const patchUsage = await usagePatch(
      new NextRequest('http://localhost/api/vault/usage', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoLockMinutes: 15 }),
      }),
    )
    expect(patchUsage.status).toBe(200)
    expect((await patchUsage.json()).usage.autoLockMinutes).toBe(15)

    const logsRes = await usageGet()
    const logsData = await logsRes.json()
    expect(logsData.recentLogs.length).toBeGreaterThan(0)
  })
})
