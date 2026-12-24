import { EventEmitter } from 'node:events'

export interface RoomBroadcastEvent {
  type:
    | 'playback'
    | 'participants'
    | 'local-file'
    | 'message'
    | 'room-closed'
    | 'youtube-request'
    | 'room-source'
  payload: unknown
  serverTime: number
}

const globalForRoomEvents = globalThis as unknown as {
  __lifeflowRoomEmitter?: EventEmitter
}

function getEmitter(): EventEmitter {
  if (!globalForRoomEvents.__lifeflowRoomEmitter) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(500)
    globalForRoomEvents.__lifeflowRoomEmitter = emitter
  }
  return globalForRoomEvents.__lifeflowRoomEmitter
}

export function emitRoomEvent(
  roomId: string,
  type: RoomBroadcastEvent['type'],
  payload: unknown,
): void {
  const event: RoomBroadcastEvent = {
    type,
    payload,
    serverTime: Date.now(),
  }
  getEmitter().emit(`room:${roomId}`, event)
}

export function subscribeRoomEvents(
  roomId: string,
  listener: (event: RoomBroadcastEvent) => void,
): () => void {
  const emitter = getEmitter()
  const channel = `room:${roomId}`
  emitter.on(channel, listener)
  return () => {
    emitter.off(channel, listener)
  }
}
