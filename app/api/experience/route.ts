import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import { getExperienceRoute, normalizeExperience } from '@/lib/experience'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const experienceSchema = z.object({
  experience: z.enum(['personal', 'entertainment', 'playflow']),
})

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const user = await User.findById(auth.userId)
      .select('name email publicId avatar lastExperience')
      .lean<{
        name?: string
        email?: string
        publicId?: string
        avatar?: string
        lastExperience?: 'personal' | 'entertainment' | 'playflow'
      } | null>()

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    return NextResponse.json({
      lastExperience: normalizeExperience(user.lastExperience),
      user: {
        id: auth.userId,
        name: user.name ?? auth.name,
        email: user.email ?? auth.email,
        publicId: user.publicId ?? '',
        avatar: user.avatar ?? null,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = await req.json().catch(() => null)
    const parsed = experienceSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid experience. Must be "personal", "entertainment", or "playflow".' },
        { status: 400 },
      )
    }

    await connectDB()
    await User.findByIdAndUpdate(auth.userId, {
      $set: { lastExperience: parsed.data.experience },
    })

    return NextResponse.json({
      ok: true,
      experience: parsed.data.experience,
      redirectTo: getExperienceRoute(parsed.data.experience),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
