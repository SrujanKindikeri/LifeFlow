import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { serializeDoc } from '@/lib/academic/server'
import {
  INDIAN_STATES_AND_UTS,
  normalizeInstitutionKey,
} from '@/lib/academic/constants'
import { indianInstitutionCreateSchema } from '@/lib/academic/validations'
import IndianInstitution from '@/models/IndianInstitution'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const state = req.nextUrl.searchParams.get('state')?.trim() ?? ''
    const type = req.nextUrl.searchParams.get('type')?.trim() ?? ''
    const universityId = req.nextUrl.searchParams.get('universityId')?.trim() ?? ''
    const limit = Math.min(100, Math.max(10, Number(req.nextUrl.searchParams.get('limit') || 50)))

    const filter: Record<string, unknown> = { isActive: true }
    if (state) filter.state = state
    if (type) filter.type = type
    if (universityId && isValidObjectId(universityId)) {
      filter.affiliatedUniversityId = universityId
    }
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = { $regex: escaped, $options: 'i' }
      filter.$or = [
        { name: regex },
        { shortName: regex },
        { city: regex },
        { state: regex },
        { affiliatedUniversityName: regex },
        { aisheCode: regex },
      ]
    }

    const institutions = await IndianInstitution.find(filter)
      .sort({ verificationStatus: 1, name: 1 })
      .limit(limit)
      .lean()

    return NextResponse.json({
      institutions: institutions.map(serializeDoc),
      states: INDIAN_STATES_AND_UTS,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to search Indian institutions' }, { status: 500 })
  }
}

/**
 * Allows an authenticated user to register a missing institution manually.
 * Always marks it as manual_unverified — never falsely claims UGC/AISHE recognition.
 * Prevents duplicates using normalizedKey.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    const parsed = indianInstitutionCreateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    const d = parsed.data
    const key = normalizeInstitutionKey(d.name, d.state, d.city, d.type)
    const existing = await IndianInstitution.findOne({ normalizedKey: key }).lean()
    if (existing) {
      return NextResponse.json(
        {
          institution: serializeDoc(existing),
          duplicate: true,
          message: 'Matching institution already exists in the directory.',
        },
        { status: 200 },
      )
    }

    let affiliatedUniversityId = null
    let affiliatedUniversityName = d.affiliatedUniversityName?.trim() || ''
    if (d.affiliatedUniversityId && isValidObjectId(d.affiliatedUniversityId)) {
      const parent = await IndianInstitution.findById(d.affiliatedUniversityId).select('name').lean()
      if (parent) {
        affiliatedUniversityId = parent._id
        affiliatedUniversityName = affiliatedUniversityName || parent.name
      }
    }

    const created = await IndianInstitution.create({
      name: d.name.trim(),
      shortName: d.shortName?.trim() || undefined,
      type: d.type,
      state: d.state.trim(),
      city: d.city?.trim() || '',
      country: 'India',
      affiliatedUniversityId,
      affiliatedUniversityName: affiliatedUniversityName || undefined,
      source: 'User Manual Entry (Unverified)',
      verificationStatus: 'manual_unverified',
      isActive: true,
      normalizedKey: key,
      submittedByUserId: userId,
    })

    return NextResponse.json({ institution: serializeDoc(created), duplicate: false }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to save manual institution' }, { status: 500 })
  }
}
