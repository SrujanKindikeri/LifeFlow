import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAdmin, requireRole } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import {
  ensureIndianInstitutionsSeeded,
  normalizeInstitutionKey,
} from '@/lib/academic/indian-institutions-seed'
import { indianInstitutionCreateSchema } from '@/lib/academic/validations'
import IndianInstitution from '@/models/IndianInstitution'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    await requireAdmin({ skipActivityUpdate: true })
    await connectDB()
    await ensureIndianInstitutionsSeeded()

    const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
    const status = req.nextUrl.searchParams.get('verificationStatus')?.trim() ?? ''
    const filter: Record<string, unknown> = {}
    if (status) filter.verificationStatus = status
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = { $regex: escaped, $options: 'i' }
      filter.$or = [{ name: regex }, { shortName: regex }, { state: regex }, { city: regex }]
    }

    const institutions = await IndianInstitution.find(filter).sort({ updatedAt: -1 }).limit(200).lean()
    return NextResponse.json({ institutions: institutions.map(serializeDoc) })
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Unauthorized') || error.message.includes('Forbidden'))) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Failed to load institutions' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireRole('admin')
    const body = await req.json()
    await connectDB()

    if (body?.action === 'seed') {
      await ensureIndianInstitutionsSeeded()
      const total = await IndianInstitution.countDocuments()
      return NextResponse.json({ seeded: true, total })
    }

    const parsed = indianInstitutionCreateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const d = parsed.data
    const key = normalizeInstitutionKey(d.name, d.state, d.city, d.type)
    const dup = await IndianInstitution.findOne({ normalizedKey: key })
    if (dup) {
      return NextResponse.json({ error: 'Institution already exists in directory' }, { status: 409 })
    }

    const created = await IndianInstitution.create({
      ...d,
      country: 'India',
      affiliatedUniversityId:
        d.affiliatedUniversityId && isValidObjectId(d.affiliatedUniversityId) ? d.affiliatedUniversityId : null,
      source: d.source || 'Admin Curated Directory',
      verificationStatus: d.verificationStatus || 'admin_verified',
      isActive: d.isActive ?? true,
      normalizedKey: key,
    })

    return NextResponse.json({ institution: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Unauthorized') || error.message.includes('Forbidden'))) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Failed to create institution' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    await requireRole('admin')
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid institution ID' }, { status: 400 })

    const parsed = indianInstitutionCreateSchema.partial().safeParse(body.data)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const updated = await IndianInstitution.findByIdAndUpdate(id, { $set: parsed.data }, { new: true })
    if (!updated) return NextResponse.json({ error: 'Institution not found' }, { status: 404 })
    return NextResponse.json({ institution: serializeDoc(updated) })
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Unauthorized') || error.message.includes('Forbidden'))) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Failed to update institution' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireRole('admin')
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid institution ID' }, { status: 400 })

    await connectDB()
    const updated = await IndianInstitution.findByIdAndUpdate(id, { $set: { isActive: false } }, { new: true })
    if (!updated) return NextResponse.json({ error: 'Institution not found' }, { status: 404 })
    return NextResponse.json({ deactivated: true })
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Unauthorized') || error.message.includes('Forbidden'))) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Failed to deactivate institution' }, { status: 500 })
  }
}
