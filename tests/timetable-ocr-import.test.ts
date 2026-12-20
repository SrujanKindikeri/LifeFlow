import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import User from '@/models/User'
import VaultFolder from '@/models/VaultFolder'
import VaultDocument from '@/models/VaultDocument'
import AcademicTimetableImage from '@/models/AcademicTimetableImage'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import { extractTimetableFromImage, parseTimetableFromOcrText } from '@/lib/academic/timetable-ai'
import {
  createTimetableEntryWithCalendar,
  findSameDayTimetableOverlap,
} from '@/lib/academic/timetable-server'
import {
  cleanupAbandonedTimetableUploads,
  cleanupTemporaryTimetableImage,
} from '@/lib/academic/timetable-cleanup'
import { detectTimetableConflicts } from '@/lib/academic/timetable'
import { validateVaultUploadFile } from '@/lib/vault/validation'

let mongoServer: MongoMemoryServer | null = null

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

describe('LifeFlow — Timetable Image OCR Parser, Lifecycle & Cleanup', () => {
  it('extracts LPU-style Monday-Friday timetable slots independently and omits breaks', () => {
    const sampleOcr = [
      'Monday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Tuesday',
      '12:30-13:30 Break',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Wednesday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Thursday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Friday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
    ].join('\n')

    const parsed = parseTimetableFromOcrText(sampleOcr)
    expect(parsed).toHaveLength(20)
    expect(parsed[0]).toMatchObject({
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '13:30',
      endTime: '14:20',
      roomNumber: '38-914',
      classType: 'L',
      subjectCode: 'PEPS30',
      groupCode: '9W056',
      needsReview: false,
    })
    expect(parsed[3]).toMatchObject({
      dayOfWeek: 1,
      startTime: '16:00',
      endTime: '16:50',
      roomNumber: '38-915',
      subjectCode: 'PETS64',
    })
    expect(parsed.some((e) => e.subjectName.toLowerCase().includes('break'))).toBe(false)
  })

  it('flags unclear entries, detects overlaps/duplicates, accepts WEBP, and returns failed status when 0 classes detected', async () => {
    const unclear = parseTimetableFromOcrText('Monday\n09:00-10:00 ???')
    expect(unclear).toHaveLength(1)
    expect(unclear[0].needsReview).toBe(true)

    const conflicts = detectTimetableConflicts([
      {
        id: '1',
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:00',
        endTime: '10:00',
        subjectCode: 'CS101',
        classType: 'L',
      },
      {
        id: '2',
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:30',
        endTime: '10:30',
        subjectCode: 'MA101',
        classType: 'L',
      },
    ])
    expect(conflicts.overlaps).toHaveLength(1)

    const webpBuf = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1')
    const validated = validateVaultUploadFile('timetable.webp', webpBuf, 'image/webp')
    expect(validated.extension).toBe('webp')
    expect(validated.mimeType).toBe('image/webp')

    // Never report success when 0 classes detected / AI unavailable
    const failedExtract = await extractTimetableFromImage({
      userId: '507f1f77bcf86cd799439011',
      filename: 'empty.png',
      mimeType: 'image/png',
      buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
    })
    expect(failedExtract.entries).toHaveLength(0)
    expect(failedExtract.aiStatus).toBe('failed')
  })

  it('cleans up temporary images safely per user after save and retention expiry while preserving saved timetable entries', async () => {
    const u1 = await User.create({
      publicId: 'LF-TT1',
      name: 'Owner',
      email: 'tt-owner@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
    })
    const u2 = await User.create({
      publicId: 'LF-TT2',
      name: 'Other',
      email: 'tt-other@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
    })

    const folder = await VaultFolder.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      name: 'Academic Timetable Images',
    })

    const vDoc1 = await VaultDocument.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      folderId: folder._id,
      title: 'Timetable: temp1.png',
      originalFilename: 'temp1.png',
      mimeType: 'image/png',
      extension: 'png',
      sizeBytes: 128,
      encryptedSizeBytes: 144,
      checksumSha256: 'a'.repeat(64),
      storageProvider: 'local',
      storageKey: 'nonexistent-test-key-1',
      wrappedDek: 'wrapped',
    })
    const img1 = await AcademicTimetableImage.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      vaultDocumentId: vDoc1._id,
      filename: 'temp1.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      sha256: 'a'.repeat(64),
      aiProvider: 'test',
      aiStatus: 'failed',
      extractedCount: 0,
    })

    // Saved timetable entry must remain intact after temp cleanup
    const savedEntry = await AcademicTimetableEntry.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '09:00',
      endTime: '10:00',
      subjectCode: 'CS101',
      subjectName: 'Intro to CS',
      classType: 'L',
    })

    // Cross-user cleanup is blocked
    const crossUser = await cleanupTemporaryTimetableImage({
      userId: u2._id.toString(),
      imageId: img1._id.toString(),
    })
    expect(crossUser.deleted).toBe(false)
    expect(await AcademicTimetableImage.findById(img1._id)).not.toBeNull()

    // Owner cleanup deletes temp image + VaultDocument, preserves saved entry
    const ownerClean = await cleanupTemporaryTimetableImage({
      userId: u1._id.toString(),
      imageId: img1._id.toString(),
    })
    expect(ownerClean.deleted).toBe(true)
    expect(await AcademicTimetableImage.findById(img1._id)).toBeNull()
    expect(await VaultDocument.findById(vDoc1._id)).toBeNull()
    expect(await AcademicTimetableEntry.findById(savedEntry._id)).not.toBeNull()

    // Abandoned upload older than retentionHours is cleaned; fresh upload is kept
    const oldDoc = await VaultDocument.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      folderId: folder._id,
      title: 'Timetable: stale.png',
      originalFilename: 'stale.png',
      mimeType: 'image/png',
      extension: 'png',
      sizeBytes: 128,
      encryptedSizeBytes: 144,
      checksumSha256: 'b'.repeat(64),
      storageProvider: 'local',
      storageKey: 'nonexistent-test-key-2',
      wrappedDek: 'wrapped',
    })
    const staleImg = await AcademicTimetableImage.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      vaultDocumentId: oldDoc._id,
      filename: 'stale.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      sha256: 'b'.repeat(64),
      aiProvider: 'test',
      aiStatus: 'needs_review',
      extractedCount: 0,
    })
    await AcademicTimetableImage.collection.updateOne(
      { _id: staleImg._id },
      { $set: { createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000) } },
    )

    const freshDoc = await VaultDocument.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      folderId: folder._id,
      title: 'Timetable: fresh.png',
      originalFilename: 'fresh.png',
      mimeType: 'image/png',
      extension: 'png',
      sizeBytes: 128,
      encryptedSizeBytes: 144,
      checksumSha256: 'c'.repeat(64),
      storageProvider: 'local',
      storageKey: 'nonexistent-test-key-3',
      wrappedDek: 'wrapped',
    })
    const freshImg = await AcademicTimetableImage.create({
      userId: u1._id,
      lifeFlowId: u1.publicId,
      vaultDocumentId: freshDoc._id,
      filename: 'fresh.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      sha256: 'c'.repeat(64),
      aiProvider: 'test',
      aiStatus: 'needs_review',
      extractedCount: 0,
    })

    const retRes = await cleanupAbandonedTimetableUploads({ retentionHours: 24 })
    expect(retRes.cleanedCount).toBe(1)
    expect(await AcademicTimetableImage.findById(staleImg._id)).toBeNull()
    expect(await AcademicTimetableImage.findById(freshImg._id)).not.toBeNull()
  })

  it('supports repeating one class across Mon-Fri, same time on different days, same-day overlap blocking, and independent single-day edit/delete', async () => {
    const user = await User.create({
      publicId: 'LF-REPEAT1',
      name: 'Repeat Tester',
      email: 'repeat-tester@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
    })
    const userId = user._id.toString()

    // 1. Create PEPS30 at 13:30-14:20 across Mon..Fri (days 1..5)
    for (const day of [1, 2, 3, 4, 5]) {
      const overlap = await findSameDayTimetableOverlap({
        userId,
        dayOfWeek: day,
        startTime: '13:30',
        endTime: '14:20',
      })
      expect(overlap).toBeNull()
      const created = await createTimetableEntryWithCalendar({
        userId,
        lifeFlowId: user.publicId,
        dayOfWeek: day,
        startTime: '13:30',
        endTime: '14:20',
        subjectCode: 'PEPS30',
        subjectName: 'Soft Skills',
        roomNumber: '38-914',
      })
      expect(created.created).toBe(true)
    }

    // 2. Different class at identical time (13:30-14:20) on Saturday (day 6) is allowed
    const satOverlap = await findSameDayTimetableOverlap({
      userId,
      dayOfWeek: 6,
      startTime: '13:30',
      endTime: '14:20',
    })
    expect(satOverlap).toBeNull()
    await createTimetableEntryWithCalendar({
      userId,
      lifeFlowId: user.publicId,
      dayOfWeek: 6,
      startTime: '13:30',
      endTime: '14:20',
      subjectCode: 'LAB101',
      subjectName: 'Saturday Lab',
    })

    // 3. Same-day overlap on Monday (13:45-14:30) is detected without overwriting PEPS30
    const monOverlap = await findSameDayTimetableOverlap({
      userId,
      dayOfWeek: 1,
      startTime: '13:45',
      endTime: '14:30',
    })
    expect(monOverlap).not.toBeNull()
    expect(monOverlap?.subjectCode).toBe('PEPS30')

    // 4. Edit Monday entry independently; delete Wednesday entry without removing other days
    const monEntry = await AcademicTimetableEntry.findOne({ userId, dayOfWeek: 1, subjectCode: 'PEPS30' })
    expect(monEntry).not.toBeNull()
    await AcademicTimetableEntry.updateOne({ _id: monEntry!._id }, { $set: { roomNumber: '38-999' } })
    await AcademicTimetableEntry.deleteOne({ userId, dayOfWeek: 3, subjectCode: 'PEPS30' })

    const remainingPeps = await AcademicTimetableEntry.find({ userId, subjectCode: 'PEPS30' }).sort({ dayOfWeek: 1 }).lean()
    expect(remainingPeps.map((e) => e.dayOfWeek)).toEqual([1, 2, 4, 5])
    expect(remainingPeps.find((e) => e.dayOfWeek === 1)?.roomNumber).toBe('38-999')
    expect(remainingPeps.find((e) => e.dayOfWeek === 2)?.roomNumber).toBe('38-914')
  })
})
