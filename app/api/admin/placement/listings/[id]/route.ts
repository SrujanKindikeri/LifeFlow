/**
 * app/api/admin/placement/listings/[id]/route.ts — Single admin listing by ID.
 *
 * Thin delegate to the existing admin placement opportunities route,
 * routing the id from path params into query/body.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requirePlacementAdmin({ skipActivityUpdate: true })
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    const opp = await PlacementOpportunity.findById(id).lean()
    if (!opp) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ opportunity: serializeDoc(opp) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    // Inject id into body for the shared handler
    const body = await req.json()
    const enriched = new Request(req.url, {
      method: 'PATCH',
      headers: req.headers,
      body: JSON.stringify({ ...body, id }),
    })
    const { PATCH: opportunitiesPATCH } = await import(
      '@/app/api/admin/placement/opportunities/route'
    )
    return opportunitiesPATCH(enriched as unknown as NextRequest)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const url = new URL(req.url)
    url.searchParams.set('id', id)
    const enriched = new Request(url.toString(), {
      method: 'DELETE',
      headers: req.headers,
    })
    const { DELETE: opportunitiesDELETE } = await import(
      '@/app/api/admin/placement/opportunities/route'
    )
    return opportunitiesDELETE(enriched as unknown as NextRequest)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
