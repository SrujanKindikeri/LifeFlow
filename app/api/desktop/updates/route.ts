import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'

export const dynamic = 'force-dynamic'

function isLoopbackRequest(req: NextRequest): boolean {
  const host = (req.headers.get('host') ?? '').split(':')[0].replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!isLoopbackRequest(req)) {
    return NextResponse.json({ error: 'Desktop update controls are restricted to localhost.' }, { status: 403 })
  }

  try {
    await requireAuth({ skipActivityUpdate: true })
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const controlUrl = process.env.LIFEFLOW_DESKTOP_CONTROL_URL
  const controlToken = process.env.LIFEFLOW_DESKTOP_CONTROL_TOKEN
  if (!controlUrl || !controlToken) {
    return NextResponse.json({
      desktopManaged: false,
      status: 'idle',
      isPackaged: false,
      currentVersion: '0.2.0',
      availableVersion: null,
      downloadPercent: 0,
      error: null,
    })
  }

  try {
    const res = await fetch(`${controlUrl}/updates`, {
      headers: { Authorization: `Bearer ${controlToken}` },
      signal: AbortSignal.timeout(3_000),
      cache: 'no-store',
    })
    const json = await res.json().catch(() => ({}))
    return NextResponse.json({ desktopManaged: true, ...json }, { status: res.status })
  } catch (err) {
    return NextResponse.json(
      { desktopManaged: true, status: 'error', error: err instanceof Error ? err.message : 'Control server unreachable' },
      { status: 502 },
    )
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isLoopbackRequest(req)) {
    return NextResponse.json({ error: 'Desktop update controls are restricted to localhost.' }, { status: 403 })
  }

  try {
    await requireAuth()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const controlUrl = process.env.LIFEFLOW_DESKTOP_CONTROL_URL
  const controlToken = process.env.LIFEFLOW_DESKTOP_CONTROL_TOKEN
  if (!controlUrl || !controlToken) {
    return NextResponse.json(
      { error: 'Desktop update controls are only available inside LifeFlow Desktop.' },
      { status: 400 },
    )
  }

  const body = await req.json().catch(() => ({}))
  const action = String(body.action ?? '')
  const endpointMap: Record<string, string> = {
    check: '/updates/check',
    download: '/updates/download',
    install: '/updates/install',
  }
  const targetPath = endpointMap[action]
  if (!targetPath) {
    return NextResponse.json({ error: 'Invalid update action.' }, { status: 400 })
  }

  try {
    const res = await fetch(`${controlUrl}${targetPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${controlToken}`,
      },
      body: '{}',
      signal: AbortSignal.timeout(30_000),
    })
    const json = await res.json().catch(() => ({}))
    return NextResponse.json({ desktopManaged: true, ...json }, { status: res.status })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Update request failed' },
      { status: 502 },
    )
  }
}
