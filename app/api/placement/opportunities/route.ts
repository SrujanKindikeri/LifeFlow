/**
 * app/api/placement/opportunities/route.ts — Personal placement opportunities tracker.
 *
 * Delegates to the existing /api/academic/placement logic.
 */
import { NextRequest } from 'next/server'
import { GET as academicGET, POST as academicPOST } from '@/app/api/academic/placement/route'

export const dynamic = 'force-dynamic'

export const GET = (req: NextRequest) => academicGET(req)
export const POST = (req: NextRequest) => academicPOST(req)
