import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { runCentralAiCompletion, sanitizeUntrustedDocumentText } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import { careerAssistanceSchema } from '@/lib/ai/ai-schemas'
import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { buildStudentEligibilityProfile } from '@/lib/academic/placement-server'
import AcademicProfile from '@/models/AcademicProfile'
import CareerItem from '@/models/CareerItem'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const body = await req.json()
    const opportunityId = typeof body?.opportunityId === 'string' ? body.opportunityId.trim() : ''
    let targetRole = typeof body?.targetRole === 'string' ? body.targetRole.trim().slice(0, 140) : ''
    let jobDescription = typeof body?.jobDescription === 'string'
      ? sanitizeUntrustedDocumentText(body.jobDescription, 6000)
      : ''

    await connectDB()
    const [profile, careerItems, opportunity, studentEligibilityProfile] = await Promise.all([
      AcademicProfile.findOne({ userId: auth.userId })
        .select('degree department branch specialization expectedGraduationYear universityName')
        .lean(),
      CareerItem.find({ userId: auth.userId })
        .select('kind title category proficiency issuerOrCompany status')
        .lean(),
      opportunityId && isValidObjectId(opportunityId)
        ? PlacementOpportunity.findOne({ _id: opportunityId, status: { $in: ['published', 'closed'] } }).lean()
        : Promise.resolve(null),
      opportunityId && isValidObjectId(opportunityId)
        ? buildStudentEligibilityProfile(auth.userId)
        : Promise.resolve(null),
    ])

    let deterministicEligibility: ReturnType<typeof evaluatePlacementEligibility> | null = null
    if (opportunity) {
      targetRole = targetRole || `${opportunity.companyName} — ${opportunity.title}`
      jobDescription =
        jobDescription ||
        `${opportunity.description}\nRequired Skills: ${(opportunity.requiredSkills ?? []).join(', ')}\nSelection Process: ${(opportunity.selectionProcess ?? []).join(' -> ')}`
      deterministicEligibility = evaluatePlacementEligibility(studentEligibilityProfile, {
        minCgpa: opportunity.minCgpa,
        maxCgpa: opportunity.maxCgpa,
        eligibleDegrees: opportunity.eligibleDegrees,
        eligibleBranches: opportunity.eligibleBranches,
        eligibleGraduationYears: opportunity.eligibleGraduationYears,
        requiredSkills: opportunity.requiredSkills,
        maxActiveBacklogs: opportunity.maxActiveBacklogs,
        otherEligibilityConditions: opportunity.otherEligibilityConditions,
      })
    }

    const result = await runCentralAiCompletion({
      userId: auth.userId,
      operation: 'career_assistance',
      systemPrompt:
        'You are an honest university career advisor. Use ONLY the student profile, deterministic eligibility result, and opportunity details provided. NEVER fabricate experience, certifications, salary, or company policies. Return valid JSON.',
      userPrompt: `Target Role: ${targetRole || 'Software / Core Engineering Role'}\nProfile: ${JSON.stringify(profile ?? {})}\nCareer Items: ${JSON.stringify(careerItems)}\n${deterministicEligibility ? `Deterministic Eligibility Result: ${JSON.stringify(deterministicEligibility)}\n` : ''}${jobDescription ? `Job Description:\n"""\n${jobDescription}\n"""` : ''}`,
      schema: careerAssistanceSchema,
      temperature: 0.25,
    })

    return NextResponse.json({
      requestId: result.requestId,
      model: result.model,
      guidance: result.structured,
      deterministicEligibility,
    })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    return handleApiAuthError(err)
  }
}
