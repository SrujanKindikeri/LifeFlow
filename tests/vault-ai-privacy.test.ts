import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { buildPersonalAiContext } from '@/lib/ai/context'
import { formatGroundedSummaryMessage } from '@/lib/ai/provider'
import { executeAgentTool, getAgentToolDefinitions, isAllowedAgentTool } from '@/lib/ai/agent-tools'
import fs from 'node:fs'
import path from 'node:path'
import {
  getActiveVaultAiPermissions,
  grantVaultAiPermission,
  recordVaultAiDenial,
  revokeVaultAiPermissions,
  verifyVaultAiAccess,
} from '@/lib/vault/ai-permission'
import User from '@/models/User'
import VaultAccessLog from '@/models/VaultAccessLog'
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

  it('requests permission contextually, enforces operation-level scope, logs denials, and blocks expired permissions', async () => {
    // 1. No permission yet -> request_vault_access returns contextual Allow/Deny prompt without content
    const reqRes = await executeAgentTool(
      'request_vault_access',
      { documentQuery: 'Tax Return', operation: 'read', purpose: 'Answer user question about 2026 taxes' },
      { userId: userAId, lifeFlowId: 'LF-ALICE1', allowVaultTool: false },
    )
    expect(reqRes.ok).toBe(true)
    expect(reqRes.requiresVaultPermission).toBe(true)
    expect(reqRes.vaultPermissionRequest?.operation).toBe('read')
    expect(reqRes.vaultPermissionRequest?.documents).toHaveLength(1)
    expect(reqRes.vaultPermissionRequest?.documents[0].title).toBe('Tax Return 2026')
    expect(JSON.stringify(reqRes)).not.toContain('CONFIDENTIAL')

    // 2. Explicit denial logs to VaultAccessLog without exposing content
    await recordVaultAiDenial({
      userId: userAId,
      lifeFlowId: 'LF-ALICE1',
      documentIds: [doc1Id],
      operation: 'read',
      purpose: 'Answer user question about 2026 taxes',
    })
    const denyLog = await VaultAccessLog.findOne({ userId: userAId, action: 'ai_permission_denied' }).lean()
    expect(denyLog).not.toBeNull()
    expect(denyLog?.outcome).toBe('denied')

    // 3. Grant ONLY 'read' on doc1 -> 'read' succeeds, 'summarize' is blocked!
    const { permission, accessToken } = await grantVaultAiPermission({
      userId: userAId,
      lifeFlowId: 'LF-ALICE1',
      documentIds: [doc1Id],
      operations: ['read'],
      scope: 'request',
      purpose: 'Read Tax Return',
    })
    const readCheck = await verifyVaultAiAccess({
      userId: userAId,
      documentId: doc1Id,
      operation: 'read',
      accessToken,
    })
    expect(readCheck.allowed).toBe(true)

    const summarizeCheck = await verifyVaultAiAccess({
      userId: userAId,
      documentId: doc1Id,
      operation: 'summarize',
      accessToken,
    })
    expect(summarizeCheck.allowed).toBe(false)
    expect(summarizeCheck.insufficientOperation).toBe(true)

    // 4. Expired permission blocks access immediately
    await VaultAiPermission.updateOne(
      { _id: permission._id },
      { $set: { expiresAt: new Date(Date.now() - 10_000) } },
    )
    const expiredCheck = await verifyVaultAiAccess({
      userId: userAId,
      documentId: doc1Id,
      operation: 'read',
      accessToken,
    })
    expect(expiredCheck.allowed).toBe(false)
  })

  it('removes obsolete AI UI labels and pre-emptive Vault Grant Access controls across Web and Mobile', () => {
    const uiFiles = [
      path.join(process.cwd(), 'components', 'ai', 'FloatingAssistant.tsx'),
      path.join(process.cwd(), 'components', 'ai', 'AssistantClient.tsx'),
      path.join(process.cwd(), 'mobile', 'src', 'components', 'FloatingAssistant.tsx'),
    ]
    const forbiddenStrings = [
      'Daily Summary',
      'Weekly Summary',
      'Monthly Summary',
      'Scoped to your account',
      'Document Vault: Private (AI Denied)',
      'Grant Access',
    ]
    for (const file of uiFiles) {
      const src = fs.readFileSync(file, 'utf8')
      for (const s of forbiddenStrings) {
        expect(src).not.toContain(s)
      }
    }
  })
})
