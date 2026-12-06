import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import AiChatMessage, { type AiChatMode } from '@/models/AiChatMessage'
import AiPendingAction from '@/models/AiPendingAction'
import { buildPersonalAiContext, type AssistantPeriod } from '@/lib/ai/context'
import {
  confirmPendingAgentAction,
  runCentralLifeFlowAgent,
} from '@/lib/ai/agent-orchestrator'
import {
  formatGroundedSummaryMessage,
  getAiProviderStatus,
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
    const [context, messages, pendingActions] = await Promise.all([
      buildPersonalAiContext({ userId: auth.userId, period }),
      fetchUserChatHistory(auth.userId),
      AiPendingAction.find({ userId: auth.userId, status: 'pending', expiresAt: { $gt: new Date() } })
        .sort({ createdAt: -1 })
        .limit(5)
        .select('toolName summary affectedPreview expiresAt')
        .lean(),
    ])
    const providerStatus = getAiProviderStatus()

    return NextResponse.json({
      userId: auth.userId,
      context,
      providerStatus,
      messages,
      pendingActions: pendingActions.map((p) => ({
        id: String(p._id),
        toolName: p.toolName,
        summary: p.summary,
        affectedPreview: p.affectedPreview,
      })),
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
      confirmPendingActionId?: unknown
      decision?: unknown
      idempotencyKey?: unknown
      docTickets?: Record<string, string>
      folderTickets?: Record<string, string>
    }

    const period = normalizePeriod(body.period)
    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const providerStatus = getAiProviderStatus()

    if (typeof body.confirmPendingActionId === 'string' && body.confirmPendingActionId.trim()) {
      const decision = body.decision === 'cancel' ? 'cancel' : 'confirm'
      const confirmRes = await confirmPendingAgentAction({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        pendingActionId: body.confirmPendingActionId.trim(),
        decision,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
      })
      const replyText = confirmRes.ok
        ? `**${confirmRes.status === 'cancelled' ? 'Action Cancelled' : 'Action Completed'}:** ${confirmRes.summary}`
        : `**Action Failed:** ${confirmRes.error || confirmRes.summary}`

      await AiChatMessage.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: replyText,
        period,
        mode: 'ai_provider',
      })
      const [context, messages] = await Promise.all([
        buildPersonalAiContext({ userId: auth.userId, period }),
        fetchUserChatHistory(auth.userId),
      ])
      return NextResponse.json({
        userId: auth.userId,
        context,
        providerStatus,
        messages,
        confirmResult: confirmRes,
        answer: replyText,
        mode: 'ai_provider',
        providerConfigured: providerStatus.configured,
        configurationMessage: providerStatus.configurationMessage,
      })
    }

    const summaryOnly = body.summaryOnly === true
    const rawQuestion = typeof body.question === 'string' ? body.question.trim() : ''
    const question = summaryOnly
      ? rawQuestion || `Show my ${period} LifeFlow summary`
      : rawQuestion

    if (!question || question.length > 1000) {
      return NextResponse.json(
        { error: 'Enter a message between 1 and 1000 characters.' },
        { status: 400 },
      )
    }

    const context = await buildPersonalAiContext({
      userId: auth.userId,
      period,
      docTickets: body.docTickets,
      folderTickets: body.folderTickets,
    })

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

    const result = await runCentralLifeFlowAgent({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      question,
      period,
      docTickets: body.docTickets,
      folderTickets: body.folderTickets,
    })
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
