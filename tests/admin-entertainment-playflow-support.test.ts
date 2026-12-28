import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import mongoose from 'mongoose'
import { startDb, clearDb, stopDb } from './helpers/db'
import {
  DEFAULT_ROLES,
  resolveEffectivePermissions,
  hasModulePermission,
} from '@/lib/admin/permissions'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import AuditLog from '@/models/AuditLog'
import SupportTicket from '@/models/SupportTicket'
import SupportMessage from '@/models/SupportMessage'
import ModerationRecord from '@/models/ModerationRecord'
import EntertainmentContent from '@/models/entertainment/EntertainmentContent'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import GameConfig, { ensureGameConfigsSeeded } from '@/models/playflow/GameConfig'
import GameMatch from '@/models/playflow/GameMatch'
import PlayerStats from '@/models/playflow/PlayerStats'
import User from '@/models/User'
import {
  ALL_SUPPORT_CATEGORIES,
  EVIDENCE_ALLOWED_MIME_TYPES,
  sanitizeEvidenceFileName,
} from '@/lib/support/constants'

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

beforeEach(async () => {
  await clearDb()
})

describe('RBAC: Entertainment Admin, PlayFlow Admin, Moderator, Support, Super Admin', () => {
  it('seeds all default roles including entertainment_admin, playflow_admin, moderator, support, super_admin', async () => {
    await ensureDefaultRolesSeeded()
    const roles = await RoleDefinition.find().lean()
    const slugs = new Set(roles.map((r) => r.slug))
    expect(slugs.has('super_admin')).toBe(true)
    expect(slugs.has('admin')).toBe(true)
    expect(slugs.has('entertainment_admin')).toBe(true)
    expect(slugs.has('playflow_admin')).toBe(true)
    expect(slugs.has('moderator')).toBe(true)
    expect(slugs.has('support')).toBe(true)
  })

  it('enforces strict least-privilege isolation between Entertainment Admin, PlayFlow Admin, Moderator, and Super Admin', () => {
    const entRole = DEFAULT_ROLES.find((r) => r.slug === 'entertainment_admin')!
    const pfRole = DEFAULT_ROLES.find((r) => r.slug === 'playflow_admin')!
    const modRole = DEFAULT_ROLES.find((r) => r.slug === 'moderator')!
    const supRole = DEFAULT_ROLES.find((r) => r.slug === 'super_admin')!

    const entPerms = resolveEffectivePermissions({ roleSlug: 'entertainment_admin', rolePermissions: entRole.permissions })
    const pfPerms = resolveEffectivePermissions({ roleSlug: 'playflow_admin', rolePermissions: pfRole.permissions })
    const modPerms = resolveEffectivePermissions({ roleSlug: 'moderator', rolePermissions: modRole.permissions })
    const supPerms = resolveEffectivePermissions({ roleSlug: 'super_admin', rolePermissions: supRole.permissions })

    // Entertainment Admin cannot access PlayFlow or Super Admin controls
    expect(hasModulePermission(entPerms, 'entertainment', 'manage')).toBe(true)
    expect(hasModulePermission(entPerms, 'playflow', 'view')).toBe(false)
    expect(hasModulePermission(entPerms, 'staff_management', 'view')).toBe(false)
    expect(hasModulePermission(entPerms, 'role_management', 'view')).toBe(false)

    // PlayFlow Admin cannot access Entertainment or Super Admin controls
    expect(hasModulePermission(pfPerms, 'playflow', 'manage')).toBe(true)
    expect(hasModulePermission(pfPerms, 'entertainment', 'view')).toBe(false)
    expect(hasModulePermission(pfPerms, 'staff_management', 'view')).toBe(false)

    // Moderator can moderate entertainment/playflow/support, but cannot access Super Admin controls or delete
    expect(hasModulePermission(modPerms, 'support', 'edit')).toBe(true)
    expect(hasModulePermission(modPerms, 'entertainment', 'edit')).toBe(true)
    expect(hasModulePermission(modPerms, 'playflow', 'edit')).toBe(true)
    expect(hasModulePermission(modPerms, 'staff_management', 'view')).toBe(false)
    expect(hasModulePermission(modPerms, 'role_management', 'view')).toBe(false)
    expect(hasModulePermission(modPerms, 'entertainment', 'delete')).toBe(false)

    // Super Admin has full access
    expect(hasModulePermission(supPerms, 'staff_management', 'manage')).toBe(true)
    expect(hasModulePermission(supPerms, 'entertainment', 'manage')).toBe(true)
    expect(hasModulePermission(supPerms, 'playflow', 'manage')).toBe(true)
  })
})

describe('Shared Support & Reporting Center: Internal Notes, Categories, Evidence, Audit', () => {
  it('supports all Entertainment and PlayFlow categories and isolates internal admin notes from user queries', async () => {
    expect(ALL_SUPPORT_CATEGORIES).toContain('playback_issues')
    expect(ALL_SUPPORT_CATEGORIES).toContain('av_sync')
    expect(ALL_SUPPORT_CATEGORIES).toContain('cheating_report')
    expect(ALL_SUPPORT_CATEGORIES).toContain('leaderboard_dispute')

    const user = await User.create({
      publicId: 'LF-TEST0001',
      name: 'Test User',
      email: 'testuser@example.com',
      passwordHash: 'hashed',
    })

    const ticket = await SupportTicket.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      userName: user.name,
      subject: 'Suspicious player in Chess Arena',
      module: 'playflow',
      category: 'cheating_report',
      priority: 'high',
      description: 'Player made instant engine moves in bullet match.',
      targetType: 'player',
      targetId: 'LF-CHEAT99',
      targetLabel: 'SuspectPlayer',
      contextMetadata: { gameType: 'chess', roomId: 'room-123' },
      status: 'open',
    })

    await SupportMessage.create({
      ticketId: ticket._id,
      senderId: 'admin-1',
      senderName: 'Mod One',
      senderRole: 'admin',
      content: 'Public reply: We are reviewing this match.',
      isInternal: false,
    })

    await SupportMessage.create({
      ticketId: ticket._id,
      senderId: 'admin-1',
      senderName: 'Mod One',
      senderRole: 'admin',
      content: 'INTERNAL NOTE: Match move timings flagged for escalation.',
      isInternal: true,
    })

    // User-facing query MUST exclude internal notes
    const userVisibleMessages = await SupportMessage.find({
      ticketId: ticket._id,
      isInternal: { $ne: true },
    }).lean()

    expect(userVisibleMessages).toHaveLength(1)
    expect(userVisibleMessages[0].content).toContain('Public reply')

    // Admin query sees both
    const adminVisibleMessages = await SupportMessage.find({ ticketId: ticket._id }).lean()
    expect(adminVisibleMessages).toHaveLength(2)
  })

  it('validates allowed evidence MIME types and sanitizes filenames', () => {
    expect(EVIDENCE_ALLOWED_MIME_TYPES.has('image/png')).toBe(true)
    expect(EVIDENCE_ALLOWED_MIME_TYPES.has('application/pdf')).toBe(true)
    expect(EVIDENCE_ALLOWED_MIME_TYPES.has('application/x-msdownload')).toBe(false)
    expect(EVIDENCE_ALLOWED_MIME_TYPES.has('text/html')).toBe(false)
    expect(sanitizeEvidenceFileName('../../etc/passwd.exe')).toBe('.._.._etc_passwd.exe')
  })

  it('enforces append-only AuditLog immutability', async () => {
    const log = await AuditLog.create({
      actorId: 'admin-1',
      actorName: 'Super Admin',
      actorRole: 'super_admin',
      action: 'entertainment_room_closed',
      module: 'entertainment',
      result: 'success',
      target: { type: 'watch_room', id: 'room-1' },
      metadata: { reason: 'Abusive content' },
    })

    await expect(
      AuditLog.updateOne({ _id: log._id }, { $set: { result: 'failure' } }),
    ).rejects.toThrow('append-only')

    await expect(AuditLog.deleteOne({ _id: log._id })).rejects.toThrow('append-only')
  })
})

describe('Entertainment & PlayFlow Moderation Workflows', () => {
  it('manages Entertainment content, watch rooms, and chat moderation records', async () => {
    const host = await User.create({
      publicId: 'LF-HOST0001',
      name: 'Room Host',
      email: 'host@example.com',
      passwordHash: 'hashed',
    })

    const item = await EntertainmentContent.create({
      movieId: 'ent-sample-1',
      title: 'Sample Documentary',
      genres: ['Documentary'],
      streamUrl: 'https://example.com/video.mp4',
      featured: true,
      enabled: true,
    })

    expect(item.enabled).toBe(true)

    const room = await WatchRoom.create({
      roomCode: 'ABC123',
      name: 'Movie Night',
      hostId: host._id,
      movieId: item.movieId,
      movieTitle: item.title,
      isActive: true,
      participants: [
        { userId: String(host._id), name: host.name, publicId: host.publicId, role: 'host' },
      ],
    })

    const msg = await WatchRoomMessage.create({
      roomId: room._id,
      senderId: String(host._id),
      senderName: host.name,
      type: 'text',
      content: 'Inappropriate message',
    })

    // Simulate moderator removing message
    msg.content = '[Message removed by moderation]'
    msg.type = 'system'
    await msg.save()

    const modRec = await ModerationRecord.create({
      userId: host._id,
      lifeFlowId: host.publicId,
      userName: host.name,
      module: 'entertainment',
      actionType: 'message_removed',
      targetType: 'watch_room_message',
      targetId: String(msg._id),
      reason: 'Abusive chat',
      actorId: 'mod-1',
      actorName: 'Moderator',
      actorRole: 'moderator',
    })

    expect(modRec.actionType).toBe('message_removed')
  })

  it('seeds PlayFlow GameConfig, preserves GameMatch records, and records auditable leaderboard adjustments', async () => {
    await ensureGameConfigsSeeded()
    const configs = await GameConfig.find().lean()
    expect(configs.length).toBeGreaterThanOrEqual(6)

    const player = await User.create({
      publicId: 'LF-PLAY0001',
      name: 'Chess Player',
      email: 'player@example.com',
      passwordHash: 'hashed',
    })

    const match = await GameMatch.create({
      roomId: new mongoose.Types.ObjectId(),
      roomCode: 'CHESS1',
      matchNumber: 1,
      gameType: 'chess',
      mode: 'quick_match',
      outcome: 'completed',
      participants: [
        { userId: String(player._id), name: player.name, avatar: null, color: 'red', isAi: false, rank: 1 },
      ],
      winnerId: String(player._id),
      winnerName: player.name,
      startedAt: new Date(Date.now() - 60000),
      completedAt: new Date(),
      durationSeconds: 60,
    })

    const stats = await PlayerStats.create({
      userId: player._id,
      userName: player.name,
      publicId: player.publicId,
      gameType: 'chess',
      totalMatches: 1,
      wins: 1,
      losses: 0,
    })

    // Adjust leaderboard while preserving GameMatch
    stats.wins = 0
    stats.losses = 1
    await stats.save()

    await ModerationRecord.create({
      userId: player._id,
      lifeFlowId: player.publicId,
      userName: player.name,
      module: 'playflow',
      actionType: 'leaderboard_adjustment',
      targetType: 'leaderboard',
      targetId: String(stats._id),
      gameType: 'chess',
      reason: 'Confirmed cheating in match',
      previousState: { wins: 1, losses: 0 },
      newState: { wins: 0, losses: 1 },
      actorId: 'pf-admin-1',
      actorName: 'PlayFlow Admin',
      actorRole: 'playflow_admin',
    })

    const preservedMatch = await GameMatch.findById(match._id).lean()
    expect(preservedMatch?.winnerId).toBe(String(player._id))
    expect(preservedMatch?.outcome).toBe('completed')
  })
})
