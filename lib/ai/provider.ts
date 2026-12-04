import type { PersonalAiContext } from './context'

export interface AiProviderStatus {
  configured: boolean
  providerKind: 'openai-compatible' | 'ollama' | 'none'
  model: string | null
  configurationMessage: string
}

const LIFEFLOW_DOMAIN_RE =
  /\b(lifeflow|spend|spent|spending|expense|expenses|income|earn|earning|budget|budgets|money|save|saving|savings|balance|subscription|subscriptions|owe|owed|lend|borrow|bill|bills|split|task|tasks|todo|habit|habits|streak|note|notes|draft|drafts|project|projects|goal|goals|activity|activities|calendar|vault|document|documents|doc|docs|file|files|receipt|receipts|summary|summarize|overview|report|trend|trends|daily|weekly|monthly|today|week|month|category|categories|overdue|pinned|review)\b/i

const GENERIC_OFFTOPIC_RE =
  /\b(write a poem|compose a song|tell me a joke|capital of|who is the president|prime minister of|weather in|weather forecast|recipe for|cook|translate to|chess|horoscope|celebrity|movie plot|lyrics to|python script|javascript code|html code|sql query|trivia)\b/i

export function isLifeFlowScopedQuestion(question: string): boolean {
  const clean = question.trim()
  if (!clean) return false
  if (GENERIC_OFFTOPIC_RE.test(clean) && !LIFEFLOW_DOMAIN_RE.test(clean)) {
    return false
  }
  return LIFEFLOW_DOMAIN_RE.test(clean) || /\b(my|mine|i|me)\b/i.test(clean)
}

export function formatGroundedSummaryMessage(ctx: PersonalAiContext): string {
  const currency = ctx.currency || 'INR'
  const fmt = (n: number) => `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  const topCat = ctx.spending.topCategories[0]
  const overBudgets = ctx.budgets.items.filter((b) => b.overBudget)

  const lines = [
    `${ctx.periodLabel} Summary (${ctx.startDate} to ${ctx.endDate}) — Read-Only Personal Data:`,
    `• Finances: Income ${fmt(ctx.spending.incomeTotal)}, Expenses ${fmt(ctx.spending.expenseTotal)}, Net ${fmt(ctx.spending.netSavings)} across ${ctx.spending.transactionCount} record(s).`,
    topCat
      ? `• Top Category: ${topCat.category} (${fmt(topCat.amount)}, ${topCat.sharePct}% share).`
      : '• Top Category: No expense records in this period.',
    ctx.budgets.items.length > 0
      ? `• Budgets (${ctx.budgets.month}): ${ctx.budgets.overallUtilizationPct}% used (${fmt(ctx.budgets.totalSpent)} / ${fmt(ctx.budgets.totalBudgeted)})${overBudgets.length > 0 ? ` — ${overBudgets.length} over limit` : ''}.`
      : `• Budgets (${ctx.budgets.month}): No active budgets set.`,
    `• Tasks & Habits: ${ctx.tasksAndHabits.pendingTasks} pending (${ctx.tasksAndHabits.overdueTasks} overdue), ${ctx.tasksAndHabits.completedInPeriod} completed, ${ctx.tasksAndHabits.habitCheckinsInPeriod} habit check-in(s).`,
    `• Notes & Vault: ${ctx.notes.activeCount} active note(s) (${ctx.notes.pinnedCount} pinned); ${ctx.documents.accessibleCount} accessible vault doc(s)${ctx.documents.lockedExcludedCount > 0 ? ` (${ctx.documents.lockedExcludedCount} PIN-locked excluded)` : ''}.`,
  ]
  return lines.join('\n')
}

export function getAiProviderStatus(): AiProviderStatus {
  const apiKey =
    process.env.AI_ASSISTANT_API_KEY?.trim() ||
    process.env.GROUP_BILL_AI_API_KEY?.trim() ||
    ''
  const baseUrl =
    process.env.AI_ASSISTANT_BASE_URL?.trim() ||
    process.env.GROUP_BILL_AI_BASE_URL?.trim() ||
    ''
  const model =
    process.env.AI_ASSISTANT_MODEL?.trim() ||
    process.env.GROUP_BILL_AI_MODEL?.trim() ||
    ''

  if (apiKey && baseUrl && model) {
    return {
      configured: true,
      providerKind: 'openai-compatible',
      model,
      configurationMessage: `Connected to server-configured model (${model}).`,
    }
  }

  const ollamaUrl = process.env.OLLAMA_BASE_URL?.trim() || ''
  if (ollamaUrl) {
    const ollamaModel = process.env.AI_ASSISTANT_OLLAMA_MODEL?.trim() || process.env.OLLAMA_MODEL?.trim() || 'llama3.2'
    return {
      configured: true,
      providerKind: 'ollama',
      model: ollamaModel,
      configurationMessage: `Connected to local Ollama (${ollamaModel}).`,
    }
  }

  return {
    configured: false,
    providerKind: 'none',
    model: null,
    configurationMessage:
      'No external AI provider is configured on the server. Set AI_ASSISTANT_API_KEY, AI_ASSISTANT_BASE_URL, and AI_ASSISTANT_MODEL (or OLLAMA_BASE_URL) in server environment variables to enable natural-language AI answers. Read-only statistical summaries computed from your records remain active.',
  }
}

export async function runPersonalAiQuery(params: {
  question: string
  context: PersonalAiContext
}): Promise<{
  answer: string | null
  providerConfigured: boolean
  providerError?: string
  configurationMessage: string
  mode: 'ai_provider' | 'unconfigured' | 'provider_error'
}> {
  const status = getAiProviderStatus()
  if (!status.configured) {
    return {
      answer: null,
      providerConfigured: false,
      configurationMessage: status.configurationMessage,
      mode: 'unconfigured',
    }
  }

  // Minimize sensitive data sent externally: pass summarized metrics & short metadata only.
  const sanitizedContext = {
    periodLabel: params.context.periodLabel,
    currency: params.context.currency,
    spending: params.context.spending,
    budgets: params.context.budgets,
    activitiesCount: params.context.activities.totalInPeriod,
    activityByType: params.context.activities.byType,
    tasksAndHabits: {
      pendingTasks: params.context.tasksAndHabits.pendingTasks,
      completedInPeriod: params.context.tasksAndHabits.completedInPeriod,
      overdueTasks: params.context.tasksAndHabits.overdueTasks,
      activeHabits: params.context.tasksAndHabits.activeHabits,
      habitCheckinsInPeriod: params.context.tasksAndHabits.habitCheckinsInPeriod,
    },
    notesSummary: {
      activeCount: params.context.notes.activeCount,
      pinnedCount: params.context.notes.pinnedCount,
      topTags: params.context.notes.topTags,
      titles: params.context.notes.recentNotes.map((n) => n.title),
    },
    vaultDocumentsSummary: {
      accessibleCount: params.context.documents.accessibleCount,
      lockedExcludedCount: params.context.documents.lockedExcludedCount,
      byExtension: params.context.documents.byExtension,
      titles: params.context.documents.items.map((d) => ({
        title: d.title,
        extension: d.extension,
        tags: d.tags,
      })),
    },
    trends: params.context.trends,
  }

  const systemPrompt = [
    'You are the LifeFlow Personal Data Intelligence Assistant.',
    'Answer ONLY using the authenticated user context JSON provided.',
    'STRICT RULES:',
    '1. NEVER invent numbers, categories, notes, or documents missing from the context.',
    '2. If data is empty or missing for a question, explicitly state that no matching records exist.',
    '3. You are strictly READ-ONLY — never claim you created, edited, or deleted any record.',
    '4. Always mention the exact data period and sources used.',
    '5. Do NOT answer generic questions unrelated to LifeFlow (such as trivia, coding tutorials, poems, or general world knowledge); politely state that you only assist with personal LifeFlow data.',
  ].join('\n')

  const userPrompt = `User Question: ${params.question.trim()}\n\nVerified Account Data (${params.context.periodLabel}):\n${JSON.stringify(sanitizedContext)}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)

  try {
    if (status.providerKind === 'openai-compatible') {
      const apiKey =
        process.env.AI_ASSISTANT_API_KEY?.trim() || process.env.GROUP_BILL_AI_API_KEY?.trim() || ''
      const baseUrl = (
        process.env.AI_ASSISTANT_BASE_URL?.trim() || process.env.GROUP_BILL_AI_BASE_URL?.trim() || ''
      ).replace(/\/$/, '')

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: status.model,
          temperature: 0.2,
          max_tokens: 650,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        throw new Error(`AI provider returned HTTP ${res.status}.`)
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const text = data?.choices?.[0]?.message?.content?.trim()
      if (!text) {
        throw new Error('AI provider returned an empty response.')
      }
      return {
        answer: text,
        providerConfigured: true,
        configurationMessage: status.configurationMessage,
        mode: 'ai_provider',
      }
    }

    const ollamaUrl = (process.env.OLLAMA_BASE_URL?.trim() || '').replace(/\/$/, '')
    const res = await fetch(`${ollamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: status.model,
        prompt: `${systemPrompt}\n\n${userPrompt}`,
        stream: false,
      }),
      signal: controller.signal,
    })

    if (!res.ok) {
      throw new Error(`Ollama returned HTTP ${res.status}.`)
    }
    const data = (await res.json()) as { response?: string }
    const text = data?.response?.trim()
    if (!text) {
      throw new Error('Ollama returned an empty response.')
    }
    return {
      answer: text,
      providerConfigured: true,
      configurationMessage: status.configurationMessage,
      mode: 'ai_provider',
    }
  } catch (err) {
    return {
      answer: null,
      providerConfigured: true,
      providerError: err instanceof Error ? err.message : 'AI provider request failed.',
      configurationMessage: status.configurationMessage,
      mode: 'provider_error',
    }
  } finally {
    clearTimeout(timer)
  }
}
