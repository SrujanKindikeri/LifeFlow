import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { buildPersonalAiContext } from '@/lib/ai/context'
import { formatGroundedSummaryMessage } from '@/lib/ai/provider'
import { executeAgentTool, getAgentToolDefinitions, isAllowedAgentTool } from '@/lib/ai/agent-tools'
import {
  getActiveVaultAiPermissions,
  grantVaultAiPermission,
  revokeVaultAiPermissions,
  verifyVaultAiAccess,
} from '@/lib/vault/ai-permission'
import User from '@/models/User'
import VaultAiPermission from '@/models/VaultAiPermission'
import VaultDocument from '@/models/VaultDocument'

let mongod: MongoMemoryServer

describe('LifeFlow — Strict Document Vault Privacy & Explicit AI Permission', () => {
  let userAId: string
  let userBId: string
  let doc1Id: string
  let doc2Id: string

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      VaultDocument.deleteMany({}),
      VaultAiPermission.deleteMany({}),
    ])

    const userA = await User.create({
      name: 'Alice',
      email: 'alice@example.com',
      passwordHash: 'hash',
      publicId: 'LF-ALICE1',
    })
    const userB = await User.create({
      name: 'Bob',
      email: 'bob@example.com',
      passwordHash: 'hash',
      publicId: 'LF-BOB001',
    })
    userAId = userA._id.toString()
    userBId = userB._id.toString()

    const doc1 = await VaultDocument.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      title: 'Tax Return 2026',
      originalFilename: 'tax-return-2026.pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 1024,
      encryptedSizeBytes: 1088,
      checksumSha256: 'a'.repeat(64),
      storageProvider: 'local',
      storageKey: 'vf_secret_1',
      wrappedDek: 'wrapped_1',
      textPreview: 'CONFIDENTIAL TAX INCOME 999999',
      pinProtected: false,
      deleted: false,
    })
    const doc2 = await VaultDocument.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      title: 'Medical Report',
      originalFilename: 'medical-report.pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 2048,
      encryptedSizeBytes: 2112,
      checksumSha256: 'b'.repeat(64),
      storageProvider: 'local',
      storageKey: 'vf_secret_2',
      wrappedDek: 'wrapped_2',
      textPreview: 'CONFIDENTIAL MEDICAL RECORD',
      pinProtected: false,
      deleted: false,
    })
    doc1Id = doc1._id.toString()
    doc2Id = doc2._id.toString()
  })

  it('denies AI access to Vault documents by default across context, summary, and tool registry', async () => {
    const ctx = await buildPersonalAiContext({ userId: userAId, period: 'monthly' })
    expect(ctx.documents.accessibleCount).toBe(0)
    expect(ctx.documents.items).toHaveLength(0)

    const summary = formatGroundedSummaryMessage(ctx)
    expect(summary).toContain('private by default')
    expect(summary).not.toContain('Tax Return')
    expect(summary).not.toContain('CONFIDENTIAL')

    // Tool registry must NOT expose Vault tool without permission
    const defaultTools = getAgentToolDefinitions(false)
    expect(defaultTools.some((t) => t.function.name === 'read_permitted_vault_documents')).toBe(false)
    expect(isAllowedAgentTool('read_permitted_vault_documents', false)).toBe(false)

    // Direct tool call without permission MUST fail
    const denied = await executeAgentTool(
      'read_permitted_vault_documents',
      { documentIds: [doc1Id] },
      { userId: userAId, lifeFlowId: 'LF-ALICE1', allowVaultTool: false },
    )
    expect(denied.ok).toBe(false)
  })

  it('grants scoped access ONLY to approved documents, blocks unselected docs, and blocks after revocation', async () => {
    const { permission, accessToken } = await grantVaultAiPermission({
      userId: userAId,
      lifeFlowId: 'LF-ALICE1',
      documentIds: [doc1Id],
      scope: 'request',
      purpose: 'Summarize Tax Return',
    })
    expect(permission.documentIds).toEqual([doc1Id])
    expect(await getActiveVaultAiPermissions(userAId)).toHaveLength(1)

    // Approved doc1 succeeds
    const check1 = await verifyVaultAiAccess({ userId: userAId, documentId: doc1Id, accessToken })
    expect(check1.allowed).toBe(true)

    const read1 = await executeAgentTool(
      'read_permitted_vault_documents',
      { documentIds: [doc1Id] },
      { userId: userAId, lifeFlowId: 'LF-ALICE1', allowVaultTool: true },
    )
    expect(read1.ok).toBe(true)
    expect(JSON.stringify(read1.data)).toContain('Tax Return 2026')
    expect(JSON.stringify(read1.data)).not.toContain('Medical Report')

    // Unselected doc2 MUST be denied
    const check2 = await verifyVaultAiAccess({ userId: userAId, documentId: doc2Id, accessToken })
    expect(check2.allowed).toBe(false)

    const read2 = await executeAgentTool(
      'read_permitted_vault_documents',
      { documentIds: [doc2Id] },
      { userId: userAId, lifeFlowId: 'LF-ALICE1', allowVaultTool: true },
    )
    expect(read2.ok).toBe(false)
    expect(read2.error).toContain('VAULT_PERMISSION_REQUIRED')

    // Revoke permission -> immediately blocks further access
    const revokedCount = await revokeVaultAiPermissions({
      userId: userAId,
      permissionId: permission._id.toString(),
    })
    expect(revokedCount).toBe(1)
    expect(await getActiveVaultAiPermissions(userAId)).toHaveLength(0)

    const afterRevoke = await verifyVaultAiAccess({ userId: userAId, documentId: doc1Id, accessToken })
    expect(afterRevoke.allowed).toBe(false)
  })

  it('prevents cross-account Vault permission grants and document reads', async () => {
    await expect(
      grantVaultAiPermission({
        userId: userBId,
        lifeFlowId: 'LF-BOB001',
        documentIds: [doc1Id],
        scope: 'request',
      }),
    ).rejects.toThrow(/another account|not found/i)

    const crossRead = await executeAgentTool(
      'read_permitted_vault_documents',
      { documentIds: [doc1Id] },
      { userId: userBId, lifeFlowId: 'LF-BOB001', allowVaultTool: true },
    )
    expect(crossRead.ok).toBe(false)
    expect(crossRead.error).toContain('VAULT_PERMISSION_REQUIRED')
  })
})
