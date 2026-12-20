import 'server-only'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'

export function normalizeSubjectCode(code?: string | null): string {
  return (code ?? '').trim().replace(/\s+/g, '').toUpperCase()
}

export function normalizeSubjectName(name?: string | null): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface TimetableSubjectCandidate {
  subjectCode: string
  subjectName?: string
  facultyName?: string
  classType?: string
  credits?: number | null
}

/**
 * Deduplicates and synchronizes AcademicSubject records from timetable entries
 * for a given `(userId, semesterId)` without ever creating duplicates or
 * overwriting manually corrected subject details.
 */
export async function syncSubjectsFromTimetableEntries(params: {
  userId: string
  lifeFlowId: string
  semesterId?: string | null
  entries: TimetableSubjectCandidate[]
  overwriteExisting?: boolean
}): Promise<{
  semesterId: string | null
  subjectIdByCode: Map<string, string>
  subjectsCreatedCount: number
  subjectsMatchedCount: number
  subjectsUpdatedCount: number
  subjectsNeedingCredits: Array<{ _id: string; code: string; name: string }>
}> {
  let resolvedSemesterId = params.semesterId ?? null
  if (!resolvedSemesterId) {
    const activeSem = await AcademicSemester.findOne({ userId: params.userId, isActive: true })
      .select('_id')
      .lean()
    if (activeSem) {
      resolvedSemesterId = activeSem._id.toString()
    }
  }

  const subjectIdByCode = new Map<string, string>()
  const subjectsNeedingCredits: Array<{ _id: string; code: string; name: string }> = []
  let subjectsCreatedCount = 0
  let subjectsMatchedCount = 0
  let subjectsUpdatedCount = 0

  if (!resolvedSemesterId || params.entries.length === 0) {
    return {
      semesterId: resolvedSemesterId,
      subjectIdByCode,
      subjectsCreatedCount,
      subjectsMatchedCount,
      subjectsUpdatedCount,
      subjectsNeedingCredits,
    }
  }

  const existingSubjects = await AcademicSubject.find({
    userId: params.userId,
    semesterId: resolvedSemesterId,
  }).lean()

  const byCode = new Map(existingSubjects.map((s) => [normalizeSubjectCode(s.code), s]))
  const byName = new Map(existingSubjects.map((s) => [normalizeSubjectName(s.name), s]))

  // Deduplicate incoming candidates across repeated weekdays
  const uniqueCandidates = new Map<string, TimetableSubjectCandidate>()
  for (const raw of params.entries) {
    const cleanName = (raw.subjectName ?? '').trim().replace(/\s+/g, ' ')
    const code =
      normalizeSubjectCode(raw.subjectCode) ||
      normalizeSubjectCode(cleanName).slice(0, 8) ||
      'CLASS'
    const existingCand = uniqueCandidates.get(code)
    if (!existingCand) {
      uniqueCandidates.set(code, {
        subjectCode: code,
        subjectName: cleanName || code,
        facultyName: raw.facultyName?.trim() || undefined,
        classType: raw.classType,
        credits: raw.credits,
      })
    } else {
      if (!existingCand.facultyName && raw.facultyName?.trim()) {
        existingCand.facultyName = raw.facultyName.trim()
      }
      if ((!existingCand.subjectName || existingCand.subjectName === code) && cleanName) {
        existingCand.subjectName = cleanName
      }
    }
  }

  for (const [code, cand] of uniqueCandidates.entries()) {
    const normName = normalizeSubjectName(cand.subjectName)
    const matched = byCode.get(code) ?? (normName ? byName.get(normName) : undefined)

    if (matched) {
      const subId = matched._id.toString()
      subjectIdByCode.set(code, subId)
      subjectsMatchedCount++

      // Fill missing facultyName without overwriting manually corrected fields
      const patch: Record<string, unknown> = {}
      if (cand.facultyName && (!matched.facultyName || params.overwriteExisting)) {
        patch.facultyName = cand.facultyName
      }
      if (
        params.overwriteExisting &&
        cand.subjectName &&
        cand.subjectName !== code &&
        cand.subjectName !== matched.name
      ) {
        patch.name = cand.subjectName
      }
      if (Object.keys(patch).length > 0) {
        await AcademicSubject.updateOne({ _id: matched._id, userId: params.userId }, { $set: patch })
        subjectsUpdatedCount++
      }
    } else {
      const hasCredits = typeof cand.credits === 'number' && Number.isFinite(cand.credits) && cand.credits > 0
      const created = await AcademicSubject.create({
        userId: params.userId,
        lifeFlowId: params.lifeFlowId,
        semesterId: resolvedSemesterId,
        name: cand.subjectName || code,
        code,
        subjectType: cand.classType?.toUpperCase() === 'P' ? 'lab' : 'core',
        credits: hasCredits ? cand.credits! : 0,
        ...(cand.facultyName ? { facultyName: cand.facultyName } : {}),
        status: 'active',
      })
      const createdId = created._id.toString()
      subjectIdByCode.set(code, createdId)
      byCode.set(code, created.toObject())
      if (normName) byName.set(normName, created.toObject())
      subjectsCreatedCount++
      if (!hasCredits) {
        subjectsNeedingCredits.push({
          _id: createdId,
          code: created.code,
          name: created.name,
        })
      }
    }
  }

  // Ensure matching timetable entries link to their subjectId
  for (const [code, subId] of subjectIdByCode.entries()) {
    await AcademicTimetableEntry.updateMany(
      {
        userId: params.userId,
        semesterId: resolvedSemesterId,
        subjectCode: code,
        $or: [{ subjectId: null }, { subjectId: { $exists: false } }],
      },
      { $set: { subjectId: subId } },
    ).catch(() => undefined)
  }

  return {
    semesterId: resolvedSemesterId,
    subjectIdByCode,
    subjectsCreatedCount,
    subjectsMatchedCount,
    subjectsUpdatedCount,
    subjectsNeedingCredits,
  }
}
