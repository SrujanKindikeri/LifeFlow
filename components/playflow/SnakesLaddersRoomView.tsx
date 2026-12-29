'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Crown,
  Dices,
  DoorClosed,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  OctagonX,
  PauseCircle,
  Play,
  RotateCcw,
  Sparkles,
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
import { SnakesLaddersBoard } from '@/components/playflow/SnakesLaddersBoard'
import {
  SNAKES_LADDERS_THEMES,
  type SnakesLaddersGameState,
} from '@/lib/playflow/snakesLaddersEngine'
import { playFlowSounds } from '@/lib/playflow/sounds'

export interface SnakesLaddersRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: 'red' | 'blue' | 'yellow' | 'green'
  isAi: boolean
  ready: boolean
  connected: boolean
}

export interface SnakesLaddersRoomData {
  _id: string
  gameType: 'snakes_ladders'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber: number
  players: SnakesLaddersRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: SnakesLaddersGameState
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

const COLOR_DOT: Record<string, string> = {
  red: '#EF4444',
  blue: '#3B82F6',
  yellow: '#EAB308',
  green: '#22C55E',
}

export function SnakesLaddersRoomView({
  initialRoom,
  myUserId,
}: {
  initialRoom: SnakesLaddersRoomData
  myUserId: string
}) {
  const router = useRouter()
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<SnakesLaddersRoomData>(initialRoom)
  const [actionBusy, setActionBusy] = useState(false)
  const [rollingAnim, setRollingAnim] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendOption[]>([])
  const [loadingFriends, setLoadingFriends] = useState(false)
  const [invitingId, setInvitingId] = useState<string | null>(null)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [endMatchConfirmOpen, setEndMatchConfirmOpen] = useState(false)
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const fsBusyRef = useRef(false)
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stateVersionRef = useRef<number>(initialRoom.stateVersion ?? 1)

  const applyIncoming = useCallback((incoming: SnakesLaddersRoomData) => {
    if (incoming.gameType && incoming.gameType !== 'snakes_ladders') return
    if ((incoming.stateVersion ?? 0) >= stateVersionRef.current || incoming.status !== 'playing') {
      stateVersionRef.current = incoming.stateVersion ?? stateVersionRef.current
      setRoom(incoming)
    }
  }, [])

  // SSE subscription + heartbeat + fallback polling
  useEffect(() => {
    if (!room?._id || room.status === 'closed' || room.status === 'expired') return

    const es = new EventSource(`/api/playflow/rooms/${room._id}/stream`)
    const onEvt = (ev: Event) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.room) applyIncoming(d.room)
        if (ev.type === 'move') playFlowSounds.dice(soundEnabled)
        if (ev.type === 'match-finished') playFlowSounds.win(soundEnabled)
        if (ev.type === 'match-started') playFlowSounds.notify(soundEnabled)
        if (ev.type === 'match-ended-by-host') info('Match Ended by Host')
        if (ev.type === 'room-closed') {
          info('This room has been closed by the host.')
          setCloseRoomConfirmOpen(false)
          setEndMatchConfirmOpen(false)
          setTimeout(() => router.replace('/playflow/snakes'), 700)
        }
        if (ev.type === 'player-kicked' && d.targetUserId === myUserId) {
          error('You were removed from the lobby by the host.')
          router.replace('/playflow/snakes')
        }
        if (ev.type === 'spectator-removed' && d.targetUserId === myUserId) {
          error('You were removed from spectating by the host.')
          router.replace('/playflow/rooms')
        }
        if (ev.type === 'spectator-requested' && isHost) {
          info(`${d.requesterName || 'Someone'} requested to watch as a spectator.`)
        }
        if (ev.type === 'promotion-requested' && isHost) {
          info(`${d.requesterName || 'A spectator'} requested a player slot.`)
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
    }, 3500)

    return () => {
      es.close()
      clearInterval(heartbeat)
      clearInterval(syncTimer)
    }
  }, [room._id, room.status, myUserId, soundEnabled, applyIncoming, router, info, error])

  const myPlayer = room.players.find((p) => p.userId === myUserId) ?? null
  const isSpectator = !myPlayer
  const isHost = !isSpectator && room.hostId === myUserId
  const gs = room.gameState
  const currentTurnUserId = gs.playerOrder?.[gs.turnIndex] ?? null
  const currentTurnPlayer = room.players.find((p) => p.userId === currentTurnUserId) ?? null
  const isMyTurn =
    !isSpectator &&
    room.status === 'playing' &&
    gs.phase === 'playing' &&
    currentTurnUserId === myUserId &&
    !room.pausedByHostDisconnect

  // AI auto-step
  useEffect(() => {
    if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
    if (isSpectator || !isHost) return
    if (room.status !== 'playing' || gs.phase !== 'playing' || room.pausedByHostDisconnect) return
    if (!currentTurnPlayer?.isAi) return

    aiTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'sl_ai_step' }),
        })
        const d = await res.json().catch(() => ({}))
        if (res.ok && d.room) applyIncoming(d.room)
      } catch {
        // ignore
      }
    }, 750)

    return () => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
    }
  }, [room._id, room.status, room.stateVersion, room.pausedByHostDisconnect, gs.phase, currentTurnPlayer, isHost, isSpectator, applyIncoming])

  // Fullscreen handling
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const toggleFullscreen = async () => {
    if (fsBusyRef.current) return
    fsBusyRef.current = true
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      info('Fullscreen is not supported in this view.')
    } finally {
      fsBusyRef.current = false
    }
  }

  const handlePatch = async (
    action: 'ready' | 'start' | 'rematch' | 'leave' | 'end_match' | 'close_room' | 'kick_player',
    ready?: boolean,
    targetUserId?: string,
  ) => {
    setActionBusy(true)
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
        router.push(isSpectator ? '/playflow/rooms' : '/playflow/snakes')
        return
      }
      if (d.room) applyIncoming(d.room)
      if (action === 'end_match') {
        setEndMatchConfirmOpen(false)
        info('Match Ended by Host')
      }
      if (action === 'close_room') {
        setCloseRoomConfirmOpen(false)
        info('Room closed.')
        router.push('/playflow/snakes')
      }
    } finally {
      setActionBusy(false)
    }
  }

  const handleRollDice = async () => {
    if (!isMyTurn || actionBusy) return
    setActionBusy(true)
    setRollingAnim(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'sl_roll' }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not roll dice.')
        return
      }
      if (d.room) applyIncoming(d.room)
    } finally {
      setTimeout(() => setRollingAnim(false), 320)
      setActionBusy(false)
    }
  }

  const openInviteModal = async () => {
    setInviteOpen(true)
    setLoadingFriends(true)
    try {
      const res = await fetch('/api/entertainment/friends', { credentials: 'include' })
      if (res.ok) {
        const d = await res.json()
        setFriends(d.friends ?? [])
      }
    } finally {
      setLoadingFriends(false)
    }
  }

  const inviteFriend = async (friendId: string) => {
    setInvitingId(friendId)
    try {
      const res = await fetch('/api/playflow/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: room._id, inviteeId: friendId }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not invite friend.')
        return
      }
      success('Invitation sent!')
    } finally {
      setInvitingId(null)
    }
  }

  const theme = SNAKES_LADDERS_THEMES[gs.board?.themeId] ?? SNAKES_LADDERS_THEMES.emerald_garden
  const winnerPlayer = room.players.find((p) => p.userId === gs.winnerId) ?? null
  const isPausedByHost = Boolean(room.pausedByHostDisconnect) && room.status === 'playing'
  const endedByHost = room.status === 'finished' && room.terminationReason === 'ended_by_host'

  const boardTokens = useMemo(
    () =>
      room.players.map((p) => ({
        userId: p.userId,
        name: p.name,
        color: p.color,
        position: gs.positions?.[p.userId] ?? 0,
      })),
    [room.players, gs.positions],
  )

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'relative flex h-screen w-screen flex-col overflow-hidden bg-slate-50 p-3 sm:p-4 m-0 gap-3'
          : 'space-y-4'
      }
    >
      {/* Header Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {!isFullscreen && (
            <button
              type="button"
              onClick={() => router.push('/playflow/snakes')}
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
              aria-label="Back to Snakes & Ladders"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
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
            <p className="text-xs mt-0.5 flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
              <span>Match #{room.matchNumber}</span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <Sparkles size={11} /> {theme.name}
              </span>
              <span>•</span>
              <span className="font-mono text-[11px]">Seed: {gs.board?.seed}</span>
            </p>
          </div>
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
          onRoomUpdated={(nextRoom) => applyIncoming(nextRoom as SnakesLaddersRoomData)}
        />
      )}

      {isPausedByHost && (
        <GlassCard level="elevated" padding="sm" className="border-amber-300 bg-amber-50/80 flex items-center gap-2 text-xs font-medium text-amber-900">
          <PauseCircle size={16} className="shrink-0 text-amber-600" />
          <span>Host disconnected — match is paused until the host reconnects.</span>
        </GlassCard>
      )}

      {(room.status === 'closed' || room.status === 'expired') && (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <DoorClosed size={36} className="mx-auto text-slate-400" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            {room.status === 'closed' ? 'Room Closed by Host' : 'Room Expired'}
          </h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/snakes')}>
            Back to Snakes &amp; Ladders
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard level="elevated" padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Waiting Lobby ({room.players.length}/{room.maxPlayers} Players)
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Share code <strong className="font-mono">{room.roomCode}</strong>. Dynamic board ready ({theme.name}, Seed {gs.board?.seed}).
              </p>
            </div>
            <div className="flex items-center gap-2">
              {myPlayer && !isHost && (
                <GlassButton
                  variant={myPlayer.ready ? 'success' : 'primary'}
                  size="sm"
                  disabled={actionBusy}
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
                  disabled={actionBusy || room.players.length < 2}
                  onClick={() => void handlePatch('start')}
                  icon={<Play size={14} />}
                >
                  Start Match
                </GlassButton>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {room.players.map((p) => (
              <div
                key={p.membershipId || p.userId}
                className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white/80 p-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="h-7 w-7 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                    style={{ backgroundColor: COLOR_DOT[p.color] || '#3B82F6' }}
                  >
                    {p.name.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate text-slate-900">
                      {p.name} {p.userId === room.hostId ? '(Host)' : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {p.ready ? 'Ready' : 'Waiting…'}
                    </p>
                  </div>
                </div>
                {isHost && p.userId !== myUserId && (
                  <button
                    type="button"
                    onClick={() => void handlePatch('kick_player', undefined, p.userId)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    title="Remove player"
                  >
                    <UserX size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Active / Finished Game Layout */}
      {(room.status === 'playing' || room.status === 'finished') && (
        <div
          className={
            isFullscreen
              ? 'flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[240px_1fr_280px] gap-4 items-center overflow-hidden'
              : 'grid grid-cols-1 xl:grid-cols-[1fr_310px] gap-5 items-start'
          }
        >
          {/* Fullscreen Left Player Panel */}
          {isFullscreen && (
            <GlassCard padding="sm" className="hidden lg:flex flex-col gap-2 max-h-full overflow-y-auto">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Players</h3>
              {room.players.map((p) => {
                const pos = gs.positions?.[p.userId] ?? 0
                const isTurn = currentTurnUserId === p.userId && room.status === 'playing'
                return (
                  <div
                    key={p.userId}
                    className={`flex items-center justify-between rounded-xl p-2.5 border ${
                      isTurn ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-6 w-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                        style={{ backgroundColor: COLOR_DOT[p.color] }}
                      >
                        {p.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="text-xs font-bold truncate text-slate-900">{p.name}</span>
                    </div>
                    <span className="text-xs font-extrabold text-slate-700">#{pos}</span>
                  </div>
                )
              })}
            </GlassCard>
          )}

          {/* Board Center */}
          <div className="flex items-center justify-center w-full">
            <SnakesLaddersBoard
              board={gs.board}
              players={boardTokens}
              currentTurnUserId={room.status === 'playing' ? currentTurnUserId : null}
              lastEvent={gs.lastEvent}
              isFullscreen={isFullscreen}
            />
          </div>

          {/* Right Controls, Dice & Info Panel */}
          <div className={`space-y-3 ${isFullscreen ? 'max-h-full overflow-y-auto pr-1' : ''}`}>
            {/* Winner / Ended Banner */}
            {room.status === 'finished' && (
              <GlassCard level="elevated" padding="md" className="text-center space-y-2.5 border-amber-300 bg-amber-50/70">
                <Trophy className="mx-auto h-7 w-7 text-amber-500" />
                <h2 className="text-base font-extrabold text-slate-900">
                  {endedByHost
                    ? 'Match Ended by Host'
                    : `${winnerPlayer?.name || 'Winner'} Wins!`}
                </h2>
                {!endedByHost && (
                  <p className="text-xs text-slate-600">Reached square 100 in {gs.moveCount} rolls.</p>
                )}
                <AutoRestartBanner
                  autoRestartAt={room.autoRestartAt}
                  serverNow={room.serverNow}
                  autoRestartCancelled={room.autoRestartCancelled}
                  pausedByHostDisconnect={room.pausedByHostDisconnect}
                  terminationReason={room.terminationReason}
                  isSpectator={isSpectator}
                  busy={actionBusy}
                  startLabel="Start Now (New Board)"
                  onStartNow={() => void handlePatch('rematch')}
                  onSyncNow={() => {
                    void fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
                      .then((r) => r.json())
                      .then((d) => { if (d?.room) setRoom(d.room) })
                      .catch(() => {})
                  }}
                />
              </GlassCard>
            )}

            {/* Turn & Dice Control */}
            {room.status === 'playing' && (
              <GlassCard level="elevated" padding="md" className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Current Turn
                  </span>
                  {currentTurnPlayer && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-900">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: COLOR_DOT[currentTurnPlayer.color] }}
                      />
                      {currentTurnPlayer.userId === myUserId ? 'Your Turn' : currentTurnPlayer.name}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <motion.div
                    animate={rollingAnim ? { rotate: [0, 180, 360], scale: [1, 1.15, 1] } : {}}
                    transition={{ duration: 0.3 }}
                    className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm text-2xl font-black text-blue-600"
                  >
                    {gs.diceValue ?? <Dices className="h-6 w-6 text-slate-400" />}
                  </motion.div>

                  <div className="flex-1">
                    {!isSpectator ? (
                      <GlassButton
                        variant="primary"
                        size="md"
                        className="w-full"
                        disabled={!isMyTurn || actionBusy}
                        onClick={() => void handleRollDice()}
                        icon={actionBusy ? <Loader2 size={16} className="animate-spin" /> : <Dices size={16} />}
                      >
                        {isMyTurn ? 'Roll Dice' : currentTurnPlayer?.isAi ? 'AI Rolling…' : 'Wait for Turn'}
                      </GlassButton>
                    ) : (
                      <div className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600 text-center">
                        Spectator Mode (Read-Only)
                      </div>
                    )}
                    <p className="mt-1 text-[11px] text-slate-500">
                      Exact roll required to land on 100.
                    </p>
                  </div>
                </div>
              </GlassCard>
            )}

            {/* Players List (Normal Mode) */}
            {!isFullscreen && (
              <GlassCard padding="sm" className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Players
                </h3>
                {room.players.map((p) => {
                  const pos = gs.positions?.[p.userId] ?? 0
                  const isTurn = currentTurnUserId === p.userId && room.status === 'playing'
                  return (
                    <div
                      key={p.userId}
                      className={`flex items-center justify-between rounded-xl px-3 py-2 border ${
                        isTurn ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200/80 bg-white/80'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-6 w-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                          style={{ backgroundColor: COLOR_DOT[p.color] }}
                        >
                          {p.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="text-xs font-bold truncate text-slate-900">{p.name}</span>
                      </div>
                      <span className="text-xs font-extrabold text-slate-700">
                        {pos === 0 ? 'Start' : `Sq ${pos}`}
                      </span>
                    </div>
                  )
                })}
              </GlassCard>
            )}

            {/* Dynamic Board Info */}
            <GlassCard padding="sm" className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700">Dynamic Board</span>
                <span className="font-mono text-[11px] text-slate-500">{gs.board?.seed}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>▲ Ladders: {gs.board?.ladders?.length ?? 0}</span>
                <span>▼ Snakes: {gs.board?.snakes?.length ?? 0}</span>
                <span>Theme: {theme.name}</span>
              </div>
            </GlassCard>

            {/* Activity Log */}
            <GlassCard padding="sm" className="space-y-1.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Activity Log
              </h3>
              <div className="max-h-40 overflow-y-auto space-y-1 text-[11px] text-slate-700">
                {(gs.logs ?? []).map((log, i) => (
                  <div key={i} className="rounded-lg bg-slate-50 px-2 py-1">
                    {log}
                  </div>
                ))}
              </div>
            </GlassCard>
          </div>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Invite PlayFlow Friends</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X size={18} />
              </button>
            </div>
            {loadingFriends ? (
              <div className="py-6 text-center text-xs text-slate-500">Loading friends…</div>
            ) : friends.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">No friends found yet.</div>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2">
                {friends.map((f) => (
                  <div key={f.userId} className="flex items-center justify-between rounded-xl border border-slate-200 p-2.5">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{f.name}</p>
                      <p className="text-[11px] text-slate-500">{f.publicId}</p>
                    </div>
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={invitingId === f.userId}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      {invitingId === f.userId ? 'Sending…' : 'Invite'}
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Leave / End / Close Modals */}
      {leaveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Leave Snakes &amp; Ladders?</h3>
            <p className="text-xs text-slate-600">You will leave this room.</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeaveConfirmOpen(false)}>Stay</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('leave')}>Leave Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
      {endMatchConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">End Match for Everyone?</h3>
            <p className="text-xs text-slate-600">Are you sure you want to end this match for everyone?</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndMatchConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('end_match')}>End Match</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
      {closeRoomConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Close Room?</h3>
            <p className="text-xs text-slate-600">This will permanently close the room for all players and spectators.</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setCloseRoomConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('close_room')}>Close Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
