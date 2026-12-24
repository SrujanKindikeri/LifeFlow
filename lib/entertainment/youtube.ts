export interface ParsedYouTubeVideo {
  videoId: string
  playlistId?: string
  kind: 'video' | 'playlist'
  canonicalUrl: string
  thumbnailUrl: string
  embedUrl: string
}

const YT_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/
const YT_PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/
const URL_IN_TEXT_RE =
  /(?:https?:\/\/[^\s<>"']+|(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"']+)/gi

function normalizeUrlCandidate(raw: string): string {
  const cleaned = raw.replace(/[),.!?]+$/, '')
  return /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`
}

export function parseYouTubeMusicOrVideoUrl(rawUrl: string): ParsedYouTubeVideo | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  let videoId: string | null = null
  const listParam = parsed.searchParams.get('list') ?? ''
  const playlistId = YT_PLAYLIST_ID_RE.test(listParam) ? listParam : undefined

  if (host === 'youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? ''
    if (YT_VIDEO_ID_RE.test(seg)) videoId = seg
  } else if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parsed.pathname === '/watch') {
      const v = parsed.searchParams.get('v') ?? ''
      if (YT_VIDEO_ID_RE.test(v)) videoId = v
    } else if (parsed.pathname === '/playlist' && playlistId) {
      return {
        videoId: '',
        playlistId,
        kind: 'playlist',
        canonicalUrl: `https://${host === 'music.youtube.com' ? 'music.youtube.com' : 'www.youtube.com'}/playlist?list=${playlistId}`,
        thumbnailUrl: '',
        embedUrl: `https://www.youtube.com/embed/videoseries?list=${playlistId}`,
      }
    } else if (
      parts.length >= 2 &&
      (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v')
    ) {
      if (YT_VIDEO_ID_RE.test(parts[1])) videoId = parts[1]
    }
  }

  if (!videoId) return null

  return {
    videoId,
    ...(playlistId ? { playlistId } : {}),
    kind: 'video',
    canonicalUrl:
      host === 'music.youtube.com'
        ? `https://music.youtube.com/watch?v=${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    embedUrl: `https://www.youtube.com/embed/${videoId}`,
  }
}

export function parseYouTubeUrl(rawUrl: string): ParsedYouTubeVideo | null {
  const res = parseYouTubeMusicOrVideoUrl(rawUrl)
  if (!res || res.kind !== 'video' || !res.videoId) return null
  return res
}

export function extractFirstYouTubeMusicOrVideoUrl(
  text: string,
): (ParsedYouTubeVideo & { sourceLabel: 'YouTube Music' | 'YouTube' }) | null {
  const matches = text.match(URL_IN_TEXT_RE)
  if (!matches) return null
  for (const candidate of matches) {
    const cleaned = normalizeUrlCandidate(candidate)
    const parsed = parseYouTubeMusicOrVideoUrl(cleaned)
    if (parsed) {
      const sourceLabel = cleaned.toLowerCase().includes('music.youtube.com')
        ? 'YouTube Music'
        : 'YouTube'
      return { ...parsed, sourceLabel }
    }
  }
  return null
}

export function hasUnsupportedYouTubeDomainUrl(text: string): boolean {
  const matches = text.match(URL_IN_TEXT_RE)
  if (!matches) return false
  for (const candidate of matches) {
    const cleaned = normalizeUrlCandidate(candidate)
    try {
      const u = new URL(cleaned)
      const h = u.hostname.toLowerCase().replace(/^www\./, '')
      if (
        (h === 'youtube.com' ||
          h === 'm.youtube.com' ||
          h === 'music.youtube.com' ||
          h === 'youtu.be' ||
          h === 'youtube-nocookie.com') &&
        !parseYouTubeMusicOrVideoUrl(cleaned)
      ) {
        return true
      }
    } catch {
      // ignore
    }
  }
  return false
}

export function extractFirstYouTubeUrl(text: string): ParsedYouTubeVideo | null {
  const matches = text.match(URL_IN_TEXT_RE)
  if (!matches) return null
  for (const candidate of matches) {
    const cleaned = normalizeUrlCandidate(candidate)
    const parsed = parseYouTubeUrl(cleaned)
    if (parsed) return parsed
  }
  return null
}

export async function fetchYouTubeOEmbedTitle(videoId: string): Promise<string> {
  const fallback = `YouTube Video (${videoId})`
  if (!YT_VIDEO_ID_RE.test(videoId)) return fallback
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 2500)
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}&format=json`
    const res = await fetch(oembedUrl, { signal: controller.signal })
    clearTimeout(timeout)
    if (!res.ok) return fallback
    const data = (await res.json()) as { title?: string }
    return typeof data.title === 'string' && data.title.trim()
      ? data.title.trim().slice(0, 180)
      : fallback
  } catch {
    return fallback
  }
}
