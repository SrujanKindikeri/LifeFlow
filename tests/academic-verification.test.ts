/**
 * tests/academic-verification.test.ts
 *
 * Integration tests for the Academic Verification Dashboard:
 *   Part 1 — Dashboard statistics (counts)
 *   Part 2 — Email delivery tracking
 *
 * Uses mongodb-memory-server (no real database connection).
 * Mocks the email provider so no real SMTP calls are made.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

// Required for server-only modules in test context
vi.mock('server-only', () => ({}))

// ── Mock the notification provider ────────────────────────────────────────────
const { mockSend } = vi.hoisted(() => {
  const mockSend = vi.fn()
  return { mockSend }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn().mockResolvedValue({ send: mockSend }),
  resetNotificationService: vi.fn(),
  setNotificationServiceForTesting: vi.fn(),
}))

import User, { generatePublicId } from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationCorrection from '@/models/AcademicVerificationCorrection'
import AcademicEmailDelivery from '@/models/AcademicEmailDelivery'
import Notification from '@/models/Notification'

import {
  normaliseVerificationStatus,
  getVerificationStatusLabel,
  VERIFICATION_STATUSES,
} from '@/lib/academic/verification-status'

import {
  sendCorrectionRequestEmail,
  retryDelivery,
  sanitizeError,
} from '@/lib/academic/verification-email'

import bcrypt from 'bcryptjs'
import { startDb, stopDb, clearDb } from './helpers/db'

// ── Database setup ─────────────────────────────────────────────────────────────

beforeAll(async () => {
  await startDb()
}, 120_000)

afterAll(async () => {
  await stopDb()
})

beforeEach(async () => {
  mockSend.mockReset()
  mockSend.mockResolvedValue({ ok: true, messageId: 'test-msg-id-001' })
  await clearDb()
})

// ── Helpers ────────────────────────────────────────────────────────────────────

async function createUser(overrides: { name?: string; email?: string; accountStatus?: string } = {}) {
  const publicId = generatePublicId()
  return User.create({
    name:          overrides.name ?? `Student ${publicId}`,
    email:         overrides.email ?? `student-${publicId}@test.com`,
    publicId,
    passwordHash:  await bcrypt.hash('password123', 4),
    emailVerified: true,
    accountStatus: overrides.accountStatus ?? 'active',
  })
}

async function createProfile(userId: mongoose.Types.ObjectId, lifeFlowId: string, overrides: Record<string, unknown> = {}) {
  return AcademicProfile.create({
    userId,
    lifeFlowId,
    onboardingCompleted:    true,
    universityName:         'Test University',
    collegeName:            'Test College',
    fullName:               'Test Student',
    enrollmentNumber:       'EN001',
    degree:                 'B.Tech',
    department:             'CSE',
    admissionYear:          2022,
    expectedGraduationYear: 2026,
    academicYear:           '2nd Year',
    currentSemester:        'Semester 4',
    verificationStatus:     'not_submitted',
    ...overrides,
  })
}

// ══════════════════════════════════════════════════════════════════════════════
// Part 1 — Verification Status Utility
// ══════════════════════════════════════════════════════════════════════════════

describe('verification-status module', () => {
  it('normalises all canonical statuses correctly', () => {
    for (const s of VERIFICATION_STATUSES) {
      expect(normaliseVerificationStatus(s)).toBe(s)
    }
  })

  it('normalises null to not_submitted', () => {
    expect(normaliseVerificationStatus(null)).toBe('not_submitted')
  })

  it('normalises undefined to not_submitted', () => {
    expect(normaliseVerificationStatus(undefined)).toBe('not_submitted')
  })

  it('normalises unknown string to not_submitted', () => {
    expect(normaliseVerificationStatus('UNKNOWN_STATUS')).toBe('not_submitted')
  })

  it('normalises legacy "changes_required" to changes_requested', () => {
    expect(normaliseVerificationStatus('changes_required')).toBe('changes_requested')
  })

  it('normalises legacy "approved" to verified', () => {
    expect(normaliseVerificationStatus('approved')).toBe('verified')
  })

  it('normalises legacy "declined" to rejected', () => {
    expect(normaliseVerificationStatus('declined')).toBe('rejected')
  })

  it('returns a label for every status', () => {
    for (const s of VERIFICATION_STATUSES) {
      const label = getVerificationStatusLabel(s)
      expect(typeof label).toBe('string')
      expect(label.length).toBeGreaterThan(0)
    }
  })

  it('returns Not Submitted label for unknown input', () => {
    expect(getVerificationStatusLabel(null)).toBe('Not Submitted')
    expect(getVerificationStatusLabel('GARBAGE')).toBe('Not Submitted')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 2 — Dashboard statistics
// ══════════════════════════════════════════════════════════════════════════════

describe('dashboard statistics — eligible student counting', () => {
  it('one active student with no profile → not_submitted = 1, all others = 0', async () => {
    await createUser()
    // No AcademicProfile created

    const activeUsers = await User.distinct('_id', { accountStatus: 'active' })
    const usersWithProfile = await AcademicProfile.distinct('userId', { userId: { $in: activeUsers } })
    const studentsWithNoProfile = activeUsers.length - usersWithProfile.length

    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const profilesWithStatus: Record<string, number> = {}
    for (const row of statusAgg) {
      profilesWithStatus[row._id ?? 'not_submitted'] = row.count
    }

    const notSubmitted = (profilesWithStatus['not_submitted'] ?? 0) + studentsWithNoProfile

    expect(notSubmitted).toBe(1)
    expect(profilesWithStatus['pending'] ?? 0).toBe(0)
    expect(profilesWithStatus['verified'] ?? 0).toBe(0)
  })

  it('student with profile verificationStatus=not_submitted counts as not_submitted', async () => {
    const user = await createUser()
    await createProfile(user._id, user.publicId, { verificationStatus: 'not_submitted' })

    const activeUsers = await User.distinct('_id', { accountStatus: 'active' })
    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const counts: Record<string, number> = {}
    for (const row of statusAgg) counts[row._id] = row.count

    expect(counts['not_submitted']).toBe(1)
    expect(counts['pending'] ?? 0).toBe(0)
  })

  it('each status individually correct across 7 students', async () => {
    const statusesToTest = [
      'not_submitted', 'pending', 'under_review',
      'changes_requested', 'resubmitted', 'verified', 'rejected',
    ] as const

    for (const status of statusesToTest) {
      const user = await createUser()
      await createProfile(user._id, user.publicId, { verificationStatus: status })
    }

    const activeUsers = await User.distinct('_id', { accountStatus: 'active' })
    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const counts: Record<string, number> = {}
    for (const row of statusAgg) counts[row._id] = row.count

    for (const status of statusesToTest) {
      expect(counts[status]).toBe(1)
    }
  })

  it('mixed statuses produce correct totals — no double-counting', async () => {
    // 2 pending, 3 verified, 1 rejected, 1 no profile
    const statuses = ['pending', 'pending', 'verified', 'verified', 'verified', 'rejected'] as const
    for (const status of statuses) {
      const user = await createUser()
      await createProfile(user._id, user.publicId, { verificationStatus: status })
    }
    // 1 user with no profile
    await createUser()

    const activeUsers = await User.distinct('_id', { accountStatus: 'active' })
    expect(activeUsers).toHaveLength(7)

    const usersWithProfile = await AcademicProfile.distinct('userId', { userId: { $in: activeUsers } })
    const noProfileCount = activeUsers.length - usersWithProfile.length

    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const counts: Record<string, number> = {}
    let totalFromProfiles = 0
    for (const row of statusAgg) {
      counts[row._id] = row.count
      totalFromProfiles += row.count
    }
    const notSubmitted = (counts['not_submitted'] ?? 0) + noProfileCount

    expect(counts['pending']).toBe(2)
    expect(counts['verified']).toBe(3)
    expect(counts['rejected']).toBe(1)
    expect(notSubmitted).toBe(1) // 1 user with no profile
    expect(totalFromProfiles + noProfileCount).toBe(7) // exactly 7 total, no double-count
  })

  it('deleted/suspended users are excluded from active counts', async () => {
    // Create 1 active, 1 deleted, 1 suspended
    const activeUser = await createUser({ accountStatus: 'active' })
    const deletedUser = await createUser({ accountStatus: 'deleted' })
    const suspendedUser = await createUser({ accountStatus: 'suspended' })

    // All 3 have pending profiles
    for (const user of [activeUser, deletedUser, suspendedUser]) {
      await createProfile(user._id, user.publicId, { verificationStatus: 'pending' })
    }

    // Active-only query
    const activeUsers = await User.distinct('_id', { accountStatus: 'active' })
    expect(activeUsers).toHaveLength(1)

    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: activeUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const counts: Record<string, number> = {}
    for (const row of statusAgg) counts[row._id] = row.count

    // Only the active user's profile should count
    expect(counts['pending']).toBe(1)
  })

  it('pagination/search parameters do NOT change the global stats aggregation', async () => {
    // Create 10 students with various statuses
    for (let i = 0; i < 5; i++) {
      const user = await createUser({ name: `Alice ${i}` })
      await createProfile(user._id, user.publicId, { verificationStatus: 'pending' })
    }
    for (let i = 0; i < 3; i++) {
      const user = await createUser({ name: `Bob ${i}` })
      await createProfile(user._id, user.publicId, { verificationStatus: 'verified' })
    }

    // Global stats (no search/filter)
    const allActiveUsers = await User.distinct('_id', { accountStatus: 'active' })
    const statusAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: allActiveUsers } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const globalCounts: Record<string, number> = {}
    for (const row of statusAgg) globalCounts[row._id] = row.count

    // Simulate applying a search filter that would only return "Alice" users
    const searchFiltered = await User.distinct('_id', {
      accountStatus: 'active',
      name: { $regex: /^Alice/, $options: 'i' },
    })

    // Now count ONLY search results
    const filteredAgg = await AcademicProfile.aggregate<{ _id: string; count: number }>([
      { $match: { userId: { $in: searchFiltered } } },
      { $group: { _id: '$verificationStatus', count: { $sum: 1 } } },
    ])
    const filteredCounts: Record<string, number> = {}
    for (const row of filteredAgg) filteredCounts[row._id] = row.count

    // The global stats MUST NOT change with the search filter applied
    expect(globalCounts['pending']).toBe(5)
    expect(globalCounts['verified']).toBe(3)

    // The filtered counts differ — but global stats are unaffected
    expect(filteredCounts['pending']).toBe(5)    // all Alice
    expect(filteredCounts['verified'] ?? 0).toBe(0) // no Alice is verified
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 3 — Email delivery tracking
// ══════════════════════════════════════════════════════════════════════════════

describe('email delivery tracking', () => {
  it('correction request creates an email delivery record', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Please correct your enrollment number.',
      items: [{ field: 'enrollmentNumber', issue: 'Invalid format' }],
    })

    const result = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Please correct your enrollment number.',
      correctionItems:   [{ field: 'enrollmentNumber', issue: 'Invalid format' }],
      idempotencyKey:    `correction:${String(correction._id)}`,
    })

    expect(result.deliveryId).toBeTruthy()
    expect(result.ok).toBe(true)
    expect(result.status).toBe('sent')

    // Check the delivery record was created
    const delivery = await AcademicEmailDelivery.findById(result.deliveryId)
    expect(delivery).not.toBeNull()
    expect(delivery!.status).toBe('sent')
    expect(delivery!.sentAt).toBeInstanceOf(Date)
    expect(delivery!.notificationType).toBe('academic_correction_request')
    expect(delivery!.attemptCount).toBe(1)
  })

  it('send creates queued → sending → sent transition', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix your profile.',
      items: [{ field: 'universityName', issue: 'Incorrect name' }],
    })

    mockSend.mockResolvedValueOnce({ ok: true, messageId: 'smtp-msg-123' })

    const result = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix your profile.',
      correctionItems:   [{ field: 'universityName', issue: 'Incorrect name' }],
      idempotencyKey:    `correction:${String(correction._id)}-test2`,
    })

    expect(result.ok).toBe(true)
    expect(result.status).toBe('sent')

    const delivery = await AcademicEmailDelivery.findById(result.deliveryId)
    expect(delivery!.providerMessageId).toBe('smtp-msg-123')
    expect(delivery!.sentAt).toBeInstanceOf(Date)
    expect(delivery!.queuedAt).toBeInstanceOf(Date)
    // No delivered timestamp — SMTP cannot confirm delivery
    expect(delivery!.deliveredAt).toBeNull()
  })

  it('failed sending records sanitised error, transitions to retrying for transient failure', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items: [{ field: 'degree', issue: 'Missing' }],
    })

    mockSend.mockResolvedValueOnce({
      ok: false,
      error: 'SMTP temporary delivery failure (password=secret123)',
      errorCategory: 'transient',
    })

    const result = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'degree', issue: 'Missing' }],
      idempotencyKey:    `correction:${String(correction._id)}-fail-test`,
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('retrying')

    const delivery = await AcademicEmailDelivery.findById(result.deliveryId)
    expect(delivery!.status).toBe('retrying')
    expect(delivery!.lastError).not.toContain('password=secret123') // sanitised
    expect(delivery!.nextRetryAt).toBeInstanceOf(Date)
  })

  it('permanent failure transitions to failed, no retry scheduled', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items: [{ field: 'enrollmentNumber', issue: 'Invalid' }],
    })

    mockSend.mockResolvedValueOnce({
      ok: false,
      error: 'SMTP rejected recipient (550)',
      errorCategory: 'permanent',
    })

    const result = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'enrollmentNumber', issue: 'Invalid' }],
      idempotencyKey:    `correction:${String(correction._id)}-perm-fail`,
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')

    const delivery = await AcademicEmailDelivery.findById(result.deliveryId)
    expect(delivery!.status).toBe('failed')
    expect(delivery!.nextRetryAt).toBeNull() // no retry on permanent failure
  })

  it('duplicate idempotency key is handled — no second send', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items: [{ field: 'degree', issue: 'Wrong' }],
    })

    const key = `correction:${String(correction._id)}-idem`

    const r1 = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'degree', issue: 'Wrong' }],
      idempotencyKey:    key,
    })

    const r2 = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'degree', issue: 'Wrong' }],
      idempotencyKey:    key,
    })

    // Second call returns same deliveryId, mockSend called only once
    expect(r1.deliveryId).toBe(r2.deliveryId)
    expect(mockSend).toHaveBeenCalledTimes(1)

    // Only one delivery record created
    const count = await AcademicEmailDelivery.countDocuments({ idempotencyKey: key })
    expect(count).toBe(1)
  })

  it('email failure does NOT delete the correction request', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items: [{ field: 'enrollmentNumber', issue: 'Invalid' }],
    })

    mockSend.mockRejectedValueOnce(new Error('SMTP connection refused'))

    // Email fails but correction should still exist
    await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'enrollmentNumber', issue: 'Invalid' }],
      idempotencyKey:    `correction:${String(correction._id)}-email-fail`,
    })

    const stillExists = await AcademicVerificationCorrection.findById(correction._id)
    expect(stillExists).not.toBeNull()
    expect(stillExists!.message).toBe('Fix items.')
  })

  it('manual resend preserves original attempt history', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items: [{ field: 'degree', issue: 'Wrong' }],
    })

    // First send fails (transient)
    mockSend.mockResolvedValueOnce({ ok: false, error: 'Timeout', errorCategory: 'transient' })
    const original = await sendCorrectionRequestEmail({
      userId:            user._id,
      profileId:         profile._id,
      correctionId:      correction._id,
      adminName:         'Test Admin',
      correctionMessage: 'Fix items.',
      correctionItems:   [{ field: 'degree', issue: 'Wrong' }],
      idempotencyKey:    `correction:${String(correction._id)}-resend-test`,
    })

    expect(original.status).toBe('retrying')
    const deliveryId = original.deliveryId!

    // Manual resend succeeds
    mockSend.mockResolvedValueOnce({ ok: true, messageId: 'resend-msg-999' })
    const resendResult = await retryDelivery(deliveryId, 'admin-001')

    expect(resendResult.ok).toBe(true)
    expect(resendResult.status).toBe('sent')

    // Check both attempt records are present
    const delivery = await AcademicEmailDelivery.findById(deliveryId)
    expect(delivery!.attemptHistory).toHaveLength(2)
    expect(delivery!.attemptHistory[0].status).toBe('retrying')
    expect(delivery!.attemptHistory[1].status).toBe('sent')
    expect(delivery!.attemptHistory[1].providerMessageId).toBe('resend-msg-999')
  })

  it('maximum retries stops retrying permanently', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix.',
      items: [{ field: 'degree', issue: 'Wrong' }],
    })

    // Create a delivery record already at max attempts
    const delivery = await AcademicEmailDelivery.create({
      userId:               user._id,
      profileId:            profile._id,
      correctionId:         correction._id,
      notificationType:     'academic_correction_request',
      recipientEmailMasked: 's***@test.com',
      emailSubject:         'Test',
      status:               'retrying',
      idempotencyKey:       `correction:${String(correction._id)}-maxretry`,
      attemptCount:         5,
      maxAttempts:          5,
      queuedAt:             new Date(),
    })

    const result = await retryDelivery(String(delivery._id), 'admin-001')
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.error).toContain('Maximum retry attempts')

    // mockSend was NOT called
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('sanitizeError strips credentials and sensitive values', () => {
    const raw = 'SMTP auth failed: password=s3cr3t! token=abc123 key=xyz789 auth=Bearer tok3n'
    const clean = sanitizeError(raw)
    expect(clean).not.toContain('s3cr3t')
    expect(clean).not.toContain('abc123')
    expect(clean).not.toContain('xyz789')
    expect(clean).not.toContain('tok3n')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 4 — AcademicProfile verificationStatus field
// ══════════════════════════════════════════════════════════════════════════════

describe('AcademicProfile verificationStatus field', () => {
  it('defaults to not_submitted on profile creation', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    expect(profile.verificationStatus).toBe('not_submitted')
    expect(profile.verificationStatusUpdatedAt).toBeNull()
    expect(profile.submittedAt).toBeNull()
  })

  it('stores all canonical status values without error', async () => {
    for (const status of VERIFICATION_STATUSES) {
      const user = await createUser()
      const profile = await createProfile(user._id, user.publicId, {
        verificationStatus: status,
      })
      expect(profile.verificationStatus).toBe(status)
    }
  })

  it('rejects invalid status values', async () => {
    const user = await createUser()
    await expect(
      createProfile(user._id, user.publicId, { verificationStatus: 'INVALID_STATUS' })
    ).rejects.toThrow()
  })

  it('stores verificationNote and verificationReviewedBy', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId, {
      verificationStatus:          'changes_requested',
      verificationNote:            'Please fix enrollment number.',
      verificationReviewedBy:      'admin-001',
      verificationStatusUpdatedAt: new Date(),
    })
    expect(profile.verificationNote).toBe('Please fix enrollment number.')
    expect(profile.verificationReviewedBy).toBe('admin-001')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 5 — Correction request model
// ══════════════════════════════════════════════════════════════════════════════

describe('AcademicVerificationCorrection model', () => {
  it('creates a correction request with items', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Please correct the following items.',
      items: [
        { field: 'enrollmentNumber', issue: 'Invalid format', suggestion: 'Use format EN-XXXX' },
        { field: 'universityName', issue: 'Incorrect spelling' },
      ],
      status: 'open',
    })

    expect(correction.items).toHaveLength(2)
    expect(correction.items[0].field).toBe('enrollmentNumber')
    expect(correction.status).toBe('open')
  })

  it('defaults status to open', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    const correction = await AcademicVerificationCorrection.create({
      userId:            user._id,
      lifeFlowId:        user.publicId,
      profileId:         profile._id,
      createdByAdminId:  'admin-001',
      createdByAdminName: 'Test Admin',
      message:           'Fix items.',
      items:             [{ field: 'degree', issue: 'Wrong degree' }],
    })

    expect(correction.status).toBe('open')
  })
})
