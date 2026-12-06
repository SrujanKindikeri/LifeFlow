import { z } from 'zod'

export const assignmentUnderstandingSchema = z.object({
  summary: z.string().min(1).max(1000),
  deliverables: z.array(z.string().max(200)).max(20),
  deadlinesFound: z.array(z.string().max(80)).max(10),
  evaluationCriteria: z.array(z.string().max(240)).max(15),
  missingRequirements: z.array(z.string().max(240)).max(15),
  suggestedTasks: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        estimatedMinutes: z.number().int().min(5).max(600),
        priority: z.enum(['low', 'medium', 'high']),
      }),
    )
    .max(15),
  answerToQuestion: z.string().max(1200).optional(),
})

export const syllabusUnderstandingSchema = z.object({
  courseTitle: z.string().max(180),
  units: z
    .array(
      z.object({
        unitName: z.string().min(1).max(140),
        summary: z.string().max(600),
        keyConcepts: z.array(z.string().max(140)).max(20),
        prerequisites: z.array(z.string().max(140)).max(10),
      }),
    )
    .max(20),
  studyChecklist: z.array(z.string().max(200)).max(40),
  revisionPlan: z.array(z.string().max(240)).max(20),
})

export const flashcardGenerationSchema = z.object({
  cards: z
    .array(
      z.object({
        front: z.string().min(3).max(800),
        back: z.string().min(2).max(1600),
        cardType: z.enum(['qa', 'definition', 'concept', 'formula', 'short_answer']).optional().default('qa'),
        difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
        topic: z.string().max(100).optional().default('General'),
        pageReference: z.number().int().min(1).nullable().optional(),
      }),
    )
    .min(1)
    .max(30),
})

export const studyPlanSchema = z.object({
  horizon: z.enum(['daily', 'weekly', 'exam_prep']),
  rationale: z.string().min(1).max(1000),
  sessions: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        subjectCode: z.string().max(32).optional(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        durationMinutes: z.number().int().min(15).max(360),
        priorityReason: z.string().min(1).max(240),
      }),
    )
    .max(25),
})

export const careerAssistanceSchema = z.object({
  targetRole: z.string().max(140),
  strengthsFromProfile: z.array(z.string().max(200)).max(15),
  skillGaps: z.array(z.string().max(200)).max(15),
  learningRoadmap: z.array(z.string().max(240)).max(15),
  resumeSuggestions: z.array(z.string().max(240)).max(15),
  projectRecommendations: z.array(z.string().max(240)).max(10),
  interviewPrepTopics: z.array(z.string().max(200)).max(15),
  disclaimer: z.string().max(400),
})
