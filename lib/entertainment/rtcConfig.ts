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

export async function resolveServerRtcConfig(userId?: string): Promise<{
  iceServers: RtcIceServerConfig[]
  sfuUrl: string | null
  mode: 'sfu' | 'mesh'
  hasTurn: boolean
  turnTransports: string[]
  credentialTtlSeconds: number | null
  turnProvider: 'coturn' | 'cloudflare' | 'metered' | 'none'
}> {
  const base = getServerRtcConfig(userId)
  if (base.hasTurn) {
    return { ...base, turnProvider: 'coturn' }
  }

  // Optional Managed TURN: Cloudflare Calls TURN (short-lived ephemeral credentials)
  const cfTokenId = process.env.CLOUDFLARE_TURN_TOKEN_ID?.trim()
  const cfApiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim()
  if (cfTokenId && cfApiToken) {
    try {
      const ttl = Math.max(300, Math.min(86400, Number(process.env.ENTERTAINMENT_TURN_TTL_SECONDS) || 7200))
      const res = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate-ice-credentials`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfApiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl }),
        },
      )
      if (res.ok) {
        const data = (await res.json()) as { iceServers?: RtcIceServerConfig[] }
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          return {
            ...base,
            iceServers: [...base.iceServers, ...data.iceServers],
            hasTurn: true,
            turnTransports: ['udp', 'tcp', 'tls'],
            credentialTtlSeconds: ttl,
            turnProvider: 'cloudflare',
          }
        }
      }
    } catch {
      // Fall through to Metered or STUN-only
    }
  }

  // Optional Managed TURN: Metered.ca TURN (short-lived credentials)
  const meteredDomain = process.env.METERED_TURN_DOMAIN?.trim()
  const meteredApiKey = process.env.METERED_TURN_API_KEY?.trim()
  if (meteredDomain && meteredApiKey) {
    try {
      const res = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
      )
      if (res.ok) {
        const servers = (await res.json()) as RtcIceServerConfig[]
        if (Array.isArray(servers) && servers.length > 0) {
          return {
            ...base,
            iceServers: [...base.iceServers, ...servers],
            hasTurn: true,
            turnTransports: ['udp', 'tcp', 'tls'],
            credentialTtlSeconds: 7200,
            turnProvider: 'metered',
          }
        }
      }
    } catch {
      // Fall through to STUN-only
    }
  }

  return { ...base, turnProvider: 'none' }
}
