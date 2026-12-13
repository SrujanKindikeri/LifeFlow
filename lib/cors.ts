/**
 * lib/cors.ts
 *
 * Strict origin-validated CORS helper for LifeFlow API routes.
 * Only allows configured application origins (never wildcard '*' with
 * credentials).
 */

import { NextRequest, NextResponse } from 'next/server'
import { getAllowedOrigins } from '@/lib/api-config'

export function isAllowedCorsOrigin(origin: string | null, reqHost?: string | null): boolean {
  if (!origin) return false
  try {
    const parsed = new URL(origin)
    if (reqHost && parsed.host.toLowerCase() === reqHost.toLowerCase()) {
      return true
    }
    const allowed = getAllowedOrigins()
    if (allowed.includes(parsed.origin)) return true

    // Allow local desktop loopback port variations only when running local desktop backend
    if (
      process.env.LIFEFLOW_LOCAL_BACKEND === '1' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return true
    }
    return false
  } catch {
    return false
  }
}

export function applyCorsHeaders(
  req: NextRequest,
  res: NextResponse,
): NextResponse {
  const origin = req.headers.get('origin')
  if (origin && isAllowedCorsOrigin(origin, req.headers.get('host'))) {
    res.headers.set('Access-Control-Allow-Origin', origin)
    res.headers.set('Access-Control-Allow-Credentials', 'true')
    res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.headers.set(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-LifeFlow-Client, X-Vault-Ticket, X-Vault-Folder-Ticket',
    )
    res.headers.set('Vary', 'Origin')
  }
  return res
}
