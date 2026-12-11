import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { runCentralAiCompletion, sanitizeUntrustedDocumentText } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import { inspectPdfBuffer } from '@/lib/academic/document-intelligence/extractor'
import { callPaddleOcrService, isPaddleOcrConfigured } from '@/lib/academic/document-intelligence/ocr-client'
import AiChatMessage from '@/models/AiChatMessage'

export const dynamic = 'force-dynamic'

const MAX_STUDY_FILE_BYTES = 10 * 1024 * 1024 // 10 MB

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'AI Assistant rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const contentType = req.headers.get('content-type') ?? ''
    let question = ''
    let sourceText = ''
    let sourceLabel = 'Pasted Study Notes'
    let examDate = ''
    let pageCount = 0
    let usedOcr = false
    let conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = []

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData()
      question = String(form.get('question') ?? '').trim()
      sourceText = String(form.get('sourceText') ?? '').trim()
      sourceLabel = String(form.get('sourceLabel') ?? '').trim() || sourceLabel
      examDate = String(form.get('examDate') ?? '').trim()
      const histRaw = String(form.get('history') ?? '[]')
      try {
        const parsedHist = JSON.parse(histRaw)
        if (Array.isArray(parsedHist)) conversationHistory = parsedHist.slice(-8)
      } catch {
        // Ignore invalid history JSON
      }

      const file = form.get('file')
      if (file instanceof File) {
        if (file.size <= 0 || file.size > MAX_STUDY_FILE_BYTES) {
          return NextResponse.json({ error: 'Study file must be between 1 byte and 10 MB.' }, { status: 400 })
        }
        const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
        if (!['pdf', 'txt', 'md'].includes(ext)) {
          return NextResponse.json({ error: 'Only PDF, TXT, and MD files are supported in Study Guide.' }, { status: 400 })
        }
        sourceLabel = file.name
        const buffer = Buffer.from(await file.arrayBuffer())

        if (ext === 'pdf') {
          const pdfInfo = inspectPdfBuffer(buffer)
          if (!pdfInfo.valid) {
            return NextResponse.json({ error: pdfInfo.error || 'Invalid PDF file.' }, { status: 400 })
          }
          if (pdfInfo.encrypted) {
            return NextResponse.json({ error: 'Password-protected PDFs are not supported. Remove the password first.' }, { status: 400 })
          }
          pageCount = pdfInfo.pageCount
          sourceText = pdfInfo.text.trim()

          if (sourceText.length < 50 && isPaddleOcrConfigured()) {
            const ocrRes = await callPaddleOcrService({
              documentId: `study-guide-${Date.now()}`,
              buffer,
              filename: file.name,
              mimeType: 'application/pdf',
            }).catch(() => null)
            if (ocrRes?.payload?.fullText) {
              sourceText = ocrRes.payload.fullText.trim()
              usedOcr = true
            }
          }

          if (sourceText.length < 20) {
            return NextResponse.json(
              { error: 'Could not extract readable text from this PDF. If it is a scanned PDF, paste the key text or ensure OCR is active.' },
              { status: 422 },
            )
          }
        } else {
          sourceText = buffer.toString('utf8').trim()
        }
      }
    } else {
      const body = (await req.json().catch(() => ({}))) as {
        question?: string
        sourceText?: string
        sourceLabel?: string
        examDate?: string
        history?: Array<{ role: 'user' | 'assistant'; content: string }>
      }
      question = String(body.question ?? '').trim()
      sourceText = String(body.sourceText ?? '').trim()
      sourceLabel = String(body.sourceLabel ?? '').trim() || sourceLabel
      examDate = String(body.examDate ?? '').trim()
      if (Array.isArray(body.history)) {
        conversationHistory = body.history.slice(-8)
      }
    }

    if (!question) {
      return NextResponse.json({ error: 'Please enter a study question or instruction.' }, { status: 400 })
    }
    if (!sourceText || sourceText.length < 10) {
      return NextResponse.json({ error: 'Please attach a PDF or paste study material first.' }, { status: 400 })
    }

    const sanitizedSource = sanitizeUntrustedDocumentText(sourceText, 18_000)
    const historyBlock =
      conversationHistory.length > 0
        ? `\nPrevious Study Conversation:\n${conversationHistory
            .map((m) => `${m.role === 'user' ? 'Student' : 'Study Guide'}: ${m.content.slice(0, 600)}`)
            .join('\n')}\n`
        : ''

    const systemPrompt = [
      'You are LifeFlow AI Study Guide — an accurate, structured academic tutor.',
      'Rules:',
      '1. Ground all factual answers in the provided <study_source> material.',
      '2. Clearly distinguish content directly from the source ("From Source") vs. helpful supplementary explanations ("Explanation").',
      '3. If the source does not contain the answer to a question, state clearly: "The provided material does not cover this." Do NOT fabricate facts.',
      '4. Reference page numbers or section headings when present in the source.',
      '5. Format responses for rapid scanning using clear headings, numbered steps, ⭐ Key Points, Definitions, Markdown tables when useful, and a concise Revision Checklist when appropriate.',
    ].join('\n')

    const userPrompt = [
      `Source Title: ${sourceLabel}${pageCount > 0 ? ` (${pageCount} pages${usedOcr ? ', OCR extracted' : ''})` : ''}`,
      examDate ? `Target Exam Date: ${examDate}` : '',
      historyBlock,
      '<study_source>',
      sanitizedSource,
      '</study_source>',
      '',
      `Student Request: ${question}`,
    ]
      .filter(Boolean)
      .join('\n')

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)

    const aiRes = await runCentralAiCompletion({
      userId: auth.userId,
      operation: 'syllabus_understanding',
      systemPrompt,
      userPrompt,
      temperature: 0.3,
      maxTokens: 1600,
    })

    await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'user',
        content: `[Study Guide · ${sourceLabel}] ${question}`,
        period: 'monthly',
        mode: 'ai_provider',
      },
      {
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: aiRes.text,
        period: 'monthly',
        mode: 'ai_provider',
      },
    ])

    return NextResponse.json({
      answer: aiRes.text,
      sourceLabel,
      sourceText: sanitizedSource,
      pageCount,
      usedOcr,
      model: aiRes.model,
      provider: aiRes.provider,
    })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    return handleApiAuthError(err)
  }
}
