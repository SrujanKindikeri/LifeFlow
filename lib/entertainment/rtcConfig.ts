import crypto from 'node:crypto'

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

function buildCoturnEphemeralCredentials(
  secret: string,
  userId?: string,
  ttlSeconds = 7200,
): { username: string; credential: string } {
  const clampedTtl = Math.max(300, Math.min(86400, ttlSeconds))
  const expiry = Math.floor(Date.now() / 1000) + clampedTtl
  const safeUser = (userId || 'listener').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'listener'
  const username = `${expiry}:${safeUser}`
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64')
  return { username, credential }
}

export function getServerRtcConfig(userId?: string): {
  iceServers: RtcIceServerConfig[]
  sfuUrl: string | null
  mode: 'sfu' | 'mesh'
  hasTurn: boolean
  turnTransports: string[]
  credentialTtlSeconds: number | null
} {
  const customStunRaw =
    process.env.ENTERTAINMENT_STUN_URLS || process.env.ENTERTAINMENT_STUN_URL || ''
  const stunUrls = customStunRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const iceServers: RtcIceServerConfig[] =
    stunUrls.length > 0
      ? stunUrls.map((urls) => ({ urls }))
      : [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ]

  const turnRaw =
    process.env.ENTERTAINMENT_TURN_URLS || process.env.ENTERTAINMENT_TURN_URL || ''
  const turnUrls = turnRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const turnSecret =
    process.env.ENTERTAINMENT_TURN_SECRET?.trim() ||
    process.env.TURN_SHARED_SECRET?.trim() ||
    ''
  const ttlSeconds = Number(process.env.ENTERTAINMENT_TURN_TTL_SECONDS) || 7200

  let username = process.env.ENTERTAINMENT_TURN_USERNAME?.trim() || ''
  let credential = process.env.ENTERTAINMENT_TURN_CREDENTIAL?.trim() || ''
  let credentialTtlSeconds: number | null = null

  if (turnUrls.length > 0 && turnSecret) {
    const ephemeral = buildCoturnEphemeralCredentials(turnSecret, userId, ttlSeconds)
    username = ephemeral.username
    credential = ephemeral.credential
    credentialTtlSeconds = Math.max(300, Math.min(86400, ttlSeconds))
  }

  const turnTransports = new Set<string>()
  if (turnUrls.length > 0) {
    for (const u of turnUrls) {
      if (u.startsWith('turns:')) turnTransports.add('tls')
      else if (u.includes('transport=tcp')) turnTransports.add('tcp')
      else turnTransports.add('udp')
    }
    iceServers.push({
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      ...(username ? { username } : {}),
      ...(credential ? { credential } : {}),
    })
  }

  const lk = getLiveKitServerEnv()
  return {
    iceServers,
    sfuUrl: lk.configured ? lk.wsUrl : null,
    mode: lk.configured ? 'sfu' : 'mesh',
    hasTurn: turnUrls.length > 0,
    turnTransports: Array.from(turnTransports),
    credentialTtlSeconds,
  }
}
