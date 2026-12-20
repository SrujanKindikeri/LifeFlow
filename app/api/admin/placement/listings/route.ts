/**
 * app/api/admin/placement/listings/route.ts — Admin job listings management.
 *
 * Thin delegate to the existing admin placement opportunities route.
 */
import { NextRequest } from 'next/server'
import {
  GET as opportunitiesGET,
  POST as opportunitiesPOST,
  PATCH as opportunitiesPATCH,
  DELETE as opportunitiesDELETE,
} from '@/app/api/admin/placement/opportunities/route'

export const dynamic = 'force-dynamic'

export const GET    = (req: NextRequest) => opportunitiesGET(req)
export const POST   = (req: NextRequest) => opportunitiesPOST(req)
export const PATCH  = (req: NextRequest) => opportunitiesPATCH(req)
export const DELETE = (req: NextRequest) => opportunitiesDELETE(req)
