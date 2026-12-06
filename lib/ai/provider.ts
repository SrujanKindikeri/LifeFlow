import type { PersonalAiContext } from './context'
import { getCentralAiConfig } from './ai-config'
import { runCentralAiCompletion } from './ai-client'

export interface AiProviderStatus {
  configured: boolean
  providerKind: 'nvidia' | 'none'
  model: string | null
  configurationMessage: string
}

const LIFEFLOW_DOMAIN_RE =
  /\b(lifeflow|spend|spent|spending|expense|expenses|income|earn|earning|budget|budgets|money|save|saving|savings|balance|subscription|subscriptions|owe|owed|lend|borrow|bill|bills|split|task|tasks|todo|habit|habits|routine|routines|streak|note|notes|draft|drafts|project|projects|goal|goals|activity|activities|calendar|vault|document|documents|doc|docs|file|files|receipt|receipts|summary|summarize|overview|report|trend|trends|daily|weekly|monthly|today|week|month|category|categories|overdue|pinned|review|academic|university|semester|subject|subjects|attendance|assignment|assignments|exam|exams|gpa|cgpa|study|flashcard|flashcards|career|resume|placement|internship|certification)\b/i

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
  const nearBudgets = ctx.budgets.items.filter((b) => !b.overBudget && b.utilizationPct >= 80)

  const lines: string[] = [
    `### ${ctx.periodLabel} Summary`,
    '',
    `- **Finances:** Income **${fmt(ctx.spending.incomeTotal)}**, Expenses **${fmt(ctx.spending.expenseTotal)}**, Net **${fmt(ctx.spending.netSavings)}** (${ctx.spending.transactionCount} transaction${ctx.spending.transactionCount === 1 ? '' : 's'}).`,
    topCat
      ? `- **Top Spending Category:** ${topCat.category} (**${fmt(topCat.amount)}**, ${topCat.sharePct}% of expenses).`
      : '- **Top Spending Category:** No expense records found for this period.',
  ]

  if (ctx.budgets.items.length > 0) {
    const remaining = Math.max(0, ctx.budgets.totalBudgeted - ctx.budgets.totalSpent)
    lines.push(
      `- **Budgets (${ctx.budgets.month}):** **${ctx.budgets.overallUtilizationPct}%** used (**${fmt(ctx.budgets.totalSpent)}** of **${fmt(ctx.budgets.totalBudgeted)}**, **${fmt(remaining)}** remaining).`,
    )
    if (overBudgets.length > 0) {
      lines.push(
        `Warning: ${overBudgets.length} budget categor${overBudgets.length === 1 ? 'y is' : 'ies are'} over limit (${overBudgets.map((b) => `${b.category} at ${b.utilizationPct}%`).join(', ')}).`,
      )
    } else if (nearBudgets.length > 0) {
      lines.push(
        `Recommendation: ${nearBudgets.map((b) => `${b.category} (${b.utilizationPct}%)`).join(', ')} ${nearBudgets.length === 1 ? 'is' : 'are'} approaching the limit.`,
      )
    }
  } else {
    lines.push(
      `- **Budgets (${ctx.budgets.month}):** No budget categories are configured for this month yet.`,
    )
  }

  lines.push(
    `- **Tasks & Habits:** ${ctx.tasksAndHabits.pendingTasks} pending (${ctx.tasksAndHabits.overdueTasks} overdue), ${ctx.tasksAndHabits.completedInPeriod} completed, ${ctx.tasksAndHabits.habitCheckinsInPeriod} habit check-in${ctx.tasksAndHabits.habitCheckinsInPeriod === 1 ? '' : 's'}.`,
    `- **Notes & Vault:** ${ctx.notes.activeCount} active note${ctx.notes.activeCount === 1 ? '' : 's'} (${ctx.notes.pinnedCount} pinned); Document Vault is private by default (AI access requires explicit per-document permission).`,
    '',
    `<caption>Data period: ${ctx.startDate} to ${ctx.endDate} · Source: Your LifeFlow account records</caption>`,
  )

  return lines.join('\n')
}

export function getAiProviderStatus(): AiProviderStatus {
  const cfg = getCentralAiConfig()
  return {
    configured: cfg.configured,
    providerKind: cfg.providerKind,
    model: cfg.configured ? cfg.model : null,
    configurationMessage: cfg.configurationMessage,
  }
}

function buildHumanReadableAccountBrief(ctx: PersonalAiContext): string {
  const currency = ctx.currency || 'INR'
  const fmt = (n: number) => `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  const remainingBudget = Math.max(0, ctx.budgets.totalBudgeted - ctx.budgets.totalSpent)
  const approaching = ctx.budgets.items.filter((b) => !b.overBudget && b.utilizationPct >= 80)
  const exceeding = ctx.budgets.items.filter((b) => b.overBudget)

  const lines: string[] = [
    `Account Period: ${ctx.periodLabel} (${ctx.startDate} to ${ctx.endDate})`,
    `Currency: ${currency}`,
    '',
    'FINANCES & SPENDING:',
    `- Total Income: ${fmt(ctx.spending.incomeTotal)}`,
    `- Total Spent (Expenses): ${fmt(ctx.spending.expenseTotal)}`,
    `- Net Savings: ${fmt(ctx.spending.netSavings)}`,
    `- Recorded Transactions in Period: ${ctx.spending.transactionCount}`,
    `- Previous Period Expenses: ${fmt(ctx.spending.previousPeriodExpenseTotal)}`,
    ctx.spending.expenseChangePct !== null
      ? `- Expense Change vs Previous Period: ${ctx.spending.expenseChangePct}%`
      : '- Expense Change vs Previous Period: Unavailable (no previous period baseline)',
    ctx.spending.topCategories.length > 0
      ? `- Top Spending Categories: ${ctx.spending.topCategories.map((c) => `${c.category}: ${fmt(c.amount)} (${c.sharePct}%)`).join('; ')}`
      : '- Top Spending Categories: None recorded in this period',
    '',
    `BUDGETS (${ctx.budgets.month}):`,
    ctx.budgets.items.length > 0
      ? [
          `- Budget Categories Configured: ${ctx.budgets.items.length}`,
          `- Total Budget: ${fmt(ctx.budgets.totalBudgeted)}`,
          `- Total Spent Against Budgets: ${fmt(ctx.budgets.totalSpent)}`,
          `- Remaining Budget: ${fmt(remainingBudget)}`,
          `- Overall Utilization: ${ctx.budgets.overallUtilizationPct}%`,
          `- Categories Approaching Limit (80%+): ${approaching.length > 0 ? approaching.map((b) => `${b.category} (${b.utilizationPct}%, ${fmt(b.spent)} of ${fmt(b.budgeted)})`).join('; ') : 'None'}`,
          `- Categories Exceeding Limit: ${exceeding.length > 0 ? exceeding.map((b) => `${b.category} (${b.utilizationPct}%, ${fmt(b.spent)} of ${fmt(b.budgeted)})`).join('; ') : 'None'}`,
          `- All Category Breakdown: ${ctx.budgets.items.map((b) => `${b.category}: spent ${fmt(b.spent)} of ${fmt(b.budgeted)} (${b.utilizationPct}%${b.overBudget ? ', over limit' : ''})`).join('; ')}`,
        ].join('\n')
      : `- Budget Categories Configured: 0 (No budget categories are set up yet for ${ctx.budgets.month})`,
    '',
    'TASKS, HABITS & ACTIVITIES:',
    `- Activities in Period: ${ctx.activities.totalInPeriod}`,
    `- Pending Tasks: ${ctx.tasksAndHabits.pendingTasks} (${ctx.tasksAndHabits.overdueTasks} overdue)`,
    `- Completed Tasks in Period: ${ctx.tasksAndHabits.completedInPeriod}`,
    `- Active Habits: ${ctx.tasksAndHabits.activeHabits} (${ctx.tasksAndHabits.habitCheckinsInPeriod} check-ins in period)`,
    '',
    'NOTES & SECURE VAULT:',
    `- Active Notes: ${ctx.notes.activeCount} (${ctx.notes.pinnedCount} pinned)${ctx.notes.recentNotes.length > 0 ? `; Recent titles: ${ctx.notes.recentNotes.map((n) => n.title).join(', ')}` : ''}`,
    '- Document Vault: Private by default (AI access denied unless explicitly granted per document).',
  ]

  if (ctx.trends.length > 0) {
    lines.push('', `OBSERVED TRENDS: ${ctx.trends.join('; ')}`)
  }

  if (ctx.academic.hasProfile) {
    lines.push(
      '',
      'ACADEMIC PROFILE:',
      `- Institution: ${ctx.academic.universityName || 'Not specified'} | Degree: ${ctx.academic.degree || 'Not specified'} | Semester: ${ctx.academic.currentSemester || 'Not specified'}`,
      `- Subjects: ${ctx.academic.subjectCount} | Overall CGPA: ${ctx.academic.overallCgpa !== null ? ctx.academic.overallCgpa : 'Not recorded yet'}`,
      `- Pending Assignments: ${ctx.academic.pendingAssignments.length} | Upcoming Exams: ${ctx.academic.upcomingExams.length}`,
      `- Low Attendance Alerts: ${ctx.academic.lowAttendanceSubjects.length > 0 ? ctx.academic.lowAttendanceSubjects.map((s) => `${s.code} ${s.name} (${s.percentage}% vs ${s.target}% target)`).join('; ') : 'None'}`,
      `- Study Time in Period: ${ctx.academic.studyMinutesInPeriod} minutes | Due Flashcards: ${ctx.academic.dueFlashcardsCount} | Career Items: ${ctx.academic.careerItemsCount}`,
    )
  }

  return lines.join('\n')
}

export async function runPersonalAiQuery(params: {
  userId?: string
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

  const accountBrief = buildHumanReadableAccountBrief(params.context)

  const systemPrompt = [
    'You are the LifeFlow Personal Data Intelligence Assistant.',
    'Answer ONLY using the authenticated user account summary provided below.',
    '',
    'TONE & STRUCTURE:',
    '- Speak naturally, concisely, and professionally in short paragraphs and clean Markdown.',
    '- Answer the user’s actual question directly without repeating information or adding filler.',
    '- NEVER expose internal database field names (such as totalBudgeted, overallUtilizationPct, items, incomeTotal, expenseTotal, transactionCount), raw JSON, or technical implementation details unless explicitly asked.',
    '- Use standard unescaped Markdown: ### headings, **bold** for key figures, bullet lists, and Markdown tables when comparing categories or multiple items. Never output escaped symbols like \\** or \\*.',
    '- Highlight important numbers, financial amounts, percentages, warnings, recommendations, and key conclusions naturally.',
    '- When flagging a risk or issue, start a short line with "Warning:". When giving actionable advice, start a short line with "Recommendation:" or "What this means:".',
    '',
    'DATA ACCURACY & MISSING DATA:',
    '- NEVER invent numbers, categories, notes, academic grades, or documents missing from the summary.',
    '- Clearly distinguish zero values (e.g., 0 recorded transactions) from unconfigured or unavailable data (e.g., no budget categories set up yet).',
    '- Do not imply the user has spent nothing unless recorded transactions in the period confirm zero spending.',
    '',
    'FINANCIAL & BUDGET RESPONSES:',
    '- When budget categories exist, clearly present Total Budget, Total Spent, Remaining Budget, Utilization Percentage, categories approaching limits, and categories exceeding limits.',
    '- If 0 budget categories are configured for the month, explain naturally that the budget is not set up yet for that month, add "**What this means:** You haven\'t configured any category budgets for this month.", and suggest creating budgets for categories like Food, Transport, Shopping, and Education.',
    '',
    'SCOPE & DATA TRANSPARENCY:',
    '- You are strictly READ-ONLY — never claim you created, edited, or deleted any record.',
    '- Do NOT answer generic questions unrelated to LifeFlow.',
    '- End your response with a single unobtrusive caption line in this exact format:',
    '  <caption>Data period: [Period] · Source: Your [relevant] records</caption>',
  ].join('\n')

  const userPrompt = `User Question: ${params.question.trim()}\n\n${accountBrief}`

  try {
    const result = await runCentralAiCompletion({
      userId: params.userId,
      operation: 'assistant_chat',
      systemPrompt,
      userPrompt,
      temperature: 0.2,
      maxTokens: 1800,
    })
    return {
      answer: result.text,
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
  }
}
