'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  CheckCircle2,
  Copy,
  DoorClosed,
  Grid3X3,
  Loader2,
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
import { SpectatorBanner, SpectatorCountBadge } from '@/components/playflow/SpectatorBanner'
import { AutoRestartBanner } from '@/components/playflow/AutoRestartBanner'
import {
  RoomParticipantsPanel,
  type RoomSettingsPayload,
  type RoomSpectatorItem,
} from '@/components/playflow/RoomParticipantsPanel'
import type { XoGameState, XoMark } from '@/lib/playflow/tictactoeEngine'
import { playFlowSounds } from '@/lib/playflow/sounds'

export interface XoRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: string
  xoMark?: XoMark
  isAi: boolean
  aiDifficulty?: string
  ready: boolean
  connected: boolean
}

export interface XoRoomData {
  _id: string
  gameType: 'tictactoe'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber: number
  players: XoRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: XoGameState
  stateVersion: number
  startedAt: string | null
  endedBy?: string | null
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

export function XoRoomView({
  initialRoom,
  myUserId,
}: {
  initialRoom: XoRoomData
  myUserId: string
}) {
  const router = useRouter()
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<XoRoomData>(initialRoom)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [aiThinking, setAiThinking] = useState(false)

  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [endMatchConfirmOpen, setEndMatchConfirmOpen] = useState(false)
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false)
  const [closeBusy, setCloseBusy] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendOption[]>([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())

  const containerRef = useRef<HTMLDivElement | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const boardSlotRef = useRef<HTMLDivElement | null>(null)
  const lastVersionRef = useRef(initialRoom.stateVersion ?? 1)
  const [boardSize, setBoardSize] = useState<number>(480)
  const [activityLog, setActivityLog] = useState<Array<{ id: string; text: string }>>(() =>
    initialRoom.gameState?.lastEvent
      ? [{ id: `${initialRoom.stateVersion}-init`, text: initialRoom.gameState.lastEvent }]
      : [],
  )

  const applyIncoming = useCallback((incoming: XoRoomData) => {
    if (!incoming || incoming._id !== initialRoom._id) return
    if (incoming.gameType && incoming.gameType !== 'tictactoe') return
    setRoom((prev) => {
      if (incoming.stateVersion < lastVersionRef.current && incoming.matchNumber === prev.matchNumber) {
        return prev
      }
      lastVersionRef.current = incoming.stateVersion
      if (incoming.gameState?.lastEvent && incoming.gameState.lastEvent !== prev.gameState?.lastEvent) {
        setActivityLog((logs) => [
          { id: `${incoming.stateVersion}-${incoming.gameState.moveCount}`, text: incoming.gameState.lastEvent },
          ...logs,
        ].slice(0, 10))
      }
      return incoming
    })
  }, [initialRoom._id])

  useEffect(() => {
    if (!room?._id || room.status === 'closed' || room.status === 'expired') return

    const es = new EventSource(`/api/playflow/rooms/${room._id}/stream`)
    const onEvt = (ev: Event) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.room) applyIncoming(d.room)
        if (ev.type === 'move') playFlowSounds.move(soundEnabled)
        if (ev.type === 'match-finished') playFlowSounds.win(soundEnabled)
        if (ev.type === 'match-started') playFlowSounds.notify(soundEnabled)
        if (ev.type === 'match-ended-by-host') info('Match Ended by Host')
        if (ev.type === 'room-closed') {
          info('This room has been closed by the host.')
          setCloseRoomConfirmOpen(false)
          setEndMatchConfirmOpen(false)
          setTimeout(() => router.replace('/playflow/xo'), 700)
        }
        if (ev.type === 'player-kicked' && d.targetUserId === myUserId) {
          error('You were removed from the lobby by the host.')
          router.replace('/playflow/xo')
        }
      } catch {
        // ignore
      }
    }

    for (const evtName of [
      'connected',
      'state',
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
      es.addEventListener(evtName, onEvt)
    }

    const heartbeat = setInterval(() => {
      void fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'heartbeat' }),
      }).catch(() => {})
    }, 10000)

    const syncTimer = setInterval(async () => {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      if (d.room) applyIncoming(d.room)
    }, 3000)

    return () => {
      es.close()
      clearInterval(heartbeat)
      clearInterval(syncTimer)
    }
  }, [room._id, room.status, soundEnabled, myUserId, applyIncoming, router, error, info])

  // AI turn progression
  useEffect(() => {
    if (room.status !== 'playing' || room.gameState.phase !== 'playing' || room.pausedByHostDisconnect) return
    if (room.hostId !== myUserId) return

    const aiPlayer = room.players.find((p) => p.isAi)
    if (!aiPlayer) return
    const aiMark: XoMark = aiPlayer.xoMark ?? 'O'
    if (room.gameState.turn !== aiMark) return

    setAiThinking(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'xo_ai_step', expectedVersion: room.stateVersion }),
        })
        if (res.ok) {
          const d = await res.json()
          if (d.room) applyIncoming(d.room)
          playFlowSounds.move(soundEnabled)
        }
      } finally {
        setAiThinking(false)
      }
    }, 350)

    return () => {
      clearTimeout(timer)
      setAiThinking(false)
    }
  }, [room, myUserId, soundEnabled, applyIncoming])

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // Dynamically compute square board dimensions from actual available viewport & slot
  useEffect(() => {
    const recalc = () => {
      const slot = boardSlotRef.current
      if (!slot) return
      const rect = slot.getBoundingClientRect()
      const headerH = headerRef.current?.getBoundingClientRect().height ?? 68
      const verticalPadding = isFullscreen ? 40 : 120
      const maxH = Math.max(260, window.innerHeight - headerH - verticalPadding)
      const maxW = Math.max(260, rect.width - 24)
      const next = Math.floor(Math.min(maxW, maxH, 760))
      setBoardSize(next)
    }
    recalc()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recalc) : null
    if (ro && boardSlotRef.current) ro.observe(boardSlotRef.current)
    window.addEventListener('resize', recalc)
    document.addEventListener('fullscreenchange', recalc)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', recalc)
      document.removeEventListener('fullscreenchange', recalc)
    }
  }, [isFullscreen, room.status])

  async function toggleFullscreen() {
    if (!containerRef.current) return
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {})
    else await containerRef.current.requestFullscreen?.().catch(() => {})
  }

  async function handleCellClick(cellIndex: number) {
    if (actionBusy || aiThinking || isPausedByHost) return
    if (room.status !== 'playing' || room.gameState.phase !== 'playing') return
    if (!myMark || room.gameState.turn !== myMark) return
    if (room.gameState.board[cellIndex] !== null) return

    setActionBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'xo_move', cellIndex, expectedVersion: room.stateVersion }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not place mark.')
        if (d.room) applyIncoming(d.room)
        return
      }
      if (d.room) applyIncoming(d.room)
      playFlowSounds.move(soundEnabled)
    } finally {
      setActionBusy(false)
    }
  }

  async function handlePatch(
    action: 'ready' | 'start' | 'rematch' | 'leave' | 'end_match' | 'close_room' | 'kick_player',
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
      if (action === 'leave') {
        router.push('/playflow/xo')
        return
      }
      if (action === 'end_match') {
        setEndMatchConfirmOpen(false)
        info('Match Ended by Host')
      }
      if (action === 'close_room') {
        setCloseRoomConfirmOpen(false)
        success(d.message || 'Room closed successfully.')
        if (d.room) applyIncoming(d.room)
        setTimeout(() => router.replace('/playflow/xo'), 600)
        return
      }
      if (d.room) applyIncoming(d.room)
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
      success('X & O invitation sent!')
    } else {
      error(d.error || 'Could not invite friend.')
    }
  }

  const myPlayer = room.players.find((p) => p.userId === myUserId) ?? null
  const aiPlayer = room.players.find((p) => p.isAi) ?? null
  const isSpectator = !myPlayer
  const isHost = !isSpectator && room.hostId === myUserId
  const myMark: XoMark | null = myPlayer ? (myPlayer.xoMark ?? (myPlayer.color === 'red' ? 'X' : 'O')) : null
  const playerX = room.players.find((p) => (p.xoMark ?? (p.color === 'red' ? 'X' : 'O')) === 'X') ?? null
  const playerO = room.players.find((p) => (p.xoMark ?? (p.color === 'red' ? 'X' : 'O')) === 'O') ?? null
  const isPausedByHost = Boolean(room.pausedByHostDisconnect) && room.status === 'playing'
  const endedByHost = room.status === 'finished' && room.terminationReason === 'ended_by_host'
  const winningSet = new Set(room.gameState.winningLine ?? [])
  const scores = room.gameState.scores ?? { X: 0, O: 0, draws: 0 }
  const isMyTurn = room.status === 'playing' && room.gameState.phase === 'playing' && myMark === room.gameState.turn

  return (
    <div
      ref={containerRef}
      className={`flex flex-col ${isFullscreen ? 'app-bg h-screen overflow-hidden p-3 sm:p-4 gap-3' : 'gap-3'}`}
    >
      {/* Compact Header */}
      <div ref={headerRef}>
        <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-2 py-2 px-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Grid3X3 size={18} className="text-blue-600 shrink-0" />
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
            X &amp; O • {room.mode.replace('_', ' ').toUpperCase()} • Round #{room.matchNumber}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setSoundEnabled((s) => !s)}
            icon={soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          >
            {soundEnabled ? 'Sound' : 'Muted'}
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
            <GlassButton variant="secondary" size="xs" onClick={() => void openInviteModal()} icon={<UserPlus size={14} />}>
              Invite
            </GlassButton>
          )}
          {isHost && room.status === 'playing' && (
            <GlassButton variant="danger" size="xs" onClick={() => setEndMatchConfirmOpen(true)} icon={<OctagonX size={14} />}>
              End Game
            </GlassButton>
          )}
          {isHost && room.status !== 'closed' && room.status !== 'expired' && (
            <GlassButton variant="secondary" size="xs" onClick={() => setCloseRoomConfirmOpen(true)} icon={<DoorClosed size={14} />}>
              Close Room
            </GlassButton>
          )}
          {!isHost && !isSpectator && room.status !== 'closed' && (
            <GlassButton variant="danger" size="xs" onClick={() => setLeaveConfirmOpen(true)} icon={<LogOut size={14} />}>
              Leave Game
            </GlassButton>
          )}
        </div>
      </GlassCard>
      </div>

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
          onRoomUpdated={(nextRoom) => applyIncoming(nextRoom as XoRoomData)}
        />
      )}

      {isPausedByHost && (
        <GlassCard level="elevated" padding="sm" className="border-amber-300 bg-amber-50/80 flex items-center gap-2 text-xs font-medium text-amber-900">
          <PauseCircle size={16} className="shrink-0 text-amber-600" />
          <span>Host disconnected — match is paused until the host reconnects.</span>
        </GlassCard>
      )}

      {room.status === 'closed' && (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <DoorClosed size={36} className="mx-auto text-slate-400" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Room Closed by Host</h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/xo')}>
            Back to X &amp; O
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard level="elevated" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Waiting Lobby ({room.players.length}/2)
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Share code <strong className="font-mono">{room.roomCode}</strong>. Both players must be ready to start.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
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
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={room.players.length < 2}
                  onClick={() => void handlePatch('start')}
                  icon={<Play size={14} fill="currentColor" />}
                >
                  Start Match
                </GlassButton>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {room.players.map((p) => {
              const mark = p.xoMark ?? (p.color === 'red' ? 'X' : 'O')
              return (
                <div key={p.membershipId || p.userId} className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-black ${
                        mark === 'X' ? 'bg-blue-100 text-blue-700' : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {mark}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>{p.name}</p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        Player {mark} {p.userId === room.hostId ? '• Host' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {p.ready ? 'Ready' : 'Waiting'}
                    </span>
                    {isHost && p.userId !== myUserId && (
                      <button
                        type="button"
                        aria-label={`Remove ${p.name}`}
                        onClick={() => void handlePatch('kick_player', undefined, p.userId)}
                        className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                      >
                        <UserX size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </GlassCard>
      )}

      {/* Main Two-Column Board & Game Panel */}
      {room.status !== 'closed' && room.status !== 'expired' && (
        <div
          className={`grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(290px,33%)] gap-4 items-stretch ${
            isFullscreen ? 'flex-1 min-h-0' : 'min-h-[calc(100vh-195px)]'
          }`}
        >
          {/* Left: Enlarged Centered Square Board */}
          <div ref={boardSlotRef} className="flex flex-col min-w-0 min-h-0">
            <GlassCard
              level="elevated"
              className="flex-1 flex items-center justify-center p-3 sm:p-5 min-h-[320px]"
            >
              <div
                style={{
                  width: `min(100%, ${boardSize}px)`,
                  height: `min(100%, ${boardSize}px)`,
                }}
                className="aspect-square grid grid-cols-3 grid-rows-3 gap-2.5 sm:gap-4"
              >
                {room.gameState.board.map((cell, idx) => {
                  const isWinningCell = winningSet.has(idx)
                  const canPlay =
                    room.status === 'playing' &&
                    !isPausedByHost &&
                    room.gameState.phase === 'playing' &&
                    !actionBusy &&
                    !aiThinking &&
                    myMark === room.gameState.turn &&
                    cell === null

                  return (
                    <motion.button
                      key={idx}
                      type="button"
                      disabled={!canPlay}
                      aria-label={`Cell ${idx + 1}${cell ? ` ${cell}` : ' empty'}`}
                      onClick={() => void handleCellClick(idx)}
                      animate={isWinningCell ? { scale: [1, 1.04, 1] } : {}}
                      transition={isWinningCell ? { repeat: Infinity, duration: 1.4 } : undefined}
                      style={{ fontSize: `clamp(2.5rem, ${Math.round(boardSize * 0.16)}px, 6.75rem)` }}
                      className={`w-full h-full rounded-2xl sm:rounded-3xl border-2 flex items-center justify-center font-black leading-none transition-all ${
                        isWinningCell
                          ? 'border-emerald-400 bg-emerald-50/90 shadow-lg'
                          : canPlay
                            ? 'border-slate-200/90 bg-white/90 hover:border-blue-400 hover:bg-blue-50/60 hover:shadow-md active:scale-[0.97] cursor-pointer shadow-xs'
                            : 'border-slate-200/75 bg-white/75'
                      }`}
                    >
                      {cell === 'X' && (
                        <motion.span
                          initial={{ scale: 0.4, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="text-blue-600 select-none"
                        >
                          ✕
                        </motion.span>
                      )}
                      {cell === 'O' && (
                        <motion.span
                          initial={{ scale: 0.4, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          className="text-rose-500 select-none"
                        >
                          ◯
                        </motion.span>
                      )}
                    </motion.button>
                  )
                })}
              </div>
            </GlassCard>
          </div>

          {/* Right: Players, Scoreboard, Status, Activity & Controls */}
          <div className={`flex flex-col gap-3 min-w-0 ${isFullscreen ? 'overflow-y-auto pr-0.5' : ''}`}>
            {/* Scoreboard */}
            <div className="grid grid-cols-3 gap-2.5">
              <div
                className={`rounded-2xl border p-3 text-center transition ${
                  room.status === 'playing' && room.gameState.turn === 'X'
                    ? 'border-blue-400 bg-blue-50/90 shadow-sm ring-2 ring-blue-300/40'
                    : 'border-white/70 bg-white/80'
                }`}
              >
                <p className="text-[11px] font-bold uppercase text-blue-600 truncate">
                  X • {playerX?.name || 'Waiting'}
                </p>
                <p className="mt-0.5 text-2xl font-black text-slate-900">{scores.X}</p>
              </div>
              <div className="rounded-2xl border border-white/70 bg-white/80 p-3 text-center">
                <p className="text-[11px] font-bold uppercase text-slate-500">Draws</p>
                <p className="mt-0.5 text-2xl font-black text-slate-700">{scores.draws}</p>
              </div>
              <div
                className={`rounded-2xl border p-3 text-center transition ${
                  room.status === 'playing' && room.gameState.turn === 'O'
                    ? 'border-rose-400 bg-rose-50/90 shadow-sm ring-2 ring-rose-300/40'
                    : 'border-white/70 bg-white/80'
                }`}
              >
                <p className="text-[11px] font-bold uppercase text-rose-600 truncate">
                  O • {playerO?.name || 'Waiting'}
                </p>
                <p className="mt-0.5 text-2xl font-black text-slate-900">{scores.O}</p>
              </div>
            </div>

            {/* Turn & Player Info */}
            <GlassCard level="elevated" className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  Game Status
                </p>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  Move {room.gameState.moveCount}/9
                </span>
              </div>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {room.gameState.lastEvent}
              </p>
              {room.status === 'playing' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100/80 px-3 py-2 text-xs">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {aiThinking ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-blue-600">
                        <Loader2 size={13} className="animate-spin" />
                        AI is thinking…
                      </span>
                    ) : isMyTurn ? (
                      <strong className="text-blue-700">Your turn — place {myMark}</strong>
                    ) : (
                      <span>Waiting for {room.gameState.turn === 'X' ? playerX?.name || 'Player X' : playerO?.name || 'Player O'}</span>
                    )}
                  </span>
                  {myMark && (
                    <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                      You: {myMark}
                    </span>
                  )}
                </div>
              )}
              {aiPlayer && (
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/70">
                  <span style={{ color: 'var(--text-secondary)' }}>AI Opponent</span>
                  <span className="font-semibold capitalize" style={{ color: 'var(--text-primary)' }}>
                    {aiPlayer.aiDifficulty || 'Medium'} Difficulty
                  </span>
                </div>
              )}
            </GlassCard>

            {/* Match Activity */}
            <GlassCard level="elevated" className="flex-1 flex flex-col min-h-[140px] space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Match Activity
              </p>
              <div className="flex-1 space-y-1.5 overflow-y-auto max-h-48 pr-1">
                {activityLog.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    No moves yet.
                  </p>
                ) : (
                  activityLog.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className={`rounded-xl px-2.5 py-1.5 text-xs ${
                        idx === 0 ? 'bg-blue-50/80 font-medium text-slate-900' : 'bg-white/60 text-slate-600'
                      }`}
                    >
                      {entry.text}
                    </div>
                  ))
                )}
              </div>
            </GlassCard>

            {room.status === 'finished' && (
              <GlassCard level="elevated" className="space-y-3 text-center">
                {endedByHost ? (
                  <>
                    <OctagonX size={30} className="mx-auto text-rose-500" />
                    <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                      Match Ended by Host
                    </h3>
                  </>
                ) : (
                  <>
                    <Trophy size={30} className="mx-auto text-amber-500" />
                    <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                      {room.gameState.isDraw
                        ? 'Draw Game!'
                        : `${
                            room.gameState.winnerMark === 'X'
                              ? playerX?.name || 'Player X'
                              : playerO?.name || 'Player O'
                          } Wins!`}
                    </h3>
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
                    startLabel="Start Now (Swap X/O)"
                    onStartNow={() => void handlePatch('rematch')}
                    onSyncNow={() => {
                      void fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
                        .then((r) => r.json())
                        .then((d) => { if (d?.room) setRoom(d.room) })
                        .catch(() => {})
                    }}
                  />
                  <GlassButton variant="secondary" fullWidth onClick={() => router.push('/playflow/xo')}>
                    Back to X &amp; O
                  </GlassButton>
                </div>
              </GlassCard>
            )}
          </div>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-md space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Invite Friends to X &amp; O</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1 cursor-pointer"><X size={16} /></button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {friends.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No accepted friends found yet.</p>
              ) : (
                friends.map((f) => (
                  <div key={f.userId} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{f.name}</span>
                    <GlassButton variant="primary" size="xs" disabled={invitedIds.has(f.userId)} onClick={() => void inviteFriend(f.userId)}>
                      {invitedIds.has(f.userId) ? 'Invited' : 'Invite'}
                    </GlassButton>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* Leave Confirmation */}
      {leaveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Leave X &amp; O?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {room.status === 'playing' ? 'You can rejoin while the match is active.' : 'You will exit the waiting lobby.'}
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeaveConfirmOpen(false)}>Stay</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('leave')}>Leave Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* End Match Confirmation */}
      {endMatchConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>End Active Match?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Are you sure you want to end this match for everyone?</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndMatchConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('end_match')}>End Match</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Close Room Confirmation */}
      {closeRoomConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Close Room?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Closing this room will notify all participants, stop any active match, and prevent new players from joining.
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" disabled={closeBusy} onClick={() => setCloseRoomConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" loading={closeBusy} disabled={closeBusy} onClick={() => void handlePatch('close_room')}>Close Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
