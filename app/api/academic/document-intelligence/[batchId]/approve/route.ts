import { NextRequest, NextResponse } from 'next/server'
import mongoose, { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { DEFAULT_GRADE_SCALE_10 } from '@/lib/academic/engine'
import { serializeDoc } from '@/lib/academic/server'
import { validateExtractedBatchFields } from '@/lib/academic/document-intelligence/validator'
import { clearSemesterTimetable, createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicImportBatch, { type IExtractedAcademicField, type TargetAcademicModule } from '@/models/AcademicImportBatch'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'
import CalendarEvent from '@/models/CalendarEvent'
import CareerItem from '@/models/CareerItem'
import { localDateTimeToUtc, resolveEventColor } from '@/lib/calendar/engine'

export const dynamic = 'force-dynamic'

function valOf(f: IExtractedAcademicField): unknown {
  return f.editedValue !== undefined ? f.editedValue : f.originalValue
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ batchId: string }> },
) {
  try {
    const auth = await requireAuth()
    const { batchId } = await params
    if (!isValidObjectId(batchId)) return NextResponse.json({ error: 'Invalid batch ID' }, { status: 400 })

    const body = await req.json()
    const idempotencyKey = String(body?.idempotencyKey ?? '').trim()
    if (!idempotencyKey) {
      return NextResponse.json({ error: 'idempotencyKey is required for batch approval' }, { status: 400 })
    }
    const moduleFilter = body?.moduleFilter ? (String(body.moduleFilter) as TargetAcademicModule) : null
    const confirmOverwrite = Boolean(body?.confirmOverwrite)

    await connectDB()
    const batch = await AcademicImportBatch.findOne({ _id: batchId, userId: auth.userId })
    if (!batch) return NextResponse.json({ error: 'Batch not found' }, { status: 404 })

    // Idempotent replay check
    if (batch.committedIdempotencyKeys.includes(idempotencyKey)) {
      return NextResponse.json({
        batch: serializeDoc(batch),
        commitSummary: batch.commitSummary,
        idempotentReplay: true,
      })
    }

    const [profile, institution, activeSem, existingSubjects] = await Promise.all([
      AcademicProfile.findOne({ userId: auth.userId }),
      AcademicInstitution.findOne({ userId: auth.userId, isCurrent: true }).lean(),
      batch.semesterId
        ? AcademicSemester.findOne({ _id: batch.semesterId, userId: auth.userId }).lean()
        : AcademicSemester.findOne({ userId: auth.userId, isActive: true }).lean(),
      AcademicSubject.find({ userId: auth.userId }).lean(),
    ])

    const targetSemesterId = activeSem?._id ?? null
    const existingSubjectCodes = new Set(
      existingSubjects
        .filter((s) => !targetSemesterId || String(s.semesterId) === String(targetSemesterId))
        .map((s) => s.code.toUpperCase()),
    )

    // Re-validate on server before commit
    const reval = validateExtractedBatchFields(batch.fields, {
      existingSubjectCodes,
      maxGpaScale: profile?.maxGpaScale ?? institution?.maxGpaScale ?? 10,
      minAttendanceTarget: profile?.attendanceTargetPercent ?? institution?.attendanceTargetPercent ?? 75,
    })
    batch.fields = reval.fields
    batch.conflicts = reval.conflicts

    const candidates = batch.fields.filter(
      (f) =>
        f.approvalStatus !== 'rejected' &&
        (!moduleFilter || f.targetModule === moduleFilter),
    )

    const blocking = candidates.filter((f) => f.validationStatus === 'invalid' || f.validationStatus === 'conflict')
    if (blocking.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot commit: ${blocking.length} field(s) have invalid values or unresolved conflicts. Edit or reject them first.`,
          blockingFieldIds: blocking.map((b) => b.fieldId),
        },
        { status: 422 },
      )
    }

    const createdCounts: Record<string, number> = {}
    const skippedCounts: Record<string, number> = {}
    const bump = (map: Record<string, number>, key: string) => {
      map[key] = (map[key] ?? 0) + 1
    }

    const executeCommit = async (session?: mongoose.ClientSession) => {
      const grouped = new Map<string, IExtractedAcademicField[]>()
      for (const f of candidates) {
        const key = `${f.targetModule}::${f.documentId}::${f.recordGroupKey}`
        const arr = grouped.get(key) ?? []
        arr.push(f)
        grouped.set(key, arr)
      }

      const hasTimetableCandidates = Array.from(grouped.keys()).some((k) => k.startsWith('timetable::'))
      if (hasTimetableCandidates && confirmOverwrite) {
        await clearSemesterTimetable({
          userId: auth.userId,
          semesterId: targetSemesterId ? String(targetSemesterId) : null,
          session,
        })
      }

      for (const [groupKey, grp] of grouped) {
        const mod = groupKey.split('::')[0] as TargetAcademicModule
        const getField = (name: string) => grp.find((g) => g.fieldName === name)

        if (mod === 'profile' && profile) {
          const enr = getField('enrollmentNumber')
          if (enr) {
            const nextEnr = String(valOf(enr)).trim()
            if (profile.enrollmentNumber && profile.enrollmentNumber !== nextEnr && !confirmOverwrite) {
              bump(skippedCounts, 'profile')
            } else {
              profile.enrollmentNumber = nextEnr
              await profile.save({ session })
              bump(createdCounts, 'profile')
            }
          }
        } else if (mod === 'manager' && targetSemesterId) {
          const codeF = getField('subjectCode')
          const nameF = getField('subjectName')
          if (codeF && nameF) {
            const code = String(valOf(codeF)).trim().toUpperCase()
            const name = String(valOf(nameF)).trim()
            const credits = Number(valOf(getField('credits') ?? ({ originalValue: 3 } as IExtractedAcademicField))) || 3
            const existing = await AcademicSubject.findOne({ userId: auth.userId, semesterId: targetSemesterId, code }).session(session ?? null)
            if (existing) {
              bump(skippedCounts, 'manager')
            } else {
              await AcademicSubject.create(
                [
                  {
                    userId: auth.userId,
                    lifeFlowId: auth.lifeFlowId,
                    semesterId: targetSemesterId,
                    code,
                    name,
                    credits,
                    subjectType: 'core',
                    status: 'active',
                  },
                ],
                { session },
              )
              bump(createdCounts, 'manager')
            }
          }
        } else if (mod === 'timetable') {
          const dayF = getField('dayOfWeek')
          const startF = getField('startTime')
          const endF = getField('endTime')
          const codeF = getField('subjectCode')
          if (dayF && startF && endF && codeF) {
            const nameF = getField('subjectName')
            const roomF = getField('roomNumber')
            const typeF = getField('classType')
            const groupF = getField('groupCode')
            const res = await createTimetableEntryWithCalendar(
              {
                userId: auth.userId,
                lifeFlowId: auth.lifeFlowId,
                semesterId: targetSemesterId ? String(targetSemesterId) : null,
                dayOfWeek: String(valOf(dayF)).trim(),
                startTime: String(valOf(startF)).trim(),
                endTime: String(valOf(endF)).trim(),
                subjectCode: String(valOf(codeF)).trim(),
                subjectName: nameF ? String(valOf(nameF)).trim() : undefined,
                roomNumber: roomF ? String(valOf(roomF)).trim() : undefined,
                classType: typeF ? String(valOf(typeF)).trim() : 'L',
                groupCode: groupF ? String(valOf(groupF)).trim() : undefined,
                sourceDocumentId: codeF.documentId,
                sourceFilename: codeF.sourceFilename,
                sourcePage: codeF.pageNumber ?? 1,
                rawSourceText: codeF.sourceText,
                extractionConfidence: codeF.confidence,
              },
              session,
            )
            if (res.skippedDuplicate) {
              bump(skippedCounts, 'timetable')
            } else {
              bump(createdCounts, 'timetable')
            }
          }
        } else if (mod === 'gpa' && targetSemesterId) {
          const codeF = getField('subjectCode')
          const letterF = getField('gradeLetter')
          const ptsF = getField('gradePoints')
          if (codeF && (letterF || ptsF)) {
            const code = String(valOf(codeF)).trim().toUpperCase()
            const letter = letterF ? String(valOf(letterF)).trim().toUpperCase() : ''
            const scaleEntry = DEFAULT_GRADE_SCALE_10.find((g) => g.letter === letter)
            const points = ptsF ? Number(valOf(ptsF)) : (scaleEntry?.points ?? 0)
            const existing = await AcademicGrade.findOne({ userId: auth.userId, semesterId: targetSemesterId, subjectName: code }).session(session ?? null)
            if (existing && !confirmOverwrite) {
              bump(skippedCounts, 'gpa')
            } else {
              await AcademicGrade.create(
                [
                  {
                    userId: auth.userId,
                    lifeFlowId: auth.lifeFlowId,
                    semesterId: targetSemesterId,
                    subjectName: code,
                    credits: Number(valOf(getField('credits') ?? ({ originalValue: 3 } as IExtractedAcademicField))) || 3,
                    gradeLetter: letter || undefined,
                    gradePoints: points,
                    isEstimated: false,
                    includeInGpa: true,
                  },
                ],
                { session },
              )
              bump(createdCounts, 'gpa')
            }
          }
        } else if (mod === 'attendance' && targetSemesterId) {
          const codeF = getField('subjectCode')
          const attF = getField('classesAttended')
          const condF = getField('classesConducted')
          const pctF = getField('reportedPercentage') ?? getField('attendancePercentage')
          if (codeF && (attF || condF || pctF)) {
            const code = String(valOf(codeF)).trim().toUpperCase()
            const nameF = getField('subjectName')
            let subject = await AcademicSubject.findOne({ userId: auth.userId, semesterId: targetSemesterId, code }).session(session ?? null)
            if (!subject) {
              const [createdSub] = await AcademicSubject.create(
                [
                  {
                    userId: auth.userId,
                    lifeFlowId: auth.lifeFlowId,
                    semesterId: targetSemesterId,
                    code,
                    name: nameF ? String(valOf(nameF)).trim() : code,
                    credits: 3,
                    subjectType: 'core',
                    status: 'active',
                  },
                ],
                { session },
              )
              subject = createdSub
            }
            const today = new Date().toISOString().slice(0, 10)
            const periodF = getField('reportingPeriod')
            const label = periodF ? `Imported: ${String(valOf(periodF)).trim()}` : `Imported Summary (${code})`
            const existingAtt = await AttendanceSession.findOne({
              userId: auth.userId,
              subjectId: subject._id,
              date: today,
              sessionLabel: label,
            }).session(session ?? null)
            if (existingAtt && !confirmOverwrite) {
              bump(skippedCounts, 'attendance')
            } else {
              const noteParts = [
                attF ? `Attended: ${valOf(attF)}` : null,
                condF ? `Conducted: ${valOf(condF)}` : null,
                pctF ? `Reported: ${valOf(pctF)}%` : null,
              ].filter(Boolean)
              const pctVal = pctF ? Number(valOf(pctF)) : 100
              await AttendanceSession.create(
                [
                  {
                    userId: auth.userId,
                    lifeFlowId: auth.lifeFlowId,
                    subjectId: subject._id,
                    semesterId: targetSemesterId,
                    date: today,
                    sessionLabel: label.slice(0, 80),
                    status: pctVal > 0 ? 'present' : 'absent',
                    note: noteParts.join(' · ').slice(0, 240),
                  },
                ],
                { session },
              )
              bump(createdCounts, 'attendance')
            }
          }
        } else if (mod === 'exams' && targetSemesterId) {
          const dateF = getField('examDate')
          const titleF = getField('title') ?? getField('examName')
          const unitsF = getField('units') ?? getField('topics')
          if (dateF && titleF) {
            const examDate = String(valOf(dateF)).trim()
            const examName = String(valOf(titleF)).trim().slice(0, 160)
            const startF = getField('startTime')
            const endF = getField('endTime')
            const venueF = getField('venue') ?? getField('roomNumber')
            const startTime = startF ? String(valOf(startF)).trim() : '09:30'
            const endTime = endF ? String(valOf(endF)).trim() : '12:30'
            const venue = venueF ? String(valOf(venueF)).trim() : ''
            await AcademicExam.create(
              [
                {
                  userId: auth.userId,
                  lifeFlowId: auth.lifeFlowId,
                  semesterId: targetSemesterId,
                  examName,
                  date: examDate,
                  examType: 'midterm',
                  durationMinutes: 120,
                  mode: 'offline',
                  syllabusTopics: unitsF
                    ? [{ id: `topic_${Date.now()}`, title: String(valOf(unitsF)).slice(0, 200), completed: false }]
                    : [],
                },
              ],
              { session },
            )
            await CalendarEvent.create(
              [
                {
                  userId: auth.userId,
                  lifeFlowId: auth.lifeFlowId,
                  title: `Exam: ${examName}`.slice(0, 190),
                  description: venue ? `Venue: ${venue}` : 'Academic Exam Schedule',
                  category: 'deadline',
                  color: resolveEventColor('deadline'),
                  location: venue,
                  startAt: localDateTimeToUtc(examDate, startTime, 'Asia/Kolkata'),
                  endAt: localDateTimeToUtc(examDate, endTime, 'Asia/Kolkata'),
                  startDate: examDate,
                  endDate: examDate,
                  startTime,
                  endTime,
                  allDay: false,
                  timezone: 'Asia/Kolkata',
                  recurrence: { frequency: 'none', interval: 1, daysOfWeek: [] },
                  excludedDates: [],
                  reminderMinutesBefore: [60],
                  remindersSent: [],
                },
              ],
              { session },
            )
            bump(createdCounts, 'exams')
          } else if (unitsF) {
            const codeF = getField('subjectCode') ?? getField('courseCode')
            const topicText = String(valOf(unitsF)).trim()
            const outcomesF = getField('learningOutcomes')
            await AcademicExam.create(
              [
                {
                  userId: auth.userId,
                  lifeFlowId: auth.lifeFlowId,
                  semesterId: targetSemesterId,
                  examName: `${codeF ? String(valOf(codeF)).trim().toUpperCase() : 'Course'} Syllabus Prep`.slice(0, 160),
                  date: new Date().toISOString().slice(0, 10),
                  examType: 'quiz',
                  durationMinutes: 60,
                  mode: 'offline',
                  syllabusTopics: [
                    { id: `topic_${Date.now()}`, title: topicText.slice(0, 200), completed: false },
                    ...(outcomesF
                      ? [{ id: `outcomes_${Date.now()}`, title: String(valOf(outcomesF)).slice(0, 200), completed: false }]
                      : []),
                  ],
                },
              ],
              { session },
            )
            bump(createdCounts, 'exams')
          }
        } else if (mod === 'assignments' && targetSemesterId) {
          const titleF = getField('title')
          const dueF = getField('dueDate')
          const instrF = getField('instructions') ?? getField('deliverables')
          if (titleF) {
            await AcademicAssignment.create(
              [
                {
                  userId: auth.userId,
                  lifeFlowId: auth.lifeFlowId,
                  semesterId: targetSemesterId,
                  title: String(valOf(titleF)).trim().slice(0, 180),
                  description: instrF ? String(valOf(instrF)).trim().slice(0, 600) : undefined,
                  dueDate: dueF ? String(valOf(dueF)).trim() : undefined,
                  kind: 'assignment',
                  status: 'pending',
                  priority: 'medium',
                },
              ],
              { session },
            )
            bump(createdCounts, 'assignments')
          }
        } else if (mod === 'career') {
          const titleF = getField('title')
          if (titleF) {
            await CareerItem.create(
              [
                {
                  userId: auth.userId,
                  lifeFlowId: auth.lifeFlowId,
                  kind: 'certification',
                  title: String(valOf(titleF)).trim().slice(0, 180),
                  status: 'verified',
                },
              ],
              { session },
            )
            bump(createdCounts, 'career')
          }
        }

        for (const f of grp) {
          if (f.approvalStatus === 'pending') f.approvalStatus = 'approved'
        }
      }
    }

    // Use MongoDB transaction when replica set is active; fall back cleanly on standalone instances
    try {
      const session = await mongoose.startSession()
      try {
        await session.withTransaction(async () => {
          await executeCommit(session)
        })
      } finally {
        await session.endSession()
      }
    } catch (txErr) {
      const msg = txErr instanceof Error ? txErr.message : ''
      if (/Transaction numbers are only allowed on a replica set|replica set/i.test(msg)) {
        await executeCommit(undefined)
      } else {
        throw txErr
      }
    }

    batch.committedIdempotencyKeys.push(idempotencyKey)
    batch.commitSummary = {
      createdCounts,
      skippedCounts,
      committedAt: new Date(),
    }
    const remainingPending = batch.fields.some((f) => f.approvalStatus === 'pending')
    batch.status = remainingPending ? 'partially_approved' : 'approved'
    batch.auditTrail.push({
      at: new Date(),
      action: 'batch_committed',
      actorUserId: auth.userId,
      idempotencyKey,
      summary: `Committed batch (${JSON.stringify(createdCounts)}, skipped ${JSON.stringify(skippedCounts)}).`,
    })
    await batch.save()

    return NextResponse.json({
      batch: serializeDoc(batch),
      commitSummary: batch.commitSummary,
      idempotentReplay: false,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
