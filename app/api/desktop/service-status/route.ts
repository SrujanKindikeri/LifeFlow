import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { pingDB, getConnectionStatus } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { getLocalWorkerStatus } from '@/lib/desktop/local-workers'

export const dynamic = 'force-dynamic'

function isLoopbackRequest(req: NextRequest): boolean {
  const host = (req.headers.get('host') ?? '').split(':')[0].replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAuth()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const dbConnected = (await pingDB(3_000)) && getConnectionStatus() === 'connected'

  const emailProvider = (process.env.EMAIL_PROVIDER ?? 'none').toLowerCase()
  const smtpConfigured =
    emailProvider === 'smtp' &&
    Boolean(process.env.SMTP_HOST?.trim()) &&
    Boolean(process.env.SMTP_USER?.trim()) &&
    Boolean(process.env.SMTP_PASSWORD?.trim())

  const aiAvailable = Boolean(
    process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim()
  )

  const workers = getLocalWorkerStatus()

  let lanInfo: {
    lanModeEnabled: boolean
    port: number
    primaryLanIp: string | null
    lanUrl: string | null
    allLanUrls: string[]
    firewallConfigured: boolean
    connectedDevices: Array<{ ip: string; userAgent: string; lastSeenAt: string }>
    logsDir: string | null
  } = {
    lanModeEnabled: process.env.LIFEFLOW_LAN_MODE === '1',
    port: Number(process.env.PORT || 43921),
    primaryLanIp: null,
    lanUrl: null,
    allLanUrls: [],
    firewallConfigured: false,
    connectedDevices: [],
    logsDir: process.env.LIFEFLOW_LOG_DIR ?? null,
  }

  const controlUrl = process.env.LIFEFLOW_DESKTOP_CONTROL_URL
  const controlToken = process.env.LIFEFLOW_DESKTOP_CONTROL_TOKEN
  if (controlUrl && controlToken) {
    try {
      const ctrlRes = await fetch(`${controlUrl}/status`, {
        headers: { Authorization: `Bearer ${controlToken}` },
        signal: AbortSignal.timeout(2_000),
      })
      if (ctrlRes.ok) {
        const ctrlJson = await ctrlRes.json()
        lanInfo = {
          lanModeEnabled: Boolean(ctrlJson.lanModeEnabled),
          port: Number(ctrlJson.port || lanInfo.port),
          primaryLanIp: ctrlJson.primaryLanIp ?? null,
          lanUrl: ctrlJson.lanUrl ?? null,
          allLanUrls: Array.isArray(ctrlJson.allLanUrls) ? ctrlJson.allLanUrls : [],
          firewallConfigured: Boolean(ctrlJson.firewallConfigured),
          connectedDevices: Array.isArray(ctrlJson.connectedDevices) ? ctrlJson.connectedDevices : [],
          logsDir: ctrlJson.logsDir ?? lanInfo.logsDir,
        }
      }
    } catch {
      // Control server unreachable; fall back to process info
    }
  }

  let lanQrSvg: string | null = null
  if (lanInfo.lanModeEnabled && lanInfo.lanUrl) {
    try {
      lanQrSvg = await QRCode.toString(lanInfo.lanUrl, { type: 'svg', width: 180, margin: 1 })
    } catch {
      lanQrSvg = null
    }
  }

  return NextResponse.json({
    desktopShellManaged: Boolean(controlUrl),
    isLoopbackClient: isLoopbackRequest(req),
    services: {
      localBackend: {
        status: 'running',
        port: lanInfo.port,
        uptimeSeconds: Math.floor(process.uptime()),
        mode: process.env.LIFEFLOW_LOCAL_BACKEND === '1' ? 'local-first' : 'server',
      },
      mongoAtlas: {
        status: dbConnected ? 'connected' : 'disconnected',
        error: dbConnected
          ? null
          : 'Unable to reach MongoDB Atlas. Check internet connectivity and MONGODB_URI in desktop runtime configuration.',
      },
      gmailSmtp: {
        status: smtpConfigured ? 'configured' : 'connection_error',
        error: smtpConfigured
          ? null
          : 'Gmail SMTP is not configured. Add SMTP_HOST, SMTP_USER, and SMTP_PASSWORD to desktop runtime configuration.',
      },
      lifeflowAi: {
        status: aiAvailable ? 'available' : 'unavailable',
        error: aiAvailable
          ? null
          : 'No AI provider API key is configured on the local backend.',
      },
      lanMode: {
        status: lanInfo.lanModeEnabled ? 'enabled' : 'disabled',
        lanConnection: lanInfo.lanModeEnabled && lanInfo.lanUrl ? 'available' : 'unavailable',
        primaryLanIp: lanInfo.primaryLanIp,
        lanUrl: lanInfo.lanUrl,
        allLanUrls: lanInfo.allLanUrls,
        lanQrSvg,
        firewallConfigured: lanInfo.firewallConfigured,
        connectedDevices: lanInfo.connectedDevices,
      },
      backgroundWorkers: {
        status: workers.status,
        startedAt: workers.startedAt,
        lastNotificationTickAt: workers.lastNotificationTickAt,
        lastSubscriptionTickAt: workers.lastSubscriptionTickAt,
        error: workers.lastError,
      },
      remoteAccess: {
        status: 'disabled',
        note: 'Future-ready: public port forwarding is disabled. Only localhost and explicit same-Wi-Fi LAN access are supported.',
      },
    },
    logsDir: lanInfo.logsDir,
  })
}
