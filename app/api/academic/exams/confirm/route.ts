import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc, syncAcademicCalendarEvent } from '@/lib/academic/server'
import AcademicExam from '@/models/AcademicExam'
import AcademicSemester from '@/models/AcademicSemester'

export const dynamic = 'force-dynamic'

const confirmExamItemSchema = z.object({
  subjectId: z.string().optional().nullable(),
  subjectCode: z.string().trim().max(32).optional().default(''),
  subjectName: z.string().trim().max(140).optional().default(''),
  examName: z.string().trim().min(1, 'Exam name is required').max(160),
  examType: z
    .enum([
      'internal',
      'semester',
      'competitive',
      'certification',
      'midterm',
      'final',
      'quiz',
      'practical',
      'viva',
      'entrance',
      'other',
    ])
    .optional()
    .default('semester'),
  examTypeLabel: z.string().trim().max(100).optional().default(''),
  examCategory: z.enum(['regular', 'reappear', 'improvement', 'backlog', 'other']).optional().default('regular'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid exam date (YYYY-MM-DD)'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal('')).default(''),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional().or(z.literal('')).default(''),
  durationMinutes: z.number().int().min(5).max(720).optional().default(120),
  location: z.string().trim().max(160).optional().default(''),
  mode: z.enum(['offline', 'online']).optional().default('offline'),
  eligibilityStatus: z.enum(['allowed', 'not_allowed', 'awaited', 'unknown']).optional().default('unknown'),
  eligibilitySource: z.string().trim().max(120).optional().default(''),
  instructionStatus: z.enum(['available', 'awaited']).optional().default('awaited'),
  instructions: z.string().trim().max(1500).optional().default(''),
  reminderOffsetsMinutes: z.array(z.number().int().min(5).max(10080)).max(10).optional().default([1440, 60, 30]),
})

const confirmExamsPayloadSchema = z.object({
  semesterId: z.string().min(1, 'semesterId is required'),
  sourcePdfVaultDocumentId: z.string().optional().nullable(),
  sourceFilename: z.string().max(220).optional().default(''),
  exams: z.array(confirmExamItemSchema).min(1, 'At least one exam is required').max(60),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = confirmExamsPayloadSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { semesterId, sourcePdfVaultDocumentId, sourceFilename, exams } = parsed.data
    if (!isValidObjectId(semesterId)) {
      return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const sem = await AcademicSemester.findOne({ _id: semesterId, userId: auth.userId }).lean()
    if (!sem) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })

    const existingExams = await AcademicExam.find({ userId: auth.userId, semesterId }).lean()

    let createdCount = 0
    let skippedDuplicateCount = 0
    const createdDocs = []

    for (const item of exams) {
      const codeUpper = item.subjectCode.trim().toUpperCase()
      const isDuplicate = existingExams.some(
        (ex) =>
          ex.date === item.date &&
          (ex.startTime || '') === (item.startTime || '') &&
          ((codeUpper && ex.subjectCode?.toUpperCase() === codeUpper) ||
            ex.examName.trim().toLowerCase() === item.examName.trim().toLowerCase()),
      )

      if (isDuplicate) {
        skippedDuplicateCount++
        continue
      }

      const linkedCalendarEventId = await syncAcademicCalendarEvent({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        title: `Exam: ${item.examName}`,
        description: [item.examTypeLabel || item.examType, item.examCategory, item.instructions]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 450),
        category: 'deadline',
        date: item.date,
        startTime: item.startTime || undefined,
        durationMinutes: item.durationMinutes,
        location: item.location || undefined,
      })

      const created = await AcademicExam.create({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        semesterId,
        subjectId: item.subjectId && isValidObjectId(item.subjectId) ? item.subjectId : null,
        subjectCode: codeUpper || undefined,
        subjectName: item.subjectName || undefined,
        examName: item.examName,
        examType: item.examType,
        examTypeLabel: item.examTypeLabel || undefined,
        examCategory: item.examCategory,
        examStatus: 'upcoming',
        date: item.date,
        startTime: item.startTime || undefined,
        endTime: item.endTime || undefined,
        durationMinutes: item.durationMinutes,
        location: item.location || undefined,
        mode: item.mode,
        eligibilityStatus: item.eligibilityStatus,
        eligibilitySource: item.eligibilitySource || undefined,
        instructionStatus: item.instructionStatus,
        instructions: item.instructions || undefined,
        reminderEnabled: true,
        reminderOffsetsMinutes: item.reminderOffsetsMinutes,
        linkedCalendarEventId,
        sourcePdfVaultDocumentId: sourcePdfVaultDocumentId ?? null,
        sourceFilename: sourceFilename || undefined,
      })

      createdCount++
      createdDocs.push(serializeDoc(created))
      existingExams.push(created.toObject())
    }

    return NextResponse.json(
      {
        createdCount,
        skippedDuplicateCount,
        exams: createdDocs,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
