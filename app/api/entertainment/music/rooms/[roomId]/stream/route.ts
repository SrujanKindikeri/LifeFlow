import { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { connectDB } from '@/lib/db'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import {
  canAccessListeningRoom,
  deduplicateListeningParticipants,
} from '@/lib/entertainment/musicPermissions'
import { subscribeListeningRoomEvents } from '@/lib/entertainment/musicEvents'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return new Response('Invalid roomId', { status: 400 })
    }

    await connectDB()
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room) {
      return new Response('Listening room not found', { status: 404 })
    }
    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return new Response('Forbidden', { status: 403 })
    }

    const encoder = new TextEncoder()
    let unsubscribe = () => {}
    let keepAlive: ReturnType<typeof setInterval> | null = null

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            )
          } catch {
            // Stream closed
          }
        }

        send('connected', {
          roomId,
          hostId: String(room.hostId),
          currentTrack: room.currentTrack ?? null,
          queue: room.queue ?? [],
          playback: room.playback,
          participants: deduplicateListeningParticipants(
            room.participants ?? [],
            String(room.hostId),
          ),
          serverTime: Date.now(),
        })

        unsubscribe = subscribeListeningRoomEvents(roomId, (evt) => {
          send(evt.type, {
            ...(typeof evt.payload === 'object' && evt.payload !== null
              ? (evt.payload as Record<string, unknown>)
              : { data: evt.payload }),
            serverTime: evt.serverTime,
          })
        })

        keepAlive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'))
          } catch {
            // ignore
          }
        }, 20000)

        req.signal.addEventListener('abort', () => {
          unsubscribe()
          if (keepAlive) clearInterval(keepAlive)
          try {
            controller.close()
          } catch {
            // ignore
          }
        })
      },
      cancel() {
        unsubscribe()
        if (keepAlive) clearInterval(keepAlive)
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    })
  } catch {
    return new Response('Unauthorized', { status: 401 })
  }
}
