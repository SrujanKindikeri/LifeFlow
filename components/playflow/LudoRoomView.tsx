'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  CheckCircle2,
  Copy,
  Dices,
  DoorClosed,
  LogOut,
  Maximize2,
  Minimize2,
  OctagonX,
  PauseCircle,
  Play,
  RotateCcw,
  Trophy,
  UserPlus,
  UserX,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { LudoBoard } from '@/components/playflow/LudoBoard'
import { SpectatorBanner, SpectatorCountBadge } from '@/components/playflow/SpectatorBanner'
import { AutoRestartBanner } from '@/components/playflow/AutoRestartBanner'
import {
  RoomParticipantsPanel,
  type RoomSettingsPayload,
  type RoomSpectatorItem,
} from '@/components/playflow/RoomParticipantsPanel'
import {
  getCurrentTurnColor,
  getLegalMoves,
  isValidLudoGameState,
  type LudoColor,
  type LudoGameState,
} from '@/lib/playflow/ludoEngine'
import { playFlowSounds } from '@/lib/playflow/sounds'

export interface LudoRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: LudoColor
  isAi: boolean
  ready: boolean
  connected: boolean
}

export interface LudoRoomData {
  _id: string
  gameType: 'ludo'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber: number
  players: LudoRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: LudoGameState
  stateVersion: number
  turnDeadlineAt: string | null
  startedAt: string | null
  endedBy?: string | null
  endedAt?: string | null
  terminationReason?: string | null
  pausedByHostDisconnect?: boolean
  roundId?: string | null
  autoRestartAt?: string | null
  autoRestartCancelled?: boolean
  serverNow?: number | null
}

interface FriendOption {
  userId: string
  name: string
  publicId: string
}

const COLOR_BADGE: Record<LudoColor, string> = {
  red: '#EF4444',
  blue: '#3B82F6',
  yellow: '#EAB308',
  green: '#22C55E',
}

export function LudoRoomView({
  initialRoom,
  myUserId,
}: {
  initialRoom: LudoRoomData
  myUserId: string
}) {
  const router = useRouter()
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<LudoRoomData>(initialRoom)
  const [eventLog, setEventLog] = useState<string[]>(() =>
    initialRoom.gameState?.lastEvent ? [initialRoom.gameState.lastEvent] : [],
  )
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [rollingAnim, setRollingAnim] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [endMatchConfirmOpen, setEndMatchConfirmOpen] = useState(false)
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false)
  const [closeBusy, setCloseBusy] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendOption[]>([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())
  const [elapsedSec, setElapsedSec] = useState(0)
  const [turnSecLeft, setTurnSecLeft] = useState(30)
  const [fullscreenBoardSize, setFullscreenBoardSize] = useState<number | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const boardStageRef = useRef<HTMLDivElement | null>(null)
  const lastVersionRef = useRef(initialRoom.stateVersion ?? 0)
  const roomId = room._id

  const pushLog = useCallback((entry: string) => {
    if (!entry) return
    setEventLog((prev) => (prev[0] === entry ? prev : [entry, ...prev].slice(0, 30)))
  }, [])

  const applyIncomingRoom = useCallback(
    (incoming: LudoRoomData) => {
      if (!incoming || incoming._id !== roomId) return
      if (incoming.gameType && incoming.gameType !== 'ludo') return
      if (!isValidLudoGameState(incoming.gameState)) return
      setRoom((prev) => {
        if (incoming.stateVersion < lastVersionRef.current && incoming.matchNumber === prev.matchNumber) {
          return prev
        }
        lastVersionRef.current = incoming.stateVersion
        return incoming
      })
      if (incoming.gameState?.lastEvent) {
        pushLog(incoming.gameState.lastEvent)
      }
    },
    [roomId, pushLog],
  )

  // Real-time SSE stream + fallback sync
  useEffect(() => {
    if (!roomId || room.status === 'closed' || room.status === 'expired') return

    const es = new EventSource(`/api/playflow/rooms/${roomId}/stream`)
    const handleEvent = (ev: Event) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.room) applyIncomingRoom(d.room)
        if (ev.type === 'dice') playFlowSounds.dice(soundEnabled)
        if (ev.type === 'move') {
          if (Array.isArray(d.captured) && d.captured.length > 0) {
            playFlowSounds.capture(soundEnabled)
          } else if (d.enteredHome) {
            playFlowSounds.home(soundEnabled)
          } else {
            playFlowSounds.move(soundEnabled)
          }
        }
        if (ev.type === 'match-finished') playFlowSounds.win(soundEnabled)
        if (ev.type === 'match-started') playFlowSounds.notify(soundEnabled)
        if (ev.type === 'match-ended-by-host') {
          info('Match Ended by Host')
        }
        if (ev.type === 'room-closed') {
          info('This room has been closed by the host.')
          setCloseRoomConfirmOpen(false)
          setEndMatchConfirmOpen(false)
          setTimeout(() => router.replace('/playflow/ludo'), 800)
        }
        if (ev.type === 'player-kicked' && d.targetUserId && d.targetUserId === myUserId) {
          error('You were removed from the lobby by the host.')
          router.replace('/playflow/ludo')
        }
      } catch {
        // ignore
      }
    }

    for (const evtName of [
      'connected',
      'state',
      'dice',
      'move',
      'player-joined',
      'player-ready',
      'player-kicked',
      'match-started',
      'match-finished',
      'match-ended-by-host',
      'room-closed',
      'rematch',
      'spectator-joined',
      'spectator-left',
      'spectator-requested',
      'spectator-approved',
      'spectator-rejected',
      'spectator-removed',
      'promotion-requested',
      'role-changed',
      'room-settings-updated',
    ]) {
      es.addEventListener(evtName, handleEvent)
    }

    const heartbeat = setInterval(() => {
      void fetch(`/api/playflow/rooms/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'heartbeat' }),
      }).catch(() => {})
    }, 10000)

    const syncTimer = setInterval(async () => {
      const res = await fetch(`/api/playflow/rooms/${roomId}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      if (d.room) applyIncomingRoom(d.room)
    }, 4000)

    return () => {
      es.close()
      clearInterval(heartbeat)
      clearInterval(syncTimer)
    }
  }, [roomId, room.status, soundEnabled, myUserId, applyIncomingRoom, router, error, info])

  // Match duration & turn countdown timers
  useEffect(() => {
    const t = setInterval(() => {
      if (room.startedAt && room.status === 'playing') {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - new Date(room.startedAt).getTime()) / 1000)))
      }
      if (room.turnDeadlineAt && room.status === 'playing') {
        const left = Math.max(0, Math.ceil((new Date(room.turnDeadlineAt).getTime() - Date.now()) / 1000))
        setTurnSecLeft(left)
      }
    }, 1000)
    return () => clearInterval(t)
  }, [room.startedAt, room.turnDeadlineAt, room.status])

  // Automatic AI turn progression (host or solo player triggers ai_step)
  useEffect(() => {
    if (room.status !== 'playing' || room.gameState.phase === 'finished') return
    if (room.hostId !== myUserId) return
    if (!isValidLudoGameState(room.gameState)) return

    const turnColor = getCurrentTurnColor(room.gameState)
    const turnPlayer = room.players.find((p) => p.color === turnColor)
    if (!turnPlayer?.isAi) return

    const timer = setTimeout(async () => {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'ai_step', expectedVersion: room.stateVersion }),
      })
      if (res.ok) {
        const d = await res.json()
        if (d.room) applyIncomingRoom(d.room)
      }
    }, 750)

    return () => clearTimeout(timer)
  }, [room, myUserId, applyIncomingRoom])

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  // Dynamically size the 1:1 Ludo board to fill the exact available fullscreen stage
  useEffect(() => {
    if (!isFullscreen) {
      setFullscreenBoardSize(null)
      return
    }

    const computeSize = () => {
      const el = boardStageRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const next = Math.max(260, Math.floor(Math.min(rect.width, rect.height) - 8))
      setFullscreenBoardSize((prev) => (prev === next ? prev : next))
    }

    computeSize()
    const raf = requestAnimationFrame(computeSize)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(computeSize) : null
    if (ro && boardStageRef.current) ro.observe(boardStageRef.current)
    window.addEventListener('resize', computeSize)
    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
      window.removeEventListener('resize', computeSize)
    }
  }, [isFullscreen, room.status])

  async function toggleFullscreen() {
    const el = containerRef.current
    if (!el) return
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {})
    } else {
      await el.requestFullscreen?.().catch(() => {})
    }
  }

  async function handleRollDice() {
    if (actionBusy) return
    setActionBusy(true)
    setRollingAnim(true)
    playFlowSounds.dice(soundEnabled)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'roll', expectedVersion: room.stateVersion }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not roll dice.')
        return
      }
      if (d.room) applyIncomingRoom(d.room)
    } finally {
      setTimeout(() => setRollingAnim(false), 350)
      setActionBusy(false)
    }
  }

  async function handleSelectToken(tokenIndex: number) {
    if (actionBusy) return
    setActionBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'move',
          tokenIndex,
          expectedVersion: room.stateVersion,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Illegal move.')
        return
      }
      if (d.room) applyIncomingRoom(d.room)
      if (Array.isArray(d.captured) && d.captured.length > 0) {
        playFlowSounds.capture(soundEnabled)
      } else if (d.enteredHome) {
        playFlowSounds.home(soundEnabled)
      } else {
        playFlowSounds.move(soundEnabled)
      }
    } finally {
      setActionBusy(false)
    }
  }

  async function handlePatch(
    action:
      | 'ready'
      | 'start'
      | 'rematch'
      | 'leave'
      | 'cancel_matchmaking'
      | 'end_match'
      | 'close_room'
      | 'kick_player',
    ready?: boolean,
    targetUserId?: string,
  ) {
    if (action === 'close_room') setCloseBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(typeof ready === 'boolean' ? { ready } : {}),
          ...(targetUserId ? { targetUserId } : {}),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Action failed.')
        return
      }
      if (action === 'leave' || action === 'cancel_matchmaking') {
        router.push('/playflow/ludo')
        return
      }
      if (action === 'end_match') {
        setEndMatchConfirmOpen(false)
        info('Match Ended by Host')
      }
      if (action === 'close_room') {
        setCloseRoomConfirmOpen(false)
        success(d.message || 'Room closed successfully.')
        if (d.room) applyIncomingRoom(d.room)
        setTimeout(() => router.replace('/playflow/ludo'), 600)
        return
      }
      if (d.room) applyIncomingRoom(d.room)
    } finally {
      if (action === 'close_room') setCloseBusy(false)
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
    const res = await fetch('/api/playflow/invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: room._id, inviteeId }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setInvitedIds((prev) => new Set(prev).add(inviteeId))
      success('Game invitation sent!')
    } else {
      error(d.error || 'Could not invite friend.')
    }
  }

  const myPlayer = room.players.find((p) => p.userId === myUserId) ?? null
  const isSpectator = !myPlayer
  const isHost = !isSpectator && room.hostId === myUserId
  const turnColor = getCurrentTurnColor(room.gameState)
  const turnPlayer = room.players.find((p) => p.color === turnColor) ?? null
  const isMyTurn = Boolean(myPlayer && turnPlayer && myPlayer.userId === turnPlayer.userId)
  const isPausedByHost = Boolean(room.pausedByHostDisconnect) && room.status === 'playing'
  const endedByHost = room.status === 'finished' && room.terminationReason === 'ended_by_host'
  const canRoll =
    room.status === 'playing' && !isPausedByHost && room.gameState.phase === 'roll' && isMyTurn && !actionBusy
  const selectableTokens =
    room.status === 'playing' &&
    !isPausedByHost &&
    room.gameState.phase === 'move' &&
    isMyTurn &&
    room.gameState.diceValue !== null
      ? getLegalMoves(room.gameState, myPlayer!.color, room.gameState.diceValue)
      : []

  const formatDuration = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'flex flex-col bg-slate-50 p-2.5 sm:p-4 gap-3 h-screen w-screen overflow-y-auto lg:overflow-hidden'
          : 'space-y-4'
      }
    >
      {/* Room Header Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {room.name}
            </h1>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.roomCode)
                info('Room code copied!')
              }}
              className="glass-subtle px-2.5 py-0.5 rounded-full text-xs font-mono font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              {room.roomCode} <Copy size={11} />
            </button>
            <SpectatorCountBadge count={room.spectatorCount ?? room.spectators?.length ?? 0} />
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {room.mode.replace('_', ' ').toUpperCase()} • Match #{room.matchNumber} • Time: {formatDuration(elapsedSec)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setSoundEnabled((s) => !s)}
            icon={soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          >
            {soundEnabled ? 'Sound On' : 'Muted'}
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => void toggleFullscreen()}
            icon={isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          >
            {isFullscreen ? 'Exit' : 'Fullscreen'}
          </GlassButton>
          {!isSpectator && room.status === 'waiting' && room.mode === 'friends' && (
            <GlassButton
              variant="secondary"
              size="xs"
              onClick={() => void openInviteModal()}
              icon={<UserPlus size={14} />}
            >
              Invite Friends
            </GlassButton>
          )}
          {isHost && room.status === 'playing' && (
            <GlassButton
              variant="danger"
              size="xs"
              onClick={() => setEndMatchConfirmOpen(true)}
              icon={<OctagonX size={14} />}
            >
              End Game
            </GlassButton>
          )}
          {isHost && room.status !== 'closed' && room.status !== 'expired' && (
            <GlassButton
              variant="secondary"
              size="xs"
              onClick={() => setCloseRoomConfirmOpen(true)}
              icon={<DoorClosed size={14} />}
            >
              Close Room
            </GlassButton>
          )}
          {!isHost && !isSpectator && room.status !== 'closed' && (
            <GlassButton
              variant="danger"
              size="xs"
              onClick={() => setLeaveConfirmOpen(true)}
              icon={<LogOut size={14} />}
            >
              Leave Game
            </GlassButton>
          )}
        </div>
      </GlassCard>

      {isSpectator && room.status !== 'closed' && room.status !== 'expired' && (
        <SpectatorBanner
          spectatorCount={room.spectatorCount ?? room.spectators?.length ?? 0}
          onLeave={() => void handlePatch('leave')}
          leaving={actionBusy}
        />
      )}

      {!isFullscreen && room.status !== 'closed' && room.status !== 'expired' && (
        <RoomParticipantsPanel
          roomId={room._id}
          status={room.status}
          hostId={room.hostId}
          myUserId={myUserId}
          maxPlayers={room.maxPlayers}
          gameType={room.gameType}
          players={room.players}
          spectators={room.spectators}
          pendingSpectators={room.pendingSpectators}
          promotionRequests={room.promotionRequests}
          settings={room.settings}
          onRoomUpdated={(nextRoom) => applyIncomingRoom(nextRoom as LudoRoomData)}
        />
      )}

      {/* Host Disconnect Pause Banner */}
      {isPausedByHost && (
        <GlassCard level="elevated" padding="sm" className="border-amber-300 bg-amber-50/80 flex items-center gap-2.5 text-xs font-medium text-amber-900">
          <PauseCircle size={16} className="shrink-0 text-amber-600" />
          <span>Host disconnected — match is paused and preserved until the host reconnects.</span>
        </GlassCard>
      )}

      {/* Closed Room Banner */}
      {room.status === 'closed' && (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <DoorClosed size={36} className="mx-auto text-slate-400" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Room Closed by Host
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            This game room has been closed and is no longer accepting players or moves.
          </p>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/ludo')}>
            Back to Ludo Party
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard level="elevated" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Waiting Lobby ({room.players.length}/{room.maxPlayers} Players)
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Share code <strong className="font-mono">{room.roomCode}</strong> with friends. Host can start once at least 2 players are ready.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {myPlayer && !isHost && (
                <GlassButton
                  variant={myPlayer.ready ? 'success' : 'primary'}
                  size="sm"
                  onClick={() => void handlePatch('ready', !myPlayer.ready)}
                  icon={<CheckCircle2 size={14} />}
                >
                  {myPlayer.ready ? 'Ready!' : 'Mark Ready'}
                </GlassButton>
              )}
              {isHost && (
                <>
                  <GlassButton
                    variant="primary"
                    size="sm"
                    disabled={room.players.length < 2}
                    onClick={() => void handlePatch('start')}
                    icon={<Play size={14} fill="currentColor" />}
                  >
                    Start Match
                  </GlassButton>
                  {room.mode === 'quick_match' && (
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      onClick={() => void handlePatch('cancel_matchmaking')}
                    >
                      Cancel Matchmaking
                    </GlassButton>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {room.players.map((p) => (
              <div key={p.membershipId || p.userId} className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ backgroundColor: COLOR_BADGE[p.color] }} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {p.name}
                    </p>
                    <p className="text-[10px] capitalize" style={{ color: 'var(--text-muted)' }}>
                      {p.color} {p.userId === room.hostId ? '• Host' : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                    style={{
                      background: p.ready ? 'var(--success-dim)' : 'var(--warning-dim)',
                      color: p.ready ? 'var(--success-text)' : 'var(--warning-text)',
                    }}
                  >
                    {p.ready ? 'Ready' : 'Waiting'}
                  </span>
                  {isHost && p.userId !== myUserId && (
                    <button
                      type="button"
                      title={`Remove ${p.name}`}
                      aria-label={`Remove ${p.name}`}
                      onClick={() => void handlePatch('kick_player', undefined, p.userId)}
                      className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                    >
                      <UserX size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Main Board + Controls Grid */}
      {room.status !== 'closed' && room.status !== 'expired' && (
        <div
          className={
            isFullscreen
              ? 'flex-1 min-h-0 flex flex-col lg:flex-row items-center lg:items-stretch gap-3 sm:gap-4'
              : 'grid grid-cols-1 xl:grid-cols-3 gap-4 items-start'
          }
        >
          <div
            ref={boardStageRef}
            className={
              isFullscreen
                ? 'flex-1 min-w-0 min-h-[280px] lg:min-h-0 w-full flex items-center justify-center'
                : 'xl:col-span-2'
            }
          >
            <LudoBoard
              gameState={room.gameState}
              myColor={myPlayer?.color ?? null}
              selectableTokens={selectableTokens}
              onSelectToken={(idx) => void handleSelectToken(idx)}
              sizePx={isFullscreen ? fullscreenBoardSize : null}
            />
          </div>

          <div
            className={
              isFullscreen
                ? 'w-full lg:w-[340px] xl:w-[380px] 2xl:w-[420px] flex-shrink-0 flex flex-col gap-3 lg:h-full lg:overflow-y-auto pr-0.5'
                : 'space-y-4'
            }
          >
            <GlassCard level="elevated" className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 rounded-full"
                    style={{ backgroundColor: COLOR_BADGE[turnColor] }}
                  />
                  <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                    {room.status === 'finished'
                      ? endedByHost
                        ? 'Match Ended by Host'
                        : `Winner: ${room.gameState.winner?.toUpperCase() || '—'}`
                      : `${turnPlayer?.name || turnColor.toUpperCase()}’s Turn`}
                  </span>
                </div>
                {room.status === 'playing' && (
                  <span className="text-xs font-mono font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {turnSecLeft}s
                  </span>
                )}
              </div>

              <div className="flex items-center gap-4">
                <motion.div
                  animate={rollingAnim ? { rotate: [0, 90, 180, 270, 360], scale: [1, 1.15, 1] } : {}}
                  transition={{ duration: 0.35 }}
                  className="w-16 h-16 rounded-2xl glass-subtle flex items-center justify-center text-2xl font-black shrink-0"
                  style={{
                    border: `2px solid ${COLOR_BADGE[turnColor]}`,
                    color: 'var(--text-primary)',
                  }}
                >
                  {room.gameState.diceValue ?? <Dices size={28} />}
                </motion.div>

                <div className="flex-1 space-y-2">
                  <GlassButton
                    variant="primary"
                    fullWidth
                    disabled={!canRoll}
                    loading={actionBusy && rollingAnim}
                    onClick={() => void handleRollDice()}
                    icon={<Dices size={16} />}
                  >
                    {canRoll
                      ? 'Roll Dice'
                      : room.gameState.phase === 'move' && isMyTurn
                        ? 'Select a Token'
                        : turnPlayer?.isAi
                          ? 'Bot Thinking…'
                          : 'Waiting for Turn'}
                  </GlassButton>
                  {room.status === 'playing' && turnSecLeft === 0 && !isMyTurn && (
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      fullWidth
                      onClick={async () => {
                        await fetch(`/api/playflow/rooms/${room._id}/action`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ type: 'timeout_skip' }),
                        })
                      }}
                    >
                      Skip Timed-Out Turn
                    </GlassButton>
                  )}
                </div>
              </div>
            </GlassCard>

            <GlassCard level="regular" padding="sm" className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Players
              </h3>
              {room.players.map((p) => {
                const homeCount = room.gameState.tokens[p.color].filter((v) => v === 56).length
                const isTurn = room.status === 'playing' && p.color === turnColor
                return (
                  <div
                    key={p.membershipId || p.userId}
                    className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    style={isTurn ? { border: `1.5px solid ${COLOR_BADGE[p.color]}` } : undefined}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: COLOR_BADGE[p.color] }} />
                      <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {p.name}
                      </span>
                      {!p.connected && !p.isAi && (
                        <span className="text-[10px]" style={{ color: 'var(--warning-text)' }}>
                          (Offline)
                        </span>
                      )}
                    </div>
                    <span className="font-mono font-semibold" style={{ color: 'var(--text-muted)' }}>
                      {homeCount}/4 Home
                    </span>
                  </div>
                )
              })}
            </GlassCard>

            {room.status === 'finished' && (
              <GlassCard level="elevated" className="space-y-3 text-center">
                {endedByHost ? (
                  <>
                    <OctagonX size={32} className="mx-auto text-rose-500" />
                    <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                      Match Ended by Host
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      The host stopped this match. No wins, losses, or leaderboard points were awarded.
                    </p>
                  </>
                ) : (
                  <>
                    <Trophy size={32} className="mx-auto text-amber-500" />
                    <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                      Match Complete!
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      Winner:{' '}
                      <strong>
                        {room.players.find((p) => p.color === room.gameState.winner)?.name ||
                          room.gameState.winner?.toUpperCase()}
                      </strong>
                    </p>
                  </>
                )}
                <div className="flex flex-col gap-2">
                  <AutoRestartBanner
                    autoRestartAt={room.autoRestartAt}
                    serverNow={room.serverNow}
                    autoRestartCancelled={room.autoRestartCancelled}
                    pausedByHostDisconnect={room.pausedByHostDisconnect}
                    terminationReason={room.terminationReason}
                    isSpectator={isSpectator}
                    startLabel="Start Now"
                    onStartNow={() => void handlePatch('rematch')}
                    onSyncNow={() => {
                      void fetch(`/api/playflow/rooms/${roomId}`, { cache: 'no-store' })
                        .then((r) => r.json())
                        .then((d) => { if (d?.room) setRoom(d.room) })
                        .catch(() => {})
                    }}
                  />
                  <GlassButton
                    variant="secondary"
                    fullWidth
                    onClick={() => router.push('/playflow/ludo')}
                  >
                    Return to Ludo Lobby
                  </GlassButton>
                </div>
              </GlassCard>
            )}

            {isFullscreen && (
              <GlassCard level="regular" padding="sm" className="space-y-2 flex-shrink-0">
                <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  Players ({room.players.length}/{room.maxPlayers})
                </h3>
                <div className="grid grid-cols-2 gap-1.5">
                  {room.players.map((p) => {
                    const isTurn = room.status === 'playing' && turnColor === p.color
                    return (
                      <div
                        key={p.userId}
                        className="glass-subtle rounded-xl px-2.5 py-1.5 flex items-center gap-2 min-w-0"
                        style={isTurn ? { border: `1.5px solid ${COLOR_BADGE[p.color]}` } : undefined}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: COLOR_BADGE[p.color] }}
                        />
                        <span className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {p.name}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </GlassCard>
            )}

            <GlassCard
              level="regular"
              padding="sm"
              className={`space-y-2 ${isFullscreen ? 'lg:flex-1 lg:min-h-0 flex flex-col' : ''}`}
            >
              <h3 className="text-xs font-bold uppercase tracking-wider flex-shrink-0" style={{ color: 'var(--text-muted)' }}>
                Activity Log
              </h3>
              <div
                className={`${isFullscreen ? 'flex-1 min-h-[100px]' : 'max-h-48'} overflow-y-auto space-y-1 text-[11px]`}
                style={{ color: 'var(--text-secondary)' }}
              >
                {eventLog.map((line, idx) => (
                  <p key={`${idx}-${line.slice(0, 16)}`} className="glass-subtle rounded-lg px-2.5 py-1.5">
                    {line}
                  </p>
                ))}
              </div>
            </GlassCard>
          </div>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-md space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Invite Friends to Ludo Party
              </h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {friends.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No accepted friends found yet.
                </p>
              ) : (
                friends.map((f) => (
                  <div key={f.userId} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {f.name}
                    </span>
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={invitedIds.has(f.userId)}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      {invitedIds.has(f.userId) ? 'Invited' : 'Invite'}
                    </GlassButton>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* Leave Confirmation Modal */}
      {leaveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Leave Ludo Party?
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {room.status === 'playing'
                ? 'You can rejoin from PlayFlow Home while the match is still active.'
                : 'You will exit the waiting lobby.'}
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeaveConfirmOpen(false)}>
                Stay
              </GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('leave')}>
                Leave Room
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Host End Match Modal */}
      {endMatchConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              End Active Match?
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Are you sure you want to end this match for everyone?
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndMatchConfirmOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('end_match')}>
                End Match
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Host Close Room Modal */}
      {closeRoomConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Close Room?
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Closing this room will notify all participants, stop any active match, and prevent new players from joining.
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" disabled={closeBusy} onClick={() => setCloseRoomConfirmOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="danger" size="sm" loading={closeBusy} disabled={closeBusy} onClick={() => void handlePatch('close_room')}>
                Close Room
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
