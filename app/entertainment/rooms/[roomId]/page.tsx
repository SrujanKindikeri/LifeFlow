'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  Play,
  Pause,
  RotateCcw,
  Send,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Users,
  MessageSquare,
  UserPlus,
  Copy,
  LogOut,
  Power,
  Shield,
  X,
  FolderOpen,
  Wifi,
  Link2,
  RefreshCw,
  Volume2,
  AlertTriangle,
  Maximize2,
  Minimize2,
  Monitor,
  MonitorOff,
} from 'lucide-react'
import { Room as LiveKitRoom, RoomEvent, type RemoteTrack } from 'livekit-client'
import { YouTubeSyncPlayer, type YouTubePlayerHealth } from '@/components/entertainment/YouTubeSyncPlayer'
import {
  UniversalVideoPlayer,
  type UniversalPlayerProvider,
} from '@/components/entertainment/UniversalVideoPlayer'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { getElectronDesktopBridge } from '@/lib/desktop/clientBridge'

interface RoomParticipant {
  userId: string
  name: string
  publicId: string
  avatar: string | null
  role: 'host' | 'guest'
  micOn: boolean
  camOn: boolean
}

interface RoomState {
  _id: string
  roomCode: string
  name: string
  hostId: string
  sourceType?:
    | 'catalog'
    | 'custom_url'
    | 'local_file'
    | 'screen_share'
    | 'youtube'
    | 'vimeo'
    | 'dailymotion'
    | 'hls'
    | 'dash'
  movieId?: string
  movieTitle: string
  posterGradient?: string
  streamUrl: string
  sharedVideo?: {
    provider: string
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
    durationSeconds?: number
    sharedByUserId?: string
    sharedByName?: string
  }
  localFile?: {
    fileName?: string
    fileSize?: number
    sha256?: string
  }
  youtube?: {
    videoId?: string
    playlistId?: string
    title?: string
    thumbnailUrl?: string
    sharedByUserId?: string
    sharedByName?: string
  }
  allowSharedControl?: boolean
  youtubeRequests?: Array<{
    requestId: string
    videoId: string
    title: string
    thumbnailUrl: string
    requestedByUserId: string
    requestedByName: string
    status: 'pending' | 'accepted' | 'rejected'
    createdAt: string
  }>
  privacy: 'private' | 'friends' | 'invite_only' | 'public'
  isActive: boolean
  participants: RoomParticipant[]
  playback: {
    seq: number
    isPlaying: boolean
    currentTime: number
    playbackRate: number
    updatedAt: string
  }
}

interface ChatMessage {
  _id: string
  senderId: string
  senderName: string
  type: 'text' | 'system' | 'reaction' | 'youtube_share' | 'video_share'
  content: string
  youtube?: {
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
  }
  sharedVideo?: {
    provider: string
    videoId?: string
    playlistId?: string
    url: string
    sourceLabel?: string
    title: string
    thumbnailUrl?: string
    durationSeconds?: number
    status: 'playable' | 'unsupported' | 'failed'
    errorMessage?: string
  }
  createdAt: string
}

interface FriendOption {
  userId: string
  name: string
  publicId: string
}

interface StreamTelemetry {
  quality: 'good' | 'fair' | 'poor' | 'idle'
  rttMs: number | null
  packetLossPct: number | null
  bitrateKbps: number | null
  buffering: boolean
  bandwidthWarning: string | null
  iceState: string | null
  iceGatheringState: string | null
  pcState: string | null
  candidateType: 'host' | 'srflx' | 'prflx' | 'relay' | null
  selectedPair: string | null
  connectionType: 'direct' | 'relay' | null
  sdpStatus: 'idle' | 'offer-sent' | 'offer-received' | 'answer-sent' | 'completed'
  hostTrackStatus: string
  audioTrackStatus: string
  reconnectAttempts: number
  receivedTrackCount: number
  remoteStreamId: string | null
  videoReadyState: number
  networkState: number
  videoWidth: number
  videoHeight: number
  bytesReceived: number
  framesReceived: number
  framesDecoded: number
  streamActive: boolean
  hasDecodedFrames: boolean
  playbackError: string | null
}

const DEFAULT_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 4,
}

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '0:00'
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function dedupeParticipants(list: RoomParticipant[], hostId?: string): RoomParticipant[] {
  const byId = new Map<string, RoomParticipant>()
  for (const p of list) {
    if (!p?.userId) continue
    const existing = byId.get(p.userId)
    const role =
      (hostId && p.userId === hostId) || existing?.role === 'host' || p.role === 'host'
        ? 'host'
        : p.role
    byId.set(p.userId, { ...(existing ?? p), ...p, role })
  }
  return Array.from(byId.values())
}

export default function WatchTogetherRoomPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = params?.roomId
  const router = useRouter()
  const { success, error, info } = useToast()

  const [myUserId, setMyUserId] = useState<string>('')
  const [room, setRoom] = useState<RoomState | null>(null)
  const [isHost, setIsHost] = useState(false)
  const [loading, setLoading] = useState(true)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [connectionStatus, setConnectionStatus] = useState<
    'connecting' | 'connected' | 'reconnecting'
  >('connecting')
  const [rtcConfig, setRtcConfig] = useState<RTCConfiguration>(DEFAULT_ICE_CONFIG)
  const [transportMode, setTransportMode] = useState<'sfu' | 'mesh'>('mesh')
  const [hasTurnConfig, setHasTurnConfig] = useState(false)
  const livekitRoomRef = useRef<LiveKitRoom | null>(null)

  // Host-only screen share & local movie state (never uploaded)
  const [hostLocalUrl, setHostLocalUrl] = useState<string | null>(null)
  const [hostFileName, setHostFileName] = useState<string | null>(null)
  const [loadingFile, setLoadingFile] = useState(false)
  const [screenShareActive, setScreenShareActive] = useState(false)
  const [screenShareLabel, setScreenShareLabel] = useState<string | null>(null)
  const [screenShareAudioStatus, setScreenShareAudioStatus] = useState<
    'none' | 'system-audio' | 'video-only'
  >('none')
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const localBlobUrlRef = useRef<string | null>(null)

  // WebRTC Movie Stream (Host captureStream -> Participants)
  const hostMovieStreamRef = useRef<MediaStream | null>(null)
  const moviePeersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const pendingMovieIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const remoteMovieStreamRef = useRef<MediaStream | null>(null)
  const [incomingMovieStream, setIncomingMovieStream] = useState<MediaStream | null>(null)
  const [needsPlayGesture, setNeedsPlayGesture] = useState(false)
  const [streamError, setStreamError] = useState<string | null>(null)
  const [youtubeHealth, setYoutubeHealth] = useState<YouTubePlayerHealth>('loading')
  const [youtubeError, setYoutubeError] = useState<string | null>(null)
  const [telemetry, setTelemetry] = useState<StreamTelemetry>({
    quality: 'idle',
    rttMs: null,
    packetLossPct: null,
    bitrateKbps: null,
    buffering: false,
    bandwidthWarning: null,
    iceState: null,
    iceGatheringState: null,
    pcState: null,
    candidateType: null,
    selectedPair: null,
    connectionType: null,
    sdpStatus: 'idle',
    hostTrackStatus: 'none',
    audioTrackStatus: 'none',
    reconnectAttempts: 0,
    receivedTrackCount: 0,
    remoteStreamId: null,
    videoReadyState: 0,
    networkState: 0,
    videoWidth: 0,
    videoHeight: 0,
    bytesReceived: 0,
    framesReceived: 0,
    framesDecoded: 0,
    streamActive: false,
    hasDecodedFrames: false,
    playbackError: null,
  })

  // Invite & A/V Chat state
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendOption[]>([])
  const [inviteSearch, setInviteSearch] = useState('')
  const [inviteSearchResults, setInviteSearchResults] = useState<FriendOption[]>([])
  const [searchingInvites, setSearchingInvites] = useState(false)
  const [invitingId, setInvitingId] = useState<string | null>(null)
  const [sentInvitations, setSentInvitations] = useState<
    Array<{ _id: string; inviteeId: string; status: string }>
  >([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())

  const [micOn, setMicOn] = useState(false)
  const [camOn, setCamOn] = useState(false)
  const [avState, setAvState] = useState<
    'idle' | 'connecting' | 'connected' | 'permission-required' | 'device-unavailable' | 'reconnecting'
  >('idle')
  const [avError, setAvError] = useState<string | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const localStreamRef = useRef<MediaStream | null>(null)
  const localVideoRef = useRef<HTMLVideoElement | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const pendingAvIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const playerContainerRef = useRef<HTMLDivElement | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isTheaterFallback, setIsTheaterFallback] = useState(false)
  const suppressSyncEventRef = useRef(false)
  const playPromiseRef = useRef<Promise<void> | null>(null)
  const desiredPlayStateRef = useRef<boolean>(false)
  const playbackEpochRef = useRef<number>(0)
  const viewerUnlockedRef = useRef<boolean>(false)
  const lastMessageTimeRef = useRef<string | null>(null)
  const lastAppliedSeqRef = useRef<number>(0)

  // Load current user, STUN/TURN config & join room
  useEffect(() => {
    if (!roomId) return
    let cancelled = false

    void (async () => {
      const [{ data }, rtcRes] = await Promise.all([
        fetchAuthMeOnce(),
        fetch('/api/entertainment/rtc-config', { cache: 'no-store' }).catch(() => null),
      ])
      if (!cancelled && data?.user?._id) {
        setMyUserId(data.user._id)
      }
      if (!cancelled && rtcRes?.ok) {
        const cfg = await rtcRes.json().catch(() => null)
        if (cfg?.iceServers) {
          setRtcConfig({ iceServers: cfg.iceServers, iceCandidatePoolSize: 4 })
        }
        if (cfg?.mode === 'sfu') setTransportMode('sfu')
        if (cfg?.hasTurn) setHasTurnConfig(true)
      }

      try {
        await fetch('/api/entertainment/rooms/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId }),
        })
        const res = await fetch(`/api/entertainment/rooms/${roomId}`, { cache: 'no-store' })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          error(d.error || 'Could not enter Watch Together room.')
          router.replace('/entertainment/rooms')
          return
        }
        const d = await res.json()
        if (!cancelled) {
          setRoom({
            ...d.room,
            participants: dedupeParticipants(d.room?.participants ?? [], d.room?.hostId),
          })
          setIsHost(Boolean(d.isHost))
          if (typeof d.room?.playback?.seq === 'number') {
            lastAppliedSeqRef.current = d.room.playback.seq
          }
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  // Track browser Fullscreen API state + Escape key for theater fallback
  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null }
      const active = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement)
      setIsFullscreen(active)
      if (active) setIsTheaterFallback(false)
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && isTheaterFallback) {
        setIsTheaterFallback(false)
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isTheaterFallback])

  const toggleFullscreen = useCallback(async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null
      webkitExitFullscreen?: () => Promise<void> | void
    }
    const fsActive = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement)
    if (fsActive) {
      try {
        if (doc.exitFullscreen) await doc.exitFullscreen()
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen()
      } catch {
        // ignore
      }
      setIsTheaterFallback(false)
      return
    }

    if (isTheaterFallback) {
      setIsTheaterFallback(false)
      return
    }

    const container = playerContainerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null
    if (container) {
      try {
        if (container.requestFullscreen) {
          await container.requestFullscreen()
          return
        }
        if (container.webkitRequestFullscreen) {
          await container.webkitRequestFullscreen()
          return
        }
      } catch {
        // Fall through to theater fullscreen fallback
      }
    }

    const videoEl = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null
    if (videoEl?.webkitEnterFullscreen) {
      try {
        videoEl.webkitEnterFullscreen()
        return
      } catch {
        // Fall through to theater fallback
      }
    }

    setIsTheaterFallback(true)
    info('Using expanded theater fullscreen (press Esc to exit).')
  }, [isTheaterFallback, info])

  // Serialized play/pause controller that prevents AbortError play/pause races
  const applyVideoPlayback = useCallback(async (video: HTMLVideoElement, shouldPlay: boolean) => {
    desiredPlayStateRef.current = shouldPlay
    const epoch = ++playbackEpochRef.current

    if (!shouldPlay) {
      // Wait for any in-flight play() to settle before calling pause()
      if (playPromiseRef.current) {
        await playPromiseRef.current.catch(() => {})
      }
      if (playbackEpochRef.current !== epoch || desiredPlayStateRef.current) return
      if (!video.paused) {
        suppressSyncEventRef.current = true
        video.pause()
        setTimeout(() => {
          suppressSyncEventRef.current = false
        }, 150)
      }
      return
    }

    // Do not call play() before metadata is available or while already playing
    if (!video.srcObject || video.readyState < 1) return
    if (!video.paused) {
      if (viewerUnlockedRef.current && video.muted) {
        video.muted = false
        video.volume = 1
      }
      return
    }
    if (playPromiseRef.current) return

    if (viewerUnlockedRef.current) {
      video.muted = false
      video.volume = 1
    }

    suppressSyncEventRef.current = true
    const p = video.play()
    playPromiseRef.current = p
    try {
      await p
      if (playbackEpochRef.current !== epoch) return
      if (!desiredPlayStateRef.current && !video.paused) {
        video.pause()
        return
      }
      if (viewerUnlockedRef.current || !video.muted) {
        setNeedsPlayGesture(false)
      }
      setTelemetry((t) => ({
        ...t,
        videoReadyState: video.readyState,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        hasDecodedFrames: t.hasDecodedFrames || (video.videoWidth > 0 && video.readyState >= 2),
        playbackError: null,
      }))
    } catch (playErr) {
      const errName = playErr instanceof Error ? playErr.name : ''
      if (errName === 'AbortError') {
        // Play was superseded by a newer pause/srcObject change; not a user-facing failure
        return
      }
      // Autoplay with audio was blocked by browser policy -> try muted fallback & show Enable Playback
      video.muted = true
      setNeedsPlayGesture(true)
      setTelemetry((t) => ({
        ...t,
        playbackError:
          errName === 'NotAllowedError'
            ? 'Browser autoplay blocked — click Enable Playback'
            : playErr instanceof Error
              ? playErr.message
              : 'Autoplay blocked',
      }))
      try {
        await video.play()
      } catch {
        // User must click Enable Playback
      }
    } finally {
      if (playPromiseRef.current === p) {
        playPromiseRef.current = null
      }
      setTimeout(() => {
        suppressSyncEventRef.current = false
      }, 150)
    }
  }, [])

  // Bind incoming WebRTC movie stream to participant video element (without replacing srcObject repeatedly)
  useEffect(() => {
    if (isHost || room?.sourceType !== 'local_file') return
    const video = videoRef.current
    if (!video) return

    if (!incomingMovieStream || incomingMovieStream.getTracks().length === 0) {
      if (video.srcObject !== null) {
        desiredPlayStateRef.current = false
        video.srcObject = null
      }
      return
    }

    if (video.srcObject !== incomingMovieStream) {
      video.srcObject = incomingMovieStream
    }

    const syncMetrics = () => {
      setTelemetry((t) => ({
        ...t,
        remoteStreamId: incomingMovieStream.id,
        streamActive: incomingMovieStream.active,
        receivedTrackCount: incomingMovieStream.getTracks().length,
        videoReadyState: video.readyState,
        networkState: video.networkState,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        hasDecodedFrames: t.hasDecodedFrames || (video.videoWidth > 0 && video.readyState >= 2),
      }))
    }

    const onLoadedMetadata = () => {
      syncMetrics()
      void applyVideoPlayback(video, Boolean(room?.playback?.isPlaying))
    }

    const onCanPlay = () => {
      syncMetrics()
      setTelemetry((t) => ({ ...t, buffering: false }))
      void applyVideoPlayback(video, Boolean(room?.playback?.isPlaying))
    }

    const onPlaying = () => {
      syncMetrics()
      setTelemetry((t) => ({ ...t, buffering: false, playbackError: null }))
    }

    const onWaiting = () => {
      syncMetrics()
      setTelemetry((t) => ({ ...t, buffering: true }))
    }

    syncMetrics()
    if (video.readyState >= 1) {
      void applyVideoPlayback(video, Boolean(room?.playback?.isPlaying))
    }

    video.addEventListener('loadedmetadata', onLoadedMetadata)
    video.addEventListener('canplay', onCanPlay)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('waiting', onWaiting)

    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      video.removeEventListener('canplay', onCanPlay)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('waiting', onWaiting)
    }
  }, [isHost, room?.sourceType, room?.playback?.isPlaying, incomingMovieStream, applyVideoPlayback])

  // Flush queued ICE candidates once remoteDescription is set
  const flushMovieIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingMovieIceRef.current.get(peerId)
    if (!queued || queued.length === 0) return
    pendingMovieIceRef.current.delete(peerId)
    for (const candidate of queued) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {})
    }
  }, [])

  const addOrQueueMovieIce = useCallback(
    async (peerId: string, pc: RTCPeerConnection | undefined, candidate: RTCIceCandidateInit) => {
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {})
      } else {
        const list = pendingMovieIceRef.current.get(peerId) ?? []
        list.push(candidate)
        pendingMovieIceRef.current.set(peerId, list)
      }
    },
    [],
  )

  // Sequence-ordered playback synchronization for both WebRTC live stream and catalog/URL rooms
  const syncPlaybackToVideo = useCallback(
    (playback: RoomState['playback'], serverTime?: number, eventType?: string) => {
      if (typeof playback.seq === 'number' && playback.seq < lastAppliedSeqRef.current) {
        return
      }
      if (typeof playback.seq === 'number') {
        lastAppliedSeqRef.current = playback.seq
      }

      const video = videoRef.current
      if (!video) return

      if (room?.sourceType === 'local_file') {
        // Live WebRTC MediaStream: serialize play/pause state & host buffering indicator
        setTelemetry((t) => ({
          ...t,
          buffering: eventType === 'buffering' ? true : playback.isPlaying ? false : t.buffering,
        }))
        void applyVideoPlayback(video, Boolean(playback.isPlaying))
        return
      }

      let expectedTime = playback.currentTime
      if (playback.isPlaying && serverTime && playback.updatedAt) {
        const updatedMs = new Date(playback.updatedAt).getTime()
        const elapsedSinceUpdate = Math.max(0, (serverTime - updatedMs) / 1000)
        expectedTime = playback.currentTime + elapsedSinceUpdate * (playback.playbackRate || 1)
      }

      const drift = expectedTime - video.currentTime
      const absDrift = Math.abs(drift)
      const isExplicitSeek =
        eventType === 'seek' || eventType === 'restart' || eventType === 'movie_change'

      if (isExplicitSeek || absDrift > 1.5) {
        suppressSyncEventRef.current = true
        video.currentTime = expectedTime
        setTimeout(() => {
          suppressSyncEventRef.current = false
        }, 250)
      } else if (absDrift > 0.25 && playback.isPlaying) {
        const targetRate = (playback.playbackRate || 1) * (drift > 0 ? 1.05 : 0.95)
        if (Math.abs(video.playbackRate - targetRate) > 0.01) {
          video.playbackRate = targetRate
        }
      } else if (video.playbackRate !== (playback.playbackRate || 1)) {
        video.playbackRate = playback.playbackRate || 1
      }

      if (playback.isPlaying && video.paused) {
        suppressSyncEventRef.current = true
        void video.play().catch(() => {})
        setTimeout(() => {
          suppressSyncEventRef.current = false
        }, 250)
      } else if (!playback.isPlaying && !video.paused) {
        suppressSyncEventRef.current = true
        video.pause()
        setTimeout(() => {
          suppressSyncEventRef.current = false
        }, 250)
      }
    },
    [room?.sourceType],
  )

  // Real-time SSE room event stream + drift reconciliation
  useEffect(() => {
    if (!roomId || loading || !room) return

    let es: EventSource | null = null
    setConnectionStatus('connecting')

    try {
      es = new EventSource(`/api/entertainment/rooms/${roomId}/stream`)

      es.addEventListener('connected', (ev) => {
        setConnectionStatus('connected')
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  participants: dedupeParticipants(
                    d.participants ?? prev.participants,
                    prev.hostId,
                  ),
                  playback: d.playback ?? prev.playback,
                  localFile: d.localFile ?? prev.localFile,
                }
              : prev,
          )
          if (!isHost && d.playback) {
            syncPlaybackToVideo(d.playback, d.serverTime)
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener('playback', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          if (
            typeof d.playback?.seq === 'number' &&
            d.playback.seq < lastAppliedSeqRef.current
          ) {
            return
          }
          setRoom((prev) => {
            if (!prev) return prev
            const nextSeq = d.playback?.seq
            if (typeof nextSeq === 'number' && nextSeq < (prev.playback?.seq ?? 0)) {
              return prev
            }
            if (typeof nextSeq === 'number') {
              lastAppliedSeqRef.current = Math.max(lastAppliedSeqRef.current, nextSeq)
            }
            return {
              ...prev,
              playback: d.playback ?? prev.playback,
              sourceType: d.sourceType ?? prev.sourceType,
              streamUrl: d.streamUrl ?? prev.streamUrl,
              sharedVideo: d.sharedVideo ?? prev.sharedVideo,
              youtube: d.youtube ?? prev.youtube,
              movieTitle: d.movieTitle ?? d.youtube?.title ?? d.sharedVideo?.title ?? prev.movieTitle,
            }
          })
          if (!isHost && (d.sourceType ?? room?.sourceType) !== 'youtube') {
            if (d.eventType === 'screen_share_stopped') {
              for (const pc of moviePeersRef.current.values()) pc.close()
              moviePeersRef.current.clear()
              pendingMovieIceRef.current.clear()
              remoteMovieStreamRef.current = null
              setIncomingMovieStream(null)
              setNeedsPlayGesture(false)
              setTelemetry((t) => ({
                ...t,
                buffering: false,
                receivedTrackCount: 0,
                remoteStreamId: null,
                streamActive: false,
                hasDecodedFrames: false,
                audioTrackStatus: 'none',
              }))
              info('Host stopped sharing their screen.')
            } else if (d.playback) {
              syncPlaybackToVideo(d.playback, d.serverTime, d.eventType)
            }
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener('participants', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  participants: dedupeParticipants(
                    d.participants ?? prev.participants,
                    prev.hostId,
                  ),
                }
              : prev,
          )
        } catch {
          // ignore
        }
      })

      es.addEventListener('local-file', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  localFile: d.localFile ?? prev.localFile,
                  movieTitle: d.movieTitle ?? prev.movieTitle,
                  participants: d.participants ?? prev.participants,
                }
              : prev,
          )
        } catch {
          // ignore
        }
      })

      es.addEventListener('message', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          if (d.message) {
            lastMessageTimeRef.current = d.message.createdAt
            setMessages((prev) =>
              prev.some((m) => m._id === d.message._id) ? prev : [...prev, d.message],
            )
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener('youtube-request', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          setRoom((prev) =>
            prev ? { ...prev, youtubeRequests: d.youtubeRequests ?? prev.youtubeRequests } : prev,
          )
        } catch {
          // ignore
        }
      })

      es.addEventListener('room-source', (ev) => {
        try {
          const d = JSON.parse((ev as MessageEvent).data)
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  ...(typeof d.allowSharedControl === 'boolean'
                    ? { allowSharedControl: d.allowSharedControl }
                    : {}),
                }
              : prev,
          )
        } catch {
          // ignore
        }
      })

      es.addEventListener('room-closed', () => {
        info('The host ended this watch party.')
        router.push('/entertainment/rooms')
      })

      es.onerror = () => {
        setConnectionStatus('reconnecting')
      }
    } catch {
      setConnectionStatus('reconnecting')
    }

    const loadInitialMessages = async () => {
      try {
        const qs = lastMessageTimeRef.current
          ? `?since=${encodeURIComponent(lastMessageTimeRef.current)}`
          : ''
        const res = await fetch(`/api/entertainment/rooms/${roomId}/messages${qs}`, {
          cache: 'no-store',
        })
        if (!res.ok) return
        const d = await res.json()
        const incoming: ChatMessage[] = d.messages ?? []
        if (incoming.length > 0) {
          lastMessageTimeRef.current = incoming[incoming.length - 1].createdAt
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m._id))
            const next = [...prev]
            for (const m of incoming) {
              if (!seen.has(m._id)) next.push(m)
            }
            return next
          })
        }
      } catch {
        // ignore
      }
    }

    const driftTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/entertainment/rooms/${roomId}/sync`, { cache: 'no-store' })
        if (!res.ok) return
        const d = await res.json()
        if (!d.isActive) {
          info('The host ended this watch party.')
          router.push('/entertainment/rooms')
          return
        }
        setRoom((prev) => {
          if (!prev) return prev
          const incomingSeq = d.playback?.seq
          const prevSeq = prev.playback?.seq ?? 0
          const isStale = typeof incomingSeq === 'number' && incomingSeq < prevSeq
          const isNewer = typeof incomingSeq === 'number' && incomingSeq > prevSeq

          if (isNewer) {
            lastAppliedSeqRef.current = Math.max(lastAppliedSeqRef.current, incomingSeq)
          }

          return {
            ...prev,
            ...(isStale
              ? {}
              : {
                  sourceType: d.sourceType ?? prev.sourceType,
                  movieTitle: d.movieTitle ?? prev.movieTitle,
                  youtube: d.youtube !== undefined ? d.youtube : prev.youtube,
                  playback: isNewer ? d.playback : prev.playback,
                }),
            allowSharedControl:
              typeof d.allowSharedControl === 'boolean'
                ? d.allowSharedControl
                : prev.allowSharedControl,
            youtubeRequests: d.youtubeRequests ?? prev.youtubeRequests,
            participants: dedupeParticipants(
              d.participants ?? prev.participants,
              prev.hostId,
            ),
          }
        })
        if (!isHost && d.playback && (d.sourceType ?? room?.sourceType) !== 'youtube') {
          syncPlaybackToVideo(d.playback, d.serverTime)
        }
      } catch {
        // ignore
      }
    }, 4000)

    void loadInitialMessages()

    return () => {
      es?.close()
      clearInterval(driftTimer)
    }
  }, [roomId, loading, room?._id, isHost, syncPlaybackToVideo, info, router])

  // Host: create or update WebRTC movie stream peer for a participant
  const streamMovieToParticipant = useCallback(
    async (peerUserId: string, forceReplace = false) => {
      if (!isHost || !roomId || !hostMovieStreamRef.current) return
      const stream = hostMovieStreamRef.current
      const videoTracks = stream.getVideoTracks()
      if (videoTracks.length === 0) return

      const existing = moviePeersRef.current.get(peerUserId)
      if (existing && !forceReplace && existing.connectionState !== 'failed' && existing.connectionState !== 'closed') {
        // If tracks changed (e.g. movie switched), replace tracks in-place
        const senders = existing.getSenders()
        for (const track of stream.getTracks()) {
          const matchingSender = senders.find((s) => s.track?.kind === track.kind)
          if (matchingSender) {
            await matchingSender.replaceTrack(track).catch(() => {})
          }
        }
        return
      }

      if (existing) {
        existing.close()
        moviePeersRef.current.delete(peerUserId)
      }
      pendingMovieIceRef.current.delete(peerUserId)

      const pc = new RTCPeerConnection(rtcConfig)
      console.info('[HostRTC] Peer connection created', { peerUserId })

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream)
      }

      // Prefer broadly compatible H.264 / VP8 video codecs for cross-browser/device playback
      try {
        const videoCaps = RTCRtpSender.getCapabilities?.('video')
        if (videoCaps?.codecs) {
          const preferred = videoCaps.codecs.filter(
            (c) => /h264|vp8/i.test(c.mimeType),
          )
          const others = videoCaps.codecs.filter(
            (c) => !/h264|vp8/i.test(c.mimeType),
          )
          const ordered = [...preferred, ...others]
          for (const transceiver of pc.getTransceivers()) {
            if (transceiver.sender.track?.kind === 'video' && transceiver.setCodecPreferences) {
              transceiver.setCodecPreferences(ordered)
            }
          }
        }
      } catch {
        // Codec preference API optional across browsers
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void fetch(`/api/entertainment/rooms/${roomId}/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toUserId: peerUserId,
              type: 'stream-ice',
              payload: ev.candidate,
            }),
          })
        }
      }

      pc.onicegatheringstatechange = () => {
        setTelemetry((t) => ({ ...t, iceGatheringState: pc.iceGatheringState }))
      }

      pc.oniceconnectionstatechange = () => {
        console.info('[HostRTC] ICE connection state', {
          peerUserId,
          state: pc.iceConnectionState,
        })
        setTelemetry((t) => ({ ...t, iceState: pc.iceConnectionState }))
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          console.info('[HostRTC] Participant connected', { peerUserId })
        } else if (
          pc.iceConnectionState === 'disconnected' ||
          pc.iceConnectionState === 'failed'
        ) {
          setTelemetry((t) => ({ ...t, reconnectAttempts: t.reconnectAttempts + 1 }))
          pc.restartIce?.()
          if (pc.iceConnectionState === 'failed') {
            void pc
              .createOffer({ iceRestart: true })
              .then((offer) => pc.setLocalDescription(offer).then(() => offer))
              .then((offer) =>
                fetch(`/api/entertainment/rooms/${roomId}/signal`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    toUserId: peerUserId,
                    type: 'stream-offer',
                    payload: offer,
                  }),
                }),
              )
              .catch(() => {})
          }
        }
      }

      pc.onconnectionstatechange = () => {
        setTelemetry((t) => ({ ...t, pcState: pc.connectionState }))
        if (pc.connectionState === 'closed') {
          moviePeersRef.current.delete(peerUserId)
        }
      }

      moviePeersRef.current.set(peerUserId, pc)
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await fetch(`/api/entertainment/rooms/${roomId}/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toUserId: peerUserId,
          type: 'stream-offer',
          payload: offer,
        }),
      })
      setTelemetry((t) => ({ ...t, sdpStatus: 'offer-sent', pcState: pc.connectionState }))
      console.info('[HostRTC] Offer sent', { peerUserId })
    },
    [isHost, roomId, rtcConfig],
  )

  // LiveKit SFU Room Connection (when LIVEKIT_URL is configured on server)
  useEffect(() => {
    if (!roomId || loading || room?.sourceType !== 'local_file') return
    let cancelled = false

    void (async () => {
      try {
        const res = await fetch(`/api/entertainment/rooms/${roomId}/livekit-token`, {
          method: 'POST',
        })
        if (!res.ok || cancelled) return
        const data = await res.json().catch(() => null)
        if (!data?.configured || !data?.token || !data?.wsUrl || cancelled) {
          setTransportMode('mesh')
          return
        }

        setTransportMode('sfu')
        const lkRoom = new LiveKitRoom({
          adaptiveStream: true,
          dynacast: true,
        })

        lkRoom.on(RoomEvent.ConnectionStateChanged, (state) => {
          console.info('[SFU] Connection state:', state)
          setTelemetry((t) => ({
            ...t,
            pcState: state,
            iceState: state === 'connected' ? 'connected' : state,
            sdpStatus: state === 'connected' ? 'completed' : t.sdpStatus,
          }))
          if (state === 'disconnected') {
            setStreamError('Disconnected from SFU media server. Reconnecting…')
          } else if (state === 'connected') {
            setStreamError(null)
          }
        })

        lkRoom.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
          if (isHost) return
          console.info('[SFU-Viewer] TrackSubscribed', { kind: track.kind, sid: track.sid })
          if (!remoteMovieStreamRef.current) {
            remoteMovieStreamRef.current = new MediaStream()
          }
          const target = remoteMovieStreamRef.current
          const mediaTrack = track.mediaStreamTrack
          if (mediaTrack && !target.getTracks().some((t) => t.id === mediaTrack.id)) {
            target.addTrack(mediaTrack)
          }
          setIncomingMovieStream(new MediaStream(target.getTracks()))
        })

        lkRoom.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
          if (isHost || !remoteMovieStreamRef.current) return
          const mediaTrack = track.mediaStreamTrack
          if (mediaTrack) {
            remoteMovieStreamRef.current.removeTrack(mediaTrack)
            setIncomingMovieStream(new MediaStream(remoteMovieStreamRef.current.getTracks()))
          }
        })

        await lkRoom.connect(data.wsUrl, data.token)
        if (cancelled) {
          await lkRoom.disconnect()
          return
        }
        livekitRoomRef.current = lkRoom
        console.info('[SFU] Connected to LiveKit SFU room', { isHost })

        // If host already captured a local movie before SFU connected, publish it now
        if (isHost && hostMovieStreamRef.current) {
          for (const track of hostMovieStreamRef.current.getTracks()) {
            await lkRoom.localParticipant
              .publishTrack(track, {
                name: track.kind === 'video' ? 'movie-video' : 'movie-audio',
                simulcast: track.kind === 'video',
              })
              .catch(() => {})
          }
        }
      } catch (err) {
        console.error('[SFU] LiveKit connection error', {
          message: err instanceof Error ? err.message : String(err),
        })
        setStreamError('Unable to connect to SFU media server.')
      }
    })()

    return () => {
      cancelled = true
      if (livekitRoomRef.current) {
        void livekitRoomRef.current.disconnect()
        livekitRoomRef.current = null
      }
    }
  }, [roomId, loading, room?.sourceType, isHost])

  // Host: automatically publish existing stream to newly joined participants & prune departed peers
  useEffect(() => {
    if (transportMode === 'sfu') return
    if (!isHost || room?.sourceType !== 'local_file') return

    const activeIds = new Set(room.participants.map((p) => p.userId))
    for (const [peerId, pc] of moviePeersRef.current.entries()) {
      if (!activeIds.has(peerId)) {
        pc.close()
        moviePeersRef.current.delete(peerId)
        pendingMovieIceRef.current.delete(peerId)
      }
    }

    if (!hostMovieStreamRef.current) return
    for (const p of room.participants) {
      if (p.userId === myUserId) continue
      const existing = moviePeersRef.current.get(p.userId)
      if (!existing || existing.connectionState === 'failed' || existing.connectionState === 'closed') {
        void streamMovieToParticipant(p.userId)
      }
    }
  }, [transportMode, isHost, room?.sourceType, room?.participants, myUserId, streamMovieToParticipant])

  // Participant: request live stream from host on join
  const requestHostStream = useCallback(async () => {
    if (isHost || !roomId || !room?.hostId || room.sourceType !== 'local_file') return
    setStreamError(null)
    await fetch(`/api/entertainment/rooms/${roomId}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toUserId: room.hostId,
        type: 'request-stream',
        payload: { requestedAt: Date.now() },
      }),
    }).catch(() => {})
  }, [isHost, roomId, room?.hostId, room?.sourceType])

  const handleReconnectStream = useCallback(async () => {
    setStreamError(null)
    for (const pc of moviePeersRef.current.values()) {
      pc.close()
    }
    moviePeersRef.current.clear()
    pendingMovieIceRef.current.clear()
    setTelemetry((t) => ({
      ...t,
      buffering: true,
      reconnectAttempts: t.reconnectAttempts + 1,
    }))
    try {
      const rtcRes = await fetch('/api/entertainment/rtc-config', { cache: 'no-store' })
      if (rtcRes.ok) {
        const cfg = await rtcRes.json().catch(() => null)
        if (cfg?.iceServers) {
          setRtcConfig({
            iceServers: cfg.iceServers,
            iceCandidatePoolSize: 4,
            iceTransportPolicy: 'all',
          })
        }
        if (typeof cfg?.hasTurn === 'boolean') setHasTurnConfig(cfg.hasTurn)
      }
    } catch {
      // ignore rtc-config refresh failure
    }
    await requestHostStream()
  }, [requestHostStream])

  useEffect(() => {
    if (transportMode === 'sfu') return
    if (isHost || loading || room?.sourceType !== 'local_file') return
    void requestHostStream()
    const retryTimer = setInterval(() => {
      if (!incomingMovieStream || incomingMovieStream.getTracks().length === 0) {
        void requestHostStream()
      }
    }, 4000)
    return () => clearInterval(retryTimer)
  }, [transportMode, isHost, loading, room?.sourceType, incomingMovieStream, requestHostStream])

  // Voice/Video A/V Peer Connection helper
  const getOrCreatePeer = useCallback(
    (peerUserId: string) => {
      const existing = peersRef.current.get(peerUserId)
      if (existing) return existing

      const pc = new RTCPeerConnection(rtcConfig)
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current)
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && roomId) {
          void fetch(`/api/entertainment/rooms/${roomId}/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toUserId: peerUserId,
              type: 'ice-candidate',
              payload: ev.candidate,
            }),
          })
        }
      }

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] ?? new MediaStream([ev.track])
        setRemoteStreams((prev) => ({ ...prev, [peerUserId]: stream }))
        setAvState('connected')
        setAvError(null)
      }

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'checking') {
          setAvState('connecting')
        } else if (
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed'
        ) {
          setAvState('connected')
          setAvError(null)
        } else if (pc.iceConnectionState === 'disconnected') {
          setAvState('reconnecting')
          try {
            pc.restartIce?.()
          } catch {
            // ignore
          }
        }
      }

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connecting') {
          setAvState('connecting')
        } else if (pc.connectionState === 'connected') {
          setAvState('connected')
          setAvError(null)
        } else if (pc.connectionState === 'disconnected') {
          setAvState('reconnecting')
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          peersRef.current.delete(peerUserId)
          pendingAvIceRef.current.delete(peerUserId)
          setRemoteStreams((prev) => {
            const next = { ...prev }
            delete next[peerUserId]
            return next
          })
          if (pc.connectionState === 'failed') {
            setAvState('reconnecting')
          }
        }
      }

      peersRef.current.set(peerUserId, pc)
      return pc
    },
    [roomId, rtcConfig],
  )

  // Poll WebRTC signals (both A/V chat & Host Movie Stream)
  useEffect(() => {
    if (!roomId || !myUserId || loading) return

    const pollSignals = async () => {
      try {
        const res = await fetch(`/api/entertainment/rooms/${roomId}/signal`, { cache: 'no-store' })
        if (!res.ok) return
        const d = await res.json()
        const signals: Array<{
          fromUserId: string
          type:
            | 'offer'
            | 'answer'
            | 'ice-candidate'
            | 'media-state'
            | 'stream-offer'
            | 'stream-answer'
            | 'stream-ice'
            | 'request-stream'
          payload: unknown
        }> = d.signals ?? []

        for (const sig of signals) {
          if (sig.type === 'request-stream' && isHost) {
            const existingPc = moviePeersRef.current.get(sig.fromUserId)
            const needsNewPc =
              !existingPc ||
              existingPc.connectionState === 'failed' ||
              existingPc.connectionState === 'closed' ||
              existingPc.iceConnectionState === 'failed'
            await streamMovieToParticipant(sig.fromUserId, needsNewPc)
            continue
          }

          if (sig.type === 'stream-offer' && !isHost) {
            console.info('[ViewerRTC] Offer received', { fromUserId: sig.fromUserId })
            setStreamError(null)
            setTelemetry((t) => ({ ...t, sdpStatus: 'offer-received' }))
            const existing = moviePeersRef.current.get(sig.fromUserId)
            if (existing) existing.close()
            pendingMovieIceRef.current.delete(sig.fromUserId)
            remoteMovieStreamRef.current = new MediaStream()

            const pc = new RTCPeerConnection(rtcConfig)
            let checkingStallTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
              if (
                pc.iceConnectionState === 'checking' ||
                pc.iceConnectionState === 'new'
              ) {
                if (hasTurnConfig) {
                  setTelemetry((t) => ({ ...t, reconnectAttempts: t.reconnectAttempts + 1 }))
                  setRtcConfig((prev) => ({ ...prev, iceTransportPolicy: 'relay' }))
                  void requestHostStream()
                } else {
                  setStreamError(
                    'Direct P2P timed out across networks (ICE: checking). Configure a TURN relay on the server.',
                  )
                }
              }
            }, 10000)

            pc.onicegatheringstatechange = () => {
              setTelemetry((t) => ({ ...t, iceGatheringState: pc.iceGatheringState }))
            }
            pc.onicecandidate = (ev) => {
              if (ev.candidate) {
                void fetch(`/api/entertainment/rooms/${roomId}/signal`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    toUserId: sig.fromUserId,
                    type: 'stream-ice',
                    payload: ev.candidate,
                  }),
                })
              }
            }
            pc.onconnectionstatechange = () => {
              setTelemetry((t) => ({ ...t, pcState: pc.connectionState }))
              if (pc.connectionState === 'connected') {
                setTelemetry((t) => ({ ...t, sdpStatus: 'completed' }))
              }
            }
            pc.oniceconnectionstatechange = () => {
              console.info('[ViewerRTC] ICE connection state', { state: pc.iceConnectionState })
              setTelemetry((t) => ({ ...t, iceState: pc.iceConnectionState }))
              if (
                pc.iceConnectionState === 'connected' ||
                pc.iceConnectionState === 'completed'
              ) {
                if (checkingStallTimer) {
                  clearTimeout(checkingStallTimer)
                  checkingStallTimer = null
                }
              } else if (pc.iceConnectionState === 'disconnected') {
                setTelemetry((t) => ({
                  ...t,
                  buffering: true,
                  reconnectAttempts: t.reconnectAttempts + 1,
                }))
                try {
                  pc.restartIce?.()
                } catch {
                  // ignore
                }
              } else if (pc.iceConnectionState === 'failed') {
                if (checkingStallTimer) {
                  clearTimeout(checkingStallTimer)
                  checkingStallTimer = null
                }
                setTelemetry((t) => ({ ...t, reconnectAttempts: t.reconnectAttempts + 1 }))
                void fetch('/api/entertainment/rtc-config', { cache: 'no-store' })
                  .then((r) => (r.ok ? r.json() : null))
                  .then((cfg) => {
                    if (cfg?.iceServers) setRtcConfig({ iceServers: cfg.iceServers })
                  })
                  .catch(() => {})
                  .finally(() => {
                    setStreamError(
                      'Peer connection failed (restrictive network). Click Reconnect Stream.',
                    )
                  })
              }
            }
            pc.ontrack = (ev) => {
              console.info('[ViewerRTC] ontrack fired', {
                kind: ev.track.kind,
                readyState: ev.track.readyState,
                enabled: ev.track.enabled,
                muted: ev.track.muted,
              })
              if (!remoteMovieStreamRef.current) {
                remoteMovieStreamRef.current = new MediaStream()
              }
              const target = remoteMovieStreamRef.current
              if (!target.getTracks().some((t) => t.id === ev.track.id)) {
                target.addTrack(ev.track)
              }
              ev.track.onmute = () => setTelemetry((t) => ({ ...t, buffering: true }))
              ev.track.onunmute = () => setTelemetry((t) => ({ ...t, buffering: false }))
              ev.track.onended = () =>
                setTelemetry((t) => ({
                  ...t,
                  buffering: true,
                  streamActive: target.active,
                  receivedTrackCount: target.getTracks().filter((tr) => tr.readyState === 'live').length,
                }))
              target.onremovetrack = () =>
                setTelemetry((t) => ({
                  ...t,
                  streamActive: target.active,
                  receivedTrackCount: target.getTracks().length,
                }))

              setIncomingMovieStream(target)
              setTelemetry((t) => ({
                ...t,
                remoteStreamId: target.id,
                streamActive: target.active,
                receivedTrackCount: target.getTracks().length,
              }))
            }

            moviePeersRef.current.set(sig.fromUserId, pc)
            await pc.setRemoteDescription(
              new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit),
            )
            await flushMovieIce(sig.fromUserId, pc)
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            await fetch(`/api/entertainment/rooms/${roomId}/signal`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                toUserId: sig.fromUserId,
                type: 'stream-answer',
                payload: answer,
              }),
            })
            setTelemetry((t) => ({ ...t, sdpStatus: 'answer-sent', pcState: pc.connectionState }))
            console.info('[ViewerRTC] Answer sent', { toUserId: sig.fromUserId })
            continue
          }

          if (sig.type === 'stream-answer' && isHost) {
            const pc = moviePeersRef.current.get(sig.fromUserId)
            if (pc) {
              await pc.setRemoteDescription(
                new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit),
              )
              await flushMovieIce(sig.fromUserId, pc)
              setTelemetry((t) => ({ ...t, sdpStatus: 'completed' }))
            }
            continue
          }

          if (sig.type === 'stream-ice') {
            if (!isHost) {
              console.info('[ViewerRTC] ICE candidate received', { fromUserId: sig.fromUserId })
            }
            const pc = moviePeersRef.current.get(sig.fromUserId)
            await addOrQueueMovieIce(sig.fromUserId, pc, sig.payload as RTCIceCandidateInit)
            continue
          }

          // A/V voice & video chat signaling
          const pc = getOrCreatePeer(sig.fromUserId)
          if (sig.type === 'offer') {
            await pc.setRemoteDescription(
              new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit),
            )
            const queued = pendingAvIceRef.current.get(sig.fromUserId)
            if (queued && queued.length > 0) {
              pendingAvIceRef.current.delete(sig.fromUserId)
              for (const c of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
              }
            }
            if (localStreamRef.current) {
              const existingTracks = new Set(pc.getSenders().map((s) => s.track?.id).filter(Boolean))
              for (const track of localStreamRef.current.getTracks()) {
                if (!existingTracks.has(track.id)) {
                  pc.addTrack(track, localStreamRef.current)
                }
              }
            }
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            await fetch(`/api/entertainment/rooms/${roomId}/signal`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ toUserId: sig.fromUserId, type: 'answer', payload: answer }),
            })
          } else if (sig.type === 'answer') {
            await pc.setRemoteDescription(
              new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit),
            )
            const queued = pendingAvIceRef.current.get(sig.fromUserId)
            if (queued && queued.length > 0) {
              pendingAvIceRef.current.delete(sig.fromUserId)
              for (const c of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
              }
            }
          } else if (sig.type === 'ice-candidate') {
            const candidate = sig.payload as RTCIceCandidateInit
            if (pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {})
            } else {
              const arr = pendingAvIceRef.current.get(sig.fromUserId) ?? []
              arr.push(candidate)
              pendingAvIceRef.current.set(sig.fromUserId, arr)
            }
          }
        }
      } catch {
        // ignore
      }
    }

    const timer = setInterval(() => void pollSignals(), 900)
    return () => clearInterval(timer)
  }, [
    roomId,
    myUserId,
    loading,
    isHost,
    rtcConfig,
    getOrCreatePeer,
    streamMovieToParticipant,
    addOrQueueMovieIce,
    flushMovieIce,
  ])

  // WebRTC stats & adaptive bitrate monitoring every 2.5s
  useEffect(() => {
    if (room?.sourceType !== 'local_file') return
    const timer = setInterval(async () => {
      const peers = Array.from(moviePeersRef.current.values())
      if (peers.length === 0) return

      let maxRttMs: number | null = null
      let lossPct: number | null = null
      let outBitrateKbps: number | null = null
      let bytesReceived = 0
      let framesReceived = 0
      let framesDecoded = 0
      let candidateType: StreamTelemetry['candidateType'] = null
      let activeLocalCandidateId: string | null = null
      let activeRemoteCandidateId: string | null = null
      const candidateTypes = new Map<string, StreamTelemetry['candidateType']>()

      try {
        const stats = await peers[0].getStats()
        stats.forEach((report) => {
          if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
            const cType = report.candidateType as StreamTelemetry['candidateType'] | undefined
            if (cType) candidateTypes.set(report.id, cType)
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (report.nominated || !activeLocalCandidateId) {
              activeLocalCandidateId = report.localCandidateId ?? null
              activeRemoteCandidateId = report.remoteCandidateId ?? null
            }
            if (typeof report.currentRoundTripTime === 'number') {
              maxRttMs = Math.round(report.currentRoundTripTime * 1000)
            }
            if (typeof report.availableOutgoingBitrate === 'number') {
              outBitrateKbps = Math.round(report.availableOutgoingBitrate / 1000)
            }
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            const lost = Number(report.packetsLost ?? 0)
            const recv = Number(report.packetsReceived ?? 0)
            bytesReceived = Number(report.bytesReceived ?? 0)
            framesReceived = Number(report.framesReceived ?? 0)
            framesDecoded = Number(report.framesDecoded ?? 0)
            if (lost + recv > 0) {
              lossPct = Math.round((lost / (lost + recv)) * 1000) / 10
            }
          }
        })

        const remoteType = activeRemoteCandidateId
          ? candidateTypes.get(activeRemoteCandidateId) ?? null
          : null
        const localType = activeLocalCandidateId
          ? candidateTypes.get(activeLocalCandidateId) ?? null
          : null
        candidateType =
          remoteType === 'relay' || localType === 'relay'
            ? 'relay'
            : remoteType || localType
        const selectedPair =
          localType && remoteType ? `${localType} -> ${remoteType}` : null
        const connectionType: StreamTelemetry['connectionType'] =
          candidateType === 'relay' ? 'relay' : candidateType ? 'direct' : null
        const activeStream = isHost ? hostMovieStreamRef.current : incomingMovieStream
        const audioTracks = activeStream?.getAudioTracks() ?? []
        const audioTrackStatus =
          audioTracks.length === 0
            ? 'none'
            : audioTracks
                .map((t) => `${t.readyState}${t.muted ? ' (muted)' : ''}`)
                .join(', ')

        const v = videoRef.current
        const vw = v?.videoWidth ?? 0
        const vh = v?.videoHeight ?? 0
        const vReady = v?.readyState ?? 0
        const vNet = v?.networkState ?? 0
        const decodedOk = framesDecoded > 0 || (vw > 0 && vReady >= 2)

        let bandwidthWarning: string | null = null
        if (isHost && outBitrateKbps !== null && outBitrateKbps < 1200) {
          bandwidthWarning = `Low upload bandwidth (${outBitrateKbps} kbps) — stream quality adapted.`
          for (const pc of peers) {
            for (const sender of pc.getSenders()) {
              if (sender.track?.kind === 'video') {
                const params = sender.getParameters()
                if (!params.encodings || params.encodings.length === 0) {
                  params.encodings = [{}]
                }
                params.encodings[0].maxBitrate = 800_000
                params.encodings[0].scaleResolutionDownBy = 1.5
                void sender.setParameters(params).catch(() => {})
              }
            }
          }
        }

        // Never report 'good' on viewer just because ICE succeeded when no frames are decoded
        const quality: StreamTelemetry['quality'] =
          !isHost && !decodedOk
            ? 'idle'
            : (lossPct !== null && lossPct > 5) || (maxRttMs !== null && maxRttMs > 300)
              ? 'poor'
              : (lossPct !== null && lossPct > 1.5) || (maxRttMs !== null && maxRttMs > 120)
                ? 'fair'
                : 'good'

        setTelemetry((prev) => ({
          ...prev,
          quality,
          rttMs: maxRttMs,
          packetLossPct: lossPct,
          bitrateKbps: outBitrateKbps,
          bandwidthWarning,
          candidateType: candidateType ?? prev.candidateType,
          selectedPair: selectedPair ?? prev.selectedPair,
          connectionType: connectionType ?? prev.connectionType,
          audioTrackStatus,
          bytesReceived,
          framesReceived,
          framesDecoded,
          videoWidth: vw,
          videoHeight: vh,
          videoReadyState: vReady,
          networkState: vNet,
          hasDecodedFrames: decodedOk,
        }))
      } catch {
        // ignore stats errors
      }
    }, 2500)

    return () => clearInterval(timer)
  }, [isHost, room?.sourceType])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (localBlobUrlRef.current) URL.revokeObjectURL(localBlobUrlRef.current)
      if (hostMovieStreamRef.current) {
        for (const t of hostMovieStreamRef.current.getTracks()) t.stop()
      }
      for (const pc of moviePeersRef.current.values()) pc.close()
      moviePeersRef.current.clear()
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop()
      }
      for (const pc of peersRef.current.values()) pc.close()
      peersRef.current.clear()
    }
  }, [])

  // Capture host <video> playback into MediaStream and publish to all participants
  const ensureHostStreamPublished = useCallback(
    async (forceNewCapture = false) => {
      if (!isHost || room?.sourceType !== 'local_file') return
      const video = videoRef.current as
        | (HTMLVideoElement & {
            captureStream?: () => MediaStream
            mozCaptureStream?: () => MediaStream
          })
        | null
      if (!video) return

      const currentVideoTracks = hostMovieStreamRef.current?.getVideoTracks() ?? []
      if (!forceNewCapture && currentVideoTracks.some((t) => t.readyState === 'live')) {
        return
      }

      try {
        if (video.readyState < 1 || video.videoWidth === 0) {
          // Wait for metadata / first decoded frame before capturing
          return
        }
        const captured = video.captureStream?.() ?? video.mozCaptureStream?.()
        if (!captured) {
          const msg =
            'Your browser does not support capturing local video playback for WebRTC streaming.'
          setStreamError(msg)
          error(msg)
          return
        }
        const videoTracks = captured.getVideoTracks()
        if (videoTracks.length === 0) {
          // Video hasn't decoded a frame yet; will retry on canplay/playing
          return
        }

        hostMovieStreamRef.current = captured
        const trackSummary = captured
          .getTracks()
          .map((t) => `${t.kind}:${t.readyState}`)
          .join(', ')
        setTelemetry((t) => ({ ...t, hostTrackStatus: trackSummary || 'none' }))
        console.info('[HostRTC] Local video ready', {
          streamId: captured.id,
          videoTracks: videoTracks.map((t) => `${t.label}:${t.readyState}`),
          audioTracks: captured.getAudioTracks().map((t) => `${t.label}:${t.readyState}`),
        })

        if (transportMode === 'sfu' && livekitRoomRef.current) {
          const lkRoom = livekitRoomRef.current
          if (forceNewCapture) {
            for (const pub of lkRoom.localParticipant.trackPublications.values()) {
              if (pub.track) {
                await lkRoom.localParticipant.unpublishTrack(pub.track).catch(() => {})
              }
            }
          }
          for (const track of captured.getTracks()) {
            await lkRoom.localParticipant
              .publishTrack(track, {
                name: track.kind === 'video' ? 'movie-video' : 'movie-audio',
                simulcast: track.kind === 'video',
              })
              .catch(() => {})
          }
          setTelemetry((t) => ({ ...t, sdpStatus: 'completed' }))
          console.info('[SFU-Host] Published movie tracks to SFU')
        } else {
          for (const p of room?.participants ?? []) {
            if (p.userId !== myUserId) {
              void streamMovieToParticipant(p.userId, forceNewCapture)
            }
          }
        }
      } catch (err) {
        console.error('[HostRTC] captureStream failed', {
          message: err instanceof Error ? err.message : String(err),
        })
        error('Unable to capture video stream from local player.')
      }
    },
    [isHost, room?.sourceType, room?.participants, myUserId, streamMovieToParticipant, transportMode, error],
  )

  async function registerHostFile(fileName: string, fileSize: number, sha256?: string) {
    if (!roomId || !isHost) return
    const res = await fetch(`/api/entertainment/rooms/${roomId}/local-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName, fileSize, ...(sha256 ? { sha256 } : {}) }),
    })
    if (res.ok) {
      const d = await res.json()
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              localFile: d.localFile ?? prev.localFile,
              movieTitle: fileName,
            }
          : prev,
      )
      success('Local movie ready! Press Play to stream live to participants.')
    }
  }

  const handleStopScreenShare = useCallback(async () => {
    if (hostMovieStreamRef.current) {
      for (const track of hostMovieStreamRef.current.getTracks()) {
        track.onended = null
        track.stop()
      }
      hostMovieStreamRef.current = null
    }
    if (transportMode === 'sfu' && livekitRoomRef.current) {
      for (const pub of livekitRoomRef.current.localParticipant.trackPublications.values()) {
        if (pub.track) {
          await livekitRoomRef.current.localParticipant.unpublishTrack(pub.track).catch(() => {})
        }
      }
    }
    for (const pc of moviePeersRef.current.values()) {
      pc.close()
    }
    moviePeersRef.current.clear()
    pendingMovieIceRef.current.clear()
    if (videoRef.current && videoRef.current.srcObject) {
      videoRef.current.srcObject = null
    }
    setScreenShareActive(false)
    setScreenShareLabel(null)
    setScreenShareAudioStatus('none')
    setTelemetry((t) => ({
      ...t,
      hostTrackStatus: 'none',
      audioTrackStatus: 'none',
    }))
    if (roomId && isHost) {
      await fetch(`/api/entertainment/rooms/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop_screen_share' }),
      }).catch(() => {})
    }
  }, [isHost, roomId, transportMode])

  const handleStartScreenShare = useCallback(async () => {
    if (!isHost || !roomId) return
    setStreamError(null)

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      const msg =
        'Screen sharing requires a secure HTTPS connection (or localhost). Please open LifeFlow over HTTPS.'
      setStreamError(msg)
      error(msg)
      return
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      const msg =
        'Screen and system-audio capture is only supported on desktop browsers and the LifeFlow Windows Desktop app.'
      setStreamError(msg)
      error(msg)
      return
    }

    try {
      setLoadingFile(true)
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: true,
        })
      } catch (audioErr) {
        const errName = audioErr instanceof Error ? audioErr.name : ''
        if (errName === 'NotAllowedError' || errName === 'AbortError') {
          throw audioErr
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: false,
        })
      }

      const videoTrack = stream.getVideoTracks()[0]
      if (!videoTrack) {
        for (const t of stream.getTracks()) t.stop()
        setStreamError('No video track was captured from the selected screen or window.')
        return
      }

      if (hostMovieStreamRef.current) {
        for (const t of hostMovieStreamRef.current.getTracks()) {
          t.onended = null
          t.stop()
        }
      }
      hostMovieStreamRef.current = stream
      const audioTracks = stream.getAudioTracks()
      const hasSysAudio = audioTracks.length > 0
      const label = videoTrack.label || 'Shared Screen'

      setScreenShareActive(true)
      setScreenShareLabel(label)
      setScreenShareAudioStatus(hasSysAudio ? 'system-audio' : 'video-only')

      const trackSummary = stream
        .getTracks()
        .map((t) => `${t.kind}:${t.readyState}`)
        .join(', ')
      setTelemetry((t) => ({
        ...t,
        hostTrackStatus: trackSummary || 'none',
        audioTrackStatus: hasSysAudio ? 'system-audio (live)' : 'none (video only)',
      }))

      videoTrack.onended = () => {
        void handleStopScreenShare()
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.muted = true
        void videoRef.current.play().catch(() => {})
      }

      await fetch(`/api/entertainment/rooms/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'start_screen_share',
          movieTitle: `Screen Share: ${label}`,
        }),
      })

      if (transportMode === 'sfu' && livekitRoomRef.current) {
        const lkRoom = livekitRoomRef.current
        for (const pub of lkRoom.localParticipant.trackPublications.values()) {
          if (pub.track) {
            await lkRoom.localParticipant.unpublishTrack(pub.track).catch(() => {})
          }
        }
        for (const track of stream.getTracks()) {
          await lkRoom.localParticipant
            .publishTrack(track, {
              name: track.kind === 'video' ? 'movie-video' : 'movie-audio',
              simulcast: track.kind === 'video',
            })
            .catch(() => {})
        }
      } else {
        for (const p of room?.participants ?? []) {
          if (p.userId === myUserId) continue
          await streamMovieToParticipant(p.userId, true)
        }
      }

      success(
        hasSysAudio
          ? 'Screen sharing started with system audio!'
          : 'Screen sharing started (video only — share a tab or check "Share system audio" for audio).',
      )
    } catch (shareErr) {
      const errName = shareErr instanceof Error ? shareErr.name : ''
      if (errName === 'NotAllowedError') {
        const msg =
          'Screen sharing permission was cancelled or denied. Allow screen capture in your browser or OS settings.'
        setStreamError(msg)
        error(msg)
      } else if (errName === 'NotFoundError') {
        const msg = 'No screen or window source was available to capture.'
        setStreamError(msg)
        error(msg)
      } else if (errName === 'NotReadableError') {
        const msg = 'Unable to capture the selected window. Try sharing your entire screen or another window.'
        setStreamError(msg)
        error(msg)
      } else {
        const msg =
          shareErr instanceof Error && shareErr.message
            ? shareErr.message
            : 'Could not start screen sharing.'
        setStreamError(msg)
        error(msg)
      }
    } finally {
      setLoadingFile(false)
    }
  }, [
    isHost,
    roomId,
    room?.participants,
    myUserId,
    transportMode,
    streamMovieToParticipant,
    handleStopScreenShare,
    error,
    success,
  ])

  async function handleSelectLocalMovie() {
    if (!isHost) return
    const desktopBridge = getElectronDesktopBridge()
    if (desktopBridge?.entertainment?.selectLocalMovie) {
      try {
        setLoadingFile(true)
        const result = await desktopBridge.entertainment.selectLocalMovie()
        if (
          result.canceled ||
          !result.localStreamUrl ||
          !result.fileName ||
          !result.fileSize ||
          !result.sha256
        ) {
          return
        }
        hostMovieStreamRef.current = null
        setHostLocalUrl(result.localStreamUrl)
        setHostFileName(result.fileName)
        await registerHostFile(result.fileName, result.fileSize, result.sha256)
      } catch {
        error('Could not open Windows file picker.')
      } finally {
        setLoadingFile(false)
      }
      return
    }
    fileInputRef.current?.click()
  }

  async function handleBrowserFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !isHost) return

    if (localBlobUrlRef.current) URL.revokeObjectURL(localBlobUrlRef.current)
    const url = URL.createObjectURL(file)
    localBlobUrlRef.current = url
    hostMovieStreamRef.current = null
    setHostLocalUrl(url)
    setHostFileName(file.name)

    try {
      setLoadingFile(true)
      await registerHostFile(file.name, file.size)
    } catch {
      error('Could not register selected video file.')
    } finally {
      setLoadingFile(false)
    }
  }

  async function toggleMedia(kind: 'mic' | 'cam') {
    const nextMic = kind === 'mic' ? !micOn : micOn
    const nextCam = kind === 'cam' ? !camOn : camOn
    setAvError(null)

    try {
      if (nextMic || nextCam) {
        if (typeof window !== 'undefined' && !window.isSecureContext) {
          const msg =
            'Microphone and camera require a secure HTTPS connection (or localhost). Please open LifeFlow over HTTPS.'
          setAvState('permission-required')
          setAvError(msg)
          error(msg)
          return
        }

        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          const msg = 'Your browser does not support camera or microphone access.'
          setAvState('device-unavailable')
          setAvError(msg)
          error(msg)
          return
        }

        if (navigator.permissions?.query) {
          try {
            if (nextMic) {
              const micPerm = await navigator.permissions.query({
                name: 'microphone' as PermissionName,
              })
              if (micPerm.state === 'denied') {
                const msg =
                  'Microphone permission is blocked. Allow microphone access in your browser or OS settings and try again.'
                setAvState('permission-required')
                setAvError(msg)
                error(msg)
                return
              }
            }
            if (nextCam) {
              const camPerm = await navigator.permissions.query({
                name: 'camera' as PermissionName,
              })
              if (camPerm.state === 'denied') {
                const msg =
                  'Camera permission is blocked. Allow camera access in your browser or OS settings and try again.'
                setAvState('permission-required')
                setAvError(msg)
                error(msg)
                return
              }
            }
          } catch {
            // Some browsers do not support permissions.query for camera/microphone; fall through to getUserMedia
          }
        }

        setAvState('connecting')
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: nextMic,
          video: nextCam,
        })
        if (localStreamRef.current) {
          for (const t of localStreamRef.current.getTracks()) t.stop()
        }
        localStreamRef.current = stream
        if (localVideoRef.current) localVideoRef.current.srcObject = stream

        for (const p of room?.participants ?? []) {
          if (p.userId === myUserId) continue
          const pc = getOrCreatePeer(p.userId)
          for (const sender of pc.getSenders()) pc.removeTrack(sender)
          for (const track of stream.getTracks()) pc.addTrack(track, stream)
          const offer = await pc.createOffer()
          await pc.setLocalDescription(offer)
          await fetch(`/api/entertainment/rooms/${roomId}/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ toUserId: p.userId, type: 'offer', payload: offer }),
          })
        }
        setAvState(peersRef.current.size > 0 ? 'connecting' : 'connected')
      } else {
        if (localStreamRef.current) {
          for (const t of localStreamRef.current.getTracks()) t.stop()
          localStreamRef.current = null
        }
        if (localVideoRef.current) localVideoRef.current.srcObject = null
        for (const [peerUserId, pc] of peersRef.current.entries()) {
          for (const sender of pc.getSenders()) pc.removeTrack(sender)
          if (pc.getReceivers().every((r) => !r.track || r.track.readyState === 'ended')) {
            pc.close()
            peersRef.current.delete(peerUserId)
          }
        }
        setAvState(Object.keys(remoteStreams).length > 0 ? 'connected' : 'idle')
      }

      setMicOn(nextMic)
      setCamOn(nextCam)

      await fetch(`/api/entertainment/rooms/${roomId}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ micOn: nextMic, camOn: nextCam }),
      })
    } catch (mediaErr) {
      const errName = mediaErr instanceof Error ? mediaErr.name : ''
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        const msg =
          'Microphone/camera permission denied. Allow access in your browser site settings and try again.'
        setAvState('permission-required')
        setAvError(msg)
        error(msg)
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        const msg = 'No microphone or camera device was found on this computer.'
        setAvState('device-unavailable')
        setAvError(msg)
        error(msg)
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        const msg = 'Microphone or camera is currently in use by another application.'
        setAvState('device-unavailable')
        setAvError(msg)
        error(msg)
      } else if (errName === 'OverconstrainedError') {
        const msg = 'Requested microphone/camera settings are not supported by your device.'
        setAvState('device-unavailable')
        setAvError(msg)
        error(msg)
      } else {
        const msg =
          mediaErr instanceof Error && mediaErr.message
            ? mediaErr.message
            : 'Could not access microphone/camera. Please check permissions.'
        setAvState('permission-required')
        setAvError(msg)
        error(msg)
      }
    }
  }

  async function pushHostPlayback(
    isPlaying: boolean,
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart' | 'buffering' | 'heartbeat' = isPlaying
      ? 'play'
      : 'pause',
  ) {
    if (!isHost || !videoRef.current || suppressSyncEventRef.current) return
    await fetch(`/api/entertainment/rooms/${roomId}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType,
        isPlaying,
        currentTime: videoRef.current.currentTime,
        playbackRate: videoRef.current.playbackRate,
      }),
    }).catch(() => {})
  }

  // Host periodic playback heartbeat (keeps server timestamp fresh for late joiners)
  useEffect(() => {
    if (!isHost || !roomId || !room?.playback?.isPlaying) return
    const timer = setInterval(() => {
      if (videoRef.current && !videoRef.current.paused) {
        void pushHostPlayback(true, 'heartbeat')
      }
    }, 5000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, roomId, room?.playback?.isPlaying])

  async function handlePrivacyChange(privacy: RoomState['privacy']) {
    if (!isHost || !roomId) return
    const res = await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_privacy', privacy }),
    })
    if (res.ok) {
      setRoom((prev) => (prev ? { ...prev, privacy } : prev))
      success(`Room privacy updated to ${privacy.replace('_', ' ')}`)
    }
  }

  async function sendChat(content: string, type: 'text' | 'reaction' = 'text') {
    if (!content.trim() || !roomId) return
    const res = await fetch(`/api/entertainment/rooms/${roomId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.trim(), type }),
    })
    if (res.ok) {
      const d = await res.json()
      if (d.message) {
        lastMessageTimeRef.current = d.message.createdAt
        setMessages((prev) =>
          prev.some((m) => m._id === d.message._id) ? prev : [...prev, d.message],
        )
      }
      if (d.autoLoadedRoom) {
        setRoom((prev) => (prev ? { ...prev, ...d.autoLoadedRoom } : prev))
      }
      if (type === 'text') setChatInput('')
    } else {
      const d = await res.json().catch(() => ({}))
      error(d.error || 'Could not send message.')
    }
  }

  async function openInviteModal() {
    setInviteOpen(true)
    const [friendsRes, invRes] = await Promise.all([
      fetch('/api/entertainment/friends', { cache: 'no-store' }),
      fetch(`/api/entertainment/invitations?roomId=${encodeURIComponent(roomId)}`, {
        cache: 'no-store',
      }),
    ])
    if (friendsRes.ok) {
      const d = await friendsRes.json()
      setFriends(d.friends ?? [])
    }
    if (invRes.ok) {
      const d = await invRes.json()
      const sent: Array<{ _id: string; inviteeId: string; status: string }> =
        d.sentInvitations ?? []
      setSentInvitations(sent)
      setInvitedIds(
        new Set(
          sent
            .filter((s) => s.status === 'pending' || s.status === 'accepted')
            .map((s) => s.inviteeId),
        ),
      )
    }
  }

  async function searchUsersToInvite(q: string) {
    const trimmed = q.trim()
    if (trimmed.length < 2) {
      setInviteSearchResults([])
      return
    }
    setSearchingInvites(true)
    try {
      const res = await fetch(
        `/api/entertainment/friends?q=${encodeURIComponent(trimmed)}`,
        { cache: 'no-store' },
      )
      if (res.ok) {
        const d = await res.json()
        const mapped: FriendOption[] = (d.searchResults ?? []).map(
          (u: { id: string; displayName: string; publicId: string }) => ({
            userId: u.id,
            name: u.displayName,
            publicId: u.publicId,
          }),
        )
        setInviteSearchResults(mapped)
      }
    } finally {
      setSearchingInvites(false)
    }
  }

  async function inviteFriend(inviteeId: string) {
    if (invitingId) return
    setInvitingId(inviteeId)
    try {
      const res = await fetch('/api/entertainment/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, inviteeId }),
      })
      const d = await res.json().catch(() => ({}))
      if (res.ok && d.invitation) {
        setInvitedIds((prev) => new Set(prev).add(inviteeId))
        setSentInvitations((prev) => [
          { _id: d.invitation._id, inviteeId: d.invitation.inviteeId, status: d.invitation.status },
          ...prev.filter((s) => s.inviteeId !== inviteeId),
        ])
        success('Invitation sent!')
      } else {
        error(d.error || 'Could not send invitation.')
      }
    } finally {
      setInvitingId(null)
    }
  }

  async function cancelInvitation(invitationId: string, inviteeId: string) {
    setInvitingId(inviteeId)
    try {
      const res = await fetch('/api/entertainment/invitations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationId, action: 'cancel' }),
      })
      if (res.ok) {
        setInvitedIds((prev) => {
          const next = new Set(prev)
          next.delete(inviteeId)
          return next
        })
        setSentInvitations((prev) =>
          prev.map((s) => (s._id === invitationId ? { ...s, status: 'cancelled' } : s)),
        )
        info('Invitation cancelled.')
      } else {
        const d = await res.json().catch(() => ({}))
        error(d.error || 'Could not cancel invitation.')
      }
    } finally {
      setInvitingId(null)
    }
  }

  // Track Watch Together viewing history per participant ONLY while actively watching
  useEffect(() => {
    if (!room) return
    let lastTick = 0
    const interval = setInterval(() => {
      const el = videoRef.current
      if (!el || el.paused || el.readyState < 2) {
        lastTick = 0
        return
      }
      const nowMs = Date.now()
      if (lastTick === 0) {
        lastTick = nowMs
        return
      }
      const deltaSec = Math.min(30, Math.max(0, Math.round((nowMs - lastTick) / 1000)))
      if (deltaSec < 2) return
      lastTick = nowMs

      const pos = Number.isFinite(el.currentTime) ? Math.max(0, Math.round(el.currentTime)) : 0
      const dur =
        Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : 0
      const historyMovieId =
        room.sourceType === 'local_file'
          ? room.localFile?.sha256
            ? `local:${room.localFile.sha256}`
            : `room:${room._id}`
          : room.movieId || `room:${room._id}`

      void fetch('/api/entertainment/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: historyMovieId,
          title: room.movieTitle || 'Watch Together Movie',
          posterGradient: room.posterGradient,
          streamUrl: room.sourceType === 'local_file' ? '' : room.streamUrl,
          sourceType: 'watch_together',
          roomId: room._id,
          status: 'watching',
          playbackPositionSeconds: pos,
          durationSeconds: dur,
          watchedDeltaSeconds: deltaSec,
          clientUpdatedAt: nowMs,
        }),
      }).catch(() => {})
    }, 5000)

    return () => clearInterval(interval)
  }, [room])

  async function handleRequestOrPlayYouTube(videoId: string, title: string, youtubeUrl?: string) {
    const action = isHost ? 'accept_youtube' : 'request_youtube'
    const res = await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        ...(videoId ? { videoId } : {}),
        ...(youtubeUrl ? { youtubeUrl } : {}),
        title,
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not process YouTube video.')
      return
    }
    if (isHost) {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              sourceType: 'youtube',
              movieTitle: d.youtube?.title ?? title,
              youtube: d.youtube,
              playback: d.playback ?? prev.playback,
              youtubeRequests: d.youtubeRequests ?? prev.youtubeRequests,
            }
          : prev,
      )
      success(`Loaded "${title}" in shared YouTube player`)
    } else {
      setRoom((prev) =>
        prev ? { ...prev, youtubeRequests: d.youtubeRequests ?? prev.youtubeRequests } : prev,
      )
      success(`Requested "${title}" — waiting for host approval`)
    }
  }

  async function handleHostYouTubeDecision(requestId: string, accept: boolean) {
    const res = await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: accept ? 'accept_youtube' : 'reject_youtube',
        requestId,
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not update YouTube request.')
      return
    }
    setRoom((prev) =>
      prev
        ? {
            ...prev,
            ...(accept
              ? {
                  sourceType: 'youtube',
                  movieTitle: d.youtube?.title ?? prev.movieTitle,
                  youtube: d.youtube ?? prev.youtube,
                  playback: d.playback ?? prev.playback,
                }
              : {}),
            youtubeRequests: d.youtubeRequests ?? prev.youtubeRequests,
          }
        : prev,
    )
  }

  async function handleToggleSharedControl() {
    if (!isHost || !room) return
    const next = !room.allowSharedControl
    const res = await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_shared_control', allowSharedControl: next }),
    })
    if (res.ok) {
      setRoom((prev) => (prev ? { ...prev, allowSharedControl: next } : prev))
      success(next ? 'Shared YouTube playback control enabled' : 'Host-only playback control restored')
    }
  }

  async function handleSwitchToLocal() {
    if (!isHost) return
    const res = await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'switch_to_local' }),
    })
    if (res.ok) {
      const d = await res.json()
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              sourceType: 'local_file',
              playback: d.playback ?? prev.playback,
            }
          : prev,
      )
      info('Switched back to Host Local Movie source')
    }
  }

  async function handleYouTubeSyncControl(payload: {
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart'
    isPlaying: boolean
    currentTime: number
    playbackRate: number
  }) {
    const res = await fetch(`/api/entertainment/rooms/${roomId}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      const d = await res.json()
      if (typeof d.playback?.seq === 'number') {
        lastAppliedSeqRef.current = Math.max(lastAppliedSeqRef.current, d.playback.seq)
      }
      setRoom((prev) => (prev ? { ...prev, playback: d.playback ?? prev.playback } : prev))
    }
  }

  async function handleLeaveOrClose(closeForAll: boolean) {
    await fetch(`/api/entertainment/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: closeForAll ? 'close' : 'leave' }),
    }).catch(() => {})
    router.push('/entertainment/rooms')
  }

  if (loading || !room) {
    return <div className="h-[70vh] rounded-2xl glass animate-pulse" />
  }

  const isLocalRoom = room.sourceType === 'local_file' || room.sourceType === 'screen_share'
  const isYouTubeRoom = room.sourceType === 'youtube' && Boolean(room.youtube?.videoId)
  const canControlYouTube = isHost || Boolean(room.allowSharedControl)
  const pendingYouTubeRequests = (room.youtubeRequests ?? []).filter((r) => r.status === 'pending')
  const hasRemoteStream = Boolean(incomingMovieStream && incomingMovieStream.getTracks().length > 0)

  return (
    <div className="space-y-4 pb-8 min-w-0">
      {isHost && (
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4,video/webm,video/ogg,video/*"
          onChange={(e) => void handleBrowserFileChosen(e)}
          className="hidden"
        />
      )}

      {/* Room Header */}
      <GlassCard padding="sm" className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {room.name}
            </h1>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.roomCode)
                success(`Copied room code ${room.roomCode}`)
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-mono font-semibold cursor-pointer"
              style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
              title="Copy room code"
            >
              <span>{room.roomCode}</span>
              <Copy size={11} />
            </button>

            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  void navigator.clipboard?.writeText(window.location.href)
                  success('Copied room invitation link!')
                }
              }}
              className="glass-subtle inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-medium cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Link2 size={11} /> Copy Link
            </button>

            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
              style={{
                background:
                  isYouTubeRoom && youtubeHealth === 'error'
                    ? 'var(--danger-dim)'
                    : connectionStatus === 'connected'
                      ? 'var(--success-dim)'
                      : 'var(--warning-dim)',
                color:
                  isYouTubeRoom && youtubeHealth === 'error'
                    ? 'var(--danger-text)'
                    : connectionStatus === 'connected'
                      ? 'var(--success-text)'
                      : 'var(--warning-text)',
              }}
            >
              <Wifi size={11} />
              {isYouTubeRoom && youtubeHealth === 'error'
                ? 'Player Error'
                : isLocalRoom
                  ? streamError || telemetry.iceState === 'failed' || telemetry.pcState === 'failed'
                    ? 'Media Failed'
                    : isHost
                      ? hostMovieStreamRef.current
                        ? 'Media Live'
                        : 'Waiting for Media'
                      : telemetry.hasDecodedFrames
                        ? 'Media Live'
                        : telemetry.iceState === 'checking' || telemetry.pcState === 'connecting'
                          ? 'Connecting Media…'
                          : 'Waiting for Media'
                  : connectionStatus === 'connected'
                    ? 'Live Sync'
                    : connectionStatus === 'connecting'
                      ? 'Connecting…'
                      : 'Reconnecting…'}
            </span>

            {isLocalRoom && telemetry.quality !== 'idle' && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize"
                style={{
                  background:
                    telemetry.quality === 'good'
                      ? 'var(--success-dim)'
                      : telemetry.quality === 'fair'
                        ? 'var(--warning-dim)'
                        : 'var(--danger-dim)',
                  color:
                    telemetry.quality === 'good'
                      ? 'var(--success-text)'
                      : telemetry.quality === 'fair'
                        ? 'var(--warning-text)'
                        : 'var(--danger-text)',
                }}
              >
                Stream: {telemetry.quality}
                {telemetry.rttMs !== null ? ` (${telemetry.rttMs}ms)` : ''}
              </span>
            )}
          </div>
          <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
            {isYouTubeRoom ? 'YouTube Watch Together' : isLocalRoom ? 'Host Screen Share' : 'Playing'}:{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{room.movieTitle}</strong> •{' '}
            {isYouTubeRoom
              ? canControlYouTube
                ? isHost
                  ? 'Host (Playback Controller)'
                  : 'Shared Control Enabled'
                : 'Viewer (Read-Only)'
              : isHost
                ? 'Host (Playback Controller)'
                : 'Viewer (Read-Only)'}{' '}
            • Seq #{room.playback.seq ?? 0}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isHost && (
            <div className="flex items-center gap-1.5">
              <Shield size={13} style={{ color: 'var(--text-muted)' }} />
              <select
                value={room.privacy}
                onChange={(e) => void handlePrivacyChange(e.target.value as RoomState['privacy'])}
                className="glass-input px-2.5 py-1.5 rounded-lg text-xs"
                aria-label="Room privacy"
              >
                <option value="private">Private</option>
                <option value="friends">Friends</option>
                <option value="invite_only">Invite Only</option>
                <option value="public">Public</option>
              </select>
            </div>
          )}

          <GlassButton
            variant={micOn ? 'success' : 'secondary'}
            size="xs"
            onClick={() => void toggleMedia('mic')}
            icon={micOn ? <Mic size={13} /> : <MicOff size={13} />}
          >
            {micOn ? 'Mic On' : 'Mic'}
          </GlassButton>

          <GlassButton
            variant={camOn ? 'success' : 'secondary'}
            size="xs"
            onClick={() => void toggleMedia('cam')}
            icon={camOn ? <Video size={13} /> : <VideoOff size={13} />}
          >
            {camOn ? 'Cam On' : 'Cam'}
          </GlassButton>

          <GlassButton
            variant="primary"
            size="xs"
            onClick={() => void openInviteModal()}
            icon={<UserPlus size={13} />}
          >
            Invite
          </GlassButton>

          {isHost ? (
            <GlassButton
              variant="danger"
              size="xs"
              onClick={() => void handleLeaveOrClose(true)}
              icon={<Power size={13} />}
            >
              End
            </GlassButton>
          ) : (
            <GlassButton
              variant="secondary"
              size="xs"
              onClick={() => void handleLeaveOrClose(false)}
              icon={<LogOut size={13} />}
            >
              Leave
            </GlassButton>
          )}
        </div>
      </GlassCard>

      {/* Host Pending YouTube Requests & Source Controls */}
      {isHost && (pendingYouTubeRequests.length > 0 || isYouTubeRoom) && (
        <GlassCard padding="sm" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
              YouTube Watch Together Controls
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {isYouTubeRoom && (
                <>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void handleToggleSharedControl()}
                  >
                    Shared Control: {room.allowSharedControl ? 'On' : 'Off'}
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void handleSwitchToLocal()}
                    icon={<FolderOpen size={12} />}
                  >
                    Switch to Local Movie
                  </GlassButton>
                </>
              )}
            </div>
          </div>

          {pendingYouTubeRequests.map((reqItem) => (
            <div
              key={reqItem.requestId}
              className="glass-subtle rounded-xl p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {reqItem.thumbnailUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={reqItem.thumbnailUrl}
                    alt={reqItem.title}
                    className="w-16 h-10 rounded-lg object-cover shrink-0 bg-black"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {reqItem.title}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Requested by {reqItem.requestedByName}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <GlassButton
                  variant="primary"
                  size="xs"
                  onClick={() => void handleHostYouTubeDecision(reqItem.requestId, true)}
                >
                  Accept &amp; Play
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => void handleHostYouTubeDecision(reqItem.requestId, false)}
                >
                  Reject
                </GlassButton>
              </div>
            </div>
          ))}
        </GlassCard>
      )}

      {/* Host-only Screen Sharing Banner */}
      {isLocalRoom && !isYouTubeRoom && (
        <GlassCard padding="sm" className="space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Monitor size={15} style={{ color: 'var(--accent)' }} />
                <span>
                  {isHost
                    ? screenShareActive
                      ? `Sharing Screen: ${screenShareLabel || 'Active'}`
                      : 'Host Screen & Movie Player Sharing'
                    : `Live Screen Share from ${room.participants.find((p) => p.userId === room.hostId)?.name || 'Host'}`}
                </span>
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {isHost
                  ? 'Share your VLC, Windows Media Player, or browser video window with system audio over WebRTC.'
                  : 'Watching the host’s shared screen live. No file selection or download required.'}
              </p>
              {isHost && screenShareActive && (
                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
                  <span
                    className="px-2 py-0.5 rounded-full font-semibold"
                    style={{
                      background:
                        screenShareAudioStatus === 'system-audio'
                          ? 'var(--success-dim)'
                          : 'var(--warning-dim)',
                      color:
                        screenShareAudioStatus === 'system-audio'
                          ? 'var(--success-text)'
                          : 'var(--warning-text)',
                    }}
                  >
                    {screenShareAudioStatus === 'system-audio'
                      ? 'Video + System Audio'
                      : 'Video Only (No System Audio)'}
                  </span>
                  {screenShareLabel &&
                    /vlc|media player|potplayer|mpc|mpv|window/i.test(screenShareLabel) && (
                      <span style={{ color: 'var(--text-muted)' }}>
                        External player detected: control playback inside {screenShareLabel}; use room Play/Pause markers below to signal viewers.
                      </span>
                    )}
                </div>
              )}
            </div>

            {isHost ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {screenShareActive ? (
                  <>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      loading={loadingFile}
                      onClick={() => void handleStartScreenShare()}
                      icon={<Monitor size={14} />}
                    >
                      Change Window
                    </GlassButton>
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => void handleStopScreenShare()}
                      icon={<MonitorOff size={14} />}
                    >
                      Stop Sharing
                    </GlassButton>
                  </>
                ) : (
                  <GlassButton
                    variant="primary"
                    size="sm"
                    loading={loadingFile}
                    onClick={() => void handleStartScreenShare()}
                    icon={<Monitor size={14} />}
                  >
                    Share Screen
                  </GlassButton>
                )}
              </div>
            ) : (
              <GlassButton
                variant="secondary"
                size="xs"
                onClick={() => void handleReconnectStream()}
                icon={<RefreshCw size={13} />}
              >
                Reconnect Stream
              </GlassButton>
            )}
          </div>

          {telemetry.bandwidthWarning && (
            <div
              className="rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2"
              style={{ background: 'var(--warning-dim)', color: 'var(--warning-text)' }}
            >
              <AlertTriangle size={14} className="shrink-0" />
              <span>{telemetry.bandwidthWarning}</span>
            </div>
          )}

          {streamError && (
            <div
              className="rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2"
              style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
            >
              <AlertTriangle size={14} className="shrink-0" />
              <span>{streamError}</span>
            </div>
          )}

          {/* Real-time Stream Diagnostics Strip */}
          {(() => {
            const diagLabel =
              streamError || telemetry.iceState === 'failed' || telemetry.pcState === 'failed'
                ? 'Connection failed'
                : connectionStatus === 'reconnecting' || telemetry.iceState === 'disconnected'
                  ? 'Reconnecting'
                  : isHost
                    ? hostMovieStreamRef.current
                      ? room.playback.isPlaying
                        ? 'Playing'
                        : 'Buffering'
                      : 'Waiting for host'
                    : needsPlayGesture && hasRemoteStream
                      ? 'Waiting for viewer playback permission'
                      : telemetry.hasDecodedFrames
                        ? telemetry.buffering
                          ? 'Buffering'
                          : room.playback.isPlaying
                            ? 'Playing'
                            : 'Buffering'
                        : hasRemoteStream
                          ? telemetry.buffering
                            ? 'Buffering'
                            : 'Establishing secure media connection'
                          : telemetry.iceState === 'checking' || telemetry.pcState === 'connecting'
                            ? 'Establishing secure media connection'
                            : telemetry.sdpStatus === 'offer-received' ||
                                telemetry.sdpStatus === 'answer-sent'
                              ? 'Connecting to host'
                              : 'Waiting for host'

            return (
              <div
                className="glass-subtle rounded-xl px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                <span>
                  Status:{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>{diagLabel}</strong>
                </span>
                <span>
                  Mode: <strong>{transportMode === 'sfu' ? 'LiveKit SFU' : 'P2P Mesh'}</strong>
                  {transportMode === 'mesh' && !hasTurnConfig ? ' (No TURN)' : ''}
                </span>
                <span>Peer: {telemetry.pcState ?? 'idle'}</span>
                <span>ICE Gather: {telemetry.iceGatheringState ?? 'new'}</span>
                <span>ICE: {telemetry.iceState ?? 'idle'}</span>
                <span>
                  Path:{' '}
                  {telemetry.connectionType === 'relay'
                    ? 'TURN Relay'
                    : telemetry.connectionType === 'direct'
                      ? 'Direct P2P'
                      : '—'}
                </span>
                <span>Pair: {telemetry.selectedPair ?? '—'}</span>
                <span>Audio: {telemetry.audioTrackStatus}</span>
                <span>Retries: {telemetry.reconnectAttempts}</span>
                <span>SDP: {telemetry.sdpStatus}</span>
                {isHost ? (
                  <span>Host Tracks: {telemetry.hostTrackStatus}</span>
                ) : (
                  <>
                    <span>Tracks: {telemetry.receivedTrackCount}</span>
                    <span>Frames: {telemetry.framesDecoded}/{telemetry.framesReceived}</span>
                    <span>Res: {telemetry.videoWidth}x{telemetry.videoHeight}</span>
                    <span>ReadyState: {telemetry.videoReadyState}</span>
                    {telemetry.remoteStreamId && (
                      <span className="font-mono">Stream: {telemetry.remoteStreamId.slice(0, 8)}…</span>
                    )}
                  </>
                )}
                {telemetry.playbackError && (
                  <span style={{ color: 'var(--danger-text)' }}>
                    Playback: {telemetry.playbackError}
                  </span>
                )}
              </div>
            )
          })()}
        </GlassCard>
      )}

      {/* Main Theater + Chat Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 space-y-4 min-w-0">
          {/* Large Movie Player */}
          <GlassCard padding="none" className="overflow-hidden relative">
            {isYouTubeRoom && (room.youtube?.videoId || room.youtube?.playlistId) ? (
              <div className="p-3 sm:p-4">
                <YouTubeSyncPlayer
                  videoId={room.youtube.videoId ?? ''}
                  playlistId={room.youtube.playlistId}
                  title={room.youtube.title || room.movieTitle}
                  sharedByName={room.youtube.sharedByName}
                  canControl={canControlYouTube}
                  playback={room.playback}
                  onLocalControl={(payload) => void handleYouTubeSyncControl(payload)}
                  onHealthChange={(nextHealth, err) => {
                    setYoutubeHealth(nextHealth)
                    setYoutubeError(err ?? null)
                  }}
                />
                {youtubeError && (
                  <p className="text-xs mt-2 font-medium" style={{ color: 'var(--danger-text)' }}>
                    {youtubeError}
                  </p>
                )}
              </div>
            ) : isLocalRoom ? (
              <div
                ref={playerContainerRef}
                className={
                  isFullscreen || isTheaterFallback
                    ? 'fixed inset-0 z-[100] w-screen h-screen bg-black flex items-center justify-center'
                    : 'relative w-full aspect-video bg-black'
                }
                style={isFullscreen || isTheaterFallback ? { width: '100vw', height: '100vh' } : undefined}
              >
                {isHost ? (
                  screenShareActive || hostLocalUrl ? (
                    <>
                      <video
                        ref={videoRef}
                        src={screenShareActive ? undefined : (hostLocalUrl ?? undefined)}
                        crossOrigin="anonymous"
                        controls={!screenShareActive}
                        muted={screenShareActive}
                        autoPlay={screenShareActive}
                        playsInline
                        onLoadedData={() => {
                          if (!screenShareActive) void ensureHostStreamPublished(false)
                        }}
                        onCanPlay={() => {
                          if (!screenShareActive) void ensureHostStreamPublished(false)
                        }}
                        onPlay={() => {
                          if (!screenShareActive) {
                            void ensureHostStreamPublished(false)
                            void pushHostPlayback(true, 'play')
                          }
                        }}
                        onPlaying={() => {
                          if (!screenShareActive) void pushHostPlayback(true, 'play')
                        }}
                        onWaiting={() => {
                          if (!screenShareActive) void pushHostPlayback(false, 'buffering')
                        }}
                        onPause={() => {
                          if (!screenShareActive) void pushHostPlayback(false, 'pause')
                        }}
                        onSeeked={() => {
                          if (!screenShareActive) void pushHostPlayback(!videoRef.current?.paused, 'seek')
                        }}
                        onRateChange={() => {
                          if (!screenShareActive) void pushHostPlayback(!videoRef.current?.paused, 'rate')
                        }}
                        onEnded={() => {
                          if (!screenShareActive) void pushHostPlayback(false, 'pause')
                        }}
                        className="w-full h-full object-contain bg-black"
                      />
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        aria-label={
                          isFullscreen || isTheaterFallback ? 'Exit fullscreen' : 'Enter fullscreen'
                        }
                        title={
                          isFullscreen || isTheaterFallback ? 'Exit fullscreen (Esc)' : 'Fullscreen'
                        }
                        className="absolute bottom-12 right-3 z-20 p-2 rounded-lg bg-black/70 hover:bg-black/90 text-white cursor-pointer transition-colors"
                      >
                        {isFullscreen || isTheaterFallback ? (
                          <Minimize2 size={16} />
                        ) : (
                          <Maximize2 size={16} />
                        )}
                      </button>
                    </>
                  ) : (
                    <div className="w-full h-full bg-black/85 flex flex-col items-center justify-center p-6 text-center text-white gap-3">
                      <Monitor size={36} className="opacity-70" />
                      <div className="space-y-1 max-w-md">
                        <p className="text-sm font-semibold">
                          Share your screen or movie player window (VLC, Windows Media Player, or browser)
                        </p>
                        <p className="text-xs opacity-75">
                          Check &ldquo;Share system audio&rdquo; or &ldquo;Share tab audio&rdquo; so participants hear the movie.
                        </p>
                      </div>
                      <GlassButton
                        variant="primary"
                        size="sm"
                        loading={loadingFile}
                        onClick={() => void handleStartScreenShare()}
                        icon={<Monitor size={14} />}
                      >
                        Share Screen
                      </GlassButton>
                    </div>
                  )
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      onWaiting={() => setTelemetry((t) => ({ ...t, buffering: true }))}
                      onPlaying={() => setTelemetry((t) => ({ ...t, buffering: false }))}
                      className="w-full h-full object-contain bg-black"
                    />
                    {!hasRemoteStream && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white gap-2 bg-black/75">
                        <Wifi size={28} className="opacity-75" />
                        <p className="text-sm font-semibold">
                          Waiting for host to start streaming…
                        </p>
                        <GlassButton
                          variant="secondary"
                          size="xs"
                          onClick={() => void handleReconnectStream()}
                          icon={<RefreshCw size={12} />}
                        >
                          Request Stream
                        </GlassButton>
                      </div>
                    )}
                    {hasRemoteStream && telemetry.buffering && (
                      <div className="absolute top-3 right-3 z-20 px-2.5 py-1 rounded-full bg-black/75 text-white text-[11px] font-medium">
                        Buffering…
                      </div>
                    )}
                    {needsPlayGesture && hasRemoteStream && (
                      <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 text-center text-white gap-3 bg-black/65 backdrop-blur-xs">
                        <Volume2 size={32} className="opacity-90" />
                        <div className="space-y-1">
                          <p className="text-sm font-semibold">
                            Waiting for viewer playback permission
                          </p>
                          <p className="text-xs opacity-80">
                            Click once to unlock synchronized video and audio playback.
                          </p>
                        </div>
                        <GlassButton
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            viewerUnlockedRef.current = true
                            if (incomingMovieStream) {
                              for (const track of incomingMovieStream.getTracks()) {
                                track.enabled = true
                              }
                            }
                            if (videoRef.current) {
                              videoRef.current.muted = false
                              videoRef.current.volume = 1
                              setNeedsPlayGesture(false)
                              void applyVideoPlayback(
                                videoRef.current,
                                desiredPlayStateRef.current || Boolean(room?.playback?.isPlaying) || true,
                              )
                            }
                          }}
                          icon={<Volume2 size={14} />}
                        >
                          Enable Playback
                        </GlassButton>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      aria-label={
                        isFullscreen || isTheaterFallback ? 'Exit fullscreen' : 'Enter fullscreen'
                      }
                      title={
                        isFullscreen || isTheaterFallback ? 'Exit fullscreen (Esc)' : 'Fullscreen'
                      }
                      className="absolute bottom-3 right-3 z-20 p-2 rounded-lg bg-black/70 hover:bg-black/90 text-white cursor-pointer transition-colors"
                    >
                      {isFullscreen || isTheaterFallback ? (
                        <Minimize2 size={16} />
                      ) : (
                        <Maximize2 size={16} />
                      )}
                    </button>
                  </>
                )}
              </div>
            ) : room.sourceType === 'vimeo' ||
              room.sourceType === 'dailymotion' ||
              room.sourceType === 'hls' ||
              room.sourceType === 'dash' ||
              (room.sourceType === 'custom_url' && room.streamUrl) ? (
              <div className="p-3 sm:p-4">
                <UniversalVideoPlayer
                  provider={
                    (room.sharedVideo?.provider as UniversalPlayerProvider) ||
                    (room.sourceType === 'custom_url' ? 'mp4' : (room.sourceType as UniversalPlayerProvider))
                  }
                  url={room.sharedVideo?.url || room.streamUrl}
                  videoId={room.sharedVideo?.videoId}
                  title={room.sharedVideo?.title || room.movieTitle}
                  sharedByName={room.sharedVideo?.sharedByName}
                  canControl={isHost || Boolean(room.allowSharedControl)}
                  playback={room.playback}
                  onLocalControl={(payload) => void handleYouTubeSyncControl(payload)}
                />
              </div>
            ) : (
              <video
                ref={videoRef}
                src={room.streamUrl}
                controls={isHost}
                onPlay={() => void pushHostPlayback(true, 'play')}
                onPlaying={() => void pushHostPlayback(true, 'play')}
                onWaiting={() => void pushHostPlayback(false, 'buffering')}
                onPause={() => void pushHostPlayback(false, 'pause')}
                onSeeked={() => void pushHostPlayback(!videoRef.current?.paused, 'seek')}
                onRateChange={() => void pushHostPlayback(!videoRef.current?.paused, 'rate')}
                className="w-full aspect-video bg-black"
              />
            )}

            <div
              className="px-3.5 py-3 flex flex-wrap items-center justify-between gap-2"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              {isHost ? (
                <div className="flex flex-wrap items-center gap-2">
                  <GlassButton
                    variant="primary"
                    size="xs"
                    disabled={isLocalRoom && !screenShareActive && !hostLocalUrl}
                    onClick={() => {
                      if (screenShareActive) {
                        void pushHostPlayback(!room.playback.isPlaying, !room.playback.isPlaying ? 'play' : 'pause')
                        return
                      }
                      const v = videoRef.current
                      if (!v) return
                      if (v.paused) void v.play()
                      else v.pause()
                    }}
                    icon={room.playback.isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  >
                    {room.playback.isPlaying ? 'Pause All' : 'Play All'}
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    disabled={isLocalRoom && !screenShareActive && !hostLocalUrl}
                    onClick={() => {
                      if (screenShareActive) {
                        void pushHostPlayback(true, 'restart')
                        return
                      }
                      if (videoRef.current) {
                        videoRef.current.currentTime = 0
                        void videoRef.current.play().catch(() => {})
                        void pushHostPlayback(true, 'restart')
                      }
                    }}
                    icon={<RotateCcw size={12} />}
                  >
                    Restart
                  </GlassButton>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                    style={{
                      background: telemetry.buffering
                        ? 'var(--warning-dim)'
                        : room.playback.isPlaying
                          ? 'var(--success-dim)'
                          : 'var(--glass-subtle-bg)',
                      color: telemetry.buffering
                        ? 'var(--warning-text)'
                        : room.playback.isPlaying
                          ? 'var(--success-text)'
                          : 'var(--text-secondary)',
                    }}
                  >
                    {telemetry.buffering
                      ? 'Buffering'
                      : room.playback.isPlaying
                        ? 'Host Playing'
                        : 'Host Paused'}
                  </span>
                  <span>
                    {formatTime(room.playback.currentTime)} ({room.playback.playbackRate || 1}x)
                  </span>
                </div>
              )}

              {/* Emoji Reactions */}
              <div className="flex items-center gap-1">
                {['🔥', '😂', '😮', '❤️', '👏'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void sendChat(emoji, 'reaction')}
                    className="glass-subtle px-2 py-1 rounded-lg text-sm hover:scale-105 transition-transform cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          </GlassCard>

          {/* Live Voice / Video Strip */}
          {(camOn || micOn || Object.keys(remoteStreams).length > 0 || avState !== 'idle' || avError) && (
            <GlassCard padding="sm" className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Live Voice &amp; Video Chat
                </p>
                {avState !== 'idle' && (
                  <span
                    className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      background:
                        avState === 'connected'
                          ? 'var(--success-dim, rgba(16,185,129,0.14))'
                          : avState === 'permission-required' || avState === 'device-unavailable'
                            ? 'var(--danger-dim, rgba(239,68,68,0.14))'
                            : 'var(--glass-subtle-bg)',
                      color:
                        avState === 'connected'
                          ? 'var(--success)'
                          : avState === 'permission-required' || avState === 'device-unavailable'
                            ? 'var(--danger-text)'
                            : 'var(--text-secondary)',
                    }}
                  >
                    {avState === 'connecting'
                      ? 'Connecting'
                      : avState === 'connected'
                        ? 'Connected'
                        : avState === 'permission-required'
                          ? 'Permission Required'
                          : avState === 'device-unavailable'
                            ? 'Device Unavailable'
                            : 'Reconnecting'}
                  </span>
                )}
              </div>
              {avError && (
                <p className="text-xs font-medium" style={{ color: 'var(--danger-text)' }}>
                  {avError}
                </p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {(camOn || micOn) && (
                  <div className="rounded-xl overflow-hidden bg-black relative aspect-video">
                    <video
                      ref={localVideoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-black/65 text-[10px] text-white">
                      You {micOn ? '🎙️' : '🔇'}
                    </span>
                  </div>
                )}

                {Object.entries(remoteStreams).map(([peerId, stream]) => {
                  const p = room.participants.find((item) => item.userId === peerId)
                  return <RemoteMediaTile key={peerId} name={p?.name ?? 'Friend'} stream={stream} />
                })}
              </div>
            </GlassCard>
          )}

          {/* Participants */}
          {(() => {
            const uniqueParticipants = dedupeParticipants(room.participants, room.hostId)
            return (
              <GlassCard padding="sm" className="space-y-2.5">
                <h2
                  className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Users size={13} /> Participants ({uniqueParticipants.length})
                </h2>
                <div className="flex flex-wrap gap-2">
                  {uniqueParticipants.map((p) => (
                    <div
                      key={p.userId}
                      className="glass-subtle px-3 py-1.5 rounded-full text-xs flex items-center gap-2"
                    >
                      <span className="w-2 h-2 rounded-full" style={{ background: 'var(--success)' }} />
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {p.name}
                      </span>
                      {p.role === 'host' && (
                        <span
                          className="text-[10px] px-1.5 py-0.2 rounded font-semibold"
                          style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                        >
                          Host
                        </span>
                      )}
                      {p.micOn && <Mic size={11} style={{ color: 'var(--success)' }} />}
                      {p.camOn && <Video size={11} style={{ color: 'var(--info)' }} />}
                    </div>
                  ))}
                </div>
              </GlassCard>
            )
          })()}
        </div>

        {/* Chat Panel */}
        <GlassCard padding="none" className="flex flex-col h-[460px] xl:h-[580px] overflow-hidden">
          <div
            className="px-4 py-3 flex items-center gap-2"
            style={{ borderBottom: '1px solid var(--border)' }}
          >
            <MessageSquare size={15} style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Room Chat
            </h2>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
            {messages.length === 0 ? (
              <p className="text-xs text-center pt-10" style={{ color: 'var(--text-muted)' }}>
                Say hello or send a reaction!
              </p>
            ) : (
              messages.map((m) =>
                m.type === 'system' ? (
                  <div
                    key={m._id}
                    className="text-center text-[11px] py-1"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {m.content}
                  </div>
                ) : (
                  <div
                    key={m._id}
                    className={`rounded-xl px-3 py-2 text-xs ${
                      m.senderId === myUserId ? 'ml-6' : 'mr-6 glass-subtle'
                    }`}
                    style={
                      m.senderId === myUserId
                        ? {
                            background: 'var(--accent-dim)',
                            border: '1px solid rgba(37,99,235,0.20)',
                          }
                        : undefined
                    }
                  >
                    <p className="text-[10px] font-semibold mb-0.5" style={{ color: 'var(--text-muted)' }}>
                      {m.senderName}
                    </p>
                    <p
                      className={m.type === 'reaction' ? 'text-xl' : ''}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {m.content}
                    </p>
                    {m.type === 'video_share' && m.sharedVideo && (
                      <div className="mt-2 rounded-xl overflow-hidden glass-subtle p-2 space-y-1.5">
                        {m.sharedVideo.thumbnailUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={m.sharedVideo.thumbnailUrl}
                            alt={m.sharedVideo.title}
                            className="w-full h-24 object-cover rounded-lg bg-black"
                          />
                        )}
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className="text-[11px] font-semibold line-clamp-2"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {m.sharedVideo.title}
                          </p>
                          <span
                            className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                            style={{
                              background:
                                m.sharedVideo.status === 'playable'
                                  ? 'var(--success-dim)'
                                  : 'var(--warning-dim)',
                              color:
                                m.sharedVideo.status === 'playable'
                                  ? 'var(--success-text)'
                                  : 'var(--warning-text)',
                            }}
                          >
                            {m.sharedVideo.sourceLabel || m.sharedVideo.provider}
                          </span>
                        </div>
                        {m.sharedVideo.errorMessage && (
                          <p className="text-[10px]" style={{ color: 'var(--danger-text)' }}>
                            {m.sharedVideo.errorMessage}
                          </p>
                        )}
                        <a
                          href={m.sharedVideo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] font-semibold hover:underline inline-block"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          Open Original Link
                        </a>
                      </div>
                    )}
                    {m.type === 'youtube_share' && m.youtube && (
                      <div className="mt-2 rounded-xl overflow-hidden glass-subtle p-2 space-y-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={m.youtube.thumbnailUrl}
                          alt={m.youtube.title}
                          className="w-full h-24 object-cover rounded-lg bg-black"
                        />
                        <p
                          className="text-[11px] font-semibold line-clamp-2"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {m.youtube.title}
                        </p>
                        <GlassButton
                          variant="primary"
                          size="xs"
                          className="w-full"
                          onClick={() =>
                            void handleRequestOrPlayYouTube(
                              m.youtube!.videoId ?? '',
                              m.youtube!.title,
                              m.youtube!.url,
                            )
                          }
                          icon={<Play size={11} fill="currentColor" />}
                        >
                          {isHost ? 'Watch Together' : 'Request Play'}
                        </GlassButton>
                      </div>
                    )}
                  </div>
                ),
              )
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void sendChat(chatInput, 'text')
            }}
            className="p-3 flex items-center gap-2"
            style={{ borderTop: '1px solid var(--border)' }}
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Message the room…"
              className="glass-input flex-1 min-w-0 px-3 py-2 rounded-xl text-xs"
            />
            <GlassButton
              type="submit"
              variant="primary"
              size="xs"
              aria-label="Send message"
              icon={<Send size={13} />}
            >
              Send
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <GlassCard level="floating" className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Invite Friends
              </h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="p-1.5 rounded-lg nav-hover cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Share code{' '}
              <code className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                {room.roomCode}
              </code>{' '}
              or send a direct invite:
            </p>

            {/* Search by LifeFlow ID, email, or name */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void searchUsersToInvite(inviteSearch)
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={inviteSearch}
                onChange={(e) => {
                  setInviteSearch(e.target.value)
                  if (!e.target.value.trim()) setInviteSearchResults([])
                }}
                placeholder="Search by LifeFlow ID, email, or name…"
                className="glass-input flex-1 min-w-0 px-3 py-1.5 rounded-xl text-xs"
              />
              <GlassButton type="submit" variant="secondary" size="xs" loading={searchingInvites}>
                Find
              </GlassButton>
            </form>

            {inviteSearchResults.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  Search Results
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {inviteSearchResults.map((u) => {
                    const inv = sentInvitations.find((s) => s.inviteeId === u.userId)
                    const isPendingOrAccepted =
                      invitedIds.has(u.userId) || inv?.status === 'pending' || inv?.status === 'accepted'
                    return (
                      <div
                        key={`search-${u.userId}`}
                        className="glass-subtle flex items-center justify-between px-3 py-2 rounded-xl"
                      >
                        <div>
                          <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {u.name}
                          </p>
                          <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {u.publicId}
                          </p>
                        </div>
                        <GlassButton
                          variant={isPendingOrAccepted ? 'success' : 'primary'}
                          size="xs"
                          loading={invitingId === u.userId}
                          disabled={isPendingOrAccepted || invitingId !== null}
                          onClick={() => void inviteFriend(u.userId)}
                        >
                          {inv?.status === 'accepted'
                            ? 'Accepted'
                            : isPendingOrAccepted
                              ? 'Invited'
                              : 'Invite'}
                        </GlassButton>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {friends.length === 0 ? (
              <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                No friends added yet. Search by LifeFlow ID or email above, or add friends in the Friends tab!
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {friends.map((f) => {
                  const inv = sentInvitations.find((s) => s.inviteeId === f.userId)
                  const isPending = inv?.status === 'pending' || (invitedIds.has(f.userId) && !inv)
                  const isAccepted = inv?.status === 'accepted'
                  const isDisabled = isPending || isAccepted || invitingId !== null
                  return (
                    <div
                      key={f.userId}
                      className="glass-subtle flex items-center justify-between px-3 py-2 rounded-xl gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {f.name}
                        </p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {f.publicId}
                          {inv?.status && inv.status !== 'pending' ? ` • ${inv.status}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isPending && inv?._id && (
                          <GlassButton
                            variant="ghost"
                            size="xs"
                            disabled={invitingId !== null}
                            onClick={() => void cancelInvitation(inv._id, f.userId)}
                          >
                            Cancel
                          </GlassButton>
                        )}
                        <GlassButton
                          variant={isPending || isAccepted ? 'success' : 'primary'}
                          size="xs"
                          loading={invitingId === f.userId}
                          disabled={isDisabled}
                          onClick={() => void inviteFriend(f.userId)}
                        >
                          {isAccepted ? 'Accepted' : isPending ? 'Invited' : 'Invite'}
                        </GlassButton>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  )
}

function RemoteMediaTile({ name, stream }: { name: string; stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream
  }, [stream])

  return (
    <div className="rounded-xl overflow-hidden bg-black relative aspect-video">
      <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />
      <span className="absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-black/65 text-[10px] text-white">
        {name}
      </span>
    </div>
  )
}
