import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { requireAuth } from '@/lib/session'
import DesktopAgentDevice from '@/models/DesktopAgentDevice'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ deviceId: string }> },
) {
  try {
    const auth = await requireAuth()
    const { deviceId } = await context.params
    await connectDB()

    const device = await DesktopAgentDevice.findOneAndUpdate(
      { userId: auth.userId, deviceId },
      { $set: { revoked: true, revokedAt: new Date() } },
      { new: true },
    )

    if (!device) {
      return NextResponse.json({ error: 'Device not found.' }, { status: 404 })
    }

    await DesktopRemoteCommand.updateMany(
      { userId: auth.userId, deviceId, status: { $in: ['pending', 'acknowledged'] } },
      { $set: { status: 'expired', error: 'Device revoked' } },
    )

    return NextResponse.json({ ok: true, deviceId, revoked: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
