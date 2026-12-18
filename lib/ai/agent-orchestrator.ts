import 'server-only'
import mongoose, { isValidObjectId } from 'mongoose'
import AiChatMessage from '@/models/AiChatMessage'
import AiPendingAction from '@/models/AiPendingAction'
import { getCentralAiConfig } from '@/lib/ai/ai-config'
import { recordAiUsage } from '@/lib/ai/ai-usage'
import { buildPersonalAiContext, type AssistantPeriod } from '@/lib/ai/context'
import {
  executeAgentTool,
  getAgentToolDefinitions,
  isAllowedAgentTool,
  type FeaturePermissionRequestInfo,
  type VaultPermissionRequestInfo,
} from '@/lib/ai/agent-tools'
import { getActiveVaultAiPermissions } from '@/lib/vault/ai-permission'
import { runPersonalAiQuery } from '@/lib/ai/provider'

interface OpenAiToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AgentRunResult {
  answer: string
  mode: 'ai_provider' | 'unconfigured' | 'provider_error'
  providerConfigured: boolean
  providerError?: string
  configurationMessage: string
  pendingAction?: {
    id: string
    toolName: string
    summary: string
    affectedPreview: string[]
  } | null
  vaultPermissionRequest?: VaultPermissionRequestInfo | null
  featurePermissionRequest?: FeaturePermissionRequestInfo | null
  executedTools: Array<{ toolName: string; ok: boolean }>
}

export function buildConversationHistoryMessages(
  historyDesc: Array<{ role: string; content: string }>,
  maxTotalChars = 16_000,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const chronological = [...historyDesc].reverse()
  const selected: Array<{ role: 'user' | 'assistant'; content: string }> = []
  let usedChars = 0

  // Walk newest-to-oldest so recent messages are never silently discarded;
  // older messages are trimmed or omitted only when the budget is exceeded.
  for (let i = chronological.length - 1; i >= 0; i -= 1) {
    const m = chronological[i]
    const role = m.role === 'assistant' ? 'assistant' : 'user'
    const raw = (m.content ?? '').trim()
    if (!raw) continue
    const perMsgCap = i >= chronological.length - 6 ? 3_000 : 1_200
    const clipped = raw.length > perMsgCap ? `${raw.slice(0, perMsgCap)}…` : raw
    if (usedChars + clipped.length > maxTotalChars && selected.length > 0) {
      break
    }
    usedChars += clipped.length
    selected.unshift({ role, content: clipped })
  }

  return selected
}

export async function runCentralLifeFlowAgent(params: {
  userId: string
  lifeFlowId: string
  question: string
  period: AssistantPeriod
  conversationId?: string | null
  docTickets?: Record<string, string>
  folderTickets?: Record<string, string>
}): Promise<AgentRunResult> {
  const cfg = getCentralAiConfig()
  if (!cfg.configured) {
    return {
      answer: cfg.configurationMessage,
      mode: 'unconfigured',
      providerConfigured: false,
      configurationMessage: cfg.configurationMessage,
      executedTools: [],
    }
  }

  const now = new Date()
  const scopedConvId =
    params.conversationId && isValidObjectId(params.conversationId)
      ? new mongoose.Types.ObjectId(params.conversationId)
      : null

  const [context, recentHistory, activeVaultPerms] = await Promise.all([
    buildPersonalAiContext({
      userId: params.userId,
      period: params.period,
      docTickets: params.docTickets,
      folderTickets: params.folderTickets,
    }),
    scopedConvId
      ? AiChatMessage.find({
          userId: params.userId,
          conversationId: scopedConvId,
          $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }],
        })
          .sort({ createdAt: -1, _id: -1 })
          .limit(30)
          .select('role content')
          .lean()
      : Promise.resolve([] as Array<{ role: string; content: string }>),
    getActiveVaultAiPermissions(params.userId),
  ])
  const hasVaultPermission = activeVaultPerms.length > 0
  const permittedDocIds = Array.from(new Set(activeVaultPerms.flatMap((p) => p.documentIds)))
  const tools = getAgentToolDefinitions(hasVaultPermission)

  const systemPrompt = [
    'You are the centralized LifeFlow Personal AI Agent.',
    'You help the authenticated user read, create, update, and delete their personal, financial, calendar, task, note, habit, academic, and career records using the provided tools.',
    '',
    'RULES:',
    '1. Whenever the user asks to create, update, delete, log, summarize finances, manage subscriptions/savings/budgets/lent-borrowed records, generate flashcards, create a study plan, analyze syllabus, check attendance, or analyze career, CALL the appropriate tool — NEVER pretend you performed an action without calling a tool.',
    '2. For references like "that task", "my last shopping expense", "Netflix subscription", or "yesterday\'s transaction", call search_user_records or get_financial_summary first if the ID/title is not in recent conversation history. NEVER guess missing critical details (amount, target record, currency, or operation) — ask a concise clarification instead.',
    '3. Distinguish clearly between subscription cancellation (update_subscription with status="cancelled"), permanent deletion (delete_subscription / delete_expense), and savings withdrawal (withdraw_from_savings_goal).',
    '4. After any successful financial mutation, report the exact operation performed, affected record, amount + currency, date, and category returned by the backend. If a tool returns requiresConfirmation=true, explain clearly what will be affected and tell the user to click Confirm.',
    '5. NEVER fabricate success if a tool returns ok=false. Report the exact error.',
    '6. Document Vault files are PRIVATE BY DEFAULT. Whenever the user asks to open, view, read, search, summarize, extract, or analyze a Document Vault file, call `request_vault_access` with the document title/query, operation, and purpose (or `read_permitted_vault_documents` if that exact document and operation are already permitted). Never access or claim you accessed a Vault file before explicit approval.',
    hasVaultPermission
      ? `Permitted Vault Document IDs (explicitly approved): ${permittedDocIds.join(', ')}`
      : 'Permitted Vault Document IDs: NONE (Vault access denied by default).',
    '6. Keep responses concise, natural, and formatted in clean Markdown without exposing raw internal database field names.',
    `Current Date (UTC): ${new Date().toISOString().slice(0, 10)} | Active Period: ${context.periodLabel}`,
  ].join('\n')

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemPrompt },
    ...buildConversationHistoryMessages(recentHistory),
    { role: 'user', content: params.question.trim() },
  ]

  const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const executedTools: Array<{ toolName: string; ok: boolean }> = []
  const startedAt = Date.now()

  try {
    for (let round = 0; round < 3; round++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs)
      let json: {
        choices?: Array<{
          message?: { content?: string | null; tool_calls?: OpenAiToolCall[] }
        }>
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: cfg.model,
            temperature: 0.2,
            max_tokens: 2000,
            tools,
            tool_choice: 'auto',
            messages,
          }),
        })
        if (!res.ok) {
          throw new Error(`NVIDIA API returned HTTP ${res.status}`)
        }
        json = (await res.json()) as typeof json
      } finally {
        clearTimeout(timer)
      }

      const msg = json.choices?.[0]?.message
      const toolCalls = msg?.tool_calls ?? []

      if (toolCalls.length === 0) {
        const finalText = (msg?.content ?? '').trim()
        if (!finalText && executedTools.length === 0) {
          // Fall back cleanly to read-only grounded Q&A if model returned empty
          const qa = await runPersonalAiQuery({
            userId: params.userId,
            question: params.question,
            context,
          })
          return {
            answer: qa.answer || qa.providerError || cfg.configurationMessage,
            mode: qa.mode,
            providerConfigured: true,
            providerError: qa.providerError,
            configurationMessage: cfg.configurationMessage,
            executedTools,
          }
        }
        await recordAiUsage({
          userId: params.userId,
          requestId: `agent_${Date.now()}`,
          operation: 'assistant_chat',
          provider: cfg.providerKind,
          modelName: cfg.model,
          status: 'success',
          latencyMs: Date.now() - startedAt,
        })
        return {
          answer: finalText || 'Operation completed.',
          mode: 'ai_provider',
          providerConfigured: true,
          configurationMessage: cfg.configurationMessage,
          executedTools,
        }
      }

      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      })

      for (const tc of toolCalls) {
        const toolName = tc.function?.name || ''
        let parsedArgs: unknown = {}
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {}
        } catch {
          parsedArgs = {}
        }

        if (!isAllowedAgentTool(toolName, hasVaultPermission)) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ ok: false, error: 'Tool not allowed.' }),
          })
          continue
        }

        const toolResult = await executeAgentTool(toolName, parsedArgs, {
          userId: params.userId,
          lifeFlowId: params.lifeFlowId,
          confirmed: false,
          allowVaultTool: hasVaultPermission,
        })
        executedTools.push({ toolName, ok: toolResult.ok })

        if (toolResult.requiresConfirmation) {
          const pending = await AiPendingAction.create({
            userId: params.userId,
            lifeFlowId: params.lifeFlowId,
            toolName,
            args: (parsedArgs && typeof parsedArgs === 'object' ? parsedArgs : {}) as Record<string, unknown>,
            summary: toolResult.confirmationSummary || `Confirm ${toolName}`,
            affectedPreview: toolResult.affectedPreview ?? [],
            status: 'pending',
            expiresAt: new Date(Date.now() + 15 * 60_000),
          })
          const previewBullets = (toolResult.affectedPreview ?? []).map((p) => `- ${p}`).join('\n')
          const answer = [
            `### Confirmation Required`,
            '',
            `${toolResult.confirmationSummary}`,
            previewBullets ? `\n${previewBullets}` : '',
            '',
            `Use **Confirm & Execute** below to proceed, or **Cancel** to abort.`,
          ]
            .filter(Boolean)
            .join('\n')

          return {
            answer,
            mode: 'ai_provider',
            providerConfigured: true,
            configurationMessage: cfg.configurationMessage,
            pendingAction: {
              id: String(pending._id),
              toolName,
              summary: pending.summary,
              affectedPreview: pending.affectedPreview,
            },
            executedTools,
          }
        }

        if (toolResult.requiresFeaturePermission && toolResult.featurePermissionRequest) {
          const reqInfo = toolResult.featurePermissionRequest
          const answer = [
            `### Permission Required: ${reqInfo.featureLabel}`,
            '',
            `LifeFlow AI needs your explicit permission to **${reqInfo.operation}** ${reqInfo.dataDescription}.`,
            '',
            `**Purpose:** ${reqInfo.purpose}`,
            '',
            `Choose **Allow Once**, **Allow for Conversation**, or **Deny** below.`,
          ].join('\n')
          return {
            answer,
            mode: 'ai_provider',
            providerConfigured: true,
            configurationMessage: cfg.configurationMessage,
            featurePermissionRequest: reqInfo,
            executedTools,
          }
        }

        if (toolResult.requiresVaultPermission && toolResult.vaultPermissionRequest) {
          const reqInfo = toolResult.vaultPermissionRequest
          const docList = reqInfo.documents.map((d) => `- **${d.title}.${d.extension}**`).join('\n')
          const answer = [
            `### Document Vault Permission Required`,
            '',
            `LifeFlow AI needs your explicit permission before accessing your private Document Vault.`,
            '',
            `**Operation:** ${reqInfo.operation}`,
            `**Purpose:** ${reqInfo.purpose}`,
            `**Document(s):**`,
            docList,
            '',
            `Choose **Allow** to grant access or **Deny** to keep these documents private.`,
          ].join('\n')

          return {
            answer,
            mode: 'ai_provider',
            providerConfigured: true,
            configurationMessage: cfg.configurationMessage,
            vaultPermissionRequest: reqInfo,
            executedTools,
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult),
        })
      }
    }

    return {
      answer: 'Completed requested operations.',
      mode: 'ai_provider',
      providerConfigured: true,
      configurationMessage: cfg.configurationMessage,
      executedTools,
    }
  } catch (err) {
    // Graceful fallback to grounded read-only Q&A if tool-calling fails on provider
    const qa = await runPersonalAiQuery({
      userId: params.userId,
      question: params.question,
      context,
    })
    if (qa.answer) {
      return {
        answer: qa.answer,
        mode: qa.mode,
        providerConfigured: true,
        configurationMessage: cfg.configurationMessage,
        executedTools,
      }
    }
    return {
      answer: err instanceof Error ? err.message : 'AI Agent request failed.',
      mode: 'provider_error',
      providerConfigured: true,
      providerError: err instanceof Error ? err.message : 'AI Agent request failed.',
      configurationMessage: cfg.configurationMessage,
      executedTools,
    }
  }
}

export async function confirmPendingAgentAction(params: {
  userId: string
  lifeFlowId: string
  pendingActionId: string
  decision: 'confirm' | 'cancel'
  idempotencyKey?: string
}): Promise<{
  ok: boolean
  status: string
  summary: string
  result?: Record<string, unknown>
  error?: string
}> {
  if (!isValidObjectId(params.pendingActionId)) {
    return { ok: false, status: 'invalid', summary: 'Invalid pending action ID.', error: 'Invalid pending action ID' }
  }

  const pending = await AiPendingAction.findOne({
    _id: params.pendingActionId,
    userId: params.userId,
  })
  if (!pending) {
    return { ok: false, status: 'not_found', summary: 'Pending action not found.', error: 'Pending action not found' }
  }

  if (params.idempotencyKey && pending.idempotencyKey === params.idempotencyKey) {
    return {
      ok: true,
      status: pending.status,
      summary: pending.summary,
      result: pending.executionResult,
    }
  }

  if (pending.status !== 'pending') {
    return {
      ok: false,
      status: pending.status,
      summary: `Action already ${pending.status}.`,
      error: `Action already ${pending.status}`,
    }
  }

  if (pending.expiresAt < new Date()) {
    pending.status = 'expired'
    await pending.save()
    return { ok: false, status: 'expired', summary: 'Confirmation expired. Please ask again.', error: 'Expired' }
  }

  if (params.decision === 'cancel') {
    pending.status = 'cancelled'
    if (params.idempotencyKey) pending.idempotencyKey = params.idempotencyKey
    await pending.save()
    return { ok: true, status: 'cancelled', summary: `Cancelled: ${pending.summary}` }
  }

  const execRes = await executeAgentTool(pending.toolName, pending.args, {
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    confirmed: true,
  })

  if (!execRes.ok) {
    return {
      ok: false,
      status: 'failed',
      summary: execRes.error || 'Execution failed.',
      error: execRes.error,
    }
  }

  pending.status = 'confirmed'
  if (params.idempotencyKey) pending.idempotencyKey = params.idempotencyKey
  pending.executionResult = execRes.data
  await pending.save()

  return {
    ok: true,
    status: 'confirmed',
    summary: `Executed: ${pending.summary}`,
    result: execRes.data,
  }
}
