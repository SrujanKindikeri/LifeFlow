import 'server-only'
import zlib from 'node:zlib'
import type { AcademicDocumentCategory, TargetAcademicModule } from '@/models/AcademicImportBatch'
import { normalizeWeekday, parseLpuTimetableCell, parseTimeRange } from '@/lib/academic/timetable'
import { callPaddleOcrService, isPaddleOcrConfigured } from './ocr-client'
import { callStructuredDocumentLlm, getDocumentAiProviderConfig } from './provider'

export interface ExtractedRawField {
  targetModule: TargetAcademicModule
  recordGroupKey: string
  fieldName: string
  originalValue: unknown
  pageNumber?: number | null
  sourceText?: string
  confidence: number
}

export interface DocumentExtractionOutput {
  classifications: AcademicDocumentCategory[]
  classificationConfidence: number
  pageCount: number
  ocrEngine: 'paddleocr' | 'local-pdf-stream' | 'local-tesseract' | 'manual-text'
  ocrConfidenceAvg: number | null
  ocrRegionsCount: number
  warnings: string[]
  providerUsed: string
  modelUsed: string
  extractedTextPreview: string
  extractedText: string
  usedVisionFallback: boolean
  fields: ExtractedRawField[]
}

/**
 * Checks whether a PDF buffer is password-protected (/Encrypt entry) or structurally corrupted.
 */
export function inspectPdfBuffer(buffer: Buffer): { valid: boolean; encrypted: boolean; pageCount: number; text: string; error?: string } {
  const header = buffer.subarray(0, 8).toString('latin1')
  if (!header.startsWith('%PDF-')) {
    return { valid: false, encrypted: false, pageCount: 0, text: '', error: 'Corrupted or invalid PDF header' }
  }

  const latin = buffer.toString('latin1')
  if (/\/Encrypt\b/.test(latin)) {
    return {
      valid: false,
      encrypted: true,
      pageCount: 0,
      text: '',
      error: 'Password-protected PDFs cannot be extracted automatically. Please upload an unlocked PDF or enter details manually.',
    }
  }

  const pageMatches = latin.match(/\/Type\s*\/Page\b/g)
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1)

  // Extract readable text from uncompressed & FlateDecode PDF streams
  const textChunks: string[] = []
  const collectTextOperators = (content: string) => {
    const tjMatches = content.match(/\(([^()\\]{1,400})\)\s*Tj/g) ?? []
    for (const m of tjMatches) {
      const inner = m.replace(/\)\s*Tj$/, '').replace(/^\(/, '')
      if (/[a-zA-Z0-9]/.test(inner)) textChunks.push(inner)
    }
    const tjArrays = content.match(/\[([^\]]{1,1200})\]\s*TJ/g) ?? []
    for (const arr of tjArrays) {
      const parts = arr.match(/\(([^()\\]{1,200})\)/g) ?? []
      const joined = parts.map((p) => p.slice(1, -1)).join('')
      if (/[a-zA-Z0-9]/.test(joined)) textChunks.push(joined)
    }
  }

  collectTextOperators(latin)

  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let sm: RegExpExecArray | null
  while ((sm = streamRe.exec(latin)) !== null) {
    const rawStream = Buffer.from(sm[1], 'latin1')
    try {
      const inflated = zlib.inflateSync(rawStream).toString('latin1')
      collectTextOperators(inflated)
    } catch {
      // Not a zlib stream or partial stream; ignore safely
    }
  }

  // Fallback for plain ASCII embedded text in synthetic/simple PDFs
  if (textChunks.length === 0) {
    const fallbackLines = latin
      .replace(/[^\x20-\x7E\r\n]/g, ' ')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 4 && !l.startsWith('%') && !/^\d+\s+\d+\s+obj/.test(l) && !/^(endobj|xref|trailer|startxref)$/.test(l))
    textChunks.push(...fallbackLines.slice(0, 80))
  }

  return {
    valid: true,
    encrypted: false,
    pageCount,
    text: textChunks.join('\n').trim(),
  }
}

async function runImageOcr(buffer: Buffer): Promise<string> {
  try {
    const tesseract = await import('tesseract.js')
    const worker = await tesseract.createWorker('eng')
    try {
      const result = await worker.recognize(buffer)
      return (result?.data?.text ?? '').trim()
    } finally {
      await worker.terminate()
    }
  } catch {
    return ''
  }
}

export function classifyDocumentFromText(text: string, filename: string): {
  classifications: AcademicDocumentCategory[]
  confidence: number
} {
  const combined = `${filename}\n${text}`.toLowerCase()
  const matched: AcademicDocumentCategory[] = []

  if (/\b(grade\s*card|sgpa|cgpa|grade\s*point|letter\s*grade|credit\s*earned)\b/.test(combined)) {
    matched.push('grade_card')
  }
  if (/\b(semester\s*result|result\s*declared|pass\s*status|backlog|reappear)\b/.test(combined)) {
    matched.push('semester_result')
  }
  if (/\b(transcript|cumulative\s*grade)\b/.test(combined)) {
    matched.push('transcript')
  }
  if (/\b(timetable|time\s*table|class\s*schedule|lecture|tutorial|practical|room\s*no|block\s*\d+)\b/.test(combined)) {
    matched.push('academic_timetable')
  }
  if (/\b(attendance\s*report|classes\s*attended|classes\s*delivered|duty\s*leave|attendance\s*%)\b/.test(combined)) {
    matched.push('attendance_report')
  }
  if (/\b(date\s*sheet|exam\s*schedule|end\s*term\s*exam|mid\s*term|ete|mte|seating\s*plan)\b/.test(combined)) {
    matched.push('exam_schedule')
  }
  if (/\b(assignment|submission\s*date|due\s*date|ca\s*component|homework)\b/.test(combined)) {
    matched.push('assignment_sheet')
  }
  if (/\b(project\s*brief|capstone|team\s*members|deliverables|milestone)\b/.test(combined)) {
    matched.push('project_brief')
  }
  if (/\b(syllabus|unit\s*1|unit\s*i|course\s*outcomes|text\s*books|reference\s*books)\b/.test(combined)) {
    matched.push('syllabus_document')
  }
  if (/\b(student\s*id|identity\s*card|registration\s*no|valid\s*upto|lpu|lovely\s*professional)\b/.test(combined) && !matched.includes('grade_card')) {
    matched.push('student_id_card')
  }
  if (/\b(certificate|certified\s*that|completion|coursera|nptel|udemy|aws|google)\b/.test(combined)) {
    matched.push('certificate')
  }
  if (/\b(resume|curriculum\s*vitae|work\s*experience|technical\s*skills|education)\b/.test(combined)) {
    matched.push('resume')
  }
  if (/\b(offer\s*letter|internship|placement|package|ctc|stipend|shortlisted)\b/.test(combined)) {
    matched.push('placement_document')
  }
  if (/\b(subject\s*registration|course\s*registration|registered\s*courses)\b/.test(combined)) {
    matched.push('subject_registration')
  }
  if (/\b(admission|provisional\s*admission|seat\s*allotment|fee\s*receipt)\b/.test(combined)) {
    matched.push('admission_document')
  }
  if (matched.length === 0 && text.trim().length > 40) {
    matched.push('study_notes')
    return { classifications: matched, confidence: 0.45 }
  }
  if (matched.length === 0) {
    return { classifications: ['unknown'], confidence: 0.2 }
  }
  return {
    classifications: matched.slice(0, 4),
    confidence: matched.length === 1 ? 0.86 : 0.78,
  }
}

export function deterministicExtractFields(
  text: string,
  classifications: AcademicDocumentCategory[],
  pageCount: number,
): ExtractedRawField[] {
  const fields: ExtractedRawField[] = []
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

  // 1. Enrollment / Registration Number (e.g. 12204567 or 24BCE1042)
  for (const line of lines) {
    const regMatch = line.match(/(?:reg(?:istration)?\.?\s*(?:no\.?|number)|enrollment\s*(?:no\.?|id)|student\s*id)\s*[:\-]?\s*([A-Z0-9]{5,20})/i)
    if (regMatch) {
      fields.push({
        targetModule: 'profile',
        recordGroupKey: 'student_profile',
        fieldName: 'enrollmentNumber',
        originalValue: regMatch[1].trim(),
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.9,
      })
      break
    }
  }

  // 2. SGPA / CGPA extraction
  for (const line of lines) {
    const cgpaMatch = line.match(/\b(CGPA|SGPA)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)\b/i)
    if (cgpaMatch) {
      fields.push({
        targetModule: 'gpa',
        recordGroupKey: `summary_${cgpaMatch[1].toLowerCase()}`,
        fieldName: cgpaMatch[1].toUpperCase(),
        originalValue: Number(cgpaMatch[2]),
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.88,
      })
    }
  }

  // 3. Course / Subject lines (e.g. "CSE316 Operating Systems 4 Credits A+ 9" or "CSE316 - Operating Systems (4 cr)")
  const seenCodes = new Set<string>()
  for (const line of lines) {
    const courseMatch = line.match(/\b([A-Z]{2,5}\d{3,4})\b[\s:\-]+([A-Za-z0-9 &,+()/-]{3,80})/)
    if (!courseMatch) continue
    const code = courseMatch[1].toUpperCase()
    if (seenCodes.has(code)) continue
    seenCodes.add(code)

    const rest = courseMatch[2].trim()
    // Try extracting credits, grade letter, attendance % from the same line
    const creditsMatch = rest.match(/\b(\d+(?:\.\d+)?)\s*(?:cr|credits?)\b/i)
    const pctMatch = line.match(/\b(\d{1,3}(?:\.\d{1,2})?)\s*%/)
    const gradeMatch = line.match(/\bGrade\s*[:\-]?\s*(O|A\+|A|B\+|B|C|D|E|F)(?=\s|$)/i) ?? line.match(/\s(O|A\+|A|B\+|B|C|D|E|F)(?=\s|$)/)
    const cleanName = rest
      .replace(/\b\d+(?:\.\d+)?\s*(?:cr|credits?)\b.*/i, '')
      .replace(/\b\d{1,3}(?:\.\d{1,2})?\s*%.*/i, '')
      .trim()

    if (cleanName.length >= 2) {
      fields.push({
        targetModule: 'manager',
        recordGroupKey: `subject_${code}`,
        fieldName: 'subjectCode',
        originalValue: code,
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.9,
      })
      fields.push({
        targetModule: 'manager',
        recordGroupKey: `subject_${code}`,
        fieldName: 'subjectName',
        originalValue: cleanName,
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.85,
      })
      if (creditsMatch) {
        fields.push({
          targetModule: 'manager',
          recordGroupKey: `subject_${code}`,
          fieldName: 'credits',
          originalValue: Number(creditsMatch[1]),
          pageNumber: 1,
          sourceText: line.slice(0, 200),
          confidence: 0.86,
        })
      }
    }

    if (classifications.includes('grade_card') || classifications.includes('semester_result') || classifications.includes('transcript')) {
      if (gradeMatch) {
        fields.push({
          targetModule: 'gpa',
          recordGroupKey: `grade_${code}`,
          fieldName: 'subjectCode',
          originalValue: code,
          pageNumber: 1,
          sourceText: line.slice(0, 200),
          confidence: 0.88,
        })
        fields.push({
          targetModule: 'gpa',
          recordGroupKey: `grade_${code}`,
          fieldName: 'gradeLetter',
          originalValue: gradeMatch[1].toUpperCase(),
          pageNumber: 1,
          sourceText: line.slice(0, 200),
          confidence: 0.82,
        })
      }
    }

    if (classifications.includes('attendance_report') && pctMatch) {
      fields.push({
        targetModule: 'attendance',
        recordGroupKey: `att_${code}`,
        fieldName: 'subjectCode',
        originalValue: code,
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.88,
      })
      fields.push({
        targetModule: 'attendance',
        recordGroupKey: `att_${code}`,
        fieldName: 'reportedPercentage',
        originalValue: Number(pctMatch[1]),
        pageNumber: 1,
        sourceText: line.slice(0, 200),
        confidence: 0.82,
      })
    }
  }

  // 4. Exam / Assignment dates (YYYY-MM-DD or DD/MM/YYYY)
  if (classifications.includes('exam_schedule') || classifications.includes('assignment_sheet')) {
    const isExam = classifications.includes('exam_schedule')
    let idx = 0
    for (const line of lines) {
      const dateMatch = line.match(/\b(\d{4}-\d{2}-\d{2}|\d{2}[/-]\d{2}[/-]\d{4})\b/)
      if (!dateMatch) continue
      idx++
      const normalizedDate = dateMatch[1].includes('-') && dateMatch[1].length === 10 && dateMatch[1].indexOf('-') === 4
        ? dateMatch[1]
        : (() => {
            const parts = dateMatch[1].split(/[/-]/)
            return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : dateMatch[1]
          })()
      fields.push({
        targetModule: isExam ? 'exams' : 'assignments',
        recordGroupKey: `${isExam ? 'exam' : 'assignment'}_${idx}`,
        fieldName: isExam ? 'examDate' : 'dueDate',
        originalValue: normalizedDate,
        pageNumber: Math.min(pageCount, 1),
        sourceText: line.slice(0, 200),
        confidence: 0.8,
      })
      fields.push({
        targetModule: isExam ? 'exams' : 'assignments',
        recordGroupKey: `${isExam ? 'exam' : 'assignment'}_${idx}`,
        fieldName: 'title',
        originalValue: line.replace(dateMatch[1], '').replace(/^[\s:\-]+|[\s:\-]+$/g, '').slice(0, 140) || `${isExam ? 'Exam' : 'Assignment'} ${idx}`,
        pageNumber: Math.min(pageCount, 1),
        sourceText: line.slice(0, 200),
        confidence: 0.72,
      })
    }
  }

  // 5. Timetable entries (LPU spatial grid or line-by-line schedule)
  if (classifications.includes('academic_timetable')) {
    const timetableFields = deterministicExtractTimetableFields(lines, pageCount)
    fields.push(...timetableFields)
  }

  return fields
}

function deterministicExtractTimetableFields(lines: string[], pageCount: number): ExtractedRawField[] {
  const fields: ExtractedRawField[] = []
  let slotIdx = 0

  const pushSlot = (slot: {
    dayName: string
    startTime: string
    endTime: string
    subjectCode: string
    roomNumber?: string
    classType: 'L' | 'P' | 'T'
    groupCode?: string
    sourceText: string
    confidence: number
  }) => {
    slotIdx++
    const groupKey = `timetable_slot_${slotIdx}`
    const page = Math.min(pageCount, 1)
    const add = (fieldName: string, originalValue: unknown, conf = slot.confidence) => {
      fields.push({
        targetModule: 'timetable',
        recordGroupKey: groupKey,
        fieldName,
        originalValue,
        pageNumber: page,
        sourceText: slot.sourceText.slice(0, 240),
        confidence: conf,
      })
    }
    add('dayOfWeek', slot.dayName)
    add('startTime', slot.startTime)
    add('endTime', slot.endTime)
    add('subjectCode', slot.subjectCode)
    add('classType', slot.classType)
    if (slot.roomNumber) add('roomNumber', slot.roomNumber)
    if (slot.groupCode) add('groupCode', slot.groupCode)
  }

  // Pass A: Detect pipe-delimited table header with weekday columns (from PaddleOCR spatial rows or Markdown)
  let columnDays: Array<{ colIndex: number; dayName: string }> = []
  let timeColIndex = 0

  for (const line of lines) {
    if (!line.includes('|')) continue
    const cols = line.split('|').map((c) => c.trim())
    const detectedDays: Array<{ colIndex: number; dayName: string }> = []
    cols.forEach((col, idx) => {
      const wd = normalizeWeekday(col)
      if (wd) detectedDays.push({ colIndex: idx, dayName: wd.dayName })
      if (/^(timing|time|slot|period)/i.test(col)) timeColIndex = idx
    })

    if (detectedDays.length >= 3) {
      columnDays = detectedDays
      continue
    }

    if (columnDays.length >= 3) {
      const timeCandidate = cols[timeColIndex] ?? cols[0] ?? ''
      const timeRange = parseTimeRange(timeCandidate)
      if (!timeRange) continue

      for (const { colIndex, dayName } of columnDays) {
        const cell = cols[colIndex] ?? ''
        if (!cell || /^[-–—\s]*$/.test(cell)) continue
        const parsed = parseLpuTimetableCell(cell)
        if (!parsed) continue
        pushSlot({
          dayName,
          startTime: timeRange.startTime,
          endTime: timeRange.endTime,
          subjectCode: parsed.subjectCode,
          roomNumber: parsed.roomNumber,
          classType: parsed.classType,
          groupCode: parsed.groupCode,
          sourceText: `${dayName} ${timeRange.startTime}-${timeRange.endTime}: ${cell}`,
          confidence: 0.88,
        })
      }
    }
  }

  // Pass B: Line-by-line fallback (e.g. "Monday 09:00-09:50 Lecture / G:All C:CSE316 / R: 34-601")
  if (slotIdx === 0) {
    let activeDay: string | null = null
    for (const line of lines) {
      const dayPrefix = line.match(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/i)
      if (dayPrefix) {
        activeDay = normalizeWeekday(dayPrefix[1])?.dayName ?? activeDay
      }
      const timeMatch = line.match(/(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?\s*[-–—]\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i)
      if (!activeDay || !timeMatch) continue
      const range = parseTimeRange(timeMatch[1])
      if (!range) continue
      const parsed = parseLpuTimetableCell(line)
      if (!parsed) continue
      pushSlot({
        dayName: activeDay,
        startTime: range.startTime,
        endTime: range.endTime,
        subjectCode: parsed.subjectCode,
        roomNumber: parsed.roomNumber,
        classType: parsed.classType,
        groupCode: parsed.groupCode,
        sourceText: line,
        confidence: 0.84,
      })
    }
  }

  return fields
}

export function isExtractedTextSufficient(text: string, ocrConfidenceAvg: number | null): boolean {
  const clean = text.trim()
  if (clean.length < 80) return false
  if (ocrConfidenceAvg !== null && ocrConfidenceAvg < 0.65) return false
  return true
}

/**
 * Runs text-first Nemotron understanding (with deterministic fallback) on
 * already-extracted OCR text or manually pasted/edited academic text.
 */
export async function extractAcademicTextOnly(params: {
  userId?: string
  filename: string
  text: string
  institutionHint?: string
  pageCount?: number
  ocrEngine?: DocumentExtractionOutput['ocrEngine']
  ocrConfidenceAvg?: number | null
  ocrRegionsCount?: number
  warnings?: string[]
  imageBase64Fallback?: string
  mimeType?: string
}): Promise<DocumentExtractionOutput> {
  const cleanText = params.text.trim()
  const pageCount = params.pageCount ?? 1
  const ocrEngine = params.ocrEngine ?? 'manual-text'
  const ocrConfidenceAvg = params.ocrConfidenceAvg ?? null
  const ocrRegionsCount = params.ocrRegionsCount ?? 0
  const warnings = [...(params.warnings ?? [])]
  const usedVisionFallback = Boolean(params.imageBase64Fallback)

  const llmCfg = getDocumentAiProviderConfig()
  if (llmCfg.configured && (cleanText.length > 15 || params.imageBase64Fallback)) {
    const llmRes = await callStructuredDocumentLlm({
      userId: params.userId,
      filename: params.filename,
      mimeType: params.mimeType || 'text/plain',
      extractedText: cleanText,
      imageBase64: params.imageBase64Fallback,
      institutionHint: params.institutionHint,
    })
    if (llmRes.ok && llmRes.data) {
      return {
        classifications: llmRes.data.classifications,
        classificationConfidence: llmRes.data.classificationConfidence,
        pageCount,
        ocrEngine,
        ocrConfidenceAvg,
        ocrRegionsCount,
        warnings,
        providerUsed: llmRes.providerUsed,
        modelUsed: llmRes.modelUsed,
        extractedTextPreview: cleanText.slice(0, 300),
        extractedText: cleanText.slice(0, 24000),
        usedVisionFallback,
        fields: llmRes.data.fields.map((f) => ({
          targetModule: f.targetModule,
          recordGroupKey: f.recordGroupKey,
          fieldName: f.fieldName,
          originalValue: f.value,
          pageNumber: f.pageNumber ?? 1,
          sourceText: f.sourceText,
          confidence: f.confidence,
        })),
      }
    }
    if (llmRes.error) {
      warnings.push(`External LLM unavailable (${llmRes.error}); used deterministic parser.`)
    }
  }

  const cls = classifyDocumentFromText(cleanText, params.filename)
  const fields = deterministicExtractFields(cleanText, cls.classifications, pageCount)
  return {
    classifications: cls.classifications,
    classificationConfidence: cls.confidence,
    pageCount,
    ocrEngine,
    ocrConfidenceAvg,
    ocrRegionsCount,
    warnings,
    providerUsed: 'local-deterministic',
    modelUsed: 'deterministic-parser-v1',
    extractedTextPreview: cleanText.slice(0, 300),
    extractedText: cleanText.slice(0, 24000),
    usedVisionFallback: false,
    fields,
  }
}

export async function extractAcademicDocument(params: {
  documentId?: string
  userId?: string
  filename: string
  mimeType: string
  buffer: Buffer
  institutionHint?: string
}): Promise<DocumentExtractionOutput> {
  let pageCount = 1
  let text = ''
  let imageBase64Fallback: string | undefined
  let ocrEngine: DocumentExtractionOutput['ocrEngine'] =
    params.mimeType === 'application/pdf' ? 'local-pdf-stream' : 'local-tesseract'
  let ocrConfidenceAvg: number | null = null
  let ocrRegionsCount = 0
  const warnings: string[] = []

  // Try Python FastAPI PaddleOCR service first when configured
  if (isPaddleOcrConfigured()) {
    const paddle = await callPaddleOcrService({
      documentId: params.documentId || 'doc',
      filename: params.filename,
      mimeType: params.mimeType,
      buffer: params.buffer,
    })

    if (paddle.ok && paddle.payload) {
      ocrEngine = 'paddleocr'
      pageCount = paddle.payload.pageCount || 1
      text = paddle.payload.fullText || ''
      ocrConfidenceAvg = paddle.payload.averageConfidence ?? null
      ocrRegionsCount = paddle.payload.pages.reduce((s, p) => s + (p.regions?.length ?? 0), 0)
      warnings.push(...(paddle.payload.warnings ?? []))
    } else if (paddle.statusCode === 422) {
      throw new Error(paddle.error || 'Document could not be processed by OCR service')
    } else {
      warnings.push(
        paddle.available
          ? `PaddleOCR returned an error (${paddle.error}); used local fallback.`
          : 'PaddleOCR service unavailable; used local fallback.',
      )
    }
  }

  // Local fallback if PaddleOCR was not configured or was unavailable
  if (ocrEngine !== 'paddleocr') {
    if (params.mimeType === 'application/pdf') {
      const pdfInfo = inspectPdfBuffer(params.buffer)
      if (!pdfInfo.valid) {
        throw new Error(pdfInfo.error || 'Corrupted PDF document')
      }
      pageCount = pdfInfo.pageCount
      text = pdfInfo.text
    } else if (params.mimeType.startsWith('image/')) {
      text = await runImageOcr(params.buffer)
    }
  }

  // Text-first: send image only when extracted text is sparse or low-confidence
  if (params.mimeType.startsWith('image/') && !isExtractedTextSufficient(text, ocrConfidenceAvg)) {
    imageBase64Fallback = params.buffer.toString('base64')
    warnings.push('Extracted text was sparse or low-confidence; included image fallback for Nemotron understanding.')
  }

  return extractAcademicTextOnly({
    userId: params.userId,
    filename: params.filename,
    text,
    institutionHint: params.institutionHint,
    pageCount,
    ocrEngine,
    ocrConfidenceAvg,
    ocrRegionsCount,
    warnings,
    imageBase64Fallback,
    mimeType: params.mimeType,
  })
}
