'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  AlertTriangle,
  Copy,
  Disc3,
  FolderOpen,
  Link2,
  ListMusic,
  LogOut,
  MessageSquare,
  Music2,
  Pause,
  Play,
  Power,
  RefreshCw,
  Send,
  SkipBack,
  SkipForward,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  Wifi,
  X,
  ExternalLink,
  Plus,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { getElectronDesktopBridge } from '@/lib/desktop/clientBridge'
import {
  parseAudioFileName,
  pickArtworkGradient,
  readAudioDuration,
  saveLocalMusicAsset,
} from '@/lib/entertainment/musicLocalStore'
import { YouTubeSyncPlayer, type YouTubePlayerHealth } from '@/components/entertainment/YouTubeSyncPlayer'
import { useMusicPlayer, type MusicTrackItem } from '@/components/entertainment/MusicPlayerContext'

interface TrackInfo {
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
  artworkGradient: string
}

interface PlaylistItem {
  _id: string
  name: string
  trackIds: string[]
}

interface ListeningParticipant {
  membershipId?: string
  userId: string
  name: string
  publicId: string
  role: 'host' | 'listener'
}

function dedupeListeningParticipantList(
  list: ListeningParticipant[],
  hostId: string,
): ListeningParticipant[] {
  const map = new Map<string, ListeningParticipant>()
  for (const p of list) {
    if (!p?.userId) continue
    const uid = String(p.userId).trim()
    if (!uid) continue
    map.set(uid, {
      ...p,
      userId: uid,
      role: uid === hostId ? 'host' : 'listener',
    })
  }
  return Array.from(map.values())
}

interface ListeningRoomState {
  _id: string
  roomCode: string
  name: string
  hostId: string
  privacy: 'private' | 'friends' | 'public'
  isActive: boolean
  currentTrack: TrackInfo | null
  queue: TrackInfo[]
  participants: ListeningParticipant[]
  playback: {
    seq: number
    isPlaying: boolean
    currentTime: number
    playbackRate: number
    updatedAt: string
  }
}

interface RoomChatMsg {
  _id: string
  senderId: string
  senderName: string
  type: 'text' | 'reaction' | 'system' | 'youtube_share'
  content: string
  youtube?: {
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
    sourceLabel?: string
  }
  createdAt: string
}

const DEFAULT_ICE: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
}

async function computeFileKey(file: File): Promise<string> {
  try {
    const slice = file.slice(0, 2 * 1024 * 1024)
    const buf = await slice.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buf)
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    return `music:${hex}:${file.size}`
  } catch {
    return `music:${file.name}-${file.size}-${file.lastModified}`
  }
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

export default function ListenTogetherRoomPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = params?.roomId ?? ''
  const router = useRouter()
  const { success, error, info } = useToast()
  const { localUrls, refreshLocalSources } = useMusicPlayer()

  const [myUserId, setMyUserId] = useState('')
  const [room, setRoom] = useState<ListeningRoomState | null>(null)
  const [isHost, setIsHost] = useState(false)
  const [hostOnline, setHostOnline] = useState(true)
  const [loading, setLoading] = useState(true)
  const [rtcConfig, setRtcConfig] = useState<RTCConfiguration>(DEFAULT_ICE)
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting')
  const [audioDeliveryState, setAudioDeliveryState] = useState<'idle' | 'connecting' | 'streaming' | 'failed'>('idle')
  const [audioError, setAudioError] = useState<string | null>(null)
  const [needsAudioGesture, setNeedsAudioGesture] = useState(false)
  const [displayPosition, setDisplayPosition] = useState(0)

  const [myTracks, setMyTracks] = useState<MusicTrackItem[]>([])
  const [playlists, setPlaylists] = useState<PlaylistItem[]>([])
  const [playlistModalOpen, setPlaylistModalOpen] = useState(false)
  const [selectingLocal, setSelectingLocal] = useState(false)
  const [ytHealth, setYtHealth] = useState<YouTubePlayerHealth>('loading')
  const [ytError, setYtError] = useState<string | null>(null)

  const [messages, setMessages] = useState<RoomChatMsg[]>([])
  const [chatInput, setChatInput] = useState('')

  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<Array<{ userId: string; name: string; publicId: string }>>([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const hostStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const remoteStreamRef = useRef<MediaStream | null>(null)
  const lastSeqRef = useRef<number>(-1)
  const suppressRef = useRef(false)
  const audioCtxRef = useRef<AudioContext | null>(null)

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?._id) setMyUserId(String(data.user._id))
    })
    void fetch('/api/entertainment/rtc-config', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.iceServers) setRtcConfig({ iceServers: d.iceServers })
      })
      .catch(() => {})
  }, [])

  const loadLibraryAndPlaylists = useCallback(async () => {
    const [tracksRes, plRes] = await Promise.all([
      fetch('/api/entertainment/music/tracks', { cache: 'no-store' }),
      fetch('/api/entertainment/music/playlists', { cache: 'no-store' }),
    ])
    if (tracksRes.ok) {
      const td = await tracksRes.json()
      setMyTracks(td.tracks ?? [])
    }
    if (plRes.ok) {
      const pd = await plRes.json()
      setPlaylists(pd.playlists ?? [])
    }
  }, [])

  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    void (async () => {
      setLoading(true)
      try {
        await fetch('/api/entertainment/music/rooms/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId }),
        })
        const roomRes = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
          cache: 'no-store',
        })
        if (!roomRes.ok) {
          error('Could not open listening room.')
          router.push('/entertainment/music')
          return
        }
        const d = await roomRes.json()
        if (!cancelled) {
          setRoom(d.room)
          setIsHost(Boolean(d.isHost))
          lastSeqRef.current = d.room?.playback?.seq ?? 0
        }
        await loadLibraryAndPlaylists()
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [roomId, router, error, loadLibraryAndPlaylists])

  // Host: attach selected local track URL to host <audio> element (only when sourceType !== 'youtube')
  useEffect(() => {
    if (!isHost || !room?.currentTrack) return
    const audio = audioRef.current
    if (!audio) return
    if (room.currentTrack.sourceType === 'youtube') {
      if (!audio.paused) audio.pause()
      audio.src = ''
      setAudioError(null)
      return
    }
    const src = localUrls[room.currentTrack.trackKey]
    if (!src) {
      setAudioError(`Local audio file for "${room.currentTrack.title}" is not available on this device.`)
      return
    }
    setAudioError(null)
    if (audio.src !== src) {
      audio.src = src
    }
  }, [isHost, room?.currentTrack, localUrls])

  const captureHostAudioStream = useCallback((): MediaStream | null => {
    const audio = audioRef.current as
      | (HTMLAudioElement & {
          captureStream?: () => MediaStream
          mozCaptureStream?: () => MediaStream
        })
      | null
    if (!audio) return null

    if (hostStreamRef.current && hostStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live')) {
      return hostStreamRef.current
    }

    let captured = audio.captureStream?.() ?? audio.mozCaptureStream?.() ?? null
    if (!captured && typeof AudioContext !== 'undefined') {
      try {
        const ctx = audioCtxRef.current ?? new AudioContext()
        audioCtxRef.current = ctx
        const source = ctx.createMediaElementSource(audio)
        const dest = ctx.createMediaStreamDestination()
        source.connect(dest)
        source.connect(ctx.destination)
        captured = dest.stream
      } catch {
        captured = null
      }
    }
    if (captured && captured.getAudioTracks().length > 0) {
      hostStreamRef.current = captured
      return captured
    }
    return null
  }, [])

  const streamAudioToListener = useCallback(
    async (peerUserId: string, forceReplace = false) => {
      if (!isHost || !roomId) return
      const stream = captureHostAudioStream()
      if (!stream) return

      const existing = peersRef.current.get(peerUserId)
      if (existing && !forceReplace && existing.connectionState !== 'failed' && existing.connectionState !== 'closed') {
        const senders = existing.getSenders()
        for (const track of stream.getAudioTracks()) {
          const match = senders.find((s) => s.track?.kind === 'audio')
          if (match) await match.replaceTrack(track).catch(() => {})
        }
        return
      }
      if (existing) {
        existing.close()
        peersRef.current.delete(peerUserId)
      }

      const pc = new RTCPeerConnection(rtcConfig)
      for (const track of stream.getAudioTracks()) {
        pc.addTrack(track, stream)
      }
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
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
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          setAudioDeliveryState('streaming')
        } else if (pc.iceConnectionState === 'failed') {
          setAudioDeliveryState('failed')
          pc.restartIce()
        }
      }
      peersRef.current.set(peerUserId, pc)
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toUserId: peerUserId,
          type: 'stream-offer',
          payload: offer,
        }),
      })
    },
    [isHost, roomId, rtcConfig, captureHostAudioStream],
  )

  const requestHostAudio = useCallback(async () => {
    if (isHost || !room?.hostId || !roomId) return
    setAudioDeliveryState('connecting')
    setAudioError(null)
    await fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        toUserId: room.hostId,
        type: 'request-stream',
        payload: { requestedAt: Date.now() },
      }),
    }).catch(() => {})
  }, [isHost, room?.hostId, roomId])

  // Signal polling for WebRTC audio
  useEffect(() => {
    if (!roomId || !myUserId || loading) return
    const poll = async () => {
      try {
        const res = await fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
          cache: 'no-store',
        })
        if (!res.ok) return
        const d = await res.json()
        for (const sig of d.signals ?? []) {
          if (sig.type === 'request-stream' && isHost) {
            await streamAudioToListener(sig.fromUserId, false)
          } else if (sig.type === 'stream-offer' && !isHost) {
            setAudioDeliveryState('connecting')
            const existing = peersRef.current.get(sig.fromUserId)
            if (existing) existing.close()
            pendingIceRef.current.delete(sig.fromUserId)
            remoteStreamRef.current = new MediaStream()

            const pc = new RTCPeerConnection(rtcConfig)
            pc.onicecandidate = (ev) => {
              if (ev.candidate) {
                void fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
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
            pc.oniceconnectionstatechange = () => {
              if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
                setAudioError(null)
              } else if (pc.iceConnectionState === 'disconnected') {
                setAudioDeliveryState('connecting')
              } else if (pc.iceConnectionState === 'failed') {
                setAudioDeliveryState('failed')
                setAudioError('Audio stream connection failed. Attempting to reconnect…')
                void requestHostAudio()
              }
            }
            pc.ontrack = (ev) => {
              const target = remoteStreamRef.current ?? new MediaStream()
              remoteStreamRef.current = target
              if (!target.getTracks().some((t) => t.id === ev.track.id)) {
                target.addTrack(ev.track)
              }
              setAudioDeliveryState('streaming')
              setAudioError(null)
              if (audioRef.current && audioRef.current.srcObject !== target) {
                audioRef.current.srcObject = target
                audioRef.current.play().catch(() => setNeedsAudioGesture(true))
              }
            }
            peersRef.current.set(sig.fromUserId, pc)
            await pc.setRemoteDescription(new RTCSessionDescription(sig.payload))
            const queued = pendingIceRef.current.get(sig.fromUserId) ?? []
            pendingIceRef.current.delete(sig.fromUserId)
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
            }
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            await fetch(`/api/entertainment/music/rooms/${roomId}/signal`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                toUserId: sig.fromUserId,
                type: 'stream-answer',
                payload: answer,
              }),
            })
          } else if (sig.type === 'stream-answer' && isHost) {
            const pc = peersRef.current.get(sig.fromUserId)
            if (pc) {
              await pc.setRemoteDescription(new RTCSessionDescription(sig.payload))
              const queued = pendingIceRef.current.get(sig.fromUserId) ?? []
              pendingIceRef.current.delete(sig.fromUserId)
              for (const c of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {})
              }
            }
          } else if (sig.type === 'stream-ice') {
            const pc = peersRef.current.get(sig.fromUserId)
            if (pc?.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(sig.payload)).catch(() => {})
            } else {
              const list = pendingIceRef.current.get(sig.fromUserId) ?? []
              list.push(sig.payload)
              pendingIceRef.current.set(sig.fromUserId, list)
            }
          }
        }
      } catch {
        // ignore
      }
    }
    const timer = setInterval(() => void poll(), 1000)
    return () => clearInterval(timer)
  }, [roomId, myUserId, loading, isHost, rtcConfig, streamAudioToListener, requestHostAudio])

  useEffect(() => {
    if (!isHost && !loading && room?.hostId && room?.currentTrack) {
      void requestHostAudio()
    }
  }, [isHost, loading, room?.hostId, room?.currentTrack, requestHostAudio])

  // SSE + 4s sync reconciliation
  useEffect(() => {
    if (!roomId || loading || !room) return
    let es: EventSource | null = null
    setConnectionStatus('connecting')

    try {
      es = new EventSource(`/api/entertainment/music/rooms/${roomId}/stream`)
      es.addEventListener('connected', () => setConnectionStatus('connected'))
      const onPlaybackEvent = (ev: Event) => {
        const d = JSON.parse((ev as MessageEvent).data)
        if (typeof d.playback?.seq === 'number' && d.playback.seq <= lastSeqRef.current) return
        if (typeof d.playback?.seq === 'number') lastSeqRef.current = d.playback.seq
        setRoom((prev) => (prev ? { ...prev, playback: d.playback ?? prev.playback } : prev))
        if (!isHost && audioRef.current && d.playback) {
          if (d.playback.isPlaying && audioRef.current.paused && audioRef.current.srcObject) {
            audioRef.current.play().catch(() => setNeedsAudioGesture(true))
          } else if (!d.playback.isPlaying && !audioRef.current.paused) {
            audioRef.current.pause()
          }
        }
      }
      es.addEventListener('playback', onPlaybackEvent)
      es.addEventListener('music:play', onPlaybackEvent)
      es.addEventListener('music:pause', onPlaybackEvent)
      es.addEventListener('music:resume', onPlaybackEvent)
      es.addEventListener('music:seek', onPlaybackEvent)
      es.addEventListener('music:playback-state', onPlaybackEvent)

      const onTrackChangedEvent = (ev: Event) => {
        const d = JSON.parse((ev as MessageEvent).data)
        if (typeof d.playback?.seq === 'number' && d.playback.seq < lastSeqRef.current) return
        if (typeof d.playback?.seq === 'number') lastSeqRef.current = d.playback.seq
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                currentTrack: d.currentTrack ?? null,
                ...(d.queue ? { queue: d.queue } : {}),
                playback: d.playback ?? prev.playback,
              }
            : prev,
        )
      }
      es.addEventListener('track-change', onTrackChangedEvent)
      es.addEventListener('music:track-changed', onTrackChangedEvent)

      es.addEventListener('music:link-added', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.message) {
          setMessages((prev) =>
            prev.some((m) => m._id === d.message._id) ? prev : [...prev, d.message],
          )
        }
      })
      es.addEventListener('queue-update', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data)
        setRoom((prev) => (prev ? { ...prev, queue: d.queue ?? prev.queue } : prev))
      })
      es.addEventListener('participants', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data)
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                ...(d.hostId ? { hostId: d.hostId } : {}),
                participants: d.participants
                  ? dedupeListeningParticipantList(d.participants, d.hostId ?? prev.hostId)
                  : prev.participants,
              }
            : prev,
        )
        if (d.hostId) setIsHost(d.hostId === myUserId)
      })
      es.addEventListener('message', (ev) => {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.message) {
          setMessages((prev) =>
            prev.some((m) => m._id === d.message._id) ? prev : [...prev, d.message],
          )
        }
      })
      es.addEventListener('room-closed', () => {
        info('Host ended the listening session.')
        router.push('/entertainment/music')
      })
      es.onerror = () => setConnectionStatus('reconnecting')
    } catch {
      setConnectionStatus('reconnecting')
    }

    void fetch(`/api/entertainment/music/rooms/${roomId}/messages`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.messages) setMessages(d.messages)
      })

    const syncTimer = setInterval(async () => {
      const res = await fetch(`/api/entertainment/music/rooms/${roomId}/sync`, {
        cache: 'no-store',
      })
      if (!res.ok) return
      const d = await res.json()
      if (!d.isActive) {
        router.push('/entertainment/music')
        return
      }
      setHostOnline(Boolean(d.hostOnline))
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              hostId: d.hostId ?? prev.hostId,
              currentTrack: d.currentTrack !== undefined ? d.currentTrack : prev.currentTrack,
              queue: d.queue ?? prev.queue,
              participants: d.participants
                ? dedupeListeningParticipantList(d.participants, d.hostId ?? prev.hostId)
                : prev.participants,
              playback: d.playback ?? prev.playback,
            }
          : prev,
      )
    }, 4000)

    const heartbeatTimer = setInterval(() => {
      void fetch(`/api/entertainment/music/rooms/${roomId}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType: 'sync' }),
      }).catch(() => {})
    }, 8000)

    return () => {
      es?.close()
      clearInterval(syncTimer)
      clearInterval(heartbeatTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, loading, room?._id, isHost, myUserId])

  // Live playback timestamp display (derived from host audio or server playback timestamp)
  useEffect(() => {
    const t = setInterval(() => {
      if (isHost && audioRef.current) {
        setDisplayPosition(audioRef.current.currentTime || 0)
      } else if (room?.playback) {
        const base = room.playback.currentTime || 0
        const elapsed = room.playback.isPlaying
          ? Math.max(0, (Date.now() - new Date(room.playback.updatedAt).getTime()) / 1000)
          : 0
        setDisplayPosition(base + elapsed)
      }
    }, 500)
    return () => clearInterval(t)
  }, [isHost, room?.playback])

  useEffect(() => {
    return () => {
      for (const pc of peersRef.current.values()) pc.close()
      peersRef.current.clear()
    }
  }, [])

  async function pushHostSync(isPlaying: boolean, eventType: 'play' | 'pause' | 'seek') {
    if (!isHost || suppressRef.current || !roomId) return
    const currentTime = audioRef.current?.currentTime ?? 0
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType, isPlaying, currentTime, playbackRate: 1 }),
    })
    if (res.ok) {
      const d = await res.json()
      setRoom((prev) => (prev ? { ...prev, playback: d.playback } : prev))
    }
  }

  async function applyTracksToRoom(selected: TrackInfo[]) {
    if (!isHost || selected.length === 0) return
    const [first, ...rest] = selected
    const trackRes = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_track', track: first }),
    })
    const queueRes = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_queue', queue: [first, ...rest] }),
    })
    if (trackRes.ok && queueRes.ok) {
      const qd = await queueRes.json()
      setRoom(qd.room)
      success(`Loaded "${first.title}" (${selected.length} track(s) in queue)`)
      setTimeout(() => {
        for (const p of qd.room?.participants ?? []) {
          if (p.userId !== myUserId) void streamAudioToListener(p.userId, false)
        }
      }, 250)
    }
  }

  async function handleChooseLocalMusic() {
    if (!isHost) return
    const desktopBridge = getElectronDesktopBridge()
    if (desktopBridge?.entertainment?.selectLocalMusic) {
      setSelectingLocal(true)
      try {
        const res = await desktopBridge.entertainment.selectLocalMusic()
        if (res.canceled || res.tracks.length === 0) return
        const payload = []
        const roomTracks: TrackInfo[] = []
        for (const item of res.tracks) {
          const parsed = parseAudioFileName(item.fileName)
          const duration = item.localStreamUrl
            ? await readAudioDuration(item.localStreamUrl)
            : 0
          const grad = pickArtworkGradient(item.trackKey)
          payload.push({
            trackKey: item.trackKey,
            title: parsed.title,
            artist: parsed.artist,
            album: 'Desktop Library',
            durationSeconds: duration,
            mimeType: item.mimeType,
            fileSize: item.fileSize,
            artworkGradient: grad,
          })
          roomTracks.push({
            trackKey: item.trackKey,
            title: parsed.title,
            artist: parsed.artist,
            album: 'Desktop Library',
            durationSeconds: duration,
            artworkGradient: grad,
          })
        }
        await fetch('/api/entertainment/music/tracks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tracks: payload }),
        })
        await refreshLocalSources()
        await loadLibraryAndPlaylists()
        await applyTracksToRoom(roomTracks)
      } finally {
        setSelectingLocal(false)
      }
      return
    }
    fileInputRef.current?.click()
  }

  async function handleBrowserFilesChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (fileList.length === 0 || !isHost) return

    setSelectingLocal(true)
    try {
      const payload = []
      const roomTracks: TrackInfo[] = []
      for (const file of fileList) {
        const trackKey = await computeFileKey(file)
        const parsed = parseAudioFileName(file.name)
        const tempUrl = URL.createObjectURL(file)
        const durationSeconds = await readAudioDuration(tempUrl)
        URL.revokeObjectURL(tempUrl)
        const artworkGradient = pickArtworkGradient(trackKey)

        await saveLocalMusicAsset({
          trackKey,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'audio/mpeg',
          title: parsed.title,
          artist: parsed.artist,
          album: 'Local Library',
          durationSeconds,
          artworkGradient,
          file,
          updatedAt: Date.now(),
        })
        payload.push({
          trackKey,
          title: parsed.title,
          artist: parsed.artist,
          album: 'Local Library',
          durationSeconds,
          mimeType: file.type || 'audio/mpeg',
          fileSize: file.size,
          artworkGradient,
        })
        roomTracks.push({
          trackKey,
          title: parsed.title,
          artist: parsed.artist,
          album: 'Local Library',
          durationSeconds,
          artworkGradient,
        })
      }

      await fetch('/api/entertainment/music/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracks: payload }),
      })
      await refreshLocalSources()
      await loadLibraryAndPlaylists()
      await applyTracksToRoom(roomTracks)
    } finally {
      setSelectingLocal(false)
    }
  }

  async function handlePlayYouTubeFromChat(yt: NonNullable<RoomChatMsg['youtube']>) {
    if (!roomId) return
    const trackKey = yt.playlistId && !yt.videoId ? `yt-pl:${yt.playlistId}` : `yt:${yt.videoId}`
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'play_youtube_track',
        track: {
          trackKey,
          sourceType: 'youtube',
          youtubeVideoId: yt.videoId ?? '',
          youtubePlaylistId: yt.playlistId ?? '',
          youtubeUrl: yt.url,
          thumbnailUrl: yt.thumbnailUrl ?? '',
          title: yt.title,
          artist: yt.sourceLabel || 'YouTube',
          album: yt.sourceLabel || 'YouTube Music',
          durationSeconds: 0,
        },
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not play YouTube link.')
      return
    }
    if (typeof d.room?.playback?.seq === 'number') {
      lastSeqRef.current = Math.max(lastSeqRef.current, d.room.playback.seq)
    }
    setRoom(d.room)
    success(`Playing "${yt.title}" for everyone in the room`)
  }

  async function handleAddYouTubeChatToQueue(yt: NonNullable<RoomChatMsg['youtube']>) {
    if (!isHost || !roomId) return
    const trackKey = yt.playlistId && !yt.videoId ? `yt-pl:${yt.playlistId}` : `yt:${yt.videoId}`
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_youtube_to_queue',
        track: {
          trackKey,
          sourceType: 'youtube',
          youtubeVideoId: yt.videoId ?? '',
          youtubePlaylistId: yt.playlistId ?? '',
          youtubeUrl: yt.url,
          thumbnailUrl: yt.thumbnailUrl ?? '',
          title: yt.title,
          artist: yt.sourceLabel || 'YouTube',
          album: yt.sourceLabel || 'YouTube Music',
          durationSeconds: 0,
        },
      }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not add track to queue.')
      return
    }
    setRoom(d.room)
    success(`Added "${yt.title}" to room queue`)
  }

  async function handleYouTubeSyncControl(payload: {
    eventType: 'play' | 'pause' | 'seek' | 'rate' | 'restart'
    isPlaying: boolean
    currentTime: number
    playbackRate: number
  }) {
    if (!roomId) return
    const mappedEvent =
      payload.eventType === 'restart'
        ? 'seek'
        : payload.eventType === 'rate'
          ? 'rate'
          : payload.eventType
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType: mappedEvent,
        isPlaying: payload.isPlaying,
        currentTime: payload.currentTime,
        playbackRate: payload.playbackRate,
      }),
    })
    if (res.ok) {
      const d = await res.json()
      if (typeof d.playback?.seq === 'number') {
        lastSeqRef.current = Math.max(lastSeqRef.current, d.playback.seq)
      }
      setRoom((prev) => (prev ? { ...prev, playback: d.playback ?? prev.playback } : prev))
    }
  }

  async function handleSelectPlaylistForRoom(playlist: PlaylistItem) {
    const byId = new Map(myTracks.map((t) => [t._id, t]))
    const list: TrackInfo[] = playlist.trackIds
      .map((id) => byId.get(id))
      .filter((t): t is MusicTrackItem => Boolean(t))
      .map((t) => ({
        trackKey: t.trackKey,
        sourceType: t.sourceType ?? 'local',
        youtubeVideoId: t.youtubeVideoId,
        youtubePlaylistId: t.youtubePlaylistId,
        youtubeUrl: t.youtubeUrl,
        thumbnailUrl: t.thumbnailUrl,
        title: t.title,
        artist: t.artist,
        album: t.album,
        durationSeconds: t.durationSeconds,
        artworkGradient: t.artworkGradient,
      }))
    if (list.length === 0) {
      error('This playlist has no tracks yet.')
      return
    }
    setPlaylistModalOpen(false)
    await applyTracksToRoom(list)
  }

  async function handleSkipTrack(direction: 'next' | 'prev') {
    if (!isHost || !room || room.queue.length === 0) return
    const idx = room.currentTrack
      ? room.queue.findIndex((t) => t.trackKey === room.currentTrack?.trackKey)
      : 0
    const nextIdx =
      direction === 'next'
        ? (idx + 1) % room.queue.length
        : (idx - 1 + room.queue.length) % room.queue.length
    const target = room.queue[nextIdx]
    if (!target) return
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_track', track: target }),
    })
    if (res.ok) {
      const d = await res.json()
      setRoom(d.room)
      setTimeout(() => {
        if (audioRef.current) {
          void audioRef.current.play().catch(() => {})
        }
      }, 200)
    }
  }

  async function handleRemoveFromQueue(index: number) {
    if (!isHost || !room) return
    const nextQueue = room.queue.filter((_, i) => i !== index)
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_queue', queue: nextQueue }),
    })
    if (res.ok) {
      const d = await res.json()
      setRoom(d.room)
    }
  }

  async function sendChat(content: string, type: 'text' | 'reaction' = 'text') {
    if (!content.trim() || !roomId) return
    const res = await fetch(`/api/entertainment/music/rooms/${roomId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: content.trim(), type }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      if (d.message) {
        setMessages((prev) =>
          prev.some((m) => m._id === d.message._id) ? prev : [...prev, d.message],
        )
      }
      if (type === 'text') setChatInput('')
    } else {
      error(d.error || 'Could not send message.')
    }
  }

  async function openInviteModal() {
    setInviteOpen(true)
    const res = await fetch('/api/entertainment/friends', { cache: 'no-store' })
    if (res.ok) {
      const d = await res.json()
      setFriends(d.friends ?? [])
    }
  }

  async function inviteFriend(inviteeId: string) {
    const res = await fetch('/api/entertainment/music/invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, inviteeId }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setInvitedIds((prev) => new Set(prev).add(inviteeId))
      success('Listening invitation sent!')
    } else {
      error(d.error || 'Could not send invitation.')
    }
  }

  async function leaveOrClose(closeAll: boolean) {
    await fetch(`/api/entertainment/music/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: closeAll ? 'close' : 'leave' }),
    }).catch(() => {})
    router.push('/entertainment/music')
  }

  if (loading || !room) {
    return <div className="h-64 rounded-2xl glass animate-pulse" />
  }

  const isYouTubeTrack = room.currentTrack?.sourceType === 'youtube'

  const syncStatusLabel = !hostOnline
    ? 'Host Disconnected'
    : isYouTubeTrack
      ? ytHealth === 'error'
        ? 'YouTube Playback Error'
        : ytHealth === 'buffering'
          ? 'Buffering'
          : connectionStatus === 'connected'
            ? 'Live Sync'
            : 'Reconnecting…'
      : !isHost && audioDeliveryState === 'failed'
        ? 'Audio Delivery Failed'
        : !isHost && room.playback.isPlaying && audioDeliveryState !== 'streaming'
          ? 'Connecting Audio…'
          : connectionStatus === 'connected'
            ? 'Live Sync'
            : 'Reconnecting…'

  return (
    <div className="space-y-4 pb-8">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/mpeg,audio/mp3,audio/wav,audio/flac,audio/mp4,audio/aac,audio/ogg,.mp3,.wav,.flac,.m4a,.aac,.ogg"
        onChange={(e) => void handleBrowserFilesChosen(e)}
        className="hidden"
      />

      {/* Header */}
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
                success(`Copied code ${room.roomCode}`)
              }}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-mono font-semibold cursor-pointer"
              style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
            >
              {room.roomCode} <Copy size={11} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  void navigator.clipboard?.writeText(window.location.href)
                  success('Copied room link!')
                }
              }}
              className="glass-subtle inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs cursor-pointer"
            >
              <Link2 size={11} /> Copy Link
            </button>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
              style={{
                background:
                  !hostOnline || audioDeliveryState === 'failed'
                    ? 'var(--danger-dim)'
                    : syncStatusLabel === 'Live Sync'
                      ? 'var(--success-dim)'
                      : 'var(--warning-dim)',
                color:
                  !hostOnline || audioDeliveryState === 'failed'
                    ? 'var(--danger-text)'
                    : syncStatusLabel === 'Live Sync'
                      ? 'var(--success-text)'
                      : 'var(--warning-text)',
              }}
            >
              <Wifi size={11} />
              {syncStatusLabel}
            </span>
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {isHost ? 'Host (Audio & Queue Controller)' : 'Listener (Read-Only)'} • Seq #{room.playback.seq}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton variant="secondary" size="xs" onClick={() => void openInviteModal()} icon={<UserPlus size={13} />}>
            Invite Friends
          </GlassButton>
          {isHost ? (
            <GlassButton variant="danger" size="xs" onClick={() => void leaveOrClose(true)} icon={<Power size={13} />}>
              End Room
            </GlassButton>
          ) : (
            <GlassButton variant="secondary" size="xs" onClick={() => void leaveOrClose(false)} icon={<LogOut size={13} />}>
              Leave
            </GlassButton>
          )}
        </div>
      </GlassCard>

      {!hostOnline && !isHost && (
        <GlassCard padding="sm" className="flex items-center gap-2 text-xs" style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}>
          <AlertTriangle size={15} />
          <span>The host has disconnected. Waiting for host to reconnect…</span>
        </GlassCard>
      )}

      {audioError && (
        <GlassCard padding="sm" className="flex items-center gap-2 text-xs" style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}>
          <AlertTriangle size={15} />
          <span>{audioError}</span>
        </GlassCard>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 space-y-4">
          {/* Waiting Screen OR Active Audio Stage */}
          <GlassCard level="regular" className="space-y-4">
            {!room.currentTrack ? (
              <div className="py-8 text-center space-y-4">
                <Disc3 size={42} className="mx-auto opacity-70" style={{ color: 'var(--accent)' }} />
                {isHost ? (
                  <>
                    <div>
                      <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                        Select Music to Start Listening Together
                      </h2>
                      <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                        Choose local audio files from your computer or load one of your playlists.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <GlassButton
                        variant="primary"
                        size="sm"
                        loading={selectingLocal}
                        onClick={() => void handleChooseLocalMusic()}
                        icon={<FolderOpen size={14} />}
                      >
                        Choose Local Music
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="sm"
                        onClick={() => setPlaylistModalOpen(true)}
                        icon={<ListMusic size={14} />}
                      >
                        Choose Playlist
                      </GlassButton>
                    </div>
                  </>
                ) : (
                  <div>
                    <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                      Waiting for host to select music…
                    </h2>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                      You will automatically hear the music as soon as the host starts playing.
                    </p>
                  </div>
                )}
              </div>
            ) : isYouTubeTrack && room.currentTrack?.youtubeVideoId ? (
              <div className="space-y-2">
                <YouTubeSyncPlayer
                  videoId={room.currentTrack.youtubeVideoId}
                  title={room.currentTrack.title}
                  canControl
                  playback={room.playback}
                  autoplayLabel="Join Audio / Start Listening"
                  onLocalControl={(payload) => void handleYouTubeSyncControl(payload)}
                  onHealthChange={(h, err) => {
                    setYtHealth(h)
                    setYtError(err ?? null)
                  }}
                />
                {ytError && (
                  <p className="text-xs font-medium" style={{ color: 'var(--danger-text)' }}>
                    {ytError}
                  </p>
                )}
              </div>
            ) : isYouTubeTrack && room.currentTrack?.youtubePlaylistId ? (
              <div className="space-y-2">
                <iframe
                  title={room.currentTrack.title}
                  src={`https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(room.currentTrack.youtubePlaylistId)}&enablejsapi=1`}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  allowFullScreen
                  className="w-full aspect-video rounded-xl bg-black"
                />
                <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {room.currentTrack.title}
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className="w-20 h-20 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-md"
                      style={{ background: room.currentTrack.artworkGradient }}
                    >
                      <Disc3 size={34} className={room.playback.isPlaying ? 'animate-spin' : ''} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                        {room.playback.isPlaying ? 'Now Playing Together' : 'Paused'}
                      </p>
                      <h2 className="text-lg font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {room.currentTrack.title}
                      </h2>
                      <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                        {room.currentTrack.artist} • {room.currentTrack.album} •{' '}
                        {formatTime(displayPosition)}
                        {room.currentTrack.durationSeconds > 0
                          ? ` / ${formatTime(room.currentTrack.durationSeconds)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {!isHost && (
                    <div className="flex items-center gap-2">
                      {needsAudioGesture && (
                        <GlassButton
                          variant="primary"
                          size="xs"
                          onClick={() => {
                            if (audioRef.current) {
                              void audioRef.current.play()
                              setNeedsAudioGesture(false)
                            }
                          }}
                          icon={<Volume2 size={13} />}
                        >
                          Enable Audio
                        </GlassButton>
                      )}
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        onClick={() => void requestHostAudio()}
                        icon={<RefreshCw size={12} />}
                      >
                        {audioDeliveryState === 'streaming' ? 'Reconnect Audio' : 'Connect Audio'}
                      </GlassButton>
                    </div>
                  )}
                </div>
              </>
            )}

            <audio
              ref={audioRef}
              controls={isHost && Boolean(room.currentTrack) && !isYouTubeTrack}
              onPlay={() => {
                if (isHost && !isYouTubeTrack) {
                  for (const p of room.participants) {
                    if (p.userId !== myUserId) void streamAudioToListener(p.userId, false)
                  }
                  void pushHostSync(true, 'play')
                }
              }}
              onPause={() => isHost && !isYouTubeTrack && void pushHostSync(false, 'pause')}
              onSeeked={() =>
                isHost && !isYouTubeTrack && void pushHostSync(!audioRef.current?.paused, 'seek')
              }
              onEnded={() => isHost && !isYouTubeTrack && void handleSkipTrack('next')}
              onError={() =>
                !isYouTubeTrack &&
                setAudioError('This audio file format or codec is not supported by your browser.')
              }
              className={room.currentTrack && isHost && !isYouTubeTrack ? 'w-full' : 'hidden'}
            />

            {isHost && room.currentTrack && (
              <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {!isYouTubeTrack ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={room.queue.length < 2}
                        onClick={() => void handleSkipTrack('prev')}
                        icon={<SkipBack size={12} />}
                      >
                        Prev
                      </GlassButton>
                      <GlassButton
                        variant="primary"
                        size="xs"
                        onClick={() => {
                          if (!audioRef.current) return
                          if (audioRef.current.paused) void audioRef.current.play()
                          else audioRef.current.pause()
                        }}
                        icon={
                          room.playback.isPlaying ? (
                            <Pause size={12} />
                          ) : (
                            <Play size={12} fill="currentColor" />
                          )
                        }
                      >
                        {room.playback.isPlaying ? 'Pause' : 'Play'}
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={room.queue.length < 2}
                        onClick={() => void handleSkipTrack('next')}
                        icon={<SkipForward size={12} />}
                      >
                        Next
                      </GlassButton>
                    </div>
                  ) : (
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      YouTube player controls above sync to all listeners.
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      loading={selectingLocal}
                      onClick={() => void handleChooseLocalMusic()}
                      icon={<FolderOpen size={12} />}
                    >
                      Choose Local Music
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      onClick={() => setPlaylistModalOpen(true)}
                      icon={<ListMusic size={12} />}
                    >
                      Choose Playlist
                    </GlassButton>
                  </div>
                </div>
              </div>
            )}

            {/* Emoji Reactions */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
              <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>
                React:
              </span>
              {['🔥', '🎵', '❤️', '🙌', '🎧'].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void sendChat(emoji, 'reaction')}
                  className="glass-subtle px-2.5 py-1 rounded-full text-sm cursor-pointer hover:scale-105 transition-transform"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </GlassCard>

          {/* Room Queue */}
          {room.queue.length > 0 && (
            <GlassCard level="regular" className="space-y-3">
              <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Music2 size={15} style={{ color: 'var(--accent)' }} />
                <span>Room Queue ({room.queue.length})</span>
              </h3>
              <div className="max-h-52 overflow-y-auto space-y-1.5">
                {room.queue.map((t, idx) => {
                  const isCurrent = room.currentTrack?.trackKey === t.trackKey
                  return (
                    <div key={`${t.trackKey}-${idx}`} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold truncate"
                          style={{ color: isCurrent ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                          {idx + 1}. {t.title}
                        </p>
                        <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                          {t.artist}
                        </p>
                      </div>
                      {isHost && (
                        <div className="flex items-center gap-1.5">
                          {!isCurrent && (
                            <GlassButton
                              variant="secondary"
                              size="xs"
                              onClick={async () => {
                                const res = await fetch(`/api/entertainment/music/rooms/${roomId}`, {
                                  method: 'PATCH',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ action: 'update_track', track: t }),
                                })
                                if (res.ok) {
                                  const d = await res.json()
                                  setRoom(d.room)
                                }
                              }}
                            >
                              Play
                            </GlassButton>
                          )}
                          <GlassButton
                            variant="ghost"
                            size="xs"
                            onClick={() => void handleRemoveFromQueue(idx)}
                            icon={<Trash2 size={11} />}
                            aria-label="Remove from queue"
                          >
                            Remove
                          </GlassButton>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </GlassCard>
          )}

          {/* Participants */}
          {(() => {
            const uniqueListeners = dedupeListeningParticipantList(
              room.participants ?? [],
              room.hostId,
            )
            return (
              <GlassCard padding="sm" className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                  <Users size={13} /> Listeners ({uniqueListeners.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {uniqueListeners.map((p) => (
                    <div
                      key={p.membershipId || `${room._id}:${p.userId}`}
                      className="glass-subtle px-3 py-1.5 rounded-full text-xs flex items-center gap-2"
                    >
                      <span className="w-2 h-2 rounded-full" style={{ background: 'var(--success)' }} />
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {p.name}
                      </span>
                      {p.role === 'host' && (
                        <span className="text-[10px] px-1.5 rounded font-semibold" style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}>
                          Host
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </GlassCard>
            )
          })()}
        </div>

        {/* Room Chat */}
        <GlassCard padding="none" className="flex flex-col h-[460px] xl:h-[560px] overflow-hidden">
          <div className="px-4 py-3 flex items-center gap-2" style={{ borderBottom: '1px solid var(--border)' }}>
            <MessageSquare size={15} style={{ color: 'var(--accent)' }} />
            <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Listening Room Chat
            </h2>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
            {messages.map((m) => (
              <div
                key={m._id}
                className={`rounded-xl px-3 py-2 text-xs ${
                  m.senderId === myUserId ? 'ml-6' : 'mr-6 glass-subtle'
                }`}
                style={
                  m.senderId === myUserId
                    ? { background: 'var(--accent-dim)' }
                    : undefined
                }
              >
                <p className="text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  {m.senderName}
                </p>
                <p className={m.type === 'reaction' ? 'text-xl' : ''} style={{ color: 'var(--text-primary)' }}>
                  {m.content}
                </p>
                {m.type === 'youtube_share' && m.youtube && (
                  <div className="mt-2 rounded-xl overflow-hidden glass-subtle p-2 space-y-2">
                    {m.youtube.thumbnailUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={m.youtube.thumbnailUrl}
                        alt={m.youtube.title}
                        className="w-full h-24 object-cover rounded-lg bg-black"
                      />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={m.youtube.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-semibold line-clamp-2 hover:underline inline-flex items-center gap-1"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span>{m.youtube.title}</span>
                        <ExternalLink size={10} className="shrink-0" />
                      </a>
                      <span
                        className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                        style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                      >
                        {m.youtube.sourceLabel || 'YouTube'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <GlassButton
                        variant="primary"
                        size="xs"
                        className="flex-1"
                        onClick={() => void handlePlayYouTubeFromChat(m.youtube!)}
                        icon={<Play size={11} fill="currentColor" />}
                      >
                        Play
                      </GlassButton>
                      {isHost && (
                        <GlassButton
                          variant="secondary"
                          size="xs"
                          onClick={() => void handleAddYouTubeChatToQueue(m.youtube!)}
                          icon={<Plus size={11} />}
                        >
                          Add to Queue
                        </GlassButton>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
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
              placeholder="Message or paste YouTube / YouTube Music link…"
              className="glass-input flex-1 min-w-0 px-3 py-2 rounded-xl text-xs"
            />
            <GlassButton type="submit" variant="primary" size="xs" icon={<Send size={13} />}>
              Send
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {/* Choose Playlist Modal */}
      {playlistModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <GlassCard level="floating" className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Choose a Local Playlist
              </h3>
              <button type="button" onClick={() => setPlaylistModalOpen(false)} className="p-1.5 rounded-lg nav-hover cursor-pointer">
                <X size={16} />
              </button>
            </div>
            {playlists.length === 0 ? (
              <p className="text-xs text-center py-4" style={{ color: 'var(--text-muted)' }}>
                No playlists created yet. Create a playlist on the Music page first.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {playlists.map((pl) => (
                  <div key={pl._id} className="glass-subtle flex items-center justify-between px-3 py-2.5 rounded-xl">
                    <div>
                      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {pl.name}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {pl.trackIds.length} track(s)
                      </p>
                    </div>
                    <GlassButton variant="primary" size="xs" onClick={() => void handleSelectPlaylistForRoom(pl)}>
                      Load Playlist
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm">
          <GlassCard level="floating" className="w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Invite Friends to Listen
              </h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1.5 rounded-lg nav-hover cursor-pointer">
                <X size={16} />
              </button>
            </div>
            {friends.length === 0 ? (
              <p className="text-xs text-center py-4" style={{ color: 'var(--text-muted)' }}>
                No friends added yet. Add friends in the Friends tab!
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {friends.map((f) => (
                  <div key={f.userId} className="glass-subtle flex items-center justify-between px-3 py-2 rounded-xl">
                    <div>
                      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {f.name}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {f.publicId}
                      </p>
                    </div>
                    <GlassButton
                      variant={invitedIds.has(f.userId) ? 'success' : 'primary'}
                      size="xs"
                      disabled={invitedIds.has(f.userId)}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      {invitedIds.has(f.userId) ? 'Invited' : 'Invite'}
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  )
}
