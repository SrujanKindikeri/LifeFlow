import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'

export const dynamic = 'force-dynamic'

function isLoopbackRequest(req: NextRequest): boolean {
  const host = (req.headers.get('host') ?? '').split(':')[0].replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isLoopbackRequest(req)) {
    return NextResponse.json(
      { error: 'Desktop LAN and firewall controls are restricted to localhost.' },
      { status: 403 }
    )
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
      { error: 'Desktop control channel is only available inside LifeFlow Desktop.' },
      { status: 400 }
    )
  }

  const body = await req.json().catch(() => ({}))
  const action = body.action as string

  if (action === 'toggle_lan') {
    const enabled = Boolean(body.enabled)
    const ctrlRes = await fetch(`${controlUrl}/lan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${controlToken}`,
      },
      body: JSON.stringify({ enabled }),
      signal: AbortSignal.timeout(30_000),
    })
    const json = await ctrlRes.json().catch(() => ({}))
    return NextResponse.json(json, { status: ctrlRes.status })
  }

  if (action === 'configure_firewall') {
    const ctrlRes = await fetch(`${controlUrl}/firewall`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${controlToken}`,
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(60_000),
    })
    const json = await ctrlRes.json().catch(() => ({}))
    return NextResponse.json(json, { status: ctrlRes.status })
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
}
