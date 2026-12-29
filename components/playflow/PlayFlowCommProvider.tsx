'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Room as LiveKitRoom,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client'
import {
  isPlayFlowCommSupportedClient,
  type CommParticipantDTO,
  type FloatingCommLayoutMode,
  type PlayFlowCommMode,
} from '@/lib/playflow/commClient'
import { useToast } from '@/components/ui/Toast'

export interface ActiveCommGameRoom {
  roomId: string
  roomName: string
  gameType: string
  myUserId: string
  isClosed?: boolean
}

export interface CommRoomSnapshot {
  roomId: string
  gameType: string
  maxVideoParticipants: number
  isActive: boolean
  closedReason: string | null
  participants: CommParticipantDTO[]
}

export type CommConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'

interface PlayFlowCommContextValue {
  supported: boolean
  activeRoom: ActiveCommGameRoom | null
  setActiveRoom: (room: ActiveCommGameRoom | null) => void
  commRoom: CommRoomSnapshot | null
  joined: boolean
  commMode: PlayFlowCommMode
  layoutMode: FloatingCommLayoutMode
  setLayoutMode: (mode: FloatingCommLayoutMode) => void
  audioEnabled: boolean
  videoEnabled: boolean
  connectionStatus: CommConnectionStatus
  networkQuality: 'good' | 'fair' | 'poor'
  permissionError: string | null
  localStream: MediaStream | null
  remoteStreams: Record<string, MediaStream>
  speakingUserIds: string[]
  participantVolumes: Record<string, number>
  setParticipantVolume: (userId: string, volume: number) => void
  audioInputs: MediaDeviceInfo[]
  audioOutputs: MediaDeviceInfo[]
  selectedMicId: string
  selectedSpeakerId: string
  selectMicDevice: (deviceId: string) => Promise<void>
  selectSpeakerDevice: (deviceId: string) => void
  joinComm: (mode: PlayFlowCommMode) => Promise<void>
  leaveComm: () => Promise<void>
  toggleAudio: () => Promise<void>
  toggleVideo: () => Promise<void>
}

const PlayFlowCommContext = createContext<PlayFlowCommContextValue | null>(null)

export function usePlayFlowComm() {
  const ctx = useContext(PlayFlowCommContext)
  if (!ctx) {
    throw new Error('usePlayFlowComm must be used within PlayFlowCommProvider')
  }
  return ctx
}

export function PlayFlowCommProvider({ children }: { children: React.ReactNode }) {
  const { error: toastError } = useToast()
  const [supported, setSupported] = useState(false)
  const [activeRoom, setActiveRoomState] = useState<ActiveCommGameRoom | null>(null)
  const [commRoom, setCommRoom] = useState<CommRoomSnapshot | null>(null)
  const [joined, setJoined] = useState(false)
  const [commMode, setCommMode] = useState<PlayFlowCommMode>('voice')
  const [layoutMode, setLayoutMode] = useState<FloatingCommLayoutMode>('voice')
  const [audioEnabled, setAudioEnabled] = useState(true)
  const [videoEnabled, setVideoEnabled] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<CommConnectionStatus>('idle')
  const [networkQuality, setNetworkQuality] = useState<'good' | 'fair' | 'poor'>('good')
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const [speakingUserIds, setSpeakingUserIds] = useState<string[]>([])
  const [participantVolumes, setParticipantVolumes] = useState<Record<string, number>>({})
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([])
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([])
  const [selectedMicId, setSelectedMicId] = useState('')
  const [selectedSpeakerId, setSelectedSpeakerId] = useState('')

  const livekitRef = useRef<LiveKitRoom | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const iceServersRef = useRef<RTCIceServer[]>([
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ])
  const rtcModeRef = useRef<'sfu' | 'mesh'>('mesh')
  const localStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analysersRef = useRef<Map<string, AnalyserNode>>(new Map())
  const activeRoomRef = useRef<ActiveCommGameRoom | null>(null)
  const joinedRef = useRef(false)

  useEffect(() => {
    setSupported(isPlayFlowCommSupportedClient())
  }, [])

  useEffect(() => {
    activeRoomRef.current = activeRoom
  }, [activeRoom])

  useEffect(() => {
    joinedRef.current = joined
  }, [joined])

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      setAudioInputs(devices.filter((d) => d.kind === 'audioinput'))
      setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'))
    } catch {
      // ignore device enumeration errors
    }
  }, [])

  const stopAllMedia = useCallback(() => {
    if (livekitRef.current) {
      void livekitRef.current.disconnect()
      livekitRef.current = null
    }
    for (const pc of peersRef.current.values()) {
      pc.close()
    }
    peersRef.current.clear()

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
    }
    setLocalStream(null)
    setRemoteStreams({})
    analysersRef.current.clear()
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined)
      audioContextRef.current = null
    }
    setSpeakingUserIds([])
  }, [])

  const registerAudioAnalyser = useCallback((userId: string, stream: MediaStream) => {
    if (typeof window === 'undefined') return
    if (stream.getAudioTracks().length === 0) return
    try {
      if (!audioContextRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (!AudioCtx) return
        audioContextRef.current = new AudioCtx()
      }
      const ctx = audioContextRef.current
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      analysersRef.current.set(userId, analyser)
    } catch {
      // ignore audio context errors
    }
  }, [])

  // Speaking level polling loop
  useEffect(() => {
    if (!joined) return
    const buffer = new Uint8Array(64)
    const id = setInterval(() => {
      const speakers: string[] = []
      for (const [uid, analyser] of analysersRef.current.entries()) {
        analyser.getByteFrequencyData(buffer)
        let sum = 0
        for (let i = 0; i < buffer.length; i++) sum += buffer[i]
        const avg = sum / buffer.length
        if (avg > 14) speakers.push(uid)
      }
      setSpeakingUserIds(speakers)
    }, 220)
    return () => clearInterval(id)
  }, [joined])

  const sendSignal = useCallback(
    async (roomId: string, toUserId: string, type: 'offer' | 'answer' | 'ice-candidate', payload: unknown) => {
      await fetch(`/api/playflow/rooms/${roomId}/comm/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toUserId, type, payload }),
      }).catch(() => undefined)
    },
    [],
  )

  const createMeshPeer = useCallback(
    (roomId: string, remoteUserId: string, initiator: boolean) => {
      const existing = peersRef.current.get(remoteUserId)
      if (existing) return existing

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current })
      peersRef.current.set(remoteUserId, pc)

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localStreamRef.current!)
        })
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void sendSignal(roomId, remoteUserId, 'ice-candidate', ev.candidate.toJSON())
        }
      }

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track])
        setRemoteStreams((prev) => ({ ...prev, [remoteUserId]: stream }))
        registerAudioAnalyser(remoteUserId, stream)
      }

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState
        if (st === 'connected' || st === 'completed') {
          setConnectionStatus('connected')
          setNetworkQuality('good')
        } else if (st === 'disconnected') {
          setConnectionStatus('reconnecting')
          setNetworkQuality('fair')
          if (initiator && pc.restartIce) {
            pc.restartIce()
          }
        } else if (st === 'failed') {
          setNetworkQuality('poor')
        }
      }

      if (initiator) {
        void pc
          .createOffer()
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => sendSignal(roomId, remoteUserId, 'offer', offer))
          .catch(() => undefined)
      }

      return pc
    },
    [registerAudioAnalyser, sendSignal],
  )

  const leaveComm = useCallback(async () => {
    const cur = activeRoomRef.current
    stopAllMedia()
    setJoined(false)
    setConnectionStatus('idle')
    setPermissionError(null)
    if (cur) {
      await fetch(`/api/playflow/rooms/${cur.roomId}/comm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave' }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.commRoom) setCommRoom(d.commRoom)
        })
        .catch(() => undefined)
    }
  }, [stopAllMedia])

  const setActiveRoom = useCallback(
    (next: ActiveCommGameRoom | null) => {
      setActiveRoomState((prev) => {
        if (prev && next && prev.roomId !== next.roomId && joinedRef.current) {
          void leaveComm()
        }
        return next
      })
    },
    [leaveComm],
  )

  // Close comm automatically if game room closes
  useEffect(() => {
    if (activeRoom?.isClosed && joined) {
      void leaveComm()
    }
  }, [activeRoom?.isClosed, joined, leaveComm])

  // Fetch initial comm room state when activeRoom changes
  useEffect(() => {
    if (!supported || !activeRoom?.roomId) {
      setCommRoom(null)
      return
    }
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch(`/api/playflow/rooms/${activeRoom.roomId}/comm`, { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && data?.commRoom) {
          setCommRoom(data.commRoom)
          if (data.rtcConfig?.iceServers) {
            iceServersRef.current = data.rtcConfig.iceServers
          }
        }
      } catch {
        // ignore
      }
    }
    void load()

    const es = new EventSource(`/api/playflow/rooms/${activeRoom.roomId}/stream`)
    es.addEventListener('comm-updated', (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data)
        if (payload?.commRoom) {
          setCommRoom(payload.commRoom)
          if (payload.commRoom.isActive === false) {
            if (joinedRef.current) void leaveComm()
            setActiveRoomState(null)
          }
        }
      } catch {
        // ignore
      }
    })
    es.addEventListener('room-closed', () => {
      if (joinedRef.current) void leaveComm()
      setActiveRoomState(null)
    })

    return () => {
      cancelled = true
      es.close()
    }
  }, [supported, activeRoom?.roomId, leaveComm])

  // Heartbeat + mesh signaling poll while joined
  useEffect(() => {
    if (!joined || !activeRoom?.roomId) return
    const roomId = activeRoom.roomId
    const myId = activeRoom.myUserId

    const hb = setInterval(() => {
      void fetch(`/api/playflow/rooms/${roomId}/comm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'heartbeat' }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.commRoom) setCommRoom(d.commRoom)
        })
        .catch(() => undefined)
    }, 15_000)

    const sig = setInterval(() => {
      if (rtcModeRef.current !== 'mesh') return
      void fetch(`/api/playflow/rooms/${roomId}/comm/signal`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then(async (d) => {
          const signals = Array.isArray(d?.signals) ? d.signals : []
          for (const s of signals) {
            const pc = createMeshPeer(roomId, s.fromUserId, false)
            if (s.type === 'offer') {
              await pc.setRemoteDescription(new RTCSessionDescription(s.payload))
              const answer = await pc.createAnswer()
              await pc.setLocalDescription(answer)
              await sendSignal(roomId, s.fromUserId, 'answer', answer)
            } else if (s.type === 'answer') {
              if (pc.signalingState !== 'stable') {
                await pc.setRemoteDescription(new RTCSessionDescription(s.payload))
              }
            } else if (s.type === 'ice-candidate') {
              await pc.addIceCandidate(new RTCIceCandidate(s.payload)).catch(() => undefined)
            }
          }
        })
        .catch(() => undefined)
    }, 1400)

    // Initiate mesh offers to peers with lexicographically greater userId
    if (rtcModeRef.current === 'mesh' && commRoom) {
      for (const p of commRoom.participants) {
        if (p.userId !== myId && myId < p.userId && !peersRef.current.has(p.userId)) {
          createMeshPeer(roomId, p.userId, true)
        }
      }
    }

    return () => {
      clearInterval(hb)
      clearInterval(sig)
    }
  }, [joined, activeRoom?.roomId, activeRoom?.myUserId, commRoom, createMeshPeer, sendSignal])

  const joinComm = useCallback(
    async (mode: PlayFlowCommMode) => {
      if (!supported || !activeRoom?.roomId) return
      setPermissionError(null)
      setConnectionStatus('connecting')

      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true,
          video: mode === 'video',
        })
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? `Microphone${mode === 'video' ? '/camera' : ''} permission denied. Please allow access in your browser or desktop settings.`
            : 'Unable to access microphone or camera.'
        setPermissionError(msg)
        setConnectionStatus('error')
        toastError(msg)
        return
      }

      await refreshDevices()

      const res = await fetch(`/api/playflow/rooms/${activeRoom.roomId}/comm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'join',
          mode,
          audioEnabled: true,
          videoEnabled: mode === 'video',
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        stream.getTracks().forEach((t) => t.stop())
        const msg = data?.error || 'Could not join communication room.'
        setPermissionError(msg)
        setConnectionStatus('error')
        toastError(msg)
        return
      }

      stopAllMedia()
      localStreamRef.current = stream
      setLocalStream(stream)
      registerAudioAnalyser(activeRoom.myUserId, stream)
      setCommRoom(data.commRoom)
      setCommMode(mode)
      setLayoutMode(mode === 'video' ? 'video' : 'voice')
      setAudioEnabled(true)
      setVideoEnabled(mode === 'video')
      setJoined(true)

      if (data.rtc?.mode === 'sfu' && data.rtc?.wsUrl && data.rtc?.token) {
        rtcModeRef.current = 'sfu'
        try {
          const lkRoom = new LiveKitRoom({ adaptiveStream: true, dynacast: true })
          livekitRef.current = lkRoom

          const syncLkStreams = () => {
            const next: Record<string, MediaStream> = {}
            lkRoom.remoteParticipants.forEach((rp: RemoteParticipant) => {
              const tracks: MediaStreamTrack[] = []
              rp.trackPublications.forEach((pub) => {
                if (pub.track?.mediaStreamTrack) tracks.push(pub.track.mediaStreamTrack)
              })
              if (tracks.length > 0) {
                const ms = new MediaStream(tracks)
                next[rp.identity] = ms
                registerAudioAnalyser(rp.identity, ms)
              }
            })
            setRemoteStreams(next)
          }

          lkRoom
            .on(RoomEvent.TrackSubscribed, (_track: RemoteTrack) => syncLkStreams())
            .on(RoomEvent.TrackUnsubscribed, () => syncLkStreams())
            .on(RoomEvent.ParticipantDisconnected, () => syncLkStreams())
            .on(RoomEvent.Reconnecting, () => setConnectionStatus('reconnecting'))
            .on(RoomEvent.Reconnected, () => setConnectionStatus('connected'))

          await lkRoom.connect(data.rtc.wsUrl, data.rtc.token)
          for (const track of stream.getTracks()) {
            await lkRoom.localParticipant.publishTrack(track, {
              source: track.kind === 'video' ? Track.Source.Camera : Track.Source.Microphone,
            })
          }
          syncLkStreams()
          setConnectionStatus('connected')
        } catch {
          setConnectionStatus('error')
          toastError('Failed to connect to LiveKit media server.')
        }
      } else {
        rtcModeRef.current = 'mesh'
        if (data.rtc?.iceServers) iceServersRef.current = data.rtc.iceServers
        setConnectionStatus('connected')
      }
    },
    [supported, activeRoom, selectedMicId, refreshDevices, stopAllMedia, registerAudioAnalyser, toastError],
  )

  const toggleAudio = useCallback(async () => {
    if (!joined || !activeRoom?.roomId) return
    const next = !audioEnabled
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next
    })
    setAudioEnabled(next)
    await fetch(`/api/playflow/rooms/${activeRoom.roomId}/comm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_media', audioEnabled: next }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.commRoom) setCommRoom(d.commRoom)
      })
      .catch(() => undefined)
  }, [joined, activeRoom, audioEnabled])

  const toggleVideo = useCallback(async () => {
    if (!joined || !activeRoom?.roomId) return
    const next = !videoEnabled
    if (next && (!localStreamRef.current || localStreamRef.current.getVideoTracks().length === 0)) {
      await joinComm('video')
      return
    }
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next
    })
    setVideoEnabled(next)
    if (next) setLayoutMode('video')
    await fetch(`/api/playflow/rooms/${activeRoom.roomId}/comm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_media',
        mode: next ? 'video' : commMode,
        videoEnabled: next,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.commRoom) setCommRoom(d.commRoom)
      })
      .catch(() => undefined)
  }, [joined, activeRoom, videoEnabled, commMode, joinComm])

  const selectMicDevice = useCallback(
    async (deviceId: string) => {
      setSelectedMicId(deviceId)
      if (!joined) return
      try {
        const newStream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: deviceId } },
        })
        const newTrack = newStream.getAudioTracks()[0]
        if (!newTrack) return
        newTrack.enabled = audioEnabled
        const oldTrack = localStreamRef.current?.getAudioTracks()[0]
        if (oldTrack && localStreamRef.current) {
          localStreamRef.current.removeTrack(oldTrack)
          oldTrack.stop()
        }
        localStreamRef.current?.addTrack(newTrack)
        for (const pc of peersRef.current.values()) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio')
          if (sender) await sender.replaceTrack(newTrack)
        }
      } catch {
        toastError('Could not switch microphone device.')
      }
    },
    [joined, audioEnabled, toastError],
  )

  const setParticipantVolume = useCallback((userId: string, volume: number) => {
    setParticipantVolumes((prev) => ({ ...prev, [userId]: Math.max(0, Math.min(1, volume)) }))
  }, [])

  useEffect(() => {
    return () => {
      stopAllMedia()
    }
  }, [stopAllMedia])

  const value = useMemo<PlayFlowCommContextValue>(
    () => ({
      supported,
      activeRoom,
      setActiveRoom,
      commRoom,
      joined,
      commMode,
      layoutMode,
      setLayoutMode,
      audioEnabled,
      videoEnabled,
      connectionStatus,
      networkQuality,
      permissionError,
      localStream,
      remoteStreams,
      speakingUserIds,
      participantVolumes,
      setParticipantVolume,
      audioInputs,
      audioOutputs,
      selectedMicId,
      selectedSpeakerId,
      selectMicDevice,
      selectSpeakerDevice: setSelectedSpeakerId,
      joinComm,
      leaveComm,
      toggleAudio,
      toggleVideo,
    }),
    [
      supported,
      activeRoom,
      setActiveRoom,
      commRoom,
      joined,
      commMode,
      layoutMode,
      audioEnabled,
      videoEnabled,
      connectionStatus,
      networkQuality,
      permissionError,
      localStream,
      remoteStreams,
      speakingUserIds,
      participantVolumes,
      setParticipantVolume,
      audioInputs,
      audioOutputs,
      selectedMicId,
      selectedSpeakerId,
      selectMicDevice,
      joinComm,
      leaveComm,
      toggleAudio,
      toggleVideo,
    ],
  )

  return <PlayFlowCommContext.Provider value={value}>{children}</PlayFlowCommContext.Provider>
}
