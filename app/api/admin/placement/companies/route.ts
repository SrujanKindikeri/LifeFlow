import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import PlacementCompany from '@/models/PlacementCompany'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requirePlacementAdmin({ skipActivityUpdate: true })
    await connectDB()
    const companies = await PlacementCompany.find({}).sort({ name: 1 }).lean()
    return NextResponse.json({ companies: companies.map(serializeDoc) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await requirePlacementAdmin()
    const body = await req.json()
    const name = String(body?.name ?? '').trim()
    if (!name) return NextResponse.json({ error: 'Company name is required' }, { status: 400 })

    await connectDB()
    const created = await PlacementCompany.create({
      name: name.slice(0, 160),
      logoUrl: body?.logoUrl ? String(body.logoUrl).trim() : undefined,
      industry: body?.industry ? String(body.industry).trim() : undefined,
      website: body?.website ? String(body.website).trim() : undefined,
      location: body?.location ? String(body.location).trim() : undefined,
      description: body?.description ? String(body.description).trim() : undefined,
      contactName: body?.contactName ? String(body.contactName).trim() : undefined,
      contactEmail: body?.contactEmail ? String(body.contactEmail).trim() : undefined,
      contactPhone: body?.contactPhone ? String(body.contactPhone).trim() : undefined,
      isActive: body?.isActive !== false,
      createdByAdminId: admin.adminId,
    })

    await writeAuditLog({
      actor: admin,
      action: 'announcement_updated',
      target: { type: 'placement_company', id: String(created._id) },
      metadata: { module: 'placement_company', name: created.name },
      result: 'success',
    })

    return NextResponse.json({ company: serializeDoc(created) }, { status: 201 })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requirePlacementAdmin()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) return NextResponse.json({ error: 'Invalid company ID' }, { status: 400 })

    await connectDB()
    const company = await PlacementCompany.findById(id)
    if (!company) return NextResponse.json({ error: 'Company not found' }, { status: 404 })

    const fields = ['name', 'logoUrl', 'industry', 'website', 'location', 'description', 'contactName', 'contactEmail', 'contactPhone'] as const
    for (const f of fields) {
      if (body?.[f] !== undefined) {
        ;(company as unknown as Record<string, unknown>)[f] = String(body[f]).trim() || undefined
      }
    }
    if (body?.isActive !== undefined) company.isActive = Boolean(body.isActive)
    await company.save()

    await writeAuditLog({
      actor: admin,
      action: 'announcement_updated',
      target: { type: 'placement_company', id },
      metadata: { module: 'placement_company', updated: true },
      result: 'success',
    })

    return NextResponse.json({ company: serializeDoc(company) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requirePlacementAdmin()
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !isValidObjectId(id)) return NextResponse.json({ error: 'Invalid company ID' }, { status: 400 })

    await connectDB()
    const deleted = await PlacementCompany.findByIdAndDelete(id)
    if (!deleted) return NextResponse.json({ error: 'Company not found' }, { status: 404 })

    await writeAuditLog({
      actor: admin,
      action: 'announcement_updated',
      target: { type: 'placement_company', id },
      metadata: { module: 'placement_company', deleted: deleted.name },
      result: 'success',
    })

    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
