import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import AiChatMessage, { type AiChatMode } from '@/models/AiChatMessage'
import { buildPersonalAiContext, type AssistantPeriod } from '@/lib/ai/context'
import {
  formatGroundedSummaryMessage,
  getAiProviderStatus,
  isLifeFlowScopedQuestion,
  runPersonalAiQuery,
} from '@/lib/ai/provider'

export const dynamic = 'force-dynamic'

function normalizePeriod(raw: unknown): AssistantPeriod {
  if (raw === 'daily' || raw === 'weekly' || raw === 'monthly') return raw
  return 'monthly'
}

function serializeChatMessages(
  rows: Array<{
    _id: unknown
    role: string
    content: string
    period: string
    mode?: string
    createdAt: Date | string
  }>,
) {
  return rows.map((m) => ({
    _id: String(m._id),
    role: m.role as 'user' | 'assistant',
    content: m.content,
    period: (m.period || 'monthly') as AssistantPeriod,
    mode: m.mode as AiChatMode | undefined,
    createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : String(m.createdAt),
  }))
}

async function fetchUserChatHistory(userId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  const rows = await AiChatMessage.find({ userId: uid })
    .sort({ createdAt: -1 })
    .limit(60)
    .select('role content period mode createdAt')
    .lean()
  return serializeChatMessages([...rows].reverse())
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const ip = resolveClientIp(req).ip
    const rate = checkAiAssistantLimit(ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'AI Assistant rate limit exceeded. Please pause briefly.' },
        { status: 429 },
      )
    }

    await connectDB()
    const period = normalizePeriod(req.nextUrl.searchParams.get('period'))
    const [context, messages] = await Promise.all([
      buildPersonalAiContext({ userId: auth.userId, period }),
      fetchUserChatHistory(auth.userId),
    ])
    const providerStatus = getAiProviderStatus()

    return NextResponse.json({
      userId: auth.userId,
      context,
      providerStatus,
      messages,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const ip = resolveClientIp(req).ip
    const rate = checkAiAssistantLimit(ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'AI Assistant rate limit exceeded. Please pause briefly.' },
        { status: 429 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      question?: unknown
      period?: unknown
      summaryOnly?: unknown
      docTickets?: Record<string, string>
      folderTickets?: Record<string, string>
    }

    const period = normalizePeriod(body.period)
    const summaryOnly = body.summaryOnly === true
    const rawQuestion = typeof body.question === 'string' ? body.question.trim() : ''
    const question = summaryOnly
      ? rawQuestion || `Show my ${period} LifeFlow summary`
      : rawQuestion

    if (!question || question.length > 600) {
      return NextResponse.json(
        { error: 'Enter a question between 1 and 600 characters.' },
        { status: 400 },
      )
    }

    // Detect explicit write requests safely: assistant is strictly read-only
    const lowerQ = question.toLowerCase()
    if (
      /\b(delete|remove|erase|drop|modify|edit|transfer|pay)\b/.test(lowerQ) &&
      /\b(expense|income|transaction|budget|record|document|vault|database)\b/.test(lowerQ)
    ) {
      return NextResponse.json(
        {
          error:
            'LifeFlow AI Assistant is strictly read-only and cannot modify or delete your financial records or documents.',
          code: 'READ_ONLY_ASSISTANT',
        },
        { status: 403 },
      )
    }

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const context = await buildPersonalAiContext({
      userId: auth.userId,
      period,
      docTickets: body.docTickets,
      folderTickets: body.folderTickets,
    })
    const providerStatus = getAiProviderStatus()

    if (summaryOnly) {
      const summaryText = formatGroundedSummaryMessage(context)
      await AiChatMessage.create([
        {
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'user',
          content: question,
          period,
        },
        {
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: summaryText,
          period,
          mode: 'summary',
        },
      ])
      const messages = await fetchUserChatHistory(auth.userId)
      return NextResponse.json({
        userId: auth.userId,
        question,
        context,
        providerStatus,
        answer: summaryText,
        providerConfigured: providerStatus.configured,
        configurationMessage: providerStatus.configurationMessage,
        mode: 'summary',
        messages,
      })
    }

    if (!isLifeFlowScopedQuestion(question)) {
      const refusalText =
        'LifeFlow AI only answers read-only questions grounded in your personal LifeFlow records (spending, budgets, tasks, habits, notes, activities, and unlocked vault documents).'
      await AiChatMessage.create([
        {
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'user',
          content: question,
          period,
        },
        {
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: refusalText,
          period,
          mode: 'scoped_refusal',
        },
      ])
      const messages = await fetchUserChatHistory(auth.userId)
      return NextResponse.json({
        userId: auth.userId,
        question,
        context,
        providerStatus,
        answer: refusalText,
        providerConfigured: providerStatus.configured,
        configurationMessage: providerStatus.configurationMessage,
        mode: 'scoped_refusal',
        messages,
      })
    }

    const result = await runPersonalAiQuery({ question, context })
    const assistantReplyText =
      result.answer || result.providerError || result.configurationMessage

    await AiChatMessage.create([
      {
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'user',
        content: question,
        period,
      },
      {
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: assistantReplyText,
        period,
        mode: result.mode,
      },
    ])

    const messages = await fetchUserChatHistory(auth.userId)
    return NextResponse.json({
      userId: auth.userId,
      question,
      context,
      providerStatus,
      messages,
      ...result,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    await AiChatMessage.deleteMany({ userId: new mongoose.Types.ObjectId(auth.userId) })
    return NextResponse.json({ cleared: true, messages: [] })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
