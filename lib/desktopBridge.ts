import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import type { AuthUser, SessionData } from '@/lib/session'
import type { DashboardData } from '@/lib/dashboard'

export function isDesktopShellMode(): boolean {
  return (
    process.env.LIFEFLOW_DESKTOP_SHELL === '1' &&
    Boolean(process.env.LIFEFLOW_BRIDGE_URL) &&
    Boolean(process.env.LIFEFLOW_BRIDGE_TOKEN)
  )
}

function getBridgeConfig(): { url: string; token: string } {
  const url = process.env.LIFEFLOW_BRIDGE_URL
  const token = process.env.LIFEFLOW_BRIDGE_TOKEN
  if (!url || !token) {
    throw new Error('Desktop bridge environment variables are missing.')
  }
  return { url: url.replace(/\/$/, ''), token }
}

async function resolveCookieHeader(explicitCookie?: string): Promise<string> {
  if (explicitCookie !== undefined) return explicitCookie
  try {
    const store = await cookies()
    return store
      .getAll()
      .map((c) => `${c.name}=${c.value}`)
      .join('; ')
  } catch {
    return ''
  }
}

export async function getDesktopBridgeSession(explicitCookie?: string): Promise<
  | (SessionData & { lifeFlowId: string; isLoggedIn: true })
  | (Partial<SessionData> & { isLoggedIn: false })
> {
  const { url, token } = getBridgeConfig()
  const cookieHeader = await resolveCookieHeader(explicitCookie)

  try {
    const res = await fetch(`${url}/api/desktop/bridge/session`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Desktop-Cookie': cookieHeader,
        Accept: 'application/json',
      },
      cache: 'no-store',
    })
    if (!res.ok) {
      return { isLoggedIn: false }
    }
    const data = (await res.json()) as {
      authenticated?: boolean
      user?: {
        _id?: string
        publicId?: string
        name?: string
        email?: string
      }
    }
    if (!data?.authenticated || !data.user?._id) {
      return { isLoggedIn: false }
    }
    return {
      isLoggedIn: true,
      emailVerified: true,
      userId: String(data.user._id),
      lifeFlowId: String(data.user.publicId ?? ''),
      name: String(data.user.name ?? 'User'),
      email: String(data.user.email ?? ''),
    }
  } catch {
    return { isLoggedIn: false }
  }
}

export async function requireDesktopBridgeAuth(): Promise<AuthUser> {
  const sess = await getDesktopBridgeSession()
  if (!sess.isLoggedIn || !sess.userId) {
    throw new Error('Unauthorized')
  }
  return {
    userId: sess.userId,
    name: sess.name,
    email: sess.email,
    isLoggedIn: true,
    lifeFlowId: sess.lifeFlowId,
  }
}

export async function getDesktopBridgeDashboard(): Promise<DashboardData> {
  const { url, token } = getBridgeConfig()
  const cookieHeader = await resolveCookieHeader()

  const res = await fetch(`${url}/api/desktop/bridge/dashboard`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Desktop-Cookie': cookieHeader,
      Accept: 'application/json',
    },
    cache: 'no-store',
  })

  if (!res.ok) {
    throw new Error(res.status === 401 ? 'Unauthorized' : `Desktop dashboard error HTTP ${res.status}`)
  }

  return (await res.json()) as DashboardData
}

export async function forwardApiToDesktopBridge(req: NextRequest): Promise<NextResponse> {
  const { url, token } = getBridgeConfig()
  const targetUrl = `${url}${req.nextUrl.pathname}${req.nextUrl.search}`
  const method = req.method.toUpperCase()

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: req.headers.get('accept') ?? 'application/json',
  }
  const cookie = req.headers.get('cookie')
  if (cookie) {
    headers['X-Desktop-Cookie'] = cookie
  }
  const contentType = req.headers.get('content-type')
  if (contentType) {
    headers['Content-Type'] = contentType
  }
  const vaultTicket = req.headers.get('x-vault-ticket')
  if (vaultTicket) {
    headers['x-vault-ticket'] = vaultTicket
  }
  const folderTicket = req.headers.get('x-vault-folder-ticket')
  if (folderTicket) {
    headers['x-vault-folder-ticket'] = folderTicket
  }
  const ua = req.headers.get('user-agent')
  if (ua) {
    headers['user-agent'] = ua
  }

  const body = ['GET', 'HEAD'].includes(method)
    ? undefined
    : Buffer.from(await req.arrayBuffer())

  const bridgeRes = await fetch(targetUrl, {
    method,
    headers,
    body,
    cache: 'no-store',
  })

  const responseBuf = await bridgeRes.arrayBuffer()
  const nextRes = new NextResponse(responseBuf, {
    status: bridgeRes.status,
  })

  const ct = bridgeRes.headers.get('content-type')
  if (ct) nextRes.headers.set('content-type', ct)
  nextRes.headers.set('cache-control', 'no-store')

  const anyHeaders = bridgeRes.headers as unknown as { getSetCookie?: () => string[] }
  const setCookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : bridgeRes.headers.get('set-cookie')
        ? [bridgeRes.headers.get('set-cookie')!]
        : []

  for (const sc of setCookies) {
    nextRes.headers.append('set-cookie', sc)
  }

  return nextRes
}

export async function requireDesktopBridgeAdminAuth(options?: {
  requiredRole?: string | string[]
}): Promise<{ adminId: string; name: string; email: string; role: string }> {
  const { url, token } = getBridgeConfig()
  const cookieHeader = await resolveCookieHeader()

  const res = await fetch(`${url}/api/admin/auth/me`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Desktop-Cookie': cookieHeader,
      Accept: 'application/json',
    },
    cache: 'no-store',
  })

  if (!res.ok) {
    throw new Error('AdminUnauthorized')
  }

  const data = (await res.json()) as {
    admin?: { adminId?: string; id?: string; name?: string; email?: string; role?: string }
  }
  const adm = data?.admin
  if (!adm || !(adm.adminId || adm.id) || !adm.role) {
    throw new Error('AdminUnauthorized')
  }

  if (options?.requiredRole) {
    const allowed = Array.isArray(options.requiredRole)
      ? options.requiredRole
      : [options.requiredRole]
    if (!allowed.includes(adm.role)) {
      throw new Error('AdminForbidden')
    }
  }

  return {
    adminId: String(adm.adminId ?? adm.id),
    name: String(adm.name ?? 'Admin'),
    email: String(adm.email ?? ''),
    role: adm.role,
  }
}
