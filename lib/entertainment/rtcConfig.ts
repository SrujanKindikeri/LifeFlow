export interface RtcIceServerConfig {
  urls: string | string[]
  username?: string
  credential?: string
}

export function getLiveKitServerEnv(): {
  configured: boolean
  wsUrl: string | null
  apiKey: string | null
  apiSecret: string | null
} {
  const wsUrl = process.env.LIVEKIT_URL?.trim() || null
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || null
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || null
  return {
    configured: Boolean(wsUrl && apiKey && apiSecret),
    wsUrl,
    apiKey,
    apiSecret,
  }
}

export function getServerRtcConfig(): {
  iceServers: RtcIceServerConfig[]
  sfuUrl: string | null
  mode: 'sfu' | 'mesh'
  hasTurn: boolean
} {
  const iceServers: RtcIceServerConfig[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ]

  const turnUrl = process.env.ENTERTAINMENT_TURN_URL || process.env.NEXT_PUBLIC_TURN_URL
  const turnUsername =
    process.env.ENTERTAINMENT_TURN_USERNAME || process.env.NEXT_PUBLIC_TURN_USERNAME
  const turnCredential =
    process.env.ENTERTAINMENT_TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_CREDENTIAL

  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    })
  }

  const lk = getLiveKitServerEnv()
  return {
    iceServers,
    sfuUrl: lk.configured ? lk.wsUrl : null,
    mode: lk.configured ? 'sfu' : 'mesh',
    hasTurn: Boolean(turnUrl),
  }
}
