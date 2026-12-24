import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import { canAccessRoom, deduplicateParticipants } from '@/lib/entertainment/permissions'
import { subscribeRoomEvents } from '@/lib/entertainment/roomEvents'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  const { roomId } = await context.params

  let userId = ''
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    userId = auth.userId
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!mongoose.Types.ObjectId.isValid(roomId)) {
    return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
  }

  await connectDB()
  const room = await WatchRoom.findById(roomId).lean()
  if (!room || !room.isActive) {
    return NextResponse.json({ error: 'Room not found or inactive' }, { status: 404 })
  }
  const allowed = await canAccessRoom(room, userId)
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const encoder = new TextEncoder()
  let cleanup = () => {}

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          )
        } catch {
          // stream closed
        }
      }

      send('connected', {
        roomId,
        serverTime: Date.now(),
        playback: room.playback,
        participants: deduplicateParticipants(room.participants ?? [], String(room.hostId)),
        localFile: room.localFile ?? null,
      })

      const unsubscribe = subscribeRoomEvents(roomId, (ev) => {
        send(ev.type, { ...(ev.payload as Record<string, unknown>), serverTime: ev.serverTime })
      })

      const keepalive = setInterval(() => {
        send('ping', { serverTime: Date.now() })
      }, 20_000)

      cleanup = () => {
        clearInterval(keepalive)
        unsubscribe()
      }

      req.signal.addEventListener('abort', () => {
        cleanup()
        try {
          controller.close()
        } catch {
          // already closed
        }
      })
    },
    cancel() {
      cleanup()
    },
  })

  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  })
}
