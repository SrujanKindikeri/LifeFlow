'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { getAllLocalMusicAssets } from '@/lib/entertainment/musicLocalStore'
import { getElectronDesktopBridge } from '@/lib/desktop/clientBridge'
import { useToast } from '@/components/ui/Toast'

export interface MusicTrackItem {
  _id: string
  trackKey: string
  sourceType?: 'local' | 'youtube'
  youtubeVideoId?: string
  youtubePlaylistId?: string
  youtubeUrl?: string
  thumbnailUrl?: string
  title: string
  artist: string
  album: string
  durationSeconds: number
  mimeType: string
  fileSize: number
  artworkGradient: string
  isLiked: boolean
  playCount: number
  lastPlayedAt?: string | null
  missing?: boolean
}

export type RepeatMode = 'off' | 'all' | 'one'

interface MusicPlayerContextValue {
  currentTrack: MusicTrackItem | null
  queue: MusicTrackItem[]
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  shuffle: boolean
  repeat: RepeatMode
  queueOpen: boolean
  fullscreenOpen: boolean
  localUrls: Record<string, string>
  missingKeys: Set<string>
  refreshLocalSources: () => Promise<void>
  playTrack: (track: MusicTrackItem, nextQueue?: MusicTrackItem[]) => Promise<void>
  togglePlay: () => Promise<void>
  playNext: () => Promise<void>
  playPrevious: () => Promise<void>
  seek: (seconds: number) => void
  setVolume: (vol: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  toggleLike: (track: MusicTrackItem) => Promise<void>
  addToQueue: (track: MusicTrackItem) => void
  removeFromQueue: (index: number) => void
  setQueueOpen: (open: boolean) => void
  setFullscreenOpen: (open: boolean) => void
  onTrackLikedSync?: (trackId: string, isLiked: boolean) => void
  registerLikeSyncListener: (cb: ((trackId: string, isLiked: boolean) => void) | null) => void
}

const MusicPlayerContext = createContext<MusicPlayerContextValue | null>(null)

export function MusicPlayerProvider({ children }: { children: ReactNode }) {
  const { error, info } = useToast()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const blobUrlsRef = useRef<string[]>([])
  const likeListenerRef = useRef<((trackId: string, isLiked: boolean) => void) | null>(null)

  const [currentTrack, setCurrentTrack] = useState<MusicTrackItem | null>(null)
  const [queue, setQueue] = useState<MusicTrackItem[]>([])
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(0.85)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<RepeatMode>('off')
  const [queueOpen, setQueueOpen] = useState(false)
  const [fullscreenOpen, setFullscreenOpen] = useState(false)
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({})
  const [missingKeys, setMissingKeys] = useState<Set<string>>(new Set())

  const refreshLocalSources = useCallback(async () => {
    const nextUrls: Record<string, string> = {}
    const nextMissing = new Set<string>()

    // 1. Desktop Electron loopback URLs
    const desktopBridge = getElectronDesktopBridge()
    if (desktopBridge?.entertainment?.loadLocalMusicLibrary) {
      try {
        const entries = await desktopBridge.entertainment.loadLocalMusicLibrary()
        for (const e of entries) {
          if (e.missing || !e.localStreamUrl) {
            nextMissing.add(e.trackKey)
          } else {
            nextUrls[e.trackKey] = e.localStreamUrl
          }
        }
      } catch {
        // ignore
      }
    }

    // 2. Browser IndexedDB File blobs
    const idbMap = await getAllLocalMusicAssets()
    for (const u of blobUrlsRef.current) {
      URL.revokeObjectURL(u)
    }
    blobUrlsRef.current = []

    for (const [key, asset] of Object.entries(idbMap)) {
      if (nextUrls[key]) continue
      if (asset.file) {
        try {
          const url = URL.createObjectURL(asset.file)
          blobUrlsRef.current.push(url)
          nextUrls[key] = url
        } catch {
          nextMissing.add(key)
        }
      } else if (asset.localStreamUrl) {
        nextUrls[key] = asset.localStreamUrl
      }
    }

    setLocalUrls(nextUrls)
    setMissingKeys(nextMissing)
  }, [])

  useEffect(() => {
    void refreshLocalSources()
    return () => {
      for (const u of blobUrlsRef.current) {
        URL.revokeObjectURL(u)
      }
      blobUrlsRef.current = []
    }
  }, [refreshLocalSources])

  const playTrack = useCallback(
    async (track: MusicTrackItem, nextQueue?: MusicTrackItem[]) => {
      if (nextQueue) {
        setQueue(nextQueue)
      } else {
        setQueue((prev) =>
          prev.some((t) => t._id === track._id) ? prev : [track, ...prev],
        )
      }

      if (track.sourceType === 'youtube') {
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause()
        }
        setCurrentTrack(track)
        setIsPlaying(true)
        void fetch(`/api/entertainment/music/tracks/${track._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recordPlay: true }),
        }).catch(() => {})
        return
      }

      const src = localUrls[track.trackKey]
      if (!src) {
        error(
          `Local audio file for "${track.title}" is not available on this device. Re-import it to play.`,
        )
        return
      }

      const audio = audioRef.current
      if (!audio) return

      setCurrentTrack(track)
      if (audio.src !== src) {
        audio.src = src
      }
      audio.volume = volume
      try {
        await audio.play()
        setIsPlaying(true)
        void fetch(`/api/entertainment/music/tracks/${track._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recordPlay: true }),
        }).catch(() => {})
      } catch (err) {
        setIsPlaying(false)
        error(
          err instanceof Error ? err.message : 'Playback blocked by browser. Click Play to resume.',
        )
      }
    },
    [localUrls, volume, error],
  )

  const playNext = useCallback(async () => {
    if (!currentTrack || queue.length === 0) return
    const idx = queue.findIndex((t) => t._id === currentTrack._id)
    if (repeat === 'one') {
      if (audioRef.current) {
        audioRef.current.currentTime = 0
        await audioRef.current.play().catch(() => {})
      }
      return
    }
    let nextIdx = idx + 1
    if (shuffle && queue.length > 1) {
      nextIdx = Math.floor(Math.random() * queue.length)
      if (nextIdx === idx) nextIdx = (idx + 1) % queue.length
    } else if (nextIdx >= queue.length) {
      if (repeat === 'all') nextIdx = 0
      else {
        setIsPlaying(false)
        return
      }
    }
    const nextTrack = queue[nextIdx]
    if (nextTrack) {
      await playTrack(nextTrack, queue)
    }
  }, [currentTrack, queue, repeat, shuffle, playTrack])

  const playPrevious = useCallback(async () => {
    if (!currentTrack || queue.length === 0) return
    if (audioRef.current && audioRef.current.currentTime > 3) {
      audioRef.current.currentTime = 0
      return
    }
    const idx = queue.findIndex((t) => t._id === currentTrack._id)
    const prevIdx = idx <= 0 ? queue.length - 1 : idx - 1
    const prevTrack = queue[prevIdx]
    if (prevTrack) {
      await playTrack(prevTrack, queue)
    }
  }, [currentTrack, queue, playTrack])

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current
    if (!audio || !currentTrack) return
    if (audio.paused) {
      try {
        await audio.play()
        setIsPlaying(true)
      } catch {
        error('Unable to resume audio playback.')
      }
    } else {
      audio.pause()
      setIsPlaying(false)
    }
  }, [currentTrack, error])

  const seek = useCallback((seconds: number) => {
    if (!audioRef.current) return
    const clamped = Math.max(0, seconds)
    audioRef.current.currentTime = clamped
    setCurrentTime(clamped)
  }, [])

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.min(1, Math.max(0, vol))
    setVolumeState(clamped)
    if (audioRef.current) audioRef.current.volume = clamped
  }, [])

  const toggleLike = useCallback(
    async (track: MusicTrackItem) => {
      const nextLiked = !track.isLiked
      const res = await fetch(`/api/entertainment/music/tracks/${track._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isLiked: nextLiked }),
      })
      if (res.ok) {
        if (currentTrack?._id === track._id) {
          setCurrentTrack((prev) => (prev ? { ...prev, isLiked: nextLiked } : prev))
        }
        setQueue((prev) =>
          prev.map((t) => (t._id === track._id ? { ...t, isLiked: nextLiked } : t)),
        )
        likeListenerRef.current?.(track._id, nextLiked)
        info(nextLiked ? `Liked "${track.title}"` : `Removed "${track.title}" from Liked Songs`)
      }
    },
    [currentTrack?._id, info],
  )

  return (
    <MusicPlayerContext.Provider
      value={{
        currentTrack,
        queue,
        isPlaying,
        currentTime,
        duration,
        volume,
        shuffle,
        repeat,
        queueOpen,
        fullscreenOpen,
        localUrls,
        missingKeys,
        refreshLocalSources,
        playTrack,
        togglePlay,
        playNext,
        playPrevious,
        seek,
        setVolume,
        toggleShuffle: () => setShuffle((s) => !s),
        cycleRepeat: () =>
          setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')),
        toggleLike,
        addToQueue: (track) => {
          setQueue((prev) =>
            prev.some((t) => t._id === track._id) ? prev : [...prev, track],
          )
          info(`Added "${track.title}" to queue`)
        },
        removeFromQueue: (index) => {
          setQueue((prev) => prev.filter((_, i) => i !== index))
        },
        setQueueOpen,
        setFullscreenOpen,
        registerLikeSyncListener: (cb) => {
          likeListenerRef.current = cb
        },
      }}
    >
      {children}
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
          if (audioRef.current) setCurrentTime(audioRef.current.currentTime || 0)
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            setDuration(audioRef.current.duration)
          }
        }}
        onEnded={() => void playNext()}
        onPause={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
        className="hidden"
      />
    </MusicPlayerContext.Provider>
  )
}

export function useMusicPlayer() {
  const ctx = useContext(MusicPlayerContext)
  if (!ctx) {
    throw new Error('useMusicPlayer must be used within MusicPlayerProvider')
  }
  return ctx
}
