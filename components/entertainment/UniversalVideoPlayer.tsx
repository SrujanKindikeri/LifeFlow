'use client'

import { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import * as dashjs from 'dashjs'
import VimeoPlayer from '@vimeo/player'
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'

export type UniversalPlayerProvider =
  | 'vimeo'
  | 'dailymotion'
  | 'hls'
  | 'dash'
  | 'mp4'
  | 'webm'
  | 'ogg'
  | 'custom_url'

export interface UniversalPlaybackState {
  seq: number
  isPlaying: boolean
  currentTime: number
  playbackRate: number
  updatedAt: string
}

interface UniversalVideoPlayerProps {
  provider: UniversalPlayerProvider
  url: string
  videoId?: string
  title: string
  sharedByName?: string
  canControl: boolean
  playback: UniversalPlaybackState
  onLocalControl: (payload: {
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart'
    isPlaying: boolean
    currentTime: number
    playbackRate: number
  }) => void
  onHealthChange?: (health: 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'error', err?: string | null) => void
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0:00'
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function computeTargetTime(pb: UniversalPlaybackState): number {
  if (!pb.isPlaying) return Math.max(0, pb.currentTime)
  const elapsed = Math.max(0, (Date.now() - new Date(pb.updatedAt).getTime()) / 1000)
  return Math.max(0, pb.currentTime + elapsed * (pb.playbackRate || 1))
}

export function UniversalVideoPlayer({
  provider,
  url,
  videoId,
  title,
  sharedByName,
  canControl,
  playback,
  onLocalControl,
  onHealthChange,
}: UniversalVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const vimeoContainerRef = useRef<HTMLDivElement | null>(null)
  const vimeoPlayerRef = useRef<VimeoPlayer | null>(null)
  const dmIframeRef = useRef<HTMLIFrameElement | null>(null)
  const suppressRef = useRef(false)
  const lastSeqRef = useRef<number>(-1)
  const latestPlaybackRef = useRef(playback)
  const canControlRef = useRef(canControl)
  const onLocalControlRef = useRef(onLocalControl)
  const onHealthChangeRef = useRef(onHealthChange)

  const [health, setHealth] = useState<'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'error'>('loading')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [displayTime, setDisplayTime] = useState(0)
  const [duration, setDuration] = useState(0)

  useEffect(() => {
    latestPlaybackRef.current = playback
    canControlRef.current = canControl
    onLocalControlRef.current = onLocalControl
    onHealthChangeRef.current = onHealthChange
  }, [playback, canControl, onLocalControl, onHealthChange])

  function updateHealth(
    next: 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'error',
    err: string | null = null,
  ) {
    setHealth(next)
    setErrorMessage(err)
    onHealthChangeRef.current?.(next, err)
  }

  function setSuppressGuard(ms = 450) {
    suppressRef.current = true
    setTimeout(() => {
      suppressRef.current = false
    }, ms)
  }

  // 1. Setup HTML5 / HLS / DASH video element
  useEffect(() => {
    if (provider === 'vimeo' || provider === 'dailymotion') return
    const video = videoRef.current
    if (!video || !url) return

    let hls: Hls | null = null
    let dashPlayer: dashjs.MediaPlayerClass | null = null
    updateHealth('loading', null)
    lastSeqRef.current = -1

    if (provider === 'hls') {
      if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true })
        hls.loadSource(url)
        hls.attachMedia(video)
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          updateHealth('ready', null)
        })
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal) {
            updateHealth('error', `HLS stream error (${data.details || 'network/format'}).`)
          }
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url
      } else {
        updateHealth('error', 'HLS playback is not supported in this browser.')
      }
    } else if (provider === 'dash') {
      try {
        dashPlayer = dashjs.MediaPlayer().create()
        dashPlayer.initialize(video, url, false)
        dashPlayer.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          updateHealth('ready', null)
        })
        dashPlayer.on(dashjs.MediaPlayer.events.ERROR, () => {
          updateHealth('error', 'MPEG-DASH stream failed to load or is DRM-protected.')
        })
      } catch {
        updateHealth('error', 'Unable to initialize MPEG-DASH player.')
      }
    } else {
      video.src = url
    }

    return () => {
      hls?.destroy()
      dashPlayer?.reset()
      video.removeAttribute('src')
      video.load()
    }
  }, [provider, url])

  // 2. Setup Vimeo SDK Player
  useEffect(() => {
    if (provider !== 'vimeo' || !vimeoContainerRef.current) return
    const container = vimeoContainerRef.current
    container.innerHTML = ''
    updateHealth('loading', null)
    lastSeqRef.current = -1

    const numericId = Number(videoId)
    const player = new VimeoPlayer(container, {
      ...(Number.isFinite(numericId) && numericId > 0
        ? { id: numericId }
        : { url: url as `https://vimeo.com/${string}` }),
      responsive: true,
      controls: true,
    })
    vimeoPlayerRef.current = player

    void player
      .ready()
      .then(async () => {
        const dur = await player.getDuration().catch(() => 0)
        setDuration(dur)
        updateHealth('ready', null)
      })
      .catch(() => {
        updateHealth('error', 'Vimeo video is private, unavailable, or embedding is disabled.')
      })

    player.on('play', async () => {
      setAutoplayBlocked(false)
      updateHealth('playing', null)
      if (suppressRef.current || !canControlRef.current) return
      const cur = await player.getCurrentTime().catch(() => 0)
      const rate = await player.getPlaybackRate().catch(() => 1)
      onLocalControlRef.current({ eventType: 'play', isPlaying: true, currentTime: cur, playbackRate: rate })
    })
    player.on('pause', async () => {
      updateHealth('paused', null)
      if (suppressRef.current || !canControlRef.current) return
      const cur = await player.getCurrentTime().catch(() => 0)
      const rate = await player.getPlaybackRate().catch(() => 1)
      onLocalControlRef.current({ eventType: 'pause', isPlaying: false, currentTime: cur, playbackRate: rate })
    })
    player.on('seeked', async (data) => {
      setDisplayTime(data.seconds)
      if (suppressRef.current || !canControlRef.current) return
      const paused = await player.getPaused().catch(() => true)
      const rate = await player.getPlaybackRate().catch(() => 1)
      onLocalControlRef.current({
        eventType: 'seek',
        isPlaying: !paused,
        currentTime: data.seconds,
        playbackRate: rate,
      })
    })
    player.on('timeupdate', (data) => {
      setDisplayTime(data.seconds)
      if (data.duration) setDuration(data.duration)
    })
    player.on('error', () => {
      updateHealth('error', 'Vimeo playback failed or embedding is restricted.')
    })

    return () => {
      vimeoPlayerRef.current = null
      void player.destroy().catch(() => {})
    }
  }, [provider, url, videoId])

  // 3. Apply authoritative playback state changes
  useEffect(() => {
    if (playback.seq === lastSeqRef.current) return
    lastSeqRef.current = playback.seq
    const target = computeTargetTime(playback)

    if (provider === 'vimeo' && vimeoPlayerRef.current) {
      const vp = vimeoPlayerRef.current
      setSuppressGuard(600)
      void (async () => {
        const cur = await vp.getCurrentTime().catch(() => 0)
        if (Math.abs(target - cur) > 1.8) {
          await vp.setCurrentTime(target).catch(() => {})
        }
        if (playback.isPlaying) {
          await vp.play().catch(() => setAutoplayBlocked(true))
        } else {
          await vp.pause().catch(() => {})
        }
      })()
      return
    }

    if (provider === 'dailymotion' && dmIframeRef.current?.contentWindow) {
      const win = dmIframeRef.current.contentWindow
      win.postMessage(JSON.stringify({ command: 'seek', parameters: [target] }), '*')
      win.postMessage(
        JSON.stringify({ command: playback.isPlaying ? 'play' : 'pause', parameters: [] }),
        '*',
      )
      return
    }

    const video = videoRef.current
    if (!video || video.readyState < 1) return
    setSuppressGuard(450)
    if (Math.abs(target - video.currentTime) > 1.5) {
      video.currentTime = target
    }
    if (playback.playbackRate && video.playbackRate !== playback.playbackRate) {
      video.playbackRate = playback.playbackRate
    }
    if (playback.isPlaying && video.paused) {
      void video.play().catch(() => setAutoplayBlocked(true))
    } else if (!playback.isPlaying && !video.paused) {
      video.pause()
    }
  }, [provider, playback])

  const dmEmbedUrl =
    provider === 'dailymotion' && videoId
      ? `https://www.dailymotion.com/embed/video/${videoId}?api=postMessage&autoplay=0`
      : ''

  return (
    <div className="space-y-2.5">
      <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black">
        {provider === 'vimeo' ? (
          <div ref={vimeoContainerRef} className="w-full h-full" />
        ) : provider === 'dailymotion' ? (
          <iframe
            ref={dmIframeRef}
            src={dmEmbedUrl}
            title={title}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            onLoad={() => updateHealth('ready', null)}
            className="w-full h-full border-0"
          />
        ) : (
          <video
            ref={videoRef}
            controls={canControl}
            playsInline
            onLoadedMetadata={() => {
              const v = videoRef.current
              if (!v) return
              setDuration(v.duration || 0)
              updateHealth('ready', null)
              const target = computeTargetTime(latestPlaybackRef.current)
              if (target > 0.5) v.currentTime = target
              if (latestPlaybackRef.current.isPlaying) {
                void v.play().catch(() => setAutoplayBlocked(true))
              }
            }}
            onTimeUpdate={() => {
              if (videoRef.current) setDisplayTime(videoRef.current.currentTime)
            }}
            onPlay={() => {
              setAutoplayBlocked(false)
              updateHealth('playing', null)
              if (suppressRef.current || !canControlRef.current || !videoRef.current) return
              onLocalControlRef.current({
                eventType: 'play',
                isPlaying: true,
                currentTime: videoRef.current.currentTime,
                playbackRate: videoRef.current.playbackRate || 1,
              })
            }}
            onPause={() => {
              updateHealth('paused', null)
              if (suppressRef.current || !canControlRef.current || !videoRef.current) return
              onLocalControlRef.current({
                eventType: 'pause',
                isPlaying: false,
                currentTime: videoRef.current.currentTime,
                playbackRate: videoRef.current.playbackRate || 1,
              })
            }}
            onSeeked={() => {
              if (suppressRef.current || !canControlRef.current || !videoRef.current) return
              onLocalControlRef.current({
                eventType: 'seek',
                isPlaying: !videoRef.current.paused,
                currentTime: videoRef.current.currentTime,
                playbackRate: videoRef.current.playbackRate || 1,
              })
            }}
            onWaiting={() => updateHealth('buffering', null)}
            onError={() =>
              updateHealth(
                'error',
                'Could not play this video stream. It may be private, CORS-restricted, or an unsupported codec.',
              )
            }
            className="w-full h-full object-contain bg-black"
          />
        )}

        {health === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/75 text-white gap-2 pointer-events-none">
            <Loader2 size={26} className="animate-spin" />
            <p className="text-xs font-medium">Loading shared video…</p>
          </div>
        )}

        {autoplayBlocked && health !== 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/65 text-white gap-3">
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => {
                setAutoplayBlocked(false)
                if (provider === 'vimeo' && vimeoPlayerRef.current) {
                  void vimeoPlayerRef.current.play().catch(() => {})
                } else if (videoRef.current) {
                  videoRef.current.muted = false
                  void videoRef.current.play().catch(() => {})
                }
              }}
              icon={<Volume2 size={14} />}
            >
              Enable Playback
            </GlassButton>
          </div>
        )}

        {health === 'error' && errorMessage && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 text-white p-6 text-center gap-3">
            <AlertTriangle size={28} className="text-amber-400" />
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-bold">Unable to play embedded video</p>
              <p className="text-xs text-white/75">{errorMessage}</p>
            </div>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold"
            >
              Open Original Link <ExternalLink size={12} />
            </a>
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            {title}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {provider.toUpperCase()} Watch Together
            {sharedByName ? ` • Shared by ${sharedByName}` : ''} •{' '}
            {health === 'playing'
              ? 'Playing'
              : health === 'buffering'
                ? 'Buffering'
                : health === 'error'
                  ? 'Playback Failed'
                  : 'Paused'}{' '}
            • {formatTime(displayTime)}
            {duration > 0 ? ` / ${formatTime(duration)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canControl && (
            <>
              <GlassButton
                variant="secondary"
                size="xs"
                onClick={() =>
                  onLocalControl({
                    eventType: 'seek',
                    isPlaying: playback.isPlaying,
                    currentTime: Math.max(0, displayTime - 10),
                    playbackRate: playback.playbackRate || 1,
                  })
                }
                icon={<SkipBack size={12} />}
              >
                -10s
              </GlassButton>
              <GlassButton
                variant="primary"
                size="xs"
                onClick={() =>
                  onLocalControl({
                    eventType: playback.isPlaying ? 'pause' : 'play',
                    isPlaying: !playback.isPlaying,
                    currentTime: displayTime,
                    playbackRate: playback.playbackRate || 1,
                  })
                }
                icon={playback.isPlaying ? <Pause size={12} /> : <Play size={12} fill="currentColor" />}
              >
                {playback.isPlaying ? 'Pause' : 'Play'}
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="xs"
                onClick={() =>
                  onLocalControl({
                    eventType: 'seek',
                    isPlaying: playback.isPlaying,
                    currentTime: displayTime + 10,
                    playbackRate: playback.playbackRate || 1,
                  })
                }
                icon={<SkipForward size={12} />}
              >
                +10s
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="xs"
                onClick={() =>
                  onLocalControl({
                    eventType: 'restart',
                    isPlaying: true,
                    currentTime: 0,
                    playbackRate: playback.playbackRate || 1,
                  })
                }
                icon={<RotateCcw size={12} />}
              >
                Restart
              </GlassButton>
            </>
          )}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium px-2.5 py-1 rounded-full inline-flex items-center gap-1 hover:underline"
            style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-secondary)' }}
          >
            Open Original Link <ExternalLink size={11} />
          </a>
        </div>
      </div>
    </div>
  )
}
