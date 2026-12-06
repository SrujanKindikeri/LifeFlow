import 'server-only'
import type { IExtractedAcademicField } from '@/models/AcademicImportBatch'
import {
  detectTimetableConflicts,
  isValidTimeHm,
  normalizeClassType,
  normalizeWeekday,
  timeToMinutes,
  type TimetableSlotLike,
} from '@/lib/academic/timetable'

export interface ValidationContext {
  existingSubjectCodes: Set<string>
  maxGpaScale: number
  minAttendanceTarget: number
}

export interface BatchConflict {
  id: string
  message: string
  fieldIds: string[]
  resolved: boolean
}

export function validateExtractedBatchFields(
  fields: IExtractedAcademicField[],
  ctx: ValidationContext,
): {
  fields: IExtractedAcademicField[]
  conflicts: BatchConflict[]
} {
  const conflicts: BatchConflict[] = []
  const out = fields.map((f) => {
    const plain =
      typeof (f as unknown as { toObject?: () => IExtractedAcademicField }).toObject === 'function'
        ? (f as unknown as { toObject: () => IExtractedAcademicField }).toObject()
        : f
    return { ...plain }
  })

  // Group by recordGroupKey + documentId to check paired fields (e.g. marks vs maxMarks)
  const byGroup = new Map<string, IExtractedAcademicField[]>()
  for (const f of out) {
    const key = `${f.documentId}::${f.recordGroupKey}`
    const arr = byGroup.get(key) ?? []
    arr.push(f)
    byGroup.set(key, arr)
  }

  for (const f of out) {
    const val = f.editedValue !== undefined ? f.editedValue : f.originalValue
    const strVal = String(val ?? '').trim()

    // Reset baseline status before deterministic checks
    f.validationStatus = 'valid'
    f.validationMessage = undefined
    f.conflictWithFieldId = undefined

    if (strVal === '') {
      f.validationStatus = 'invalid'
      f.validationMessage = 'Missing required extracted value.'
      continue
    }

    if (f.fieldName === 'examDate' || f.fieldName === 'dueDate' || f.fieldName === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Invalid date format (expected YYYY-MM-DD).'
        continue
      }
    }

    if (f.fieldName === 'subjectCode') {
      const code = strVal.toUpperCase()
      if (!/^[A-Z0-9-]{2,20}$/.test(code)) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Subject code must be 2–20 alphanumeric characters.'
        continue
      }
      if (f.targetModule === 'manager' && ctx.existingSubjectCodes.has(code)) {
        f.validationStatus = 'requires_review'
        f.validationMessage = `Subject ${code} already exists in the selected semester (will not duplicate).`
      }
    }

    if (f.fieldName === 'credits') {
      const num = Number(val)
      if (!Number.isFinite(num) || num < 0 || num > 30) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Credits must be between 0 and 30.'
        continue
      }
    }

    if (f.fieldName === 'reportedPercentage' || f.fieldName === 'attendancePercentage') {
      const pct = Number(val)
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Attendance percentage must be between 0 and 100.'
        continue
      }
      if (pct < ctx.minAttendanceTarget) {
        f.validationStatus = 'requires_review'
        f.validationMessage = `Below configured ${ctx.minAttendanceTarget}% attendance target.`
      }
    }

    if (f.fieldName === 'SGPA' || f.fieldName === 'CGPA' || f.fieldName === 'gradePoints') {
      const pts = Number(val)
      if (!Number.isFinite(pts) || pts < 0 || pts > ctx.maxGpaScale) {
        f.validationStatus = 'invalid'
        f.validationMessage = `Grade/GPA value ${strVal} exceeds configured scale (${ctx.maxGpaScale}).`
        continue
      }
    }

    if (f.fieldName === 'marksObtained') {
      const group = byGroup.get(`${f.documentId}::${f.recordGroupKey}`) ?? []
      const maxField = group.find((g) => g.fieldName === 'maxMarks')
      const marks = Number(val)
      const maxMarks = maxField ? Number(maxField.editedValue !== undefined ? maxField.editedValue : maxField.originalValue) : NaN
      if (!Number.isFinite(marks) || marks < 0 || (Number.isFinite(maxMarks) && marks > maxMarks)) {
        f.validationStatus = 'invalid'
        f.validationMessage = Number.isFinite(maxMarks)
          ? `Marks (${marks}) exceed maximum marks (${maxMarks}).`
          : 'Marks must be a non-negative number.'
        continue
      }
    }

    if (f.fieldName === 'dayOfWeek' && f.targetModule === 'timetable') {
      if (!normalizeWeekday(strVal)) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Invalid weekday (expected Monday through Sunday).'
        continue
      }
    }

    if ((f.fieldName === 'startTime' || f.fieldName === 'endTime') && f.targetModule === 'timetable') {
      if (!isValidTimeHm(strVal)) {
        f.validationStatus = 'invalid'
        f.validationMessage = 'Invalid time format (expected HH:MM 24-hour).'
        continue
      }
      if (f.fieldName === 'endTime') {
        const group = byGroup.get(`${f.documentId}::${f.recordGroupKey}`) ?? []
        const startF = group.find((g) => g.fieldName === 'startTime')
        const startStr = startF ? String(startF.editedValue !== undefined ? startF.editedValue : startF.originalValue).trim() : ''
        if (isValidTimeHm(startStr) && timeToMinutes(startStr) >= timeToMinutes(strVal)) {
          f.validationStatus = 'invalid'
          f.validationMessage = `End time (${strVal}) must be after start time (${startStr}).`
          continue
        }
      }
    }

    if (f.fieldName === 'roomNumber' && f.targetModule === 'timetable') {
      const group = byGroup.get(`${f.documentId}::${f.recordGroupKey}`) ?? []
      const codeF = group.find((g) => g.fieldName === 'subjectCode')
      const codeStr = codeF ? String(codeF.editedValue ?? codeF.originalValue).trim().toUpperCase() : ''
      if (codeStr && strVal.toUpperCase() === codeStr) {
        f.validationStatus = 'requires_review'
        f.validationMessage = 'Room number matches subject code — please verify.'
      }
    }

    if (f.confidence < 0.65 && f.validationStatus === 'valid') {
      f.validationStatus = 'requires_review'
      f.validationMessage = `Low extraction confidence (${Math.round(f.confidence * 100)}%) — please verify.`
    }
  }

  // Cross-document contradiction detection
  const enrollmentFields = out.filter((f) => f.fieldName === 'enrollmentNumber' && f.approvalStatus !== 'rejected')
  if (enrollmentFields.length > 1) {
    const distinct = new Set(
      enrollmentFields.map((f) => String(f.editedValue !== undefined ? f.editedValue : f.originalValue).trim().toUpperCase()),
    )
    if (distinct.size > 1) {
      const ids = enrollmentFields.map((f) => f.fieldId)
      for (const f of enrollmentFields) {
        f.validationStatus = 'conflict'
        f.validationMessage = 'Conflicting enrollment numbers detected across uploaded documents.'
        f.conflictWithFieldId = ids.find((id) => id !== f.fieldId)
      }
      conflicts.push({
        id: `conflict_enrollment_${Date.now()}`,
        message: `Conflicting Student ID / Enrollment numbers found across documents: ${Array.from(distinct).join(' vs ')}`,
        fieldIds: ids,
        resolved: false,
      })
    }
  }

  // Contradictory gradeLetter or credits for the same subjectCode across documents
  const subjectCreditsByCode = new Map<string, IExtractedAcademicField[]>()
  for (const [, grp] of byGroup) {
    const codeF = grp.find((g) => g.fieldName === 'subjectCode')
    const credF = grp.find((g) => g.fieldName === 'credits')
    if (codeF && credF && credF.approvalStatus !== 'rejected') {
      const code = String(codeF.editedValue ?? codeF.originalValue).trim().toUpperCase()
      const arr = subjectCreditsByCode.get(code) ?? []
      arr.push(credF)
      subjectCreditsByCode.set(code, arr)
    }
  }
  for (const [code, credFields] of subjectCreditsByCode) {
    if (credFields.length < 2) continue
    const distinctCreds = new Set(credFields.map((f) => Number(f.editedValue ?? f.originalValue)))
    if (distinctCreds.size > 1) {
      const ids = credFields.map((f) => f.fieldId)
      for (const f of credFields) {
        f.validationStatus = 'conflict'
        f.validationMessage = `Conflicting credit values for ${code} across documents.`
        f.conflictWithFieldId = ids.find((id) => id !== f.fieldId)
      }
      conflicts.push({
        id: `conflict_credits_${code}`,
        message: `Conflicting credit values for subject ${code}: ${Array.from(distinctCreds).join(' vs ')}`,
        fieldIds: ids,
        resolved: false,
      })
    }
  }

  // Timetable duplicate and overlap detection (preserving legitimate consecutive 50-min periods)
  const timetableGroups: Array<{ groupFields: IExtractedAcademicField[]; slot: TimetableSlotLike }> = []
  for (const [, grp] of byGroup) {
    const active = grp.filter((g) => g.targetModule === 'timetable' && g.approvalStatus !== 'rejected')
    if (active.length === 0) continue
    const getVal = (name: string) => {
      const found = active.find((g) => g.fieldName === name)
      return found ? String(found.editedValue !== undefined ? found.editedValue : found.originalValue).trim() : ''
    }
    const wd = normalizeWeekday(getVal('dayOfWeek'))
    const startTime = getVal('startTime')
    const endTime = getVal('endTime')
    const subjectCode = getVal('subjectCode').toUpperCase()
    if (!wd || !isValidTimeHm(startTime) || !isValidTimeHm(endTime) || !subjectCode) continue
    timetableGroups.push({
      groupFields: active,
      slot: {
        dayOfWeek: wd.dayOfWeek,
        dayName: wd.dayName,
        startTime,
        endTime,
        subjectCode,
        roomNumber: getVal('roomNumber') || undefined,
        classType: normalizeClassType(getVal('classType')),
        groupCode: getVal('groupCode') || undefined,
      },
    })
  }

  const ttConflicts = detectTimetableConflicts(timetableGroups.map((t) => t.slot))
  for (const dup of ttConflicts.duplicates) {
    const a = timetableGroups[dup.aIndex]
    const b = timetableGroups[dup.bIndex]
    const ids = [...a.groupFields, ...b.groupFields].map((f) => f.fieldId)
    for (const f of b.groupFields) {
      if (f.fieldName === 'subjectCode' || f.fieldName === 'startTime') {
        f.validationStatus = 'conflict'
        f.validationMessage = `Duplicate timetable entry (${b.slot.dayName} ${b.slot.startTime}-${b.slot.endTime} ${b.slot.subjectCode}).`
        f.conflictWithFieldId = a.groupFields[0]?.fieldId
      }
    }
    conflicts.push({
      id: `conflict_tt_dup_${dup.aIndex}_${dup.bIndex}`,
      message: `Duplicate class detected: ${b.slot.dayName} ${b.slot.startTime}-${b.slot.endTime} ${b.slot.subjectCode}`,
      fieldIds: ids,
      resolved: false,
    })
  }

  for (const ov of ttConflicts.overlaps) {
    // Skip if already flagged as an exact duplicate
    if (ttConflicts.duplicates.some((d) => d.aIndex === ov.aIndex && d.bIndex === ov.bIndex)) continue
    const a = timetableGroups[ov.aIndex]
    const b = timetableGroups[ov.bIndex]
    const ids = [...a.groupFields, ...b.groupFields].map((f) => f.fieldId)
    for (const f of [a.groupFields[0], b.groupFields[0]].filter(Boolean)) {
      if (f.validationStatus === 'valid') {
        f.validationStatus = 'requires_review'
      }
      f.validationMessage = `Overlapping class time on ${ov.dayName}: ${a.slot.subjectCode} (${a.slot.startTime}-${a.slot.endTime}) overlaps ${b.slot.subjectCode} (${b.slot.startTime}-${b.slot.endTime}).`
    }
    conflicts.push({
      id: `conflict_tt_overlap_${ov.aIndex}_${ov.bIndex}`,
      message: `Overlapping classes on ${ov.dayName}: ${a.slot.subjectCode} (${a.slot.startTime}-${a.slot.endTime}) vs ${b.slot.subjectCode} (${b.slot.startTime}-${b.slot.endTime})`,
      fieldIds: ids,
      resolved: false,
    })
  }

  return { fields: out, conflicts }
}
