import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import { detectTimetableConflicts, normalizeClassType } from '@/lib/academic/timetable'
import { clearSemesterTimetable, createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import { cleanupTemporaryTimetableImage } from '@/lib/academic/timetable-cleanup'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AcademicTimetableImage from '@/models/AcademicTimetableImage'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import Notification from '@/models/Notification'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const confirmEntrySchema = z.object({
  dayOfWeek: z.union([z.number().int().min(0).max(6), z.string().min(1)]),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid startTime (HH:MM)'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid endTime (HH:MM)'),
  subjectCode: z.string().trim().max(32).optional().default(''),
  subjectName: z.string().trim().max(140).optional().default(''),
  roomNumber: z.string().trim().max(60).optional().default(''),
  facultyName: z.string().trim().max(120).optional().default(''),
  credits: z.number().min(0).max(30).nullable().optional().default(null),
  classType: z.string().trim().max(12).optional().default('L'),
  groupCode: z.string().trim().max(40).optional().default(''),
  academicTerm: z.string().trim().max(80).optional().default(''),
  activeStartDate: z.string().trim().max(10).optional().default(''),
  activeEndDate: z.string().trim().max(10).optional().default(''),
  confidence: z.number().min(0).max(1).optional().default(1),
})

const confirmPayloadSchema = z.object({
  semesterId: z.string().optional().nullable(),
  imageId: z.string().optional().nullable(),
  replaceExisting: z.boolean().optional().default(false),
  entries: z.array(confirmEntrySchema).min(1, 'At least one class entry is required').max(120),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = confirmPayloadSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { semesterId, imageId, replaceExisting, entries } = parsed.data

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    let resolvedSemesterId: string | null = null
    if (semesterId && isValidObjectId(semesterId)) {
      const sem = await AcademicSemester.findOne({ _id: semesterId, userId: auth.userId }).lean()
      if (!sem) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
      resolvedSemesterId = semesterId
    } else {
      const activeSem = await AcademicSemester.findOne({ userId: auth.userId, isActive: true }).lean()
      if (activeSem) resolvedSemesterId = String(activeSem._id)
    }

    let sourceFilename: string | undefined
    if (imageId && isValidObjectId(imageId)) {
      const img = await AcademicTimetableImage.findOne({ _id: imageId, userId: auth.userId })
      if (!img) return NextResponse.json({ error: 'Timetable image not found' }, { status: 404 })
      sourceFilename = img.filename
      img.confirmedAt = new Date()
      img.aiStatus = 'extracted'
      await img.save()
    }

    if (replaceExisting && resolvedSemesterId) {
      await clearSemesterTimetable({ userId: auth.userId, semesterId: resolvedSemesterId })
    }

    // Match & auto-populate Semester Subjects without overwriting existing records
    let subjectsCreatedCount = 0
    let subjectsMatchedCount = 0
    const subjectsNeedingCredits: Array<{ _id: string; code: string; name: string }> = []
    const subjectIdByCode = new Map<string, string>()

    if (resolvedSemesterId) {
      const existingSubjects = await AcademicSubject.find({
        userId: auth.userId,
        semesterId: resolvedSemesterId,
      }).lean()

      const byCode = new Map(existingSubjects.map((s) => [s.code.trim().toUpperCase(), s]))
      const byName = new Map(existingSubjects.map((s) => [s.name.trim().toLowerCase(), s]))

      for (const item of entries) {
        const code =
          item.subjectCode.trim().toUpperCase() ||
          item.subjectName.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() ||
          'CLASS'
        if (subjectIdByCode.has(code)) continue

        const existing =
          byCode.get(code) ??
          (item.subjectName.trim() ? byName.get(item.subjectName.trim().toLowerCase()) : undefined)

        if (existing) {
          subjectIdByCode.set(code, String(existing._id))
          subjectsMatchedCount++
          continue
        }

        const hasCredits = typeof item.credits === 'number' && Number.isFinite(item.credits) && item.credits > 0
        const createdSub = await AcademicSubject.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          semesterId: resolvedSemesterId,
          name: item.subjectName.trim() || code,
          code,
          subjectType: item.classType.toUpperCase() === 'P' ? 'lab' : 'core',
          credits: hasCredits ? item.credits! : 0,
          facultyName: item.facultyName.trim() || undefined,
          status: 'active',
        })
        subjectIdByCode.set(code, String(createdSub._id))
        byCode.set(code, createdSub.toObject())
        subjectsCreatedCount++
        if (!hasCredits) {
          subjectsNeedingCredits.push({
            _id: String(createdSub._id),
            code: createdSub.code,
            name: createdSub.name,
          })
        }
      }
    }

    let createdCount = 0
    let skippedDuplicateCount = 0

    for (const item of entries) {
      const code =
        item.subjectCode.trim().toUpperCase() ||
        item.subjectName.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() ||
        'CLASS'

      const res = await createTimetableEntryWithCalendar({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        semesterId: resolvedSemesterId,
        subjectId: subjectIdByCode.get(code) ?? null,
        dayOfWeek: item.dayOfWeek,
        startTime: item.startTime,
        endTime: item.endTime,
        subjectCode: code,
        subjectName: item.subjectName || undefined,
        roomNumber: item.roomNumber || undefined,
        facultyName: item.facultyName || undefined,
        academicTerm: item.academicTerm || undefined,
        activeStartDate: item.activeStartDate || undefined,
        activeEndDate: item.activeEndDate || undefined,
        classType: item.classType,
        groupCode: item.groupCode || undefined,
        sourceDocumentId: imageId ?? undefined,
        sourceFilename,
        extractionConfidence: item.confidence,
      })

      if (res.created) createdCount++
      else if (res.skippedDuplicate) skippedDuplicateCount++
    }

    const filter: Record<string, unknown> = { userId: auth.userId }
    if (resolvedSemesterId) filter.semesterId = resolvedSemesterId
    const savedRows = await AcademicTimetableEntry.find(filter)
      .sort({ dayOfWeek: 1, startTime: 1 })
      .lean()
    const serialized = savedRows.map(serializeDoc)

    const conflicts = detectTimetableConflicts(
      serialized.map((e) => ({
        id: String(e._id),
        dayOfWeek: Number(e.dayOfWeek),
        dayName: String(e.dayName),
        startTime: String(e.startTime),
        endTime: String(e.endTime),
        subjectCode: String(e.subjectCode),
        subjectName: e.subjectName ? String(e.subjectName) : undefined,
        roomNumber: e.roomNumber ? String(e.roomNumber) : undefined,
        classType: normalizeClassType(e.classType),
        groupCode: e.groupCode ? String(e.groupCode) : undefined,
      })),
    )

    if (conflicts.overlaps.length > 0 || conflicts.duplicates.length > 0 || createdCount > 0) {
      const userDoc = await User.findById(auth.userId).select('notificationPreferences').lean()
      if (userDoc?.notificationPreferences?.academicTimetableChanges !== false && conflicts.overlaps.length > 0) {
        await Notification.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: 'Timetable Conflict Detected',
          message: `${conflicts.overlaps.length} overlapping class slot(s) found in your updated timetable.`,
          type: 'reminder',
          idempotencyKey: `tt_conflict_${auth.userId}_${Date.now()}`,
          deepLink: '/app/academic?module=manager',
          read: false,
        }).catch(() => undefined)
      }
    }

    let cleanedUpTempImage = false
    if (imageId && isValidObjectId(imageId)) {
      const cleanupRes = await cleanupTemporaryTimetableImage({
        userId: auth.userId,
        imageId,
      }).catch(() => ({ deleted: false }))
      cleanedUpTempImage = cleanupRes.deleted
    }

    return NextResponse.json(
      {
        createdCount,
        skippedDuplicateCount,
        subjectsCreatedCount,
        subjectsMatchedCount,
        subjectsNeedingCredits,
        cleanedUpTempImage,
        entries: serialized,
        conflicts,
      },
      { status: 201 },
    )
  } catch (err) {
    if (err instanceof Error && /Invalid|Start time/.test(err.message)) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleApiAuthError(err)
  }
}
