import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import { connectDB } from '@/lib/db'
import DesktopAgentDevice, { type IDesktopAgentDevice } from '@/models/DesktopAgentDevice'

export const HEARTBEAT_ONLINE_WINDOW_MS = 90_000
export const DEVICE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export function hashDeviceToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export function isDeviceOnline(device: {
  revoked?: boolean
  lastHeartbeatAt?: Date | string | null
}): boolean {
  if (device.revoked || !device.lastHeartbeatAt) return false
  const ms =
    device.lastHeartbeatAt instanceof Date
      ? device.lastHeartbeatAt.getTime()
      : new Date(device.lastHeartbeatAt).getTime()
  return Number.isFinite(ms) && Date.now() - ms <= HEARTBEAT_ONLINE_WINDOW_MS
}

export async function authenticateDesktopAgentRequest(
  req: NextRequest,
): Promise<{ ok: true; device: IDesktopAgentDevice } | { ok: false; status: number; error: string }> {
  const deviceId = req.headers.get('x-lifeflow-device-id')?.trim() || ''
  const rawToken = req.headers.get('x-lifeflow-device-token')?.trim() || ''

  if (!deviceId || !rawToken) {
    return { ok: false, status: 401, error: 'Missing desktop device credentials.' }
  }

  await connectDB()
  const device = await DesktopAgentDevice.findOne({ deviceId })
  if (!device) {
    return { ok: false, status: 401, error: 'Unknown desktop device.' }
  }
  if (device.revoked) {
    return { ok: false, status: 401, error: 'Device has been revoked.' }
  }
  if (device.tokenExpiresAt.getTime() <= Date.now()) {
    return { ok: false, status: 401, error: 'Device token expired.' }
  }

  const incomingHash = Buffer.from(hashDeviceToken(rawToken), 'hex')
  const storedHash = Buffer.from(device.deviceTokenHash, 'hex')
  if (incomingHash.length !== storedHash.length || !crypto.timingSafeEqual(incomingHash, storedHash)) {
    return { ok: false, status: 401, error: 'Invalid desktop device token.' }
  }

  return { ok: true, device }
}
