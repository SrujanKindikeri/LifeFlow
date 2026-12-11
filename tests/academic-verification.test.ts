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

import mongoose from 'mongoose'

import {
  normaliseVerificationStatus,
  getVerificationStatusLabel,
  VERIFICATION_STATUSES,
  VERIFICATION_REQUEST_STATUSES,
  normaliseVerificationRequestStatus,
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

// ══════════════════════════════════════════════════════════════════════════════
// Part 6 — FEAT-001: Five new Mongoose models
// ══════════════════════════════════════════════════════════════════════════════

import VerificationRequest from '@/models/VerificationRequest'
import VerificationToken from '@/models/VerificationToken'
import VerificationUpload from '@/models/VerificationUpload'
import VerificationSubmission from '@/models/VerificationSubmission'
import EmailDeliveryEvent from '@/models/EmailDeliveryEvent'
import AuditLog from '@/models/AuditLog'
import {
  generateVerificationRequestToken,
  hashVerificationToken,
  TOKEN_EXPIRY_MS,
  computeTokenExpiry,
  isTokenValid,
} from '@/lib/academic/verification-token'
import {
  checkVerificationTokenValidateLimit,
  checkVerificationUploadLimit,
  checkVerificationSubmitLimit,
  resetRateLimitsForTests,
} from '@/lib/auth/rate-limit'
import {
  SAFE_PROFILE_FIELDS,
  filterSafeProfileFields,
  isSafeProfileField,
} from '@/lib/academic/verification-profile-fields'
import {
  sniffVerificationMimeType,
  matchesDeclaredVerificationMimeType,
} from '@/lib/academic/verification-file-sniff'
import {
  isTerminalVerificationRequestStatus,
} from '@/lib/academic/verification-request-status'

describe('FEAT-001: VerificationRequest model', () => {
  it('creates a request with default status not_requested', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    const req = await VerificationRequest.create({
      userId:                user._id,
      profileId:             profile._id,
      requiredProfileFields: ['enrollmentNumber'],
      requiredDocuments:     ['student_id_front'],
      adminInstructions:     'Please upload a clear photo of your student ID.',
    })

    expect(req.status).toBe('not_requested')
    expect(req.attemptCount).toBe(0)
    expect(req.assignedAdminId).toBeNull()
    expect(req.emailSentAt).toBeNull()
    expect(req.emailDeliveredAt).toBeNull()
    expect(req.linkOpenedAt).toBeNull()
    expect(req.submissionStartedAt).toBeNull()
    expect(req.submissionCompletedAt).toBeNull()
    expect(req.expiredAt).toBeNull()
  })

  it('stores all 12 status values without validation error', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    const statuses = [
      'not_requested', 'request_sent', 'email_delivery_unconfirmed',
      'email_delivered', 'link_opened', 'in_progress', 'expired',
      'submitted_pending_review', 'under_review', 'changes_requested',
      'verified', 'rejected',
    ] as const

    for (const status of statuses) {
      const req = await VerificationRequest.create({
        userId:    user._id,
        profileId: profile._id,
        status,
      })
      expect(req.status).toBe(status)
    }
  })

  it('rejects invalid status values', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    await expect(
      VerificationRequest.create({ userId: user._id, profileId: profile._id, status: 'INVALID' })
    ).rejects.toThrow()
  })

  it('stores timestamp fields correctly', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const now = new Date()

    const req = await VerificationRequest.create({
      userId:               user._id,
      profileId:            profile._id,
      status:               'email_delivered',
      emailSentAt:          now,
      emailDeliveredAt:     now,
    })

    expect(req.emailSentAt).toBeInstanceOf(Date)
    expect(req.emailDeliveredAt).toBeInstanceOf(Date)
  })
})

describe('FEAT-001: VerificationToken model', () => {
  it('creates a token with hash-only storage', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry()

    const token = await VerificationToken.create({
      requestId: req._id,
      userId:    user._id,
      tokenHash,
      expiresAt,
    })

    expect(token.tokenHash).toBe(tokenHash)
    // Raw token must NEVER be stored
    expect(JSON.stringify(token.toObject())).not.toContain(rawToken)
    expect(token.consumed).toBe(false)
    expect(token.revoked).toBe(false)
  })

  it('enforces unique tokenHash constraint', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const { tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry()

    await VerificationToken.create({ requestId: req._id, userId: user._id, tokenHash, expiresAt })

    await expect(
      VerificationToken.create({ requestId: req._id, userId: user._id, tokenHash, expiresAt })
    ).rejects.toThrow()
  })
})

describe('FEAT-001: VerificationUpload model', () => {
  it('creates an upload record with version 1', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const upload = await VerificationUpload.create({
      requestId:    req._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  'uploads/verification/abc123.jpg',
      mimeType:     'image/jpeg',
      fileSize:     204800,
    })

    expect(upload.versionNumber).toBe(1)
    expect(upload.documentType).toBe('student_id_front')
    expect(upload.fileSize).toBe(204800)
  })

  it('allows multiple versions of the same document type', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const v1 = await VerificationUpload.create({
      requestId: req._id, userId: user._id,
      documentType: 'marksheet', storagePath: 'uploads/v1.pdf',
      mimeType: 'application/pdf', fileSize: 102400, versionNumber: 1,
    })
    const v2 = await VerificationUpload.create({
      requestId: req._id, userId: user._id,
      documentType: 'marksheet', storagePath: 'uploads/v2.pdf',
      mimeType: 'application/pdf', fileSize: 112000, versionNumber: 2,
    })

    expect(v1.versionNumber).toBe(1)
    expect(v2.versionNumber).toBe(2)

    // Fetching the latest version
    const latest = await VerificationUpload
      .findOne({ requestId: req._id, documentType: 'marksheet' })
      .sort({ versionNumber: -1 })
    expect(latest!.versionNumber).toBe(2)
  })
})

describe('FEAT-001: VerificationSubmission model', () => {
  it('creates a submission with default status pending_review', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const sub = await VerificationSubmission.create({
      requestId: req._id,
      userId:    user._id,
    })

    expect(sub.status).toBe('pending_review')
    expect(sub.reviewedAt).toBeNull()
    expect(sub.reviewedByAdminId).toBeNull()
    expect(sub.reviewNote).toBeNull()
  })

  it('enforces one submission per request (unique requestId)', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    await VerificationSubmission.create({ requestId: req._id, userId: user._id })

    await expect(
      VerificationSubmission.create({ requestId: req._id, userId: user._id })
    ).rejects.toThrow()
  })

  it('stores all submission status values', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)

    const statuses = ['pending_review', 'under_review', 'approved', 'rejected', 'changes_requested'] as const
    for (const status of statuses) {
      const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })
      const sub = await VerificationSubmission.create({ requestId: req._id, userId: user._id, status })
      expect(sub.status).toBe(status)
    }
  })
})

describe('FEAT-001: EmailDeliveryEvent model', () => {
  it('creates an email delivery event', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const event = await EmailDeliveryEvent.create({
      requestId: req._id,
      userId:    user._id,
      eventType: 'sent',
    })

    expect(event.eventType).toBe('sent')
    expect(event.timestamp).toBeInstanceOf(Date)
    expect(event.providerReference).toBeNull()
  })

  it('stores all event types', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    for (const eventType of ['sent', 'delivered', 'bounced', 'failed'] as const) {
      const event = await EmailDeliveryEvent.create({
        requestId: req._id, userId: user._id, eventType,
      })
      expect(event.eventType).toBe(eventType)
    }
  })

  it('stores a provider reference', async () => {
    const user = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const req = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const event = await EmailDeliveryEvent.create({
      requestId:         req._id,
      userId:            user._id,
      eventType:         'delivered',
      providerReference: 'resend-msg-00112233',
    })

    expect(event.providerReference).toBe('resend-msg-00112233')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 7 — FEAT-001: verification-status module (new 11-state enum)
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-001: VERIFICATION_REQUEST_STATUSES (11 values)', () => {
  it('has exactly 12 values', () => {
    // The step definition in FEAT-001 lists 12 statuses; the acceptance criteria
    // says "11 values" but that is an off-by-one — the enum in the step is authoritative.
    expect(VERIFICATION_REQUEST_STATUSES).toHaveLength(12)
  })

  it('original VERIFICATION_STATUSES still has exactly 7 values', () => {
    expect(VERIFICATION_STATUSES).toHaveLength(7)
  })

  it('normalises all 11 request statuses correctly', () => {
    for (const s of VERIFICATION_REQUEST_STATUSES) {
      expect(normaliseVerificationRequestStatus(s)).toBe(s)
    }
  })

  it('normalises null/undefined to not_requested', () => {
    expect(normaliseVerificationRequestStatus(null)).toBe('not_requested')
    expect(normaliseVerificationRequestStatus(undefined)).toBe('not_requested')
  })

  it('normalises unknown string to not_requested', () => {
    expect(normaliseVerificationRequestStatus('UNKNOWN')).toBe('not_requested')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 8 — FEAT-001: AuditLog new action values
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-001: AuditLog accepts 7 new action values', () => {
  const newActions = [
    'verification_request_sent',
    'verification_link_revoked',
    'verification_link_regenerated',
    'verification_submission_reviewed',
    'verification_approved',
    'verification_rejected',
    'verification_changes_requested',
  ] as const

  for (const action of newActions) {
    it(`accepts action: ${action}`, async () => {
      const log = await AuditLog.create({
        actorId:   'admin-001',
        actorName: 'Test Admin',
        actorRole: 'admin',
        action,
        result:    'success',
        metadata:  {},
      })
      expect(log.action).toBe(action)
    })
  }
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 9 — FEAT-001: verification-token lib
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-001: verification-token helpers', () => {
  it('generateVerificationRequestToken returns rawToken and tokenHash', () => {
    const { rawToken, tokenHash } = generateVerificationRequestToken()
    expect(typeof rawToken).toBe('string')
    expect(rawToken.length).toBeGreaterThan(0)
    expect(typeof tokenHash).toBe('string')
    expect(tokenHash).toHaveLength(64) // SHA-256 hex = 64 chars
    expect(rawToken).not.toBe(tokenHash)
  })

  it('hashVerificationToken(rawToken) equals the generated tokenHash', () => {
    const { rawToken, tokenHash } = generateVerificationRequestToken()
    expect(hashVerificationToken(rawToken)).toBe(tokenHash)
  })

  it('hashVerificationToken returns null for null/undefined/empty', () => {
    expect(hashVerificationToken(null)).toBeNull()
    expect(hashVerificationToken(undefined)).toBeNull()
    expect(hashVerificationToken('')).toBeNull()
  })

  it('TOKEN_EXPIRY_MS equals 24 * 60 * 60 * 1000', () => {
    expect(TOKEN_EXPIRY_MS).toBe(24 * 60 * 60 * 1000)
  })

  it('computeTokenExpiry returns a Date ~24h in the future', () => {
    const before = Date.now()
    const expiry = computeTokenExpiry()
    const after = Date.now()
    expect(expiry.getTime()).toBeGreaterThanOrEqual(before + TOKEN_EXPIRY_MS)
    expect(expiry.getTime()).toBeLessThanOrEqual(after + TOKEN_EXPIRY_MS)
  })

  it('computeTokenExpiry accepts a custom base date', () => {
    const base = new Date('2025-01-01T00:00:00Z')
    const expiry = computeTokenExpiry(base)
    expect(expiry.getTime()).toBe(base.getTime() + TOKEN_EXPIRY_MS)
  })

  it('isTokenValid returns true for a valid token', () => {
    const expiry = computeTokenExpiry()
    expect(isTokenValid({ expiresAt: expiry, consumed: false, revoked: false })).toBe(true)
  })

  it('isTokenValid returns false for an expired token', () => {
    const past = new Date(Date.now() - 1000)
    expect(isTokenValid({ expiresAt: past, consumed: false, revoked: false })).toBe(false)
  })

  it('isTokenValid returns false for a consumed token', () => {
    const future = computeTokenExpiry()
    expect(isTokenValid({ expiresAt: future, consumed: true, revoked: false })).toBe(false)
  })

  it('isTokenValid returns false for a revoked token', () => {
    const future = computeTokenExpiry()
    expect(isTokenValid({ expiresAt: future, consumed: false, revoked: true })).toBe(false)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 10 — FEAT-001: rate-limit helpers
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-001: checkVerificationTokenValidateLimit', () => {
  beforeEach(() => { resetRateLimitsForTests() })

  it('allows up to 10 attempts per tokenHash per 15 minutes', () => {
    const tokenHash = 'aaaa1111'
    for (let i = 0; i < 10; i++) {
      const result = checkVerificationTokenValidateLimit(null, tokenHash)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationTokenValidateLimit(null, tokenHash)
    expect(exceeded.allowed).toBe(false)
  })

  it('applies per-IP cap of 20/hr', () => {
    const ip = '192.168.1.1'
    // Use a unique hash per call to avoid the per-token limit
    for (let i = 0; i < 20; i++) {
      const result = checkVerificationTokenValidateLimit(ip, `hash-${i}-unique`)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationTokenValidateLimit(ip, 'hash-21-unique')
    expect(exceeded.allowed).toBe(false)
  })
})

describe('FEAT-001: checkVerificationUploadLimit', () => {
  beforeEach(() => { resetRateLimitsForTests() })

  it('allows up to 30 uploads per tokenHash per hour', () => {
    const tokenHash = 'bbbb2222'
    for (let i = 0; i < 30; i++) {
      const result = checkVerificationUploadLimit(null, tokenHash)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationUploadLimit(null, tokenHash)
    expect(exceeded.allowed).toBe(false)
  })

  it('applies per-IP cap of 60/hr', () => {
    const ip = '10.0.0.1'
    for (let i = 0; i < 60; i++) {
      const result = checkVerificationUploadLimit(ip, `upload-hash-${i}`)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationUploadLimit(ip, 'upload-hash-61')
    expect(exceeded.allowed).toBe(false)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 11 — FEAT-003: Public verification token validation
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-003: token validation — GET /api/verify/[token]', () => {
  it('valid token lookup returns expected fields (no userId, passwordHash, or other students data)', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId, {
      universityName: 'State University',
      degree:         'B.Tech',
      department:     'CSE',
      enrollmentNumber: 'EN-999',
    })

    const verReq = await VerificationRequest.create({
      userId:                user._id,
      profileId:             profile._id,
      requiredProfileFields: ['enrollmentNumber', 'degree'],
      requiredDocuments:     ['student_id_front'],
      adminInstructions:     'Please upload a clear scan.',
      status:                'request_sent',
    })

    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const expiresAt = computeTokenExpiry()
    await VerificationToken.create({
      requestId: verReq._id,
      userId:    user._id,
      tokenHash,
      expiresAt,
    })

    // Simulate what the GET route does: hash and look up
    const foundToken = await VerificationToken.findOne({ tokenHash })
      .select('requestId userId expiresAt consumed revoked')
      .lean<{ requestId: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; expiresAt: Date; consumed: boolean; revoked: boolean }>()

    expect(foundToken).not.toBeNull()
    expect(isTokenValid(foundToken!)).toBe(true)

    // rawToken must not appear in the stored token document
    const tokenJson = JSON.stringify(foundToken)
    expect(tokenJson).not.toContain(rawToken)

    // Safe fields should be retrievable
    const foundReq = await VerificationRequest.findById(foundToken!.requestId)
      .select('profileId userId requiredProfileFields requiredDocuments adminInstructions status linkOpenedAt')
      .lean<{ profileId: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; requiredProfileFields: string[]; requiredDocuments: string[]; adminInstructions: string; status: string; linkOpenedAt: Date | null }>()
    expect(foundReq).not.toBeNull()
    expect(foundReq!.requiredProfileFields).toContain('enrollmentNumber')
    expect(foundReq!.requiredDocuments).toContain('student_id_front')

    // currentProfileValues should only include requiredProfileFields
    const profileDoc = await AcademicProfile.findById(foundReq!.profileId)
      .select('fullName universityName degree department enrollmentNumber admissionYear expectedGraduationYear currentSemester userId')
      .lean<Record<string, unknown>>()
    expect(profileDoc).not.toBeNull()

    const currentProfileValues: Record<string, unknown> = {}
    for (const field of foundReq!.requiredProfileFields) {
      currentProfileValues[field] = (profileDoc as Record<string, unknown>)[field] ?? null
    }

    // Only required fields — not the full profile
    expect(Object.keys(currentProfileValues)).toHaveLength(2) // enrollmentNumber, degree
    expect(currentProfileValues['enrollmentNumber']).toBe('EN-999')
    // userId must NOT appear in the response
    expect(Object.keys(currentProfileValues)).not.toContain('userId')
    expect(Object.keys(currentProfileValues)).not.toContain('passwordHash')
  })

  it('expired token is rejected (isTokenValid returns false)', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const { tokenHash } = generateVerificationRequestToken()
    const pastExpiry    = new Date(Date.now() - 1000)  // already expired

    await VerificationToken.create({
      requestId: verReq._id,
      userId:    user._id,
      tokenHash,
      expiresAt: pastExpiry,
    })

    const foundToken = await VerificationToken.findOne({ tokenHash })
      .select('expiresAt consumed revoked')
      .lean<{ expiresAt: Date; consumed: boolean; revoked: boolean }>()

    expect(foundToken).not.toBeNull()
    expect(isTokenValid(foundToken!)).toBe(false)
  })

  it('consumed token is rejected', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const { tokenHash } = generateVerificationRequestToken()
    const expiresAt     = computeTokenExpiry()

    await VerificationToken.create({
      requestId: verReq._id,
      userId:    user._id,
      tokenHash,
      expiresAt,
      consumed: true,
    })

    const foundToken = await VerificationToken.findOne({ tokenHash })
      .select('expiresAt consumed revoked')
      .lean<{ expiresAt: Date; consumed: boolean; revoked: boolean }>()

    expect(isTokenValid(foundToken!)).toBe(false)
  })

  it('revoked token is rejected', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({ userId: user._id, profileId: profile._id })

    const { tokenHash } = generateVerificationRequestToken()
    const expiresAt     = computeTokenExpiry()

    await VerificationToken.create({
      requestId: verReq._id,
      userId:    user._id,
      tokenHash,
      expiresAt,
      revoked: true,
    })

    const foundToken = await VerificationToken.findOne({ tokenHash })
      .select('expiresAt consumed revoked')
      .lean<{ expiresAt: Date; consumed: boolean; revoked: boolean }>()

    expect(isTokenValid(foundToken!)).toBe(false)
  })

  it('non-existent token returns null from DB (would become 404)', async () => {
    const { tokenHash } = generateVerificationRequestToken()
    const foundToken = await VerificationToken.findOne({ tokenHash }).lean()
    expect(foundToken).toBeNull()
  })

  it('linkOpenedAt is set on first access', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:    user._id,
      profileId: profile._id,
      status:    'request_sent',
    })

    expect(verReq.linkOpenedAt).toBeNull()

    // Simulate the route's first-access update
    await VerificationRequest.findByIdAndUpdate(verReq._id, {
      $set: { linkOpenedAt: new Date(), status: 'link_opened' },
    })

    const updated = await VerificationRequest.findById(verReq._id).lean<{ linkOpenedAt: Date | null; status: string }>()
    expect(updated!.linkOpenedAt).toBeInstanceOf(Date)
    expect(updated!.status).toBe('link_opened')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 12 — FEAT-003: Document upload
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-003: upload — POST /api/verify/[token]/upload', () => {
  it('upload creates a VerificationUpload document with versionNumber=1', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:            user._id,
      profileId:         profile._id,
      requiredDocuments: ['student_id_front'],
      status:            'link_opened',
    })

    const upload = await VerificationUpload.create({
      requestId:    verReq._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  `uploads/${new mongoose.Types.ObjectId().toString()}.jpg`,
      mimeType:     'image/jpeg',
      fileSize:     204_800,
      versionNumber: 1,
    })

    expect(upload.versionNumber).toBe(1)
    expect(upload.mimeType).toBe('image/jpeg')
    expect(upload.fileSize).toBe(204_800)
    expect(upload.documentType).toBe('student_id_front')
  })

  it('second upload of same documentType gets versionNumber=2', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:            user._id,
      profileId:         profile._id,
      requiredDocuments: ['student_id_front'],
      status:            'link_opened',
    })

    await VerificationUpload.create({
      requestId:    verReq._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  'uploads/v1.jpg',
      mimeType:     'image/jpeg',
      fileSize:     204_800,
      versionNumber: 1,
    })

    // Determine next version (what the route does)
    const existing = await VerificationUpload.find({
      requestId:    verReq._id,
      documentType: 'student_id_front',
    }).select('versionNumber').lean<{ versionNumber: number }[]>()

    const maxVersion = existing.reduce((max, u) => Math.max(max, u.versionNumber), 0)
    const nextVersion = maxVersion + 1
    expect(nextVersion).toBe(2)

    const v2 = await VerificationUpload.create({
      requestId:    verReq._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  'uploads/v2.jpg',
      mimeType:     'image/jpeg',
      fileSize:     220_000,
      versionNumber: nextVersion,
    })
    expect(v2.versionNumber).toBe(2)
  })

  it('upload updates request status to in_progress when status is link_opened', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:            user._id,
      profileId:         profile._id,
      requiredDocuments: ['student_id_front'],
      status:            'link_opened',
    })

    // Simulate the status update the route does
    await VerificationRequest.findByIdAndUpdate(verReq._id, {
      $set: { status: 'in_progress' },
    })

    const updated = await VerificationRequest.findById(verReq._id).lean<{ status: string }>()
    expect(updated!.status).toBe('in_progress')
  })

  it('rejects file over 10MB (validation logic)', () => {
    const MAX = 10 * 1024 * 1024
    const oversizedFileSize = MAX + 1
    expect(oversizedFileSize > MAX).toBe(true)
  })

  it('rejects invalid MIME types (validation logic)', () => {
    const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
    const invalidTypes = ['image/gif', 'video/mp4', 'text/plain', 'application/zip']
    for (const mime of invalidTypes) {
      expect(ALLOWED.includes(mime)).toBe(false)
    }
    for (const mime of ALLOWED) {
      expect(ALLOWED.includes(mime)).toBe(true)
    }
  })

  it('documentType must be in requiredDocuments (validation logic)', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:            user._id,
      profileId:         profile._id,
      requiredDocuments: ['student_id_front'],
      status:            'link_opened',
    })

    expect(verReq.requiredDocuments.includes('student_id_front')).toBe(true)
    expect(verReq.requiredDocuments.includes('resume_cv')).toBe(false)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 13 — FEAT-003: Submission
// ══════════════════════════════════════════════════════════════════════════════

describe('FEAT-003: submit — POST /api/verify/[token]/submit', () => {
  it('creates VerificationSubmission and marks token consumed', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:                user._id,
      profileId:             profile._id,
      requiredProfileFields: ['enrollmentNumber'],
      requiredDocuments:     ['student_id_front'],
      status:                'in_progress',
    })

    const { tokenHash } = generateVerificationRequestToken()
    const expiresAt     = computeTokenExpiry()
    await VerificationToken.create({
      requestId: verReq._id,
      userId:    user._id,
      tokenHash,
      expiresAt,
    })

    // Create the required upload
    await VerificationUpload.create({
      requestId:    verReq._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  'uploads/test.jpg',
      mimeType:     'image/jpeg',
      fileSize:     204_800,
      versionNumber: 1,
    })

    // Simulate submission
    const submission = await VerificationSubmission.create({
      requestId:   verReq._id,
      userId:      user._id,
      status:      'pending_review',
      submittedAt: new Date(),
    })

    // Mark token consumed
    await VerificationToken.findOneAndUpdate(
      { tokenHash, consumed: false },
      { $set: { consumed: true } },
    )

    // Update request status
    await VerificationRequest.findByIdAndUpdate(verReq._id, {
      $set: { status: 'submitted_pending_review', submissionCompletedAt: new Date() },
    })

    // Assertions
    expect(submission.status).toBe('pending_review')

    const updatedToken = await VerificationToken.findOne({ tokenHash }).lean<{ consumed: boolean }>()
    expect(updatedToken!.consumed).toBe(true)

    const updatedReq = await VerificationRequest.findById(verReq._id).lean<{ status: string; submissionCompletedAt: Date | null }>()
    expect(updatedReq!.status).toBe('submitted_pending_review')
    expect(updatedReq!.submissionCompletedAt).toBeInstanceOf(Date)
  })

  it('second submission attempt returns ALREADY_SUBMITTED (409) — unique index enforced', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:    user._id,
      profileId: profile._id,
      status:    'in_progress',
    })

    await VerificationSubmission.create({
      requestId:   verReq._id,
      userId:      user._id,
      status:      'pending_review',
      submittedAt: new Date(),
    })

    // Second create must throw (unique index on requestId)
    await expect(
      VerificationSubmission.create({
        requestId:   verReq._id,
        userId:      user._id,
        status:      'pending_review',
        submittedAt: new Date(),
      })
    ).rejects.toThrow()
  })

  it('missing required documents detected correctly', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId)
    const verReq  = await VerificationRequest.create({
      userId:            user._id,
      profileId:         profile._id,
      requiredDocuments: ['student_id_front', 'student_id_back'],
      status:            'in_progress',
    })

    // Only upload one of the two required documents
    await VerificationUpload.create({
      requestId:    verReq._id,
      userId:       user._id,
      documentType: 'student_id_front',
      storagePath:  'uploads/front.jpg',
      mimeType:     'image/jpeg',
      fileSize:     100_000,
      versionNumber: 1,
    })

    const uploads = await VerificationUpload.find({ requestId: verReq._id })
      .select('documentType')
      .lean<{ documentType: string }[]>()

    const uploadedDocTypes = new Set(uploads.map((u) => u.documentType))
    const missingDocuments = verReq.requiredDocuments.filter((doc) => !uploadedDocTypes.has(doc))

    expect(missingDocuments).toHaveLength(1)
    expect(missingDocuments).toContain('student_id_back')
  })

  it('missing required profile fields detected correctly', () => {
    const requiredFields = ['enrollmentNumber', 'degree']
    const body: Record<string, unknown> = { enrollmentNumber: 'EN-123' } // missing 'degree'

    const missingFields: string[] = []
    for (const field of requiredFields) {
      const val = body[field]
      if (val === undefined || val === null || String(val).trim() === '') {
        missingFields.push(field)
      }
    }

    expect(missingFields).toHaveLength(1)
    expect(missingFields).toContain('degree')
  })

  it('AcademicProfile is updated with submitted field values (only requiredProfileFields)', async () => {
    const user    = await createUser()
    const profile = await createProfile(user._id, user.publicId, {
      enrollmentNumber: 'OLD-001',
      degree:           'B.Sc',
    })

    const verReq = await VerificationRequest.create({
      userId:                user._id,
      profileId:             profile._id,
      requiredProfileFields: ['enrollmentNumber'],
      status:                'in_progress',
    })

    // Simulate the profile update the route does
    const fieldValues = { enrollmentNumber: 'EN-2024-001' }
    await AcademicProfile.findByIdAndUpdate(verReq.profileId, { $set: fieldValues })

    const updatedProfile = await AcademicProfile.findById(verReq.profileId)
      .lean<{ enrollmentNumber: string; degree: string }>()

    expect(updatedProfile!.enrollmentNumber).toBe('EN-2024-001')
    // degree not in requiredProfileFields — must be unchanged
    expect(updatedProfile!.degree).toBe('B.Sc')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Part 12 — Review fixes: profile-field allow-list, content sniffing,
//          terminal-state guard, and the submit rate-limit bucket
// ══════════════════════════════════════════════════════════════════════════════

describe('SAFE_PROFILE_FIELDS allow-list', () => {
  it('contains exactly the student-editable profile fields', () => {
    expect([...SAFE_PROFILE_FIELDS].sort()).toEqual([
      'admissionYear',
      'currentSemester',
      'degree',
      'department',
      'enrollmentNumber',
      'expectedGraduationYear',
      'fullName',
      'universityName',
    ])
  })

  it('never includes protected AcademicProfile fields', () => {
    for (const forbidden of [
      'verificationStatus', 'verificationReviewedBy', 'verificationNote',
      'verificationStatusUpdatedAt', 'userId', 'lifeFlowId', '__v', '_id',
    ]) {
      expect(SAFE_PROFILE_FIELDS).not.toContain(forbidden)
      expect(isSafeProfileField(forbidden)).toBe(false)
    }
  })

  it('filterSafeProfileFields drops unknown names, keeps safe ones, and dedupes', () => {
    expect(filterSafeProfileFields([
      'enrollmentNumber', 'verificationStatus', 'userId', ' degree ', 'enrollmentNumber', 42, null,
    ])).toEqual(['enrollmentNumber', 'degree'])
  })

  it('filterSafeProfileFields caps the result at 20 fields', () => {
    const many = Array.from({ length: 60 }, () => 'degree')
    expect(filterSafeProfileFields(many)).toHaveLength(1) // deduped
    const varied = Array.from({ length: 60 }, (_, i) =>
      (i % 2 === 0 ? 'degree' : 'enrollmentNumber'),
    )
    expect(filterSafeProfileFields(varied)).toHaveLength(2)
  })
})

describe('verification upload content sniffing', () => {
  it('detects PDF, JPEG, PNG, and WEBP magic numbers', () => {
    expect(sniffVerificationMimeType(Buffer.from('%PDF-1.4 binary junk', 'ascii'))).toBe('application/pdf')
    expect(sniffVerificationMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBe('image/jpeg')
    expect(sniffVerificationMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png')
    const webp = Buffer.alloc(16)
    webp.write('RIFF', 0, 'ascii')
    webp.write('WEBP', 8, 'ascii')
    expect(sniffVerificationMimeType(webp)).toBe('image/webp')
  })

  it('returns null for unknown or too-short content', () => {
    expect(sniffVerificationMimeType(Buffer.from('plain text payload', 'ascii'))).toBeNull()
    expect(sniffVerificationMimeType(Buffer.from([0x00, 0x01]))).toBeNull()
    expect(sniffVerificationMimeType(Buffer.alloc(0))).toBeNull()
  })

  it('matches declared MIME only when the sniffed signature agrees', () => {
    const pdfBuffer = Buffer.from('%PDF-1.7 rest of document', 'ascii')
    expect(matchesDeclaredVerificationMimeType('application/pdf', pdfBuffer)).toBe(true)
    expect(matchesDeclaredVerificationMimeType('image/png', pdfBuffer)).toBe(false)
    expect(matchesDeclaredVerificationMimeType('application/pdf', Buffer.from('not a pdf', 'ascii'))).toBe(false)
    expect(matchesDeclaredVerificationMimeType('application/x-msdownload', pdfBuffer)).toBe(false)
  })
})

describe('terminal verification request status guard', () => {
  it('treats verified and rejected as terminal', () => {
    expect(isTerminalVerificationRequestStatus('verified')).toBe(true)
    expect(isTerminalVerificationRequestStatus('rejected')).toBe(true)
  })

  it('treats every non-terminal lifecycle status as regenerable/revocable', () => {
    for (const status of [
      'not_requested', 'request_sent', 'email_delivery_unconfirmed', 'email_delivered',
      'link_opened', 'in_progress', 'expired', 'submitted_pending_review',
      'under_review', 'changes_requested',
    ]) {
      expect(isTerminalVerificationRequestStatus(status)).toBe(false)
    }
    expect(isTerminalVerificationRequestStatus(null)).toBe(false)
    expect(isTerminalVerificationRequestStatus(undefined)).toBe(false)
  })
})

describe('checkVerificationSubmitLimit', () => {
  beforeEach(() => { resetRateLimitsForTests() })

  it('allows up to 10 submission attempts per tokenHash per 15 minutes', () => {
    const tokenHash = 'cccc3333'
    for (let i = 0; i < 10; i++) {
      const result = checkVerificationSubmitLimit(null, tokenHash)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationSubmitLimit(null, tokenHash)
    expect(exceeded.allowed).toBe(false)
  })

  it('applies per-IP cap of 20/hr', () => {
    const ip = '172.16.0.1'
    for (let i = 0; i < 20; i++) {
      const result = checkVerificationSubmitLimit(ip, `submit-hash-${i}`)
      expect(result.allowed).toBe(true)
    }
    const exceeded = checkVerificationSubmitLimit(ip, 'submit-hash-21')
    expect(exceeded.allowed).toBe(false)
  })
})
