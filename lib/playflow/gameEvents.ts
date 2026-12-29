import { EventEmitter } from 'node:events'

export interface PlayFlowBroadcastEvent {
  type:
    | 'connected'
    | 'state'
    | 'dice'
    | 'move'
    | 'player-joined'
    | 'player-ready'
    | 'player-kicked'
    | 'spectator-joined'
    | 'spectator-left'
    | 'spectator-requested'
    | 'spectator-approved'
    | 'spectator-rejected'
    | 'spectator-removed'
    | 'promotion-requested'
    | 'role-changed'
    | 'room-settings-updated'
    | 'match-started'
    | 'match-finished'
    | 'match-ended-by-host'
    | 'room-closed'
    | 'rematch'
    | 'comm-updated'
  payload: unknown
  serverTime: number
}

const globalForPlayFlow = globalThis as unknown as {
  __lifeflowPlayFlowEmitter?: EventEmitter
}

function getEmitter(): EventEmitter {
  if (!globalForPlayFlow.__lifeflowPlayFlowEmitter) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(500)
    globalForPlayFlow.__lifeflowPlayFlowEmitter = emitter
  }
  return globalForPlayFlow.__lifeflowPlayFlowEmitter
}

export function emitPlayFlowEvent(
  roomId: string,
  type: PlayFlowBroadcastEvent['type'],
  payload: unknown,
): void {
  const event: PlayFlowBroadcastEvent = {
    type,
    payload,
    serverTime: Date.now(),
  }
  getEmitter().emit(`playflow-room:${roomId}`, event)
}

export function subscribePlayFlowEvents(
  roomId: string,
  listener: (event: PlayFlowBroadcastEvent) => void,
): () => void {
  const emitter = getEmitter()
  const channel = `playflow-room:${roomId}`
  emitter.on(channel, listener)
  return () => {
    emitter.off(channel, listener)
  }
}

export function clearPlayFlowRoomEvents(roomId: string): void {
  getEmitter().removeAllListeners(`playflow-room:${roomId}`)
}
