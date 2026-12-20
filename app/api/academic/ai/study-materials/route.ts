/**
 * app/api/academic/ai/study-materials/route.ts
 *
 * POST — Generate AI-powered study materials from provided text or notes.
 *
 * Actions:
 *   summary            → Bullet-point summary of notes
 *   practice_questions → Practice questions with answers
 *   exam_simulation    → Full mock exam from exam syllabus
 *   flashcards         → Flashcard-style Q&A cards
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { runCentralAiCompletion, sanitizeUntrustedDocumentText } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import AcademicExam from '@/models/AcademicExam'
import Note from '@/models/Note'

export const dynamic = 'force-dynamic'

const studyMaterialsRequestSchema = z.object({
  action: z.enum(['summary', 'practice_questions', 'exam_simulation', 'flashcards']),
  text: z.string().max(14_000).optional(),
  noteIds: z.array(z.string()).max(10).optional(),
  examId: z.string().optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
  count: z.number().int().min(3).max(30).optional().default(10),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const body = await req.json()
    const parsed = studyMaterialsRequestSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.data?.action ? parsed.error.issues[0].message : 'Invalid request' }, { status: 400 })
    }

    const { action, text, noteIds, examId, difficulty, count } = parsed.data

    await connectDB()

    // Gather source content
    let sourceText = ''

    if (text) {
      sourceText = sanitizeUntrustedDocumentText(text, 14_000)
    } else if (noteIds && noteIds.length > 0) {
      const validIds = noteIds.filter((id) => isValidObjectId(id))
      const notes = await Note.find({
        _id: { $in: validIds },
        userId: auth.userId,
        deleted: { $ne: true },
      })
        .select('title content')
        .lean()

      sourceText = notes
        .map((n) => `# ${n.title}\n${n.content ?? ''}`)
        .join('\n\n')
        .slice(0, 14_000)
      sourceText = sanitizeUntrustedDocumentText(sourceText, 14_000)
    }

    if (action === 'exam_simulation') {
      if (!examId || !isValidObjectId(examId)) {
        return NextResponse.json({ error: 'examId is required for exam_simulation.' }, { status: 400 })
      }
      const exam = await AcademicExam.findOne({ _id: examId, userId: auth.userId }).lean()
      if (!exam) return NextResponse.json({ error: 'Exam not found' }, { status: 404 })

      const topicsList = exam.syllabusTopics.map((t) => t.title).join(', ') || 'General topics'
      const duration = Math.round((count ?? 10) * 2.5)

      const mockExamSchema = z.object({
        examTitle: z.string().max(160),
        totalMarks: z.number().int().min(1),
        suggestedDuration: z.number().int().min(5),
        instructions: z.string().max(400),
        questions: z.array(
          z.object({
            questionNumber: z.number().int(),
            type: z.enum(['mcq', 'short_answer', 'long_answer', 'fill_in_blank']),
            question: z.string().max(600),
            options: z.array(z.string().max(200)).max(5).optional(),
            answer: z.string().max(800),
            marks: z.number().int().min(1),
          }),
        ).max(30),
      })

      const result = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'study_planning',
        systemPrompt:
          'You are an expert university examiner. Create a realistic mock exam. Return valid JSON only.',
        userPrompt: `Create a ${duration}-minute mock exam with ${count} questions for "${exam.examName}" (${exam.examType}).
Topics to cover: ${topicsList}.
Mix MCQs, short answer, and long answer questions. Include answer keys.`,
        schema: mockExamSchema,
        temperature: 0.3,
      })

      return NextResponse.json({
        action,
        requestId: result.requestId,
        model: result.model,
        mockExam: result.structured,
      })
    }

    if (!sourceText || sourceText.trim().length < 20) {
      return NextResponse.json(
        { error: 'No source text provided. Supply "text" or "noteIds".' },
        { status: 400 },
      )
    }

    if (action === 'summary') {
      const summarySchema = z.object({
        title: z.string().max(160),
        summary: z.string().max(2000),
        keyPoints: z.array(z.string().max(300)).max(10),
        keyTerms: z.array(z.string().max(80)).max(20),
      })

      const result = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'study_planning',
        systemPrompt:
          'You are an academic summarizer. Summarize the provided lecture notes concisely. Return valid JSON only.',
        userPrompt: `Summarize these notes in 5–8 key bullet points. Focus on core concepts, formulas, and exam-relevant facts.\n\n${sourceText}`,
        schema: summarySchema,
        temperature: 0.2,
      })

      return NextResponse.json({ action, requestId: result.requestId, model: result.model, ...result.structured })
    }

    if (action === 'practice_questions') {
      const questionsSchema = z.object({
        questions: z.array(
          z.object({
            question: z.string().max(600),
            answer: z.string().max(800),
            difficulty: z.enum(['easy', 'medium', 'hard']),
            type: z.enum(['mcq', 'short_answer', 'conceptual']).optional().default('short_answer'),
            options: z.array(z.string().max(200)).max(5).optional(),
          }),
        ).max(30),
      })

      const result = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'study_planning',
        systemPrompt:
          'You are an academic quiz generator. Generate practice questions with answer keys from the provided notes. Return valid JSON only.',
        userPrompt: `Generate ${count} ${difficulty} practice questions from these notes. Include answer keys.\n\n${sourceText}`,
        schema: questionsSchema,
        temperature: 0.3,
      })

      return NextResponse.json({ action, requestId: result.requestId, model: result.model, ...result.structured })
    }

    if (action === 'flashcards') {
      const flashcardsSchema = z.object({
        cards: z.array(
          z.object({
            front: z.string().max(400),
            back: z.string().max(800),
            topic: z.string().max(80).optional(),
            difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
          }),
        ).max(30),
      })

      const result = await runCentralAiCompletion({
        userId: auth.userId,
        operation: 'study_planning',
        systemPrompt:
          'You are a flashcard generator for university students. Create concise question-answer pairs from the notes. Return valid JSON only.',
        userPrompt: `Create ${count} flashcards from these notes. Front: concept/question. Back: explanation/answer.\n\n${sourceText}`,
        schema: flashcardsSchema,
        temperature: 0.25,
      })

      return NextResponse.json({ action, requestId: result.requestId, model: result.model, ...result.structured })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    return handleApiAuthError(err)
  }
}
