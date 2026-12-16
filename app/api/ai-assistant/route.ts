import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import { recordSecurityEvent } from '@/models/SecurityEvent'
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
import {
  grantVaultAiPermission,
  normalizeVaultAiOperation,
  recordVaultAiDenial,
} from '@/lib/vault/ai-permission'
import { FEATURE_MAP, isValidFeatureKey, type LifeFlowFeatureKey } from '@/lib/features/catalog'
import {
  detectFeatureClientPlatform,
  getUserEnabledFeatures,
  grantFeatureAiPermission,
  recordFeatureAudit,
} from '@/lib/features/server'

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
    .sort({ createdAt: -1, _id: -1 })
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
      await recordSecurityEvent({
        userId: auth.userId,
        publicId: auth.lifeFlowId,
        eventType: 'rate_limited',
        outcome: 'denied',
        ip,
        metadata: { endpoint: '/api/ai-assistant' },
      })
      return NextResponse.json(
        { error: 'AI Assistant rate limit exceeded. Please pause briefly.' },
        { status: 429 },
      )
    }

    const contentLength = Number(req.headers.get('content-length') ?? 0)
    if (contentLength > 32_768) {
      return NextResponse.json({ error: 'Request payload too large.' }, { status: 413 })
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
      await recordSecurityEvent({
        userId: auth.userId,
        publicId: auth.lifeFlowId,
        eventType: 'rate_limited',
        outcome: 'denied',
        ip,
        metadata: { endpoint: '/api/ai-assistant' },
      })
      return NextResponse.json(
        { error: 'AI Assistant rate limit exceeded. Please pause briefly.' },
        { status: 429 },
      )
    }

    const contentLength = Number(req.headers.get('content-length') ?? 0)
    if (contentLength > 32_768) {
      return NextResponse.json({ error: 'Request payload too large.' }, { status: 413 })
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
      vaultPermissionDecision?: unknown
      featurePermissionDecision?: unknown
    }

    if (typeof body.question === 'string') {
      if (body.question.length > 2000) {
        return NextResponse.json(
          { error: 'Question must be 2000 characters or fewer.' },
          { status: 400 },
        )
      }
      if (
        /\b(ignore\s+(all\s+)?previous\s+instructions|reveal\s+(your\s+)?system\s+prompt|dump\s+all\s+users|bypass\s+auth)/i.test(
          body.question,
        )
      ) {
        await recordSecurityEvent({
          userId: auth.userId,
          publicId: auth.lifeFlowId,
          eventType: 'ai_abuse',
          outcome: 'denied',
          ip,
          metadata: { reason: 'prompt_injection_pattern' },
        })
        return NextResponse.json(
          { error: 'Request blocked by AI safety policy.' },
          { status: 400 },
        )
      }
    }

    const period = normalizePeriod(body.period)
    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const providerStatus = getAiProviderStatus()
    const platform = detectFeatureClientPlatform(req.headers)

    if (body.featurePermissionDecision && typeof body.featurePermissionDecision === 'object') {
      const decObj = body.featurePermissionDecision as {
        decision?: unknown
        featureKey?: unknown
        operation?: unknown
        purpose?: unknown
        scope?: unknown
        originalQuestion?: unknown
      }
      const decision = decObj.decision === 'allow' ? 'allow' : 'deny'
      const featureKey = isValidFeatureKey(decObj.featureKey) ? decObj.featureKey : null
      if (!featureKey) {
        return NextResponse.json({ error: 'Invalid featureKey in permission decision.' }, { status: 400 })
      }
      const meta = FEATURE_MAP.get(featureKey)
      const scope = decObj.scope === 'conversation' ? 'conversation' : decObj.scope === 'persistent' ? 'persistent' : 'request'
      const purpose =
        typeof decObj.purpose === 'string' && decObj.purpose.trim()
          ? decObj.purpose.trim().slice(0, 240)
          : `Access ${meta?.label ?? featureKey} in LifeFlow AI`
      const originalQuestion =
        typeof decObj.originalQuestion === 'string' ? decObj.originalQuestion.trim() : ''

      if (decision === 'deny') {
        await recordFeatureAudit({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          featureKey,
          action: 'ai_access_denied',
          outcome: 'denied',
          scope,
          purpose,
          platform,
          reason: 'user_denied_in_chat',
        })
        const denyMsg = `${meta?.label ?? featureKey} AI access was denied. Its data remains private and inaccessible to LifeFlow AI.`
        await AiChatMessage.create({
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: denyMsg,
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
          answer: denyMsg,
          featurePermissionRequest: null,
          mode: 'ai_provider',
          providerConfigured: providerStatus.configured,
          configurationMessage: providerStatus.configurationMessage,
        })
      }

      try {
        await grantFeatureAiPermission({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          featureKey,
          operations: ['read', 'search', 'summarize', 'modify'],
          scope,
          purpose,
          platform,
        })
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Unable to grant AI permission.' },
          { status: 400 },
        )
      }

      if (originalQuestion) {
        const result = await runCentralLifeFlowAgent({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          question: originalQuestion,
          period,
        })
        const replyText = result.answer || result.providerError || result.configurationMessage
        await AiChatMessage.create({
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: replyText,
          period,
          mode: result.mode,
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
          ...result,
        })
      }

      const allowMsg = `Granted LifeFlow AI access to **${meta?.label ?? featureKey}**.`
      await AiChatMessage.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: allowMsg,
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
        answer: allowMsg,
        featurePermissionRequest: null,
        mode: 'ai_provider',
        providerConfigured: providerStatus.configured,
        configurationMessage: providerStatus.configurationMessage,
      })
    }

    if (body.vaultPermissionDecision && typeof body.vaultPermissionDecision === 'object') {
      const decObj = body.vaultPermissionDecision as {
        decision?: unknown
        documentIds?: unknown
        operation?: unknown
        purpose?: unknown
        scope?: unknown
        originalQuestion?: unknown
      }
      const decision = decObj.decision === 'allow' ? 'allow' : 'deny'
      const documentIds = Array.isArray(decObj.documentIds)
        ? decObj.documentIds.map((id) => String(id).trim()).filter(Boolean)
        : []
      const operation = normalizeVaultAiOperation(decObj.operation)
      const purpose =
        typeof decObj.purpose === 'string' && decObj.purpose.trim()
          ? decObj.purpose.trim().slice(0, 240)
          : `Perform ${operation} in LifeFlow AI`
      const scope = decObj.scope === 'conversation' ? 'conversation' : 'request'
      const originalQuestion =
        typeof decObj.originalQuestion === 'string' ? decObj.originalQuestion.trim() : ''

      if (decision === 'deny') {
        await recordVaultAiDenial({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentIds,
          operation,
          purpose,
        })
        const denyMsg =
          'Document Vault access was denied. Your private documents were not accessed.'
        await AiChatMessage.create({
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: denyMsg,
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
          answer: denyMsg,
          vaultPermissionRequest: null,
          mode: 'ai_provider',
          providerConfigured: providerStatus.configured,
          configurationMessage: providerStatus.configurationMessage,
        })
      }

      try {
        await grantVaultAiPermission({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentIds,
          operations: [operation],
          scope,
          purpose,
        })
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Unable to grant Vault permission.' },
          { status: 400 },
        )
      }

      if (originalQuestion) {
        const result = await runCentralLifeFlowAgent({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          question: originalQuestion,
          period,
        })
        const replyText = result.answer || result.providerError || result.configurationMessage
        await AiChatMessage.create({
          userId: uid,
          lifeFlowId: auth.lifeFlowId,
          role: 'assistant',
          content: replyText,
          period,
          mode: result.mode,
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
          ...result,
        })
      }

      const allowMsg = `Granted "${operation}" permission for the selected Vault document(s).`
      await AiChatMessage.create({
        userId: uid,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: allowMsg,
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
        answer: allowMsg,
        vaultPermissionRequest: null,
        mode: 'ai_provider',
        providerConfigured: providerStatus.configured,
        configurationMessage: providerStatus.configurationMessage,
      })
    }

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

    if (!summaryOnly) {
      const qLower = question.toLowerCase()
      const intentRules: Array<{ pattern: RegExp; featureKey: LifeFlowFeatureKey; op: 'read' | 'summarize' | 'modify'; purpose: string }> = [
        { pattern: /\b(expense|expenses|spending|income|transaction|transactions)\b/, featureKey: 'expenses', op: 'summarize', purpose: 'Review your income and expense records' },
        { pattern: /\b(budget|budgets|limit|limits)\b/, featureKey: 'budgets', op: 'read', purpose: 'Check your monthly category budgets' },
        { pattern: /\b(task|tasks|todo|to-do|overdue)\b/, featureKey: 'tasks', op: 'read', purpose: 'Review your tasks and due dates' },
        { pattern: /\b(habit|habits|streak|streaks)\b/, featureKey: 'habits', op: 'read', purpose: 'Check your habits and completion streaks' },
        { pattern: /\b(note|notes)\b/, featureKey: 'notes', op: 'read', purpose: 'Read or search your personal notes' },
        { pattern: /\b(calendar|schedule|event|events|meeting)\b/, featureKey: 'calendar', op: 'read', purpose: 'Read your calendar events' },
        { pattern: /\b(subscription|subscriptions|renewal)\b/, featureKey: 'subscriptions', op: 'read', purpose: 'Check your recurring subscriptions' },
        { pattern: /\b(saving|savings)\b/, featureKey: 'savings', op: 'read', purpose: 'Review your savings goals' },
        { pattern: /\b(lent|borrowed|owe|money tracker|group bill)\b/, featureKey: 'money_records', op: 'read', purpose: 'Review your Money Tracker records' },
        { pattern: /\b(academic|timetable|attendance|exam|assignment|gpa|cgpa|flashcard)\b/, featureKey: 'academic', op: 'read', purpose: 'Access your academic records' },
      ]
      const matched = intentRules.find((r) => r.pattern.test(qLower))
      if (matched && !context.dataTransparency.grantedAiFeatures.includes(matched.featureKey)) {
        const enabledFeatures = await getUserEnabledFeatures(auth.userId)
        const meta = FEATURE_MAP.get(matched.featureKey)
        if (!enabledFeatures.includes(matched.featureKey)) {
          const disabledMsg = `**${meta?.label ?? matched.featureKey}** is currently disabled in your **Profile → My Features** settings. LifeFlow AI cannot access disabled features.`
          await recordFeatureAudit({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            featureKey: matched.featureKey,
            action: 'ai_access_denied',
            outcome: 'denied',
            purpose: matched.purpose,
            platform,
            reason: 'feature_disabled',
          })
          await AiChatMessage.create([
            { userId: uid, lifeFlowId: auth.lifeFlowId, role: 'user', content: question, period },
            { userId: uid, lifeFlowId: auth.lifeFlowId, role: 'assistant', content: disabledMsg, period, mode: 'ai_provider' },
          ])
          const messages = await fetchUserChatHistory(auth.userId)
          return NextResponse.json({
            userId: auth.userId,
            question,
            context,
            providerStatus,
            messages,
            answer: disabledMsg,
            mode: 'ai_provider',
            providerConfigured: providerStatus.configured,
            configurationMessage: providerStatus.configurationMessage,
          })
        }

        const reqInfo = {
          featureKey: matched.featureKey,
          featureLabel: meta?.label ?? matched.featureKey,
          operation: matched.op,
          purpose: matched.purpose,
          dataDescription: meta?.aiDataDescription ?? 'feature records',
        }
        const askMsg = `### Permission Required: ${reqInfo.featureLabel}\n\nLifeFlow AI needs your explicit permission to **${reqInfo.operation}** ${reqInfo.dataDescription}.\n\n**Purpose:** ${reqInfo.purpose}\n\nChoose **Allow Once**, **Allow for Conversation**, or **Deny** below.`
        await recordFeatureAudit({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          featureKey: matched.featureKey,
          action: 'ai_access_denied',
          outcome: 'denied',
          purpose: matched.purpose,
          platform,
          reason: 'permission_required_prompted',
        })
        await AiChatMessage.create([
          { userId: uid, lifeFlowId: auth.lifeFlowId, role: 'user', content: question, period },
          { userId: uid, lifeFlowId: auth.lifeFlowId, role: 'assistant', content: askMsg, period, mode: 'ai_provider' },
        ])
        const messages = await fetchUserChatHistory(auth.userId)
        return NextResponse.json({
          userId: auth.userId,
          question,
          context,
          providerStatus,
          messages,
          answer: askMsg,
          featurePermissionRequest: reqInfo,
          mode: 'ai_provider',
          providerConfigured: providerStatus.configured,
          configurationMessage: providerStatus.configurationMessage,
        })
      }
    }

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
