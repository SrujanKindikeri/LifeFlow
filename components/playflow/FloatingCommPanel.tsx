'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  GripHorizontal,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Radio,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { usePlayFlowComm } from '@/components/playflow/PlayFlowCommProvider'
import type { FloatingCommLayoutMode } from '@/lib/playflow/commClient'

const POS_KEY = 'lifeflow_playflow_comm_pos_v1'
const SIZE_KEY = 'lifeflow_playflow_comm_size_v1'

function RemoteAudioElement({
  stream,
  volume,
  sinkId,
}: {
  stream: MediaStream
  volume: number
  sinkId: string
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.srcObject = stream
    el.volume = volume
    if (sinkId && 'setSinkId' in el) {
      const sinkEl = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }
      void sinkEl.setSinkId?.(sinkId).catch(() => undefined)
    }
  }, [stream, volume, sinkId])

  return <audio ref={audioRef} autoPlay playsInline />
}

function VideoTile({
  stream,
  label,
  muted,
  audioEnabled,
  videoEnabled,
  isSpeaking,
}: {
  stream: MediaStream | null
  label: string
  muted?: boolean
  audioEnabled: boolean
  videoEnabled: boolean
  isSpeaking: boolean
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.srcObject = stream
  }, [stream])

  return (
    <div
      className={`relative aspect-video overflow-hidden rounded-2xl border glass-subtle transition ${
        isSpeaking ? 'border-emerald-500 ring-2 ring-emerald-400/40' : ''
      }`}
      style={isSpeaking ? undefined : { borderColor: 'var(--border)' }}
    >
      {stream && videoEnabled ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={muted}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-500/15 text-sm font-bold text-blue-600">
            {label.slice(0, 1).toUpperCase()}
          </div>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Camera Off
          </span>
        </div>
      )}

      <div
        className="glass-subtle absolute inset-x-1.5 bottom-1.5 flex items-center justify-between rounded-xl px-2 py-0.5 text-[11px]"
        style={{ color: 'var(--text-primary)' }}
      >
        <span className="truncate font-semibold">{label}</span>
        <span className="ml-1.5 shrink-0">
          {audioEnabled ? (
            <Mic className={`h-3 w-3 ${isSpeaking ? 'text-emerald-500' : ''}`} />
          ) : (
            <MicOff className="h-3 w-3 text-rose-500" />
          )}
        </span>
      </div>
    </div>
  )
}

export function FloatingCommPanel() {
  const {
    supported,
    activeRoom,
    commRoom,
    joined,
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
    selectSpeakerDevice,
    leaveComm,
    toggleAudio,
    toggleVideo,
  } = usePlayFlowComm()

  const [portalTarget, setPortalTarget] = useState<Element | null>(null)
  const [minimized, setMinimized] = useState(false)
  const [pipLayout, setPipLayout] = useState(false)
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 84 }
    try {
      const saved = sessionStorage.getItem(POS_KEY)
      if (saved) return JSON.parse(saved)
    } catch {
      // ignore
    }
    return { x: Math.max(16, window.innerWidth - 380), y: 84 }
  })
  const [size, setSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === 'undefined') return { w: 340, h: 360 }
    try {
      const saved = sessionStorage.getItem(SIZE_KEY)
      if (saved) return JSON.parse(saved)
    } catch {
      // ignore
    }
    return { w: 340, h: 360 }
  })

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const resizeRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(null)

  useEffect(() => {
    const syncTarget = () => {
      setPortalTarget(document.fullscreenElement ?? document.body)
    }
    syncTarget()
    document.addEventListener('fullscreenchange', syncTarget)
    return () => document.removeEventListener('fullscreenchange', syncTarget)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      sessionStorage.setItem(POS_KEY, JSON.stringify(pos))
    } catch {
      // ignore
    }
  }, [pos])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      sessionStorage.setItem(SIZE_KEY, JSON.stringify(size))
    } catch {
      // ignore
    }
  }, [size])

  useEffect(() => {
    const clampToViewport = () => {
      const maxX = Math.max(12, window.innerWidth - (minimized ? 220 : size.w) - 12)
      const maxY = Math.max(12, window.innerHeight - 80)
      setPos((prev) => ({
        x: Math.max(12, Math.min(maxX, prev.x)),
        y: Math.max(12, Math.min(maxY, prev.y)),
      }))
    }
    window.addEventListener('resize', clampToViewport)
    document.addEventListener('fullscreenchange', clampToViewport)
    return () => {
      window.removeEventListener('resize', clampToViewport)
      document.removeEventListener('fullscreenchange', clampToViewport)
    }
  }, [minimized, size.w])

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (dragRef.current) {
        const dx = e.clientX - dragRef.current.startX
        const dy = e.clientY - dragRef.current.startY
        const maxX = Math.max(12, window.innerWidth - (minimized ? 220 : size.w) - 12)
        const maxY = Math.max(12, window.innerHeight - 80)
        setPos({
          x: Math.max(12, Math.min(maxX, dragRef.current.origX + dx)),
          y: Math.max(12, Math.min(maxY, dragRef.current.origY + dy)),
        })
      } else if (resizeRef.current) {
        const dx = e.clientX - resizeRef.current.startX
        const dy = e.clientY - resizeRef.current.startY
        setSize({
          w: Math.max(280, Math.min(640, resizeRef.current.origW + dx)),
          h: Math.max(220, Math.min(620, resizeRef.current.origH + dy)),
        })
      }
    }
    const onUp = () => {
      dragRef.current = null
      resizeRef.current = null
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [minimized, size.w])

  if (!supported || !portalTarget || !joined || !activeRoom) {
    return null
  }

  const participants = commRoom?.participants ?? []
  const isLocalSpeaking = speakingUserIds.includes(activeRoom.myUserId)

  const panel = (
    <div
      style={{ left: pos.x, top: pos.y, width: minimized ? 'auto' : size.w }}
      className="fixed z-[9999] select-none"
    >
      {Object.entries(remoteStreams).map(([uid, stream]) => (
        <RemoteAudioElement
          key={uid}
          stream={stream}
          volume={participantVolumes[uid] ?? 1}
          sinkId={selectedSpeakerId}
        />
      ))}

      {minimized ? (
        <GlassCard
          level="floating"
          padding="none"
          catchlight
          className="flex items-center gap-2 rounded-full px-3 py-2 text-xs"
        >
          <button
            type="button"
            onPointerDown={(e) => {
              dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y }
            }}
            className="cursor-grab hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
            title="Drag"
          >
            <GripHorizontal className="h-4 w-4" />
          </button>
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              isLocalSpeaking || speakingUserIds.length > 0
                ? 'animate-pulse bg-emerald-500'
                : 'bg-blue-500'
            }`}
          />
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {participants.length} in Comms
          </span>
          <GlassButton
            variant={audioEnabled ? 'secondary' : 'danger'}
            size="xs"
            onClick={() => void toggleAudio()}
            title={audioEnabled ? 'Mute' : 'Unmute'}
          >
            {audioEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setMinimized(false)}
            title="Expand"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </GlassButton>
          <GlassButton
            variant="danger"
            size="xs"
            onClick={() => void leaveComm()}
            title="Leave"
          >
            <PhoneOff className="h-3.5 w-3.5" />
          </GlassButton>
        </GlassCard>
      ) : (
        <GlassCard
          level="floating"
          padding="none"
          catchlight
          style={{ minHeight: layoutMode === 'compact' ? 'auto' : size.h }}
          className="flex flex-col justify-between overflow-hidden rounded-2xl"
        >
          {/* Draggable Header */}
          <div
            onPointerDown={(e) => {
              dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y }
            }}
            className="flex cursor-grab items-center justify-between px-3.5 py-2.5 active:cursor-grabbing"
            style={{ borderBottom: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <Radio className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                  {activeRoom.roomName} Comms
                </p>
                <p className="flex items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  <Wifi
                    className={`h-2.5 w-2.5 ${
                      networkQuality === 'good'
                        ? 'text-emerald-500'
                        : networkQuality === 'fair'
                          ? 'text-amber-500'
                          : 'text-rose-500'
                    }`}
                  />
                  <span className="capitalize">{connectionStatus}</span>
                  <span>•</span>
                  <span>{participants.length} online</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
              {(['compact', 'voice', 'video'] as FloatingCommLayoutMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setLayoutMode(m)}
                  className={`rounded-lg px-2 py-1 text-[10px] font-semibold capitalize transition cursor-pointer ${
                    layoutMode === m ? 'bg-blue-500/15 text-blue-600' : 'hover:bg-black/5'
                  }`}
                  style={layoutMode === m ? undefined : { color: 'var(--text-secondary)' }}
                >
                  {m}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setMinimized(true)}
                className="rounded-lg p-1 hover:bg-black/5 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
                title="Minimize"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {permissionError && (
            <div className="mx-3 mt-2 rounded-xl border border-rose-300 bg-rose-50/90 px-3 py-1.5 text-[11px] text-rose-800">
              {permissionError}
            </div>
          )}

          {/* Body by Layout Mode */}
          <div className="flex-1 overflow-y-auto p-3">
            {layoutMode === 'compact' && (
              <div className="flex flex-wrap items-center gap-2">
                {participants.map((p) => {
                  const speaking = speakingUserIds.includes(p.userId)
                  return (
                    <div
                      key={p.userId}
                      className={`glass-subtle flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                        speaking ? 'border-emerald-400 ring-1 ring-emerald-400/40' : ''
                      }`}
                      style={speaking ? undefined : { borderColor: 'var(--border)' }}
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-500/15 text-[10px] font-bold text-blue-600">
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {p.name}
                      </span>
                      {p.audioEnabled ? (
                        <Mic className={`h-3 w-3 ${speaking ? 'text-emerald-500' : ''}`} style={speaking ? undefined : { color: 'var(--text-secondary)' }} />
                      ) : (
                        <MicOff className="h-3 w-3 text-rose-500" />
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {layoutMode === 'voice' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  {participants.map((p) => {
                    const speaking = speakingUserIds.includes(p.userId)
                    const isMe = p.userId === activeRoom.myUserId
                    const vol = participantVolumes[p.userId] ?? 1
                    return (
                      <div
                        key={p.userId}
                        className={`glass-subtle flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs ${
                          speaking ? 'border-emerald-400 ring-1 ring-emerald-400/35' : ''
                        }`}
                        style={speaking ? undefined : { borderColor: 'var(--border)' }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-[11px] font-bold text-blue-600">
                            {p.name.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {p.name} {isMe ? '(You)' : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!isMe && (
                            <div className="flex items-center gap-1">
                              <Volume2 className="h-3 w-3" style={{ color: 'var(--text-muted)' }} />
                              <input
                                type="range"
                                min={0}
                                max={100}
                                value={Math.round(vol * 100)}
                                onChange={(e) => setParticipantVolume(p.userId, Number(e.target.value) / 100)}
                                className="w-16 accent-blue-600"
                              />
                            </div>
                          )}
                          {p.audioEnabled ? (
                            <Mic className={`h-3.5 w-3.5 ${speaking ? 'text-emerald-500' : ''}`} style={speaking ? undefined : { color: 'var(--text-secondary)' }} />
                          ) : (
                            <MicOff className="h-3.5 w-3.5 text-rose-500" />
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>

                {(audioInputs.length > 0 || audioOutputs.length > 0) && (
                  <div className="space-y-1.5 pt-2 text-[11px]" style={{ borderTop: '1px solid var(--border)' }}>
                    {audioInputs.length > 0 && (
                      <select
                        value={selectedMicId}
                        onChange={(e) => void selectMicDevice(e.target.value)}
                        className="glass-subtle w-full rounded-xl px-2.5 py-1.5 text-xs"
                        style={{ border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                      >
                        <option value="">Default Microphone</option>
                        {audioInputs.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                          </option>
                        ))}
                      </select>
                    )}
                    {audioOutputs.length > 0 && (
                      <select
                        value={selectedSpeakerId}
                        onChange={(e) => selectSpeakerDevice(e.target.value)}
                        className="glass-subtle w-full rounded-xl px-2.5 py-1.5 text-xs"
                        style={{ border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                      >
                        <option value="">Default Speaker</option>
                        {audioOutputs.map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || `Speaker ${d.deviceId.slice(0, 6)}`}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
            )}

            {layoutMode === 'video' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span className="flex items-center gap-1">
                    <Users className="h-3 w-3" /> Max Video: {commRoom?.maxVideoParticipants ?? 4}
                  </span>
                  <GlassButton variant="secondary" size="xs" onClick={() => setPipLayout((v) => !v)}>
                    {pipLayout ? 'Grid View' : 'PiP View'}
                  </GlassButton>
                </div>

                <div className={pipLayout ? 'space-y-2' : 'grid grid-cols-2 gap-2'}>
                  <VideoTile
                    stream={localStream}
                    label="You"
                    muted
                    audioEnabled={audioEnabled}
                    videoEnabled={videoEnabled}
                    isSpeaking={isLocalSpeaking}
                  />
                  {participants
                    .filter((p) => p.userId !== activeRoom.myUserId)
                    .map((p) => (
                      <VideoTile
                        key={p.userId}
                        stream={remoteStreams[p.userId] ?? null}
                        label={p.name}
                        audioEnabled={p.audioEnabled}
                        videoEnabled={p.videoEnabled}
                        isSpeaking={speakingUserIds.includes(p.userId)}
                      />
                    ))}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Controls */}
          <div
            className="flex items-center justify-between px-3.5 py-2.5"
            style={{ borderTop: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-1.5">
              <GlassButton
                variant={audioEnabled ? 'secondary' : 'danger'}
                size="xs"
                onClick={() => void toggleAudio()}
                icon={audioEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
              >
                {audioEnabled ? 'Mute' : 'Muted'}
              </GlassButton>

              <GlassButton
                variant={videoEnabled ? 'primary' : 'secondary'}
                size="xs"
                onClick={() => void toggleVideo()}
                icon={videoEnabled ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
              >
                {videoEnabled ? 'Cam On' : 'Cam Off'}
              </GlassButton>
            </div>

            <div className="flex items-center gap-1.5">
              <GlassButton
                variant="danger"
                size="xs"
                onClick={() => void leaveComm()}
                icon={<PhoneOff className="h-3.5 w-3.5" />}
              >
                Leave
              </GlassButton>

              <div
                onPointerDown={(e) => {
                  resizeRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origW: size.w,
                    origH: size.h,
                  }
                }}
                title="Resize panel"
                className="h-3.5 w-3.5 cursor-nwse-resize rounded-br border-b-2 border-r-2 opacity-60 hover:opacity-100"
                style={{ borderColor: 'var(--text-muted)' }}
              />
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  )

  return createPortal(panel, portalTarget)
}
