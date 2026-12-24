import { EventEmitter } from 'node:events'

export interface ListeningRoomBroadcastEvent {
  type:
    | 'playback'
    | 'participants'
    | 'track-change'
    | 'queue-update'
    | 'message'
    | 'room-closed'
    | 'music:link-added'
    | 'music:play'
    | 'music:pause'
    | 'music:resume'
    | 'music:seek'
    | 'music:track-changed'
    | 'music:playback-state'
  payload: unknown
  serverTime: number
}

const globalForMusicEvents = globalThis as unknown as {
  __lifeflowMusicEmitter?: EventEmitter
}

function getEmitter(): EventEmitter {
  if (!globalForMusicEvents.__lifeflowMusicEmitter) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(500)
    globalForMusicEvents.__lifeflowMusicEmitter = emitter
  }
  return globalForMusicEvents.__lifeflowMusicEmitter
}

export function emitListeningRoomEvent(
  roomId: string,
  type: ListeningRoomBroadcastEvent['type'],
  payload: unknown,
): void {
  const event: ListeningRoomBroadcastEvent = {
    type,
    payload,
    serverTime: Date.now(),
  }
  getEmitter().emit(`music-room:${roomId}`, event)
}

export function subscribeListeningRoomEvents(
  roomId: string,
  listener: (event: ListeningRoomBroadcastEvent) => void,
): () => void {
  const emitter = getEmitter()
  const channel = `music-room:${roomId}`
  emitter.on(channel, listener)
  return () => {
    emitter.off(channel, listener)
  }
}
