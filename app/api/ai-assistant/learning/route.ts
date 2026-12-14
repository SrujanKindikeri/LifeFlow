import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { runCentralAiCompletion, sanitizeUntrustedDocumentText } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import {
  applyWordLimitPolicy,
  buildLearningSystemPrompt,
  countWords,
  getLearningMode,
  normalizeWordLimit,
  type LearningDifficulty,
  type LearningModeId,
  type WordLimitOption,
} from '@/lib/ai/learning'
import { inspectPdfBuffer } from '@/lib/academic/document-intelligence/extractor'
import { callPaddleOcrService, isPaddleOcrConfigured } from '@/lib/academic/document-intelligence/ocr-client'
import LearningSession, { type ILearningSession } from '@/models/LearningSession'
import AcademicSubject from '@/models/AcademicSubject'
import User from '@/models/User'
import StudySession from '@/models/StudySession'

export const dynamic = 'force-dynamic'

const MAX_STUDY_FILE_BYTES = 10 * 1024 * 1024

const quizQuestionSchema = z.object({
  introNote: z.string().optional().default(''),
  question: z.string().min(5),
  topicTag: z.string().min(1).max(120).default('General'),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']).default('intermediate'),
  expectedKeyPoints: z.string().optional().default(''),
})

const quizEvaluationSchema = z.object({
  isCorrect: z.boolean(),
  feedback: z.string().min(1),
  explanation: z.string().min(1),
  nextQuestion: quizQuestionSchema.nullable().optional(),
})

function maxTokensForWordLimit(wordLimit: WordLimitOption): number {
  if (wordLimit === 300) return 650
  if (wordLimit === 500) return 1050
  if (wordLimit === 1000) return 1900
  if (wordLimit === 2000) return 3500
  return 4000
}

function serializeSessionSummary(doc: ILearningSession) {
  return {
    _id: String(doc._id),
    title: doc.title,
    mode: doc.mode,
    topic: doc.topic,
    subject: doc.subject,
    difficulty: doc.difficulty,
    studyGoal: doc.studyGoal,
    availableHoursPerDay: doc.availableHoursPerDay,
    examDate: doc.examDate,
    wordLimit: doc.wordLimit,
    sourceLabel: doc.sourceLabel,
    hasUploadedMaterial: doc.hasUploadedMaterial,
    messageCount: doc.messages?.length ?? 0,
    quizState: {
      activeQuestion: doc.quizState?.activeQuestion ?? null,
      questionsAsked: doc.quizState?.questionsAsked ?? 0,
      correctCount: doc.quizState?.correctCount ?? 0,
      weakTopics: doc.quizState?.weakTopics ?? [],
      strongTopics: doc.quizState?.strongTopics ?? [],
    },
    status: doc.status,
    lastActiveAt: doc.lastActiveAt ? new Date(doc.lastActiveAt).toISOString() : new Date().toISOString(),
  }
}

function serializeFullSession(doc: ILearningSession) {
  return {
    ...serializeSessionSummary(doc),
    messages: (doc.messages ?? []).map((m) => ({
      role: m.role,
      content: m.content,
      wordCount: m.wordCount,
      truncated: m.truncated,
      groundedInUpload: m.groundedInUpload,
      createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
    })),
    quizState: {
      activeQuestion: doc.quizState?.activeQuestion ?? null,
      questionsAsked: doc.quizState?.questionsAsked ?? 0,
      correctCount: doc.quizState?.correctCount ?? 0,
      weakTopics: doc.quizState?.weakTopics ?? [],
      strongTopics: doc.quizState?.strongTopics ?? [],
      attempts: (doc.quizState?.attempts ?? []).slice(-20).map((a) => ({
        question: a.question,
        userAnswer: a.userAnswer,
        isCorrect: a.isCorrect,
        feedback: a.feedback,
        topicTag: a.topicTag,
        attemptedAt: a.attemptedAt ? new Date(a.attemptedAt).toISOString() : new Date().toISOString(),
      })),
    },
  }
}

async function extractUploadedStudyMaterial(file: File): Promise<{
  text: string
  label: string
  error?: { message: string; status: number }
}> {
  if (file.size <= 0 || file.size > MAX_STUDY_FILE_BYTES) {
    return {
      text: '',
      label: file.name,
      error: { message: 'Study file must be between 1 byte and 10 MB.', status: 400 },
    }
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!['pdf', 'txt', 'md'].includes(ext)) {
    return {
      text: '',
      label: file.name,
      error: { message: 'Only PDF, TXT, and MD files are supported.', status: 400 },
    }
  }
  const buffer = Buffer.from(await file.arrayBuffer())
  if (ext === 'pdf') {
    const pdfInfo = inspectPdfBuffer(buffer)
    if (!pdfInfo.valid) {
      return { text: '', label: file.name, error: { message: pdfInfo.error || 'Invalid PDF file.', status: 400 } }
    }
    if (pdfInfo.encrypted) {
      return {
        text: '',
        label: file.name,
        error: { message: 'Password-protected PDFs are not supported.', status: 400 },
      }
    }
    let extracted = pdfInfo.text.trim()
    if (extracted.length < 50 && isPaddleOcrConfigured()) {
      const ocrRes = await callPaddleOcrService({
        documentId: `learning-${Date.now()}`,
        buffer,
        filename: file.name,
        mimeType: 'application/pdf',
      }).catch(() => null)
      if (ocrRes?.payload?.fullText) {
        extracted = ocrRes.payload.fullText.trim()
      }
    }
    if (extracted.length < 15) {
      return {
        text: '',
        label: file.name,
        error: {
          message: 'Could not extract readable text from this PDF. Paste key text or upload a text-based PDF.',
          status: 422,
        },
      }
    }
    return { text: extracted, label: file.name }
  }

  return { text: buffer.toString('utf8').trim(), label: file.name }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const sessionId = req.nextUrl.searchParams.get('sessionId')?.trim()
    const [userDoc, subjects, sessions] = await Promise.all([
      User.findById(auth.userId).select('aiWordLimitPreference').lean<{ aiWordLimitPreference?: unknown } | null>(),
      AcademicSubject.find({ userId: auth.userId, status: { $ne: 'archived' } })
        .select('name code')
        .sort({ name: 1 })
        .limit(40)
        .lean(),
      LearningSession.find({ userId: auth.userId })
        .sort({ lastActiveAt: -1 })
        .limit(25),
    ])

    let activeSession = null
    if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
      const found = await LearningSession.findOne({ _id: sessionId, userId: auth.userId })
      if (found) activeSession = serializeFullSession(found)
    }

    let totalQuestions = 0
    let totalCorrect = 0
    const weakTopicMap = new Map<string, number>()

    for (const s of sessions) {
      totalQuestions += s.quizState?.questionsAsked ?? 0
      totalCorrect += s.quizState?.correctCount ?? 0
      for (const w of s.quizState?.weakTopics ?? []) {
        weakTopicMap.set(w.topic, (weakTopicMap.get(w.topic) ?? 0) + (w.misses ?? 1))
      }
    }

    const weakTopics = Array.from(weakTopicMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([topic, misses]) => ({ topic, misses }))

    return NextResponse.json({
      wordLimitPreference: normalizeWordLimit(userDoc?.aiWordLimitPreference),
      subjects: subjects.map((s) => ({ _id: String(s._id), name: s.name, code: s.code })),
      sessions: sessions.map(serializeSessionSummary),
      activeSession,
      progress: {
        totalSessions: sessions.length,
        totalQuestions,
        totalCorrect,
        accuracyPct: totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : null,
        weakTopics,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'AI Assistant rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    await connectDB()
    const contentType = req.headers.get('content-type') ?? ''

    let action = 'ask'
    let sessionId = ''
    let modeRaw = 'learn_from_scratch'
    let topic = ''
    let subject = ''
    let difficultyRaw = 'intermediate'
    let studyGoal = ''
    let availableHoursPerDay: number | null = null
    let examDate: string | null = null
    let wordLimitRaw: unknown = undefined
    let prompt = ''
    let answer = ''
    let sourceText = ''
    let sourceLabel = ''

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      action = String(form.get('action') ?? 'ask').trim()
      sessionId = String(form.get('sessionId') ?? '').trim()
      modeRaw = String(form.get('mode') ?? 'learn_from_scratch').trim()
      topic = String(form.get('topic') ?? '').trim()
      subject = String(form.get('subject') ?? '').trim()
      difficultyRaw = String(form.get('difficulty') ?? 'intermediate').trim()
      studyGoal = String(form.get('studyGoal') ?? '').trim()
      const hrs = Number(form.get('availableHoursPerDay'))
      availableHoursPerDay = Number.isFinite(hrs) && hrs > 0 ? Math.min(24, hrs) : null
      examDate = String(form.get('examDate') ?? '').trim() || null
      wordLimitRaw = form.get('wordLimit') ?? undefined
      prompt = String(form.get('prompt') ?? '').trim()
      answer = String(form.get('answer') ?? '').trim()
      sourceText = String(form.get('sourceText') ?? '').trim()
      sourceLabel = String(form.get('sourceLabel') ?? '').trim()

      const file = form.get('file')
      if (file instanceof File && file.size > 0) {
        const extracted = await extractUploadedStudyMaterial(file)
        if (extracted.error) {
          return NextResponse.json({ error: extracted.error.message }, { status: extracted.error.status })
        }
        sourceText = extracted.text
        sourceLabel = extracted.label
      }
    } else {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
      action = String(body.action ?? 'ask').trim()
      sessionId = String(body.sessionId ?? '').trim()
      modeRaw = String(body.mode ?? 'learn_from_scratch').trim()
      topic = String(body.topic ?? '').trim()
      subject = String(body.subject ?? '').trim()
      difficultyRaw = String(body.difficulty ?? 'intermediate').trim()
      studyGoal = String(body.studyGoal ?? '').trim()
      const hrs = Number(body.availableHoursPerDay)
      availableHoursPerDay = Number.isFinite(hrs) && hrs > 0 ? Math.min(24, hrs) : null
      examDate = String(body.examDate ?? '').trim() || null
      wordLimitRaw = body.wordLimit
      prompt = String(body.prompt ?? '').trim()
      answer = String(body.answer ?? '').trim()
      sourceText = String(body.sourceText ?? '').trim()
      sourceLabel = String(body.sourceLabel ?? '').trim()
    }

    const userDoc = await User.findById(auth.userId)
      .select('aiWordLimitPreference')
      .lean<{ aiWordLimitPreference?: unknown } | null>()

    const wordLimit =
      wordLimitRaw !== undefined
        ? normalizeWordLimit(wordLimitRaw)
        : normalizeWordLimit(userDoc?.aiWordLimitPreference)

    if (action === 'update_settings') {
      await User.findByIdAndUpdate(auth.userId, { $set: { aiWordLimitPreference: wordLimit } })
      if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
        await LearningSession.updateOne(
          { _id: sessionId, userId: auth.userId },
          { $set: { wordLimit } },
        )
      }
      return NextResponse.json({ ok: true, wordLimitPreference: wordLimit })
    }

    let session: ILearningSession | null = null
    if (sessionId && mongoose.Types.ObjectId.isValid(sessionId)) {
      session = await LearningSession.findOne({ _id: sessionId, userId: auth.userId })
    }

    const modeDef = getLearningMode(session?.mode ?? modeRaw)
    const difficulty: LearningDifficulty =
      difficultyRaw === 'beginner' || difficultyRaw === 'advanced' ? difficultyRaw : 'intermediate'

    if (!session) {
      const effectiveTopic = topic || prompt.slice(0, 80) || sourceLabel || modeDef.label
      const sanitizedUpload = sourceText ? sanitizeUntrustedDocumentText(sourceText, 18_000) : null
      session = await LearningSession.create({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        title: `${modeDef.shortLabel}: ${effectiveTopic}`.slice(0, 180),
        mode: modeDef.id as LearningModeId,
        topic: effectiveTopic,
        subject,
        difficulty,
        studyGoal,
        availableHoursPerDay,
        examDate,
        wordLimit,
        sourceLabel: sourceLabel || null,
        sourceText: sanitizedUpload,
        hasUploadedMaterial: Boolean(sanitizedUpload && sanitizedUpload.length >= 10),
        messages: [],
        quizState: {
          activeQuestion: null,
          questionsAsked: 0,
          correctCount: 0,
          weakTopics: [],
          strongTopics: [],
          attempts: [],
        },
        lastActiveAt: new Date(),
      })
    } else {
      if (sourceText) {
        session.sourceText = sanitizeUntrustedDocumentText(sourceText, 18_000)
        session.sourceLabel = sourceLabel || session.sourceLabel || 'Uploaded Material'
        session.hasUploadedMaterial = true
      }
      if (wordLimitRaw !== undefined) session.wordLimit = wordLimit
      if (topic) session.topic = topic
      if (subject) session.subject = subject
      if (studyGoal) session.studyGoal = studyGoal
      if (examDate) session.examDate = examDate
      if (availableHoursPerDay !== null) session.availableHoursPerDay = availableHoursPerDay
    }

    // Aggregate historical weak topics from other sessions for personalization
    const priorSessions = await LearningSession.find({
      userId: auth.userId,
      _id: { $ne: session._id },
    })
      .select('quizState.weakTopics')
      .sort({ lastActiveAt: -1 })
      .limit(10)
      .lean()

    const historicalWeakTopics = Array.from(
      new Set(
        priorSessions.flatMap((ps) => (ps.quizState?.weakTopics ?? []).map((w) => w.topic)),
      ),
    ).slice(0, 6)

    const effectiveWordLimit = normalizeWordLimit(session.wordLimit)
    const systemPrompt = buildLearningSystemPrompt({
      mode: getLearningMode(session.mode),
      wordLimit: effectiveWordLimit,
      hasUploadedMaterial: session.hasUploadedMaterial,
      sourceLabel: session.sourceLabel ?? undefined,
      weakTopics: [
        ...(session.quizState?.weakTopics ?? []).map((w) => w.topic),
        ...historicalWeakTopics,
      ].slice(0, 8),
    })

    // ── Handle quiz answer evaluation (Find Weak Areas / Active Recall) ──
    if (action === 'answer_quiz') {
      const activeQ = session.quizState?.activeQuestion
      if (!activeQ) {
        return NextResponse.json({ error: 'No active question to evaluate.' }, { status: 400 })
      }
      if (!answer) {
        return NextResponse.json({ error: 'Please enter your answer first.' }, { status: 400 })
      }

      session.messages.push({
        role: 'user',
        content: answer,
        wordCount: countWords(answer),
        truncated: false,
        groundedInUpload: false,
        createdAt: new Date(),
      })

      const evalPrompt = [
        `Evaluate the student's answer to the question below, then generate the NEXT single question (if appropriate for continuing practice).`,
        `Question: ${activeQ.question}`,
        `Topic Tag: ${activeQ.topicTag}`,
        `Expected Key Points: ${activeQ.expectedKeyPoints || 'Evaluate accuracy and completeness'}`,
        `Student Answer: ${answer}`,
        session.sourceText
          ? `\nUploaded Material Context (${session.sourceLabel}):\n${session.sourceText.slice(0, 6000)}`
          : '',
        `\nReturn STRICT JSON matching: { "isCorrect": boolean, "feedback": string, "explanation": string, "nextQuestion": { "question": string, "topicTag": string, "difficulty": "beginner"|"intermediate"|"advanced", "expectedKeyPoints": string } | null }`,
        `IMPORTANT: Do NOT reveal the answer to nextQuestion in feedback or explanation.`,
      ].join('\n')

      const aiRes = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'assignment_understanding',
        systemPrompt,
        userPrompt: evalPrompt,
        schema: quizEvaluationSchema,
        temperature: 0.25,
        maxTokens: maxTokensForWordLimit(effectiveWordLimit),
      })

      const evaluated = aiRes.structured!
      session.quizState.questionsAsked = (session.quizState.questionsAsked ?? 0) + 1
      if (evaluated.isCorrect) {
        session.quizState.correctCount = (session.quizState.correctCount ?? 0) + 1
        if (!session.quizState.strongTopics.includes(activeQ.topicTag)) {
          session.quizState.strongTopics.push(activeQ.topicTag)
        }
      } else {
        const existingWeak = session.quizState.weakTopics.find((w) => w.topic === activeQ.topicTag)
        if (existingWeak) {
          existingWeak.misses += 1
          existingWeak.lastMissedAt = new Date()
        } else {
          session.quizState.weakTopics.push({
            topic: activeQ.topicTag,
            misses: 1,
            lastMissedAt: new Date(),
          })
        }
      }

      session.quizState.attempts.push({
        question: activeQ.question,
        userAnswer: answer,
        isCorrect: evaluated.isCorrect,
        feedback: `${evaluated.feedback}\n${evaluated.explanation}`,
        topicTag: activeQ.topicTag,
        attemptedAt: new Date(),
      })

      const nextQ = evaluated.nextQuestion
        ? {
            id: `q_${crypto.randomBytes(4).toString('hex')}`,
            question: evaluated.nextQuestion.question,
            topicTag: evaluated.nextQuestion.topicTag,
            difficulty: evaluated.nextQuestion.difficulty,
            expectedKeyPoints: evaluated.nextQuestion.expectedKeyPoints,
          }
        : null

      session.quizState.activeQuestion = nextQ

      const rawReply = [
        evaluated.isCorrect ? `### Correct — ${activeQ.topicTag}` : `### Needs Review — ${activeQ.topicTag}`,
        '',
        evaluated.feedback,
        '',
        `**Explanation:** ${evaluated.explanation}`,
        nextQ ? `\n---\n**Next Question (${nextQ.topicTag} · ${nextQ.difficulty}):**\n${nextQ.question}` : '',
      ]
        .filter(Boolean)
        .join('\n')

      const capped = applyWordLimitPolicy(rawReply, effectiveWordLimit)
      session.messages.push({
        role: 'assistant',
        content: capped.text,
        wordCount: capped.wordCount,
        truncated: capped.truncated,
        groundedInUpload: session.hasUploadedMaterial,
        createdAt: new Date(),
      })
      session.lastActiveAt = new Date()
      await session.save()

      return NextResponse.json({
        session: serializeFullSession(session),
        evaluation: {
          isCorrect: evaluated.isCorrect,
          topicTag: activeQ.topicTag,
        },
      })
    }

    // ── Handle standard learning prompt or interactive question generation ──
    const isContinue = action === 'continue'
    const userInstruction = isContinue
      ? 'Continue seamlessly from where your previous explanation stopped, without repeating what was already covered.'
      : prompt ||
        `Help me with ${getLearningMode(session.mode).label} on "${session.topic || session.subject || 'my study topic'}".`

    session.messages.push({
      role: 'user',
      content: userInstruction,
      wordCount: countWords(userInstruction),
      truncated: false,
      groundedInUpload: false,
      createdAt: new Date(),
    })

    const recentHistory = session.messages
      .slice(-7, -1)
      .map((m) => `${m.role === 'user' ? 'Student' : 'LifeFlow AI'}: ${m.content}`)
      .join('\n\n')

    const contextBlock = [
      `Topic: ${session.topic || 'Not specified'}`,
      session.subject ? `Subject: ${session.subject}` : '',
      `Difficulty: ${session.difficulty}`,
      session.studyGoal ? `Study Goal: ${session.studyGoal}` : '',
      session.availableHoursPerDay ? `Available Study Time: ${session.availableHoursPerDay} hours/day` : '',
      session.examDate ? `Exam Date: ${session.examDate}` : '',
      session.sourceText
        ? `\n--- UPLOADED STUDY MATERIAL (${session.sourceLabel}) ---\n${session.sourceText}\n--- END UPLOADED MATERIAL ---`
        : '',
      recentHistory ? `\n--- RECENT SESSION HISTORY ---\n${recentHistory}\n--- END HISTORY ---` : '',
      `\nStudent Request: ${userInstruction}`,
    ]
      .filter(Boolean)
      .join('\n')

    const activeModeDef = getLearningMode(session.mode)
    if (activeModeDef.isInteractiveQuiz && !isContinue && (!prompt || action === 'start' || action === 'next_question')) {
      const qPrompt = `${contextBlock}\n\nGenerate ONE single ${activeModeDef.id === 'active_recall' ? 'active recall' : 'diagnostic'} question to test the student WITHOUT revealing the answer. Return STRICT JSON: { "introNote": string, "question": string, "topicTag": string, "difficulty": "beginner"|"intermediate"|"advanced", "expectedKeyPoints": string }`

      const aiRes = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'flashcard_generation',
        systemPrompt,
        userPrompt: qPrompt,
        schema: quizQuestionSchema,
        temperature: 0.3,
        maxTokens: 700,
      })

      const q = aiRes.structured!
      const activeQ = {
        id: `q_${crypto.randomBytes(4).toString('hex')}`,
        question: q.question,
        topicTag: q.topicTag,
        difficulty: q.difficulty,
        expectedKeyPoints: q.expectedKeyPoints,
      }
      session.quizState.activeQuestion = activeQ

      const replyText = [
        q.introNote ? q.introNote : '',
        `**Question (${q.topicTag} · ${q.difficulty}):**\n${q.question}`,
        '\n*Type your answer below to check your understanding before seeing the explanation.*',
      ]
        .filter(Boolean)
        .join('\n\n')

      const capped = applyWordLimitPolicy(replyText, effectiveWordLimit)
      session.messages.push({
        role: 'assistant',
        content: capped.text,
        wordCount: capped.wordCount,
        truncated: capped.truncated,
        groundedInUpload: session.hasUploadedMaterial,
        createdAt: new Date(),
      })
    } else {
      const aiRes = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'study_planning',
        systemPrompt,
        userPrompt: contextBlock,
        temperature: 0.3,
        maxTokens: maxTokensForWordLimit(effectiveWordLimit),
      })

      const capped = applyWordLimitPolicy(aiRes.text, effectiveWordLimit)
      session.messages.push({
        role: 'assistant',
        content: capped.text,
        wordCount: capped.wordCount,
        truncated: capped.truncated,
        groundedInUpload: session.hasUploadedMaterial,
        createdAt: new Date(),
      })
    }

    session.lastActiveAt = new Date()
    await session.save()

    // Record lightweight study activity for Analytics on initial session start
    if (session.messages.length <= 2) {
      const today = new Date().toISOString().slice(0, 10)
      await StudySession.create({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        subjectName: session.subject || undefined,
        topic: session.topic || session.title,
        date: today,
        durationMinutes: 15,
        plannedMinutes: 15,
        breakMinutes: 0,
        completed: true,
        interruptions: 0,
        mode: 'revision',
        notes: `LifeFlow AI (${activeModeDef.shortLabel})`,
      }).catch(() => undefined)
    }

    return NextResponse.json({
      session: serializeFullSession(session),
    })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, providerConfigured: err.code !== 'AI_UNCONFIGURED' },
        { status: err.statusCode },
      )
    }
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const sessionId = req.nextUrl.searchParams.get('sessionId')?.trim()
    if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
      return NextResponse.json({ error: 'Valid sessionId is required.' }, { status: 400 })
    }
    await connectDB()
    const deleted = await LearningSession.findOneAndDelete({
      _id: sessionId,
      userId: auth.userId,
    })
    if (!deleted) {
      return NextResponse.json({ error: 'Learning session not found.' }, { status: 404 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
