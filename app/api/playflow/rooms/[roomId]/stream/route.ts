import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameRoom from '@/models/playflow/GameRoom'
import { subscribePlayFlowEvents } from '@/lib/playflow/gameEvents'
import { canAccessGameRoom, serializeGameRoom } from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }
    const allowed = await canAccessGameRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const encoder = new TextEncoder()
    let unsubscribe: (() => void) | null = null
    let heartbeat: ReturnType<typeof setInterval> | null = null

    const stream = new ReadableStream({
      start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          )
        }

        sendEvent('connected', {
          room: serializeGameRoom(room),
          serverTime: Date.now(),
        })

        unsubscribe = subscribePlayFlowEvents(roomId, (ev) => {
          try {
            sendEvent(ev.type, ev.payload)
            if (ev.type === 'room-closed') {
              if (unsubscribe) unsubscribe()
              if (heartbeat) clearInterval(heartbeat)
            }
          } catch {
            // stream closed
          }
        })

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': keepalive\n\n'))
          } catch {
            // ignore
          }
        }, 15000)

        req.signal.addEventListener('abort', () => {
          if (unsubscribe) unsubscribe()
          if (heartbeat) clearInterval(heartbeat)
          try {
            controller.close()
          } catch {
            // ignore
          }
        })
      },
      cancel() {
        if (unsubscribe) unsubscribe()
        if (heartbeat) clearInterval(heartbeat)
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
