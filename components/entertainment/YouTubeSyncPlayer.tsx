'use client'

import { useEffect, useRef, useState } from 'react'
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

interface YTPlayer {
  playVideo: () => void
  pauseVideo: () => void
  mute?: () => void
  unMute?: () => void
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void
  getCurrentTime: () => number
  getDuration: () => number
  getPlayerState: () => number
  getPlaybackRate: () => number
  setPlaybackRate: (rate: number) => void
  loadVideoById: (videoId: string, startSeconds?: number) => void
  cueVideoById: (videoId: string, startSeconds?: number) => void
  loadPlaylist?: (playlist: string | { list: string; listType?: string }) => void
  cuePlaylist?: (playlist: string | { list: string; listType?: string }) => void
  destroy: () => void
}

interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    opts: {
      videoId?: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: (e: { target: YTPlayer }) => void
        onStateChange?: (e: { data: number; target: YTPlayer }) => void
        onPlaybackRateChange?: (e: { data: number; target: YTPlayer }) => void
        onError?: (e: { data: number }) => void
      }
    },
  ) => YTPlayer
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'))
  }
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT)
  }
  if (ytApiPromise) return ytApiPromise

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') prevReady()
      if (window.YT?.Player) {
        resolve(window.YT)
      } else {
        ytApiPromise = null
        reject(new Error('YouTube IFrame API failed to initialize.'))
      }
    }

    const existingScript = document.querySelector('script[src*="youtube.com/iframe_api"]')
    if (!existingScript) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      script.onerror = () => {
        ytApiPromise = null
        reject(new Error('Failed to load YouTube IFrame Player API.'))
      }
      document.head.appendChild(script)
    }
  })

  return ytApiPromise
}

function mapYouTubeErrorCode(code: number): string {
  switch (code) {
    case 2:
      return 'Invalid YouTube video ID or playback parameters.'
    case 5:
      return 'YouTube HTML5 player encountered a playback error.'
    case 100:
      return 'This YouTube video is private, deleted, or unavailable.'
    case 101:
    case 150:
      return 'Embedding is disabled by the video owner, or playback is restricted by age, region, or copyright.'
    default:
      return `YouTube playback error (code ${code}).`
  }
}

export type YouTubePlayerHealth = 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'error'

export interface YouTubePlaybackState {
  seq: number
  isPlaying: boolean
  currentTime: number
  playbackRate: number
  updatedAt: string
}

interface YouTubeSyncPlayerProps {
  videoId: string
  playlistId?: string
  title: string
  sharedByName?: string
  canControl: boolean
  playback: YouTubePlaybackState
  autoplayLabel?: string
  onLocalControl: (payload: {
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart'
    isPlaying: boolean
    currentTime: number
    playbackRate: number
  }) => void
  onHealthChange?: (health: YouTubePlayerHealth, errorMessage?: string | null) => void
  onProgressTick?: (info: { currentTime: number; duration: number; isPlaying: boolean }) => void
}

export function YouTubeSyncPlayer({
  videoId,
  playlistId,
  title,
  sharedByName,
  canControl,
  playback,
  autoplayLabel = 'Join Audio / Start Listening',
  onLocalControl,
  onHealthChange,
  onProgressTick,
}: YouTubeSyncPlayerProps) {
  const hostContainerRef = useRef<HTMLDivElement | null>(null)
  const playerRef = useRef<YTPlayer | null>(null)
  const isReadyRef = useRef(false)
  const loadedVideoIdRef = useRef<string>('')
  const applyingRemoteRef = useRef(false)
  const remoteGuardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoplayCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const latestVideoIdRef = useRef(videoId)
  const latestPlaybackRef = useRef(playback)
  const canControlRef = useRef(canControl)
  const onLocalControlRef = useRef(onLocalControl)
  const onHealthChangeRef = useRef(onHealthChange)
  const onProgressTickRef = useRef(onProgressTick)

  const lastSyncedSeqRef = useRef<number>(-1)

  const [health, setHealth] = useState<YouTubePlayerHealth>('loading')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [displayTime, setDisplayTime] = useState(0)
  const [duration, setDuration] = useState(0)

  useEffect(() => {
    latestVideoIdRef.current = videoId
    latestPlaybackRef.current = playback
    canControlRef.current = canControl
    onLocalControlRef.current = onLocalControl
    onHealthChangeRef.current = onHealthChange
    onProgressTickRef.current = onProgressTick
  }, [videoId, playback, canControl, onLocalControl, onHealthChange, onProgressTick])

  function updateHealth(next: YouTubePlayerHealth, errMsg: string | null = null) {
    setHealth(next)
    setErrorMessage(errMsg)
    onHealthChangeRef.current?.(next, errMsg)
  }

  function computeTargetTime(pb: YouTubePlaybackState): number {
    if (!pb.isPlaying) return Math.max(0, pb.currentTime)
    const elapsed = Math.max(0, (Date.now() - new Date(pb.updatedAt).getTime()) / 1000)
    return Math.max(0, pb.currentTime + elapsed * (pb.playbackRate || 1))
  }

  function setRemoteGuard(ms = 650) {
    applyingRemoteRef.current = true
    if (remoteGuardTimerRef.current) clearTimeout(remoteGuardTimerRef.current)
    remoteGuardTimerRef.current = setTimeout(() => {
      applyingRemoteRef.current = false
    }, ms)
  }

  function syncPlayerToAuthoritativeState(player: YTPlayer, pb: YouTubePlaybackState, forceSeek: boolean) {
    if (!isReadyRef.current) return
    setRemoteGuard(650)

    const target = computeTargetTime(pb)
    const current = player.getCurrentTime?.() ?? 0
    const drift = target - current
    const targetRate = pb.playbackRate || 1

    if (forceSeek || Math.abs(drift) > 2.5) {
      player.seekTo(target, true)
    } else if (pb.isPlaying && Math.abs(drift) > 0.5) {
      const nudge = drift > 0 ? Math.min(2, targetRate + 0.05) : Math.max(0.25, targetRate - 0.05)
      player.setPlaybackRate(nudge)
    } else if (player.getPlaybackRate?.() !== targetRate) {
      player.setPlaybackRate(targetRate)
    }

    const ytState = player.getPlayerState?.()
    if (pb.isPlaying) {
      if (ytState !== 1 && ytState !== 3) {
        player.playVideo()
        if (autoplayCheckTimerRef.current) clearTimeout(autoplayCheckTimerRef.current)
        autoplayCheckTimerRef.current = setTimeout(() => {
          const afterState = playerRef.current?.getPlayerState?.()
          if (latestPlaybackRef.current.isPlaying && afterState !== 1 && afterState !== 3) {
            setAutoplayBlocked(true)
          }
        }, 900)
      }
    } else {
      setAutoplayBlocked(false)
      if (ytState === 1 || ytState === 3) {
        player.pauseVideo()
      }
    }
  }

  // 1. Create ONE persistent YT.Player instance for this room view
  useEffect(() => {
    let mounted = true
    updateHealth('loading', null)
    const initialVideoId = latestVideoIdRef.current
    loadedVideoIdRef.current = initialVideoId

    const loadTimeout = setTimeout(() => {
      if (mounted && !isReadyRef.current) {
        updateHealth(
          'error',
          'YouTube player timed out while loading. Check your network or embed permissions.',
        )
      }
    }, 12000)

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (!mounted || !hostContainerRef.current || playerRef.current) return
        hostContainerRef.current.innerHTML = ''
        const mountNode = document.createElement('div')
        mountNode.className = 'w-full h-full'
        hostContainerRef.current.appendChild(mountNode)

        const player = new YT.Player(mountNode, {
          ...(initialVideoId ? { videoId: initialVideoId } : {}),
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            ...(!initialVideoId && playlistId
              ? { listType: 'playlist', list: playlistId }
              : {}),
          },
          events: {
            onReady: (e) => {
              if (!mounted) return
              clearTimeout(loadTimeout)
              isReadyRef.current = true
              playerRef.current = e.target
              setDuration(e.target.getDuration?.() ?? 0)
              updateHealth('ready', null)

              // If videoId changed while player was booting, load the latest one once
              if (loadedVideoIdRef.current !== latestVideoIdRef.current) {
                loadedVideoIdRef.current = latestVideoIdRef.current
                const startPos = computeTargetTime(latestPlaybackRef.current)
                setRemoteGuard(800)
                if (latestPlaybackRef.current.isPlaying) {
                  e.target.loadVideoById(latestVideoIdRef.current, startPos)
                } else {
                  e.target.cueVideoById(latestVideoIdRef.current, startPos)
                }
              } else {
                lastSyncedSeqRef.current = latestPlaybackRef.current.seq
                syncPlayerToAuthoritativeState(e.target, latestPlaybackRef.current, true)
              }
            },
            onStateChange: (e) => {
              if (!mounted) return
              clearTimeout(loadTimeout)
              const state = e.data
              if (state === 1) {
                setAutoplayBlocked(false)
                updateHealth('playing', null)
              } else if (state === 2) {
                updateHealth('paused', null)
              } else if (state === 3) {
                updateHealth('buffering', null)
              } else if (state === 0) {
                updateHealth('paused', null)
              } else if (state === 5) {
                updateHealth('ready', null)
              }

              if (applyingRemoteRef.current || !canControlRef.current) return

              const nowPos = e.target.getCurrentTime?.() ?? 0
              const rate = e.target.getPlaybackRate?.() ?? 1
              if (state === 1) {
                onLocalControlRef.current({
                  eventType: 'play',
                  isPlaying: true,
                  currentTime: nowPos,
                  playbackRate: rate,
                })
              } else if (state === 2) {
                onLocalControlRef.current({
                  eventType: 'pause',
                  isPlaying: false,
                  currentTime: nowPos,
                  playbackRate: rate,
                })
              }
            },
            onPlaybackRateChange: (e) => {
              if (!mounted || applyingRemoteRef.current || !canControlRef.current) return
              onLocalControlRef.current({
                eventType: 'rate',
                isPlaying: e.target.getPlayerState?.() === 1,
                currentTime: e.target.getCurrentTime?.() ?? 0,
                playbackRate: e.data,
              })
            },
            onError: (e) => {
              if (!mounted) return
              clearTimeout(loadTimeout)
              isReadyRef.current = true
              setAutoplayBlocked(false)
              updateHealth('error', mapYouTubeErrorCode(e.data))
            },
          },
        })
        playerRef.current = player
      })
      .catch((err) => {
        if (!mounted) return
        clearTimeout(loadTimeout)
        updateHealth(
          'error',
          err instanceof Error ? err.message : 'Unable to load YouTube Player.',
        )
      })

    return () => {
      mounted = false
      clearTimeout(loadTimeout)
      if (remoteGuardTimerRef.current) clearTimeout(remoteGuardTimerRef.current)
      if (autoplayCheckTimerRef.current) clearTimeout(autoplayCheckTimerRef.current)
      isReadyRef.current = false
      try {
        playerRef.current?.destroy()
      } catch {
        // ignore cleanup errors
      }
      playerRef.current = null
    }
    // Never recreate the YT.Player instance on playback or videoId updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2. Switch video on the existing persistent YT.Player ONLY when videoId actually changes
  useEffect(() => {
    const player = playerRef.current
    if (!player || !isReadyRef.current) return
    if (loadedVideoIdRef.current === videoId) return

    loadedVideoIdRef.current = videoId
    lastSyncedSeqRef.current = latestPlaybackRef.current.seq
    setAutoplayBlocked(false)
    updateHealth('loading', null)
    setRemoteGuard(800)

    const startPos = computeTargetTime(latestPlaybackRef.current)
    if (latestPlaybackRef.current.isPlaying) {
      player.loadVideoById(videoId, startPos)
    } else {
      player.cueVideoById(videoId, startPos)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId])

  // 3. Synchronize authoritative playback ONLY on sequence number advance (ignore duplicates/stale)
  useEffect(() => {
    const player = playerRef.current
    if (!player || !isReadyRef.current || health === 'error') return
    if (playback.seq < lastSyncedSeqRef.current) return

    const seqAdvanced = playback.seq > lastSyncedSeqRef.current
    if (seqAdvanced) {
      lastSyncedSeqRef.current = playback.seq
    }
    syncPlayerToAuthoritativeState(player, playback, seqAdvanced)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.seq, playback.isPlaying, playback.playbackRate, health])

  // 4. Display timer, periodic drift correction (every 5s), & watch history tick
  useEffect(() => {
    let tickCount = 0
    const timer = setInterval(() => {
      const p = playerRef.current
      if (!p || !isReadyRef.current) return
      const cur = p.getCurrentTime?.() ?? 0
      const dur = p.getDuration?.() ?? 0
      const isPlay = p.getPlayerState?.() === 1
      setDisplayTime(cur)
      if (dur > 0) setDuration(dur)

      tickCount += 1
      if (tickCount % 5 === 0 && health !== 'error' && latestPlaybackRef.current.isPlaying) {
        const target = computeTargetTime(latestPlaybackRef.current)
        const drift = Math.abs(target - cur)
        if (drift > 2.5 && !applyingRemoteRef.current) {
          syncPlayerToAuthoritativeState(p, latestPlaybackRef.current, true)
        }
      }

      if (health !== 'error') {
        onProgressTickRef.current?.({ currentTime: cur, duration: dur, isPlaying: isPlay })
      }
    }, 1000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [health])

  function formatTime(sec: number): string {
    const s = Math.max(0, Math.floor(sec))
    const m = Math.floor(s / 60)
    const rem = s % 60
    return `${m}:${String(rem).padStart(2, '0')}`
  }

  function triggerControl(
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart',
    isPlaying: boolean,
    nextTime: number,
    rate: number,
  ) {
    if (!canControl || !playerRef.current || !isReadyRef.current || health === 'error') return
    setRemoteGuard(650)
    playerRef.current.seekTo(Math.max(0, nextTime), true)
    playerRef.current.setPlaybackRate(rate)
    if (isPlaying) playerRef.current.playVideo()
    else playerRef.current.pauseVideo()

    onLocalControlRef.current({
      eventType,
      isPlaying,
      currentTime: Math.max(0, nextTime),
      playbackRate: rate,
    })
  }

  return (
    <div className="space-y-2.5">
      <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black">
        <div ref={hostContainerRef} className="w-full h-full" />

        {health === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/75 text-white gap-2 p-4 text-center pointer-events-none">
            <Loader2 size={24} className="animate-spin" />
            <p className="text-xs font-medium">Loading YouTube player…</p>
          </div>
        )}

        {health === 'buffering' && (
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/75 text-white text-[11px] font-medium inline-flex items-center gap-1.5 pointer-events-none">
            <Loader2 size={12} className="animate-spin" /> Buffering…
          </div>
        )}

        {autoplayBlocked && health !== 'error' && (
          <button
            type="button"
            onClick={() => {
              const p = playerRef.current
              if (p && isReadyRef.current) {
                setRemoteGuard(650)
                p.unMute?.()
                p.seekTo(computeTargetTime(latestPlaybackRef.current), true)
                p.playVideo()
                setAutoplayBlocked(false)
              }
            }}
            className="absolute bottom-4 right-4 px-3.5 py-2 rounded-xl bg-black/85 hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-lg"
          >
            <Volume2 size={14} /> {autoplayLabel}
          </button>
        )}

        {health === 'error' && errorMessage && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 text-white p-6 text-center gap-3">
            <AlertTriangle size={28} className="text-amber-400" />
            <div className="space-y-1 max-w-md">
              <p className="text-xs uppercase tracking-wider font-semibold text-amber-300">
                External Playback Mode
              </p>
              <p className="text-sm font-bold">Unable to play embedded YouTube video</p>
              <p className="text-xs text-white/75">{errorMessage}</p>
            </div>
            <a
              href={
                videoId
                  ? `https://www.youtube.com/watch?v=${videoId}`
                  : playlistId
                    ? `https://www.youtube.com/playlist?list=${playlistId}`
                    : 'https://www.youtube.com'
              }
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold"
            >
              Open on YouTube <ExternalLink size={12} />
            </a>
          </div>
        )}
      </div>

      {/* Video Metadata & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            {title}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            YouTube Watch Together
            {sharedByName ? ` • Shared by ${sharedByName}` : ''} •{' '}
            {health === 'playing'
              ? 'Playing'
              : health === 'buffering'
                ? 'Buffering'
                : health === 'error'
                  ? 'External Playback Mode (Embed Restricted)'
                  : 'Paused'}{' '}
            • {formatTime(displayTime)}
            {duration > 0 ? ` / ${formatTime(duration)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canControl ? (
            <>
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={health === 'error' || health === 'loading'}
                onClick={() =>
                  triggerControl(
                    'seek',
                    playback.isPlaying,
                    Math.max(0, displayTime - 10),
                    playback.playbackRate || 1,
                  )
                }
                icon={<SkipBack size={12} />}
              >
                -10s
              </GlassButton>
              <GlassButton
                variant="primary"
                size="xs"
                disabled={health === 'error' || health === 'loading'}
                onClick={() =>
                  triggerControl(
                    playback.isPlaying ? 'pause' : 'play',
                    !playback.isPlaying,
                    displayTime,
                    playback.playbackRate || 1,
                  )
                }
                icon={
                  playback.isPlaying ? <Pause size={12} /> : <Play size={12} fill="currentColor" />
                }
              >
                {playback.isPlaying ? 'Pause' : 'Play'}
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={health === 'error' || health === 'loading'}
                onClick={() =>
                  triggerControl('seek', playback.isPlaying, displayTime + 10, playback.playbackRate || 1)
                }
                icon={<SkipForward size={12} />}
              >
                +10s
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={health === 'error' || health === 'loading'}
                onClick={() => triggerControl('restart', true, 0, playback.playbackRate || 1)}
                icon={<RotateCcw size={12} />}
              >
                Restart
              </GlassButton>
            </>
          ) : (
            <span
              className="text-[11px] font-medium px-2.5 py-1 rounded-full"
              style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-secondary)' }}
            >
              Host controls playback
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
