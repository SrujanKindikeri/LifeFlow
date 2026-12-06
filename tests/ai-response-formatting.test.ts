import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('server-only', () => ({}))

import type { Tokens } from 'marked'
import {
  classifySemanticBlock,
  parseAiMarkdown,
  prepareMarkdownForRender,
  sanitizeHref,
  sanitizeRawHtmlFragment,
  splitSemanticInline,
} from '@/lib/ai/markdown'
import { formatGroundedSummaryMessage, runPersonalAiQuery } from '@/lib/ai/provider'
import type { PersonalAiContext } from '@/lib/ai/context'

function makeSampleContext(overrides?: Partial<PersonalAiContext>): PersonalAiContext {
  return {
    period: 'monthly',
    periodLabel: 'December 2026',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    currency: 'INR',
    userFirstName: 'Aarav',
    spending: {
      incomeTotal: 50000,
      expenseTotal: 14250,
      netSavings: 35750,
      transactionCount: 8,
      previousPeriodExpenseTotal: 12000,
      expenseChangePct: 18.8,
      topCategories: [
        { category: 'food', amount: 6500, sharePct: 45.6 },
        { category: 'transport', amount: 3200, sharePct: 22.5 },
      ],
    },
    budgets: {
      month: '2026-12',
      totalBudgeted: 0,
      totalSpent: 0,
      overallUtilizationPct: 0,
      items: [],
    },
    activities: { totalInPeriod: 3, byType: { study: 3 }, recentTitles: ['DSA Practice'] },
    tasksAndHabits: {
      pendingTasks: 2,
      completedInPeriod: 5,
      overdueTasks: 1,
      activeHabits: 3,
      habitCheckinsInPeriod: 9,
      upcomingTaskTitles: ['Submit Assignment'],
    },
    notes: { activeCount: 4, pinnedCount: 1, topTags: ['lpu'], recentNotes: [] },
    documents: { totalCount: 2, accessibleCount: 2, lockedExcludedCount: 0, byExtension: { pdf: 2 }, items: [] },
    trends: ['Spending is up 18.8% compared to last month'],
    academic: {
      hasProfile: false,
      universityName: null,
      degree: null,
      currentSemester: null,
      subjectCount: 0,
      pendingAssignments: [],
      upcomingExams: [],
      lowAttendanceSubjects: [],
      overallCgpa: null,
      studyMinutesInPeriod: 0,
      dueFlashcardsCount: 0,
      careerItemsCount: 0,
    },
    ...overrides,
  }
}

describe('LifeFlow AI — Markdown AST Parsing, Semantic Highlighting & XSS Safety', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('parses headings, bold, italic, lists, and GFM tables without raw Markdown leakage', () => {
    const md = [
      '### Budget Overview',
      '',
      'Your **total spending** is *slightly higher* this month.',
      '',
      '- Food: INR 6,500 (45.6%)',
      '- Transport: INR 3,200 (22.5%)',
      '',
      '1. Review Food expenses',
      '2. Set monthly limits',
      '',
      '| Category | Spent | Share |',
      '| :--- | ---: | ---: |',
      '| Food | INR 6,500 | 45.6% |',
      '',
      '<caption>Data period: December 2026 · Source: Your budget records</caption>',
    ].join('\n')

    const parsed = parseAiMarkdown(md)
    expect(parsed.captions).toEqual(['Data period: December 2026 · Source: Your budget records'])
    const types = parsed.tokens.map((t) => t.type)
    expect(types).toContain('heading')
    expect(types).toContain('paragraph')
    expect(types).toContain('list')
    expect(types).toContain('table')

    const table = parsed.tokens.find((t) => t.type === 'table') as Tokens.Table
    expect(table.header.length).toBe(3)
    expect(table.rows.length).toBe(1)
  })

  it('repairs accidental LLM-escaped emphasis while preserving code blocks', () => {
    const raw = [
      'Your \\**Food spending\\** is \\*high\\*.',
      '',
      '```ts',
      'const keep = "\\**untouched\\**";',
      '```',
    ].join('\n')

    const { markdown } = prepareMarkdownForRender(raw)
    expect(markdown).toContain('Your **Food spending** is *high*.')
    expect(markdown).toContain('const keep = "\\**untouched\\**";')
  })

  it('stabilizes incomplete Markdown during streaming without breaking layout', () => {
    const partial = '### Summary\n\nChecking **budget\n```json\n{"a": 1'
    const { markdown } = prepareMarkdownForRender(partial, { streaming: true })
    expect(markdown.endsWith('```')).toBe(true)

    const partialInline = 'Your spending is **INR 6,500'
    const { markdown: closedInline } = prepareMarkdownForRender(partialInline, { streaming: true })
    expect(closedInline.endsWith('**')).toBe(true)
  })

  it('sanitizes untrusted HTML, script tags, and unsafe javascript: links', () => {
    expect(sanitizeHref('javascript:alert(1)')).toBeNull()
    expect(sanitizeHref('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(sanitizeHref('https://lifeflow.app/app/budgets')).toBe('https://lifeflow.app/app/budgets')

    const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)>Safe text'
    expect(sanitizeRawHtmlFragment(xss)).toBe('Safe text')
  })

  it('highlights financial amounts, percentages, and semantic block tones', () => {
    const segments = splitSemanticInline('Spent INR 6,500.00 (45.6%) of ₹10,000 budget.')
    expect(segments.some((s) => s.kind === 'money' && s.value === 'INR 6,500.00')).toBe(true)
    expect(segments.some((s) => s.kind === 'percent' && s.value === '45.6%')).toBe(true)
    expect(segments.some((s) => s.kind === 'money' && s.value === '₹10,000')).toBe(true)

    expect(classifySemanticBlock('Warning: Food is over budget.')).toBe('warning')
    expect(classifySemanticBlock('What this means: No categories are configured.')).toBe('recommendation')
    expect(classifySemanticBlock('Key conclusion: Spending is well within income.')).toBe('conclusion')
  })

  it('formats grounded summary cleanly when budget categories are empty', () => {
    const summary = formatGroundedSummaryMessage(makeSampleContext())
    expect(summary).toContain('### December 2026 Summary')
    expect(summary).toContain('No budget categories are configured for this month yet.')
    expect(summary).toContain('<caption>Data period: 2026-12-01 to 2026-12-31 · Source: Your LifeFlow account records</caption>')
    expect(summary).not.toContain('totalBudgeted')
    expect(summary).not.toContain('overallUtilizationPct')
  })

  it('never passes raw internal JSON field names in Nemotron prompt and enforces formatting rules', async () => {
    process.env.NVIDIA_API_KEY = 'nvapi-test-key'
    process.env.NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1'
    process.env.NVIDIA_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                'Your budget is not set up yet for December 2026.\n\n**What this means:** You haven\'t configured any category budgets for this month.\n\n<caption>Data period: December 2026 · Source: Your budget records</caption>',
            },
          },
        ],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await runPersonalAiQuery({
      question: 'How is my budget utilization right now?',
      context: makeSampleContext(),
    })

    expect(res.mode).toBe('ai_provider')
    expect(res.answer).toContain('What this means:')

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as {
      messages: Array<{ role: string; content: string }>
    }
    const userMsg = body.messages.find((m) => m.role === 'user')?.content || ''
    expect(userMsg).not.toContain('"totalBudgeted"')
    expect(userMsg).not.toContain('"overallUtilizationPct"')
    expect(userMsg).not.toContain('Verified Account Data')
    expect(userMsg).toContain('No budget categories are set up yet')
  })
})
