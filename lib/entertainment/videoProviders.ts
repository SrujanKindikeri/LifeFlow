import dns from 'node:dns/promises'
import net from 'node:net'
import {
  extractFirstYouTubeMusicOrVideoUrl,
  fetchYouTubeOEmbedTitle,
  hasUnsupportedYouTubeDomainUrl,
} from './youtube'

export type VideoProviderType =
  | 'youtube'
  | 'vimeo'
  | 'dailymotion'
  | 'mp4'
  | 'webm'
  | 'ogg'
  | 'hls'
  | 'dash'
  | 'unsupported'

export interface ParsedVideoLink {
  provider: VideoProviderType
  videoId: string
  playlistId?: string
  url: string
  embedUrl?: string
  sourceLabel: string
  title: string
  thumbnailUrl: string
  durationSeconds?: number
  status: 'playable' | 'unsupported' | 'failed'
  errorMessage?: string
}

const URL_IN_TEXT_RE =
  /(?:https?:\/\/[^\s<>"']+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|player\.vimeo\.com|dailymotion\.com|dai\.ly)\/[^\s<>"']+)/gi

const VIMEO_ID_RE = /^\d{5,15}$/
const DAILYMOTION_ID_RE = /^[a-zA-Z0-9]{5,16}$/

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase()
  if (!normalized) return true

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number)
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true
    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a >= 224) return true
    return false
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true
    if (normalized.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(normalized.slice(7))
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    if (normalized.startsWith('fe80:')) return true
    if (normalized.startsWith('ff')) return true
    return false
  }

  return true
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('Malformed URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted')
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed')
  }

  const host = parsed.hostname.toLowerCase()
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error('Private or local hostnames are blocked')
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or reserved IP addresses are blocked')
    }
    return parsed
  }

  const records = await dns.lookup(host, { all: true }).catch(() => [])
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Destination resolves to a private or reserved IP address')
    }
  }

  return parsed
}

async function safeFetchWithRedirectCheck(
  rawUrl: string,
  init: RequestInit = {},
  timeoutMs = 3000,
): Promise<Response> {
  let currentUrl = rawUrl
  for (let hop = 0; hop < 3; hop++) {
    await assertSafePublicUrl(currentUrl)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(currentUrl, {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
      })
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location) return res
        currentUrl = new URL(location, currentUrl).toString()
        continue
      }
      return res
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error('Too many redirects')
}

function normalizeCandidate(raw: string): string {
  const cleaned = raw.replace(/[),.!?]+$/, '')
  return /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`
}

export function extractFirstUrlFromText(text: string): string | null {
  const matches = text.match(URL_IN_TEXT_RE)
  if (!matches || matches.length === 0) return null
  return normalizeCandidate(matches[0])
}

export function parseVimeoUrl(rawUrl: string): { videoId: string; canonicalUrl: string } | null {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)
    if (host === 'vimeo.com') {
      const id = parts[parts.length - 1] ?? ''
      if (VIMEO_ID_RE.test(id)) {
        return { videoId: id, canonicalUrl: `https://vimeo.com/${id}` }
      }
    } else if (host === 'player.vimeo.com' && parts[0] === 'video' && VIMEO_ID_RE.test(parts[1] ?? '')) {
      return { videoId: parts[1], canonicalUrl: `https://vimeo.com/${parts[1]}` }
    }
  } catch {
    return null
  }
  return null
}

export function parseDailymotionUrl(
  rawUrl: string,
): { videoId: string; canonicalUrl: string } | null {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)
    if (host === 'dai.ly' && DAILYMOTION_ID_RE.test(parts[0] ?? '')) {
      return { videoId: parts[0], canonicalUrl: `https://www.dailymotion.com/video/${parts[0]}` }
    }
    if (
      host === 'dailymotion.com' &&
      (parts[0] === 'video' || (parts[0] === 'embed' && parts[1] === 'video'))
    ) {
      const id = parts[0] === 'video' ? parts[1] : parts[2]
      if (id && DAILYMOTION_ID_RE.test(id)) {
        return { videoId: id, canonicalUrl: `https://www.dailymotion.com/video/${id}` }
      }
    }
  } catch {
    return null
  }
  return null
}

export function detectDirectMediaProvider(
  rawUrl: string,
): 'mp4' | 'webm' | 'ogg' | 'hls' | 'dash' | null {
  try {
    const u = new URL(rawUrl)
    const path = u.pathname.toLowerCase()
    if (path.endsWith('.m3u8')) return 'hls'
    if (path.endsWith('.mpd')) return 'dash'
    if (path.endsWith('.mp4') || path.endsWith('.m4v') || path.endsWith('.mov')) return 'mp4'
    if (path.endsWith('.webm')) return 'webm'
    if (path.endsWith('.ogv') || path.endsWith('.ogg')) return 'ogg'
  } catch {
    return null
  }
  return null
}

function titleFromUrlPath(rawUrl: string, fallback: string): string {
  try {
    const u = new URL(rawUrl)
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '')
    const cleaned = last.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim()
    return cleaned ? cleaned.slice(0, 160) : fallback
  } catch {
    return fallback
  }
}

export async function resolveUniversalVideoFromText(text: string): Promise<ParsedVideoLink | null> {
  const rawUrl = extractFirstUrlFromText(text)
  if (!rawUrl) return null

  // 1. Validate URL safety (blocks SSRF, private IPs, localhost, file:, javascript:)
  try {
    await assertSafePublicUrl(rawUrl)
  } catch (err) {
    return {
      provider: 'unsupported',
      videoId: '',
      url: rawUrl,
      sourceLabel: 'Blocked URL',
      title: 'Blocked or unsafe URL',
      thumbnailUrl: '',
      status: 'failed',
      errorMessage: err instanceof Error ? err.message : 'Unsafe or malformed URL',
    }
  }

  // 2. YouTube / YouTube Music
  if (hasUnsupportedYouTubeDomainUrl(text)) {
    return {
      provider: 'youtube',
      videoId: '',
      url: rawUrl,
      sourceLabel: 'YouTube',
      title: 'Unsupported YouTube Link',
      thumbnailUrl: '',
      status: 'unsupported',
      errorMessage: 'Unsupported or invalid YouTube / YouTube Music URL.',
    }
  }

  const ytParsed = extractFirstYouTubeMusicOrVideoUrl(text)
  if (ytParsed) {
    const title =
      ytParsed.kind === 'playlist'
        ? `YouTube Playlist (${ytParsed.playlistId})`
        : await fetchYouTubeOEmbedTitle(ytParsed.videoId)
    return {
      provider: 'youtube',
      videoId: ytParsed.videoId,
      ...(ytParsed.playlistId ? { playlistId: ytParsed.playlistId } : {}),
      url: ytParsed.canonicalUrl,
      embedUrl: ytParsed.embedUrl,
      sourceLabel: ytParsed.sourceLabel,
      title: title || 'YouTube Video',
      thumbnailUrl: ytParsed.thumbnailUrl,
      status: 'playable',
    }
  }

  // 3. Vimeo
  const vimeoParsed = parseVimeoUrl(rawUrl)
  if (vimeoParsed) {
    let title = `Vimeo Video (${vimeoParsed.videoId})`
    let thumbnailUrl = ''
    let durationSeconds: number | undefined
    let status: ParsedVideoLink['status'] = 'playable'
    let errorMessage: string | undefined

    try {
      const oembedRes = await safeFetchWithRedirectCheck(
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(vimeoParsed.canonicalUrl)}`,
      )
      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as {
          title?: string
          thumbnail_url?: string
          duration?: number
        }
        if (data.title) title = data.title.slice(0, 180)
        if (data.thumbnail_url) thumbnailUrl = data.thumbnail_url
        if (typeof data.duration === 'number') durationSeconds = data.duration
      } else if (oembedRes.status === 403 || oembedRes.status === 404) {
        status = 'unsupported'
        errorMessage = 'This Vimeo video is private, unavailable, or embedding is disabled.'
      }
    } catch {
      // Keep playable with fallback metadata if oEmbed times out in offline/test environments
    }

    return {
      provider: 'vimeo',
      videoId: vimeoParsed.videoId,
      url: vimeoParsed.canonicalUrl,
      embedUrl: `https://player.vimeo.com/video/${vimeoParsed.videoId}`,
      sourceLabel: 'Vimeo',
      title,
      thumbnailUrl,
      durationSeconds,
      status,
      ...(errorMessage ? { errorMessage } : {}),
    }
  }

  // 4. Dailymotion
  const dmParsed = parseDailymotionUrl(rawUrl)
  if (dmParsed) {
    let title = `Dailymotion Video (${dmParsed.videoId})`
    let thumbnailUrl = ''
    let status: ParsedVideoLink['status'] = 'playable'
    let errorMessage: string | undefined

    try {
      const oembedRes = await safeFetchWithRedirectCheck(
        `https://www.dailymotion.com/services/oembed?url=${encodeURIComponent(dmParsed.canonicalUrl)}&format=json`,
      )
      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as { title?: string; thumbnail_url?: string }
        if (data.title) title = data.title.slice(0, 180)
        if (data.thumbnail_url) thumbnailUrl = data.thumbnail_url
      } else if (oembedRes.status === 403 || oembedRes.status === 404) {
        status = 'unsupported'
        errorMessage = 'This Dailymotion video is private, restricted, or unavailable.'
      }
    } catch {
      // Keep playable with fallback metadata
    }

    return {
      provider: 'dailymotion',
      videoId: dmParsed.videoId,
      url: dmParsed.canonicalUrl,
      embedUrl: `https://www.dailymotion.com/embed/video/${dmParsed.videoId}`,
      sourceLabel: 'Dailymotion',
      title,
      thumbnailUrl,
      status,
      ...(errorMessage ? { errorMessage } : {}),
    }
  }

  // 5. Direct Video / HLS / DASH Streams
  const directProvider = detectDirectMediaProvider(rawUrl)
  if (directProvider) {
    const labelMap: Record<typeof directProvider, string> = {
      mp4: 'MP4 Video',
      webm: 'WebM Video',
      ogg: 'Ogg Video',
      hls: 'HLS Stream',
      dash: 'DASH Stream',
    }
    let status: ParsedVideoLink['status'] = 'playable'
    let errorMessage: string | undefined

    try {
      const headRes = await safeFetchWithRedirectCheck(rawUrl, { method: 'HEAD' }, 2500)
      if (headRes.status === 404 || headRes.status === 410) {
        status = 'failed'
        errorMessage = `Media URL returned HTTP ${headRes.status}.`
      }
    } catch {
      // Network/HEAD check may be blocked by CORS/HEAD restrictions; allow player to verify playback directly
    }

    return {
      provider: directProvider,
      videoId: Buffer.from(rawUrl).toString('base64url').slice(0, 24),
      url: rawUrl,
      sourceLabel: labelMap[directProvider],
      title: titleFromUrlPath(rawUrl, labelMap[directProvider]),
      thumbnailUrl: '',
      status,
      ...(errorMessage ? { errorMessage } : {}),
    }
  }

  // 6. Other URLs (unsupported embed platform)
  return {
    provider: 'unsupported',
    videoId: '',
    url: rawUrl,
    sourceLabel: 'External Link',
    title: titleFromUrlPath(rawUrl, 'Unsupported Video Link'),
    thumbnailUrl: '',
    status: 'unsupported',
    errorMessage:
      'This platform does not provide a supported embed or direct stream format. Open the original link instead.',
  }
}
