export type LearningModeId =
  | 'learn_from_scratch'
  | 'study_notes'
  | 'explain_concepts'
  | 'study_timetable'
  | 'memory_techniques'
  | 'practice_questions'
  | 'exam_prep'
  | 'find_weak_areas'
  | 'active_recall'
  | 'quick_revision'

export type LearningDifficulty = 'beginner' | 'intermediate' | 'advanced'
export type WordLimitOption = 300 | 500 | 1000 | 2000 | 'unlimited'

export const WORD_LIMIT_OPTIONS: readonly WordLimitOption[] = [300, 500, 1000, 2000, 'unlimited']
export const DEFAULT_WORD_LIMIT: WordLimitOption = 1000

export interface LearningModeDefinition {
  id: LearningModeId
  label: string
  shortLabel: string
  description: string
  needsDifficulty: boolean
  needsGoal: boolean
  needsAvailableTime: boolean
  needsExamDate: boolean
  isInteractiveQuiz: boolean
}

export const LEARNING_MODES: readonly LearningModeDefinition[] = [
  {
    id: 'learn_from_scratch',
    label: 'Learn Any Topic from Scratch',
    shortLabel: 'From Scratch',
    description: 'Teach from beginner foundations to advanced mastery with clear examples.',
    needsDifficulty: true,
    needsGoal: true,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: false,
  },
  {
    id: 'study_notes',
    label: 'Create Study Notes',
    shortLabel: 'Study Notes',
    description: 'Structured notes with definitions, key concepts, and revision points.',
    needsDifficulty: true,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: false,
  },
  {
    id: 'explain_concepts',
    label: 'Explain Difficult Concepts',
    shortLabel: 'Explain',
    description: 'Simple explanations, real-world analogies, and step-by-step teaching.',
    needsDifficulty: true,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: false,
  },
  {
    id: 'study_timetable',
    label: 'Create Study Timetables',
    shortLabel: 'Timetable',
    description: 'Personalized study plans based on your exam date and available hours.',
    needsDifficulty: false,
    needsGoal: true,
    needsAvailableTime: true,
    needsExamDate: true,
    isInteractiveQuiz: false,
  },
  {
    id: 'memory_techniques',
    label: 'Memory Techniques',
    shortLabel: 'Memory',
    description: 'Mnemonics, vivid associations, and active memory exercises.',
    needsDifficulty: false,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: false,
  },
  {
    id: 'practice_questions',
    label: 'Generate Practice Questions',
    shortLabel: 'Practice Qs',
    description: 'Progressive-difficulty questions with worked-out explanations.',
    needsDifficulty: true,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: false,
  },
  {
    id: 'exam_prep',
    label: 'Exam Preparation',
    shortLabel: 'Exam Prep',
    description: 'Analyze provided syllabuses, prioritize high-weight topics, and plan prep.',
    needsDifficulty: false,
    needsGoal: true,
    needsAvailableTime: true,
    needsExamDate: true,
    isInteractiveQuiz: false,
  },
  {
    id: 'find_weak_areas',
    label: 'Find Weak Areas',
    shortLabel: 'Weak Areas',
    description: 'Test one question at a time to pinpoint knowledge gaps.',
    needsDifficulty: true,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: true,
  },
  {
    id: 'active_recall',
    label: 'Active Recall',
    shortLabel: 'Active Recall',
    description: 'Ask questions individually without revealing answers prematurely.',
    needsDifficulty: true,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: false,
    isInteractiveQuiz: true,
  },
  {
    id: 'quick_revision',
    label: 'Quick Revision',
    shortLabel: 'Quick Revision',
    description: 'Formulas, key definitions, core concepts, and final checklists.',
    needsDifficulty: false,
    needsGoal: false,
    needsAvailableTime: false,
    needsExamDate: true,
    isInteractiveQuiz: false,
  },
]

export function getLearningMode(id: string | null | undefined): LearningModeDefinition {
  return LEARNING_MODES.find((m) => m.id === id) ?? LEARNING_MODES[0]
}

export function normalizeWordLimit(raw: unknown): WordLimitOption {
  if (raw === 'unlimited' || raw === null) return 'unlimited'
  const num = Number(raw)
  if (num === 300 || num === 500 || num === 1000 || num === 2000) {
    return num
  }
  return DEFAULT_WORD_LIMIT
}

export function countWords(text: string): number {
  const clean = text.trim()
  if (!clean) return 0
  return clean.split(/\s+/).length
}

/**
 * Enforces wordLimit as a maximum without ever cutting off mid-sentence.
 * If the response exceeds the word limit, summarizes up to the last complete
 * sentence boundary before the cap and offers to continue.
 */
export function applyWordLimitPolicy(
  rawText: string,
  wordLimit: WordLimitOption,
): { text: string; wordCount: number; truncated: boolean } {
  const clean = rawText.trim()
  const totalWords = countWords(clean)

  if (wordLimit === 'unlimited' || totalWords <= wordLimit) {
    return { text: clean, wordCount: totalWords, truncated: false }
  }

  const reserveWords = 24
  const targetMaxWords = Math.max(40, wordLimit - reserveWords)
  const words = clean.split(/\s+/)
  const candidate = words.slice(0, targetMaxWords).join(' ')

  // Prefer ending at a complete sentence boundary
  const sentenceMatch = candidate.match(/^([\s\S]*[.!?])(?:\s|$)/)
  let trimmed = sentenceMatch?.[1]?.trim() ?? ''

  if (!trimmed || countWords(trimmed) < Math.floor(targetMaxWords * 0.4)) {
    // Fallback to last newline boundary if no early sentence punctuation was found
    const lastNl = candidate.lastIndexOf('\n')
    if (lastNl > candidate.length * 0.4) {
      trimmed = candidate.slice(0, lastNl).trim()
    } else {
      trimmed = candidate.trim()
      if (!/[.!?]$/.test(trimmed)) trimmed += '.'
    }
  }

  const suffix = `\n\n---\n*Capped at ${wordLimit} words to keep this concise. Ask me to **Continue** or adjust your word limit in LifeFlow AI settings for the full explanation.*`
  const finalText = `${trimmed}${suffix}`
  return {
    text: finalText,
    wordCount: countWords(finalText),
    truncated: true,
  }
}

export function buildLearningSystemPrompt(params: {
  mode: LearningModeDefinition
  wordLimit: WordLimitOption
  hasUploadedMaterial: boolean
  sourceLabel?: string
  weakTopics?: string[]
}): string {
  const limitRule =
    params.wordLimit === 'unlimited'
      ? 'No hard word limit, but stay clear, well-structured, and avoid filler. Simple questions should receive short, direct answers.'
      : `Strict maximum length: ${params.wordLimit} words. Treat ${params.wordLimit} words as a ceiling, NOT a target — simple questions should receive short answers. Finish complete sentences; if a topic is broad, summarize key points cleanly and offer to continue.`

  const groundingRule = params.hasUploadedMaterial
    ? `UPLOADED MATERIAL GROUNDING:
The user provided study material ("${params.sourceLabel || 'Uploaded Material'}").
You MUST clearly distinguish between:
1. **From Your Uploaded Material:** facts, definitions, syllabus items, and formulas directly present in the user's material.
2. **General Knowledge / Background:** any supporting explanations, analogies, or extra examples not in the uploaded file.
Do NOT invent syllabus items, grades, or academic performance that are not explicitly provided.`
    : `GROUNDING & HONESTY:
Do NOT invent the user's syllabus, exam scores, or academic performance. If syllabus or exam details are needed and not provided, state clearly what is general knowledge vs. what depends on their specific course.`

  const modeRules: Record<LearningModeId, string> = {
    learn_from_scratch:
      'Teach progressively from beginner intuition to intermediate and advanced concepts with concrete examples.',
    study_notes:
      'Produce structured study notes with clear headings: Definitions, Key Concepts, Examples/Formulas, and Revision Bullet Points.',
    explain_concepts:
      'Explain difficult concepts simply using everyday real-world analogies and step-by-step reasoning.',
    study_timetable:
      'Build a realistic, day-by-day or week-by-week study timetable based strictly on the exam date, available daily hours, and topic priorities.',
    memory_techniques:
      'Provide memorable mnemonics, visual/story associations, spaced-repetition hooks, and quick memory exercises.',
    practice_questions:
      'Generate practice questions arranged in progressive difficulty (Easy -> Medium -> Hard) with worked explanations.',
    exam_prep:
      'Analyze the provided syllabus/material, rank topics by exam priority/weight, and outline a focused preparation strategy.',
    find_weak_areas:
      'Diagnostic mode: Ask ONLY ONE diagnostic question at a time. Wait for the student to answer before revealing the correct answer or explanation.',
    active_recall:
      'Active Recall mode: Ask ONLY ONE recall prompt/question at a time WITHOUT revealing the answer prematurely. Wait for the student attempt.',
    quick_revision:
      'High-yield Quick Revision sheet: key formulas, crisp definitions, core concepts, common pitfalls, and a final pre-exam checklist.',
  }

  const weakContext =
    params.weakTopics && params.weakTopics.length > 0
      ? `\nKnown weak topics from previous sessions: ${params.weakTopics.join(', ')}. Prioritize reinforcing these when relevant.`
      : ''

  return `You are LifeFlow AI — Personal Learning & Study Assistant.
Active Learning Mode: ${params.mode.label} (${params.mode.id})
Mode Instructions: ${modeRules[params.mode.id]}

RESPONSE LENGTH RULE:
${limitRule}

${groundingRule}${weakContext}`
}
