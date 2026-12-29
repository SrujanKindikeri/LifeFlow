'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { ChessRoomView, type ChessRoomData } from '@/components/playflow/ChessRoomView'
import { LudoRoomView, type LudoRoomData } from '@/components/playflow/LudoRoomView'
import { XoRoomView, type XoRoomData } from '@/components/playflow/XoRoomView'
import { PropertyTycoonRoomView, type TycoonRoomData } from '@/components/playflow/PropertyTycoonRoomView'
import { SnakesLaddersRoomView, type SnakesLaddersRoomData } from '@/components/playflow/SnakesLaddersRoomView'
import { BlackjackRoomView, type BlackjackRoomData } from '@/components/playflow/BlackjackRoomView'
import { usePlayFlowComm } from '@/components/playflow/PlayFlowCommProvider'
import { PlayFlowCommEntryBar } from '@/components/playflow/PlayFlowCommEntryBar'
import { isValidLudoGameState } from '@/lib/playflow/ludoEngine'
import { isValidXoGameState } from '@/lib/playflow/tictactoeEngine'
import { isValidSnakesLaddersState } from '@/lib/playflow/snakesLaddersEngine'
import { isValidBlackjackState } from '@/lib/playflow/blackjackEngine'

type PlayFlowRoomPayload = LudoRoomData | ChessRoomData | XoRoomData | TycoonRoomData | SnakesLaddersRoomData | BlackjackRoomData

export default function PlayFlowRoomDispatcherPage() {
  const params = useParams<{ roomId: string }>()
  const searchParams = useSearchParams()
  const roomId = params?.roomId
  const wantsSpectate = searchParams?.get('spectate') === '1'
  const router = useRouter()
  const { error } = useToast()
  const { setActiveRoom } = usePlayFlowComm()

  const [myUserId, setMyUserId] = useState('')
  const [room, setRoom] = useState<PlayFlowRoomPayload | null>(null)
  const [role, setRole] = useState<'HOST' | 'PLAYER' | 'SPECTATOR' | 'PENDING_SPECTATOR' | null>(null)
  const [loading, setLoading] = useState(true)
  const [joiningBusy, setJoiningBusy] = useState(false)
  const [roomError, setRoomError] = useState<string | null>(null)

  useEffect(() => {
    if (!room || !myUserId) return
    const status = (room as { status?: string }).status
    setActiveRoom({
      roomId: room._id,
      roomName: (room as { name?: string }).name || 'PlayFlow Room',
      gameType: room.gameType || 'ludo',
      myUserId,
      isClosed: status === 'closed' || status === 'expired',
    })
  }, [room, myUserId, setActiveRoom])

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?._id) setMyUserId(String(data.user._id))
    })
  }, [])

  const loadRoomState = async (cancelledRef?: { current: boolean }) => {
    const res = await fetch(`/api/playflow/rooms/${roomId}`, { cache: 'no-store' })
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      if (!cancelledRef?.current) {
        setRoomError(d.error || 'Could not enter game room.')
      }
      return null
    }
    const d = await res.json()
    if (!cancelledRef?.current && d.room) {
      setRoom(d.room)
      setRole(d.role ?? null)
    }
    return d
  }

  useEffect(() => {
    if (!roomId) return
    const cancelledRef = { current: false }
    setRoom(null)
    setRole(null)
    setRoomError(null)
    setLoading(true)

    void (async () => {
      try {
        if (wantsSpectate) {
          const joinRes = await fetch('/api/playflow/rooms/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomId, asSpectator: true }),
          })
          if (joinRes.status === 410) {
            const jd = await joinRes.json().catch(() => ({}))
            error(jd.error || 'This game room has been closed.')
            router.replace('/playflow/home')
            return
          }
          if (!joinRes.ok) {
            const jd = await joinRes.json().catch(() => ({}))
            if (!cancelledRef.current) setRoomError(jd.error || 'Could not watch this room.')
            return
          }
        }
        await loadRoomState(cancelledRef)
      } catch {
        if (!cancelledRef.current) {
          setRoomError('Network error while loading game room.')
        }
      } finally {
        if (!cancelledRef.current) setLoading(false)
      }
    })()

    return () => {
      cancelledRef.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  // Poll while waiting for host spectator approval
  useEffect(() => {
    if (role !== 'PENDING_SPECTATOR' || !roomId) return
    const timer = setInterval(async () => {
      const res = await fetch(`/api/playflow/rooms/${roomId}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json().catch(() => null)
      if (!d?.room) return
      setRoom(d.room)
      setRole(d.role ?? null)
      if (d.role === null) {
        setRoomError('Your spectator request was declined by the host.')
      }
    }, 2500)
    return () => clearInterval(timer)
  }, [role, roomId])

  async function handleJoinChoice(asSpectator: boolean) {
    if (!roomId || joiningBusy) return
    setJoiningBusy(true)
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, asSpectator }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not enter room.')
        return
      }
      if (d.room) setRoom(d.room)
      if (d.role) setRole(d.role)
      else await loadRoomState()
    } finally {
      setJoiningBusy(false)
    }
  }

  async function cancelPendingRequest() {
    if (!roomId) return
    await fetch(`/api/playflow/rooms/${roomId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'leave' }),
    }).catch(() => {})
    router.replace('/playflow/rooms')
  }

  if (loading) {
    return (
      <GlassCard level="regular" className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
        Loading game room…
      </GlassCard>
    )
  }

  if (roomError || !room) {
    return (
      <GlassCard level="elevated" className="p-8 text-center space-y-3">
        <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
          Unable to Load Room
        </h2>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {roomError || 'Game room not found.'}
        </p>
        <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/home')}>
          Return to PlayFlow Home
        </GlassButton>
      </GlassCard>
    )
  }

  if (role === 'PENDING_SPECTATOR') {
    return (
      <GlassCard level="elevated" className="max-w-lg mx-auto p-8 text-center space-y-4">
        <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
          Waiting for Host Approval
        </h2>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Your request to watch <strong>{room.name}</strong> ({room.roomCode}) has been sent to the host.
          You will enter Spectator Mode automatically once approved.
        </p>
        <GlassButton variant="secondary" size="sm" onClick={() => void cancelPendingRequest()}>
          Cancel Request
        </GlassButton>
      </GlassCard>
    )
  }

  if (role === null) {
    const extRoom = room as PlayFlowRoomPayload & {
      spectatorCount?: number
      settings?: {
        spectatorsEnabled?: boolean
        maxSpectators?: number
        requireSpectatorApproval?: boolean
      }
    }
    const playersFull = room.players.length >= room.maxPlayers
    const canJoinAsPlayer = room.status === 'waiting' && !playersFull
    const specEnabled = extRoom.settings?.spectatorsEnabled ?? true
    const maxSpecs = extRoom.settings?.maxSpectators ?? 20
    const curSpecs = extRoom.spectatorCount ?? 0
    const canWatch = specEnabled && curSpecs < maxSpecs

    return (
      <GlassCard level="elevated" className="max-w-xl mx-auto p-6 space-y-5">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-blue-600">
            {room.gameType.replace('_', ' ')} • {room.roomCode}
          </p>
          <h2 className="text-xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
            {room.name}
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Players: {room.players.length}/{room.maxPlayers} · Spectators: {curSpecs}/{maxSpecs}
            {extRoom.settings?.requireSpectatorApproval ? ' · Host approval required to spectate' : ''}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white/80 p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Join as Player</h3>
            <p className="text-xs text-slate-500">
              {canJoinAsPlayer
                ? `${room.maxPlayers - room.players.length} player slot(s) remaining.`
                : playersFull
                  ? 'All player slots are full.'
                  : 'Match already in progress.'}
            </p>
            <GlassButton
              variant="primary"
              size="sm"
              className="w-full"
              disabled={!canJoinAsPlayer || joiningBusy}
              onClick={() => void handleJoinChoice(false)}
            >
              Join as Player
            </GlassButton>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/80 p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Watch as Spectator</h3>
            <p className="text-xs text-slate-500">
              {!specEnabled
                ? 'Spectators are disabled by the host.'
                : extRoom.settings?.requireSpectatorApproval
                  ? 'Request host approval to watch live.'
                  : `Watch live (${curSpecs}/${maxSpecs} watching).`}
            </p>
            <GlassButton
              variant="secondary"
              size="sm"
              className="w-full"
              disabled={!canWatch || joiningBusy}
              onClick={() => void handleJoinChoice(true)}
            >
              Watch as Spectator
            </GlassButton>
          </div>
        </div>
      </GlassCard>
    )
  }

  const renderGameView = () => {
    if (room.gameType === 'chess') {
    if (!room.gameState || typeof room.gameState.fen !== 'string') {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid Chess Room State
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            This chess room state is incomplete or corrupted.
          </p>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/chess')}>
            Return to Chess Arena
          </GlassButton>
        </GlassCard>
      )
    }
    return <ChessRoomView key={room._id} initialRoom={room} myUserId={myUserId} />
  }

  if (room.gameType === 'tictactoe') {
    if (!isValidXoGameState(room.gameState)) {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid X &amp; O Room State
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            This X &amp; O room state is incomplete or corrupted.
          </p>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/xo')}>
            Return to X &amp; O
          </GlassButton>
        </GlassCard>
      )
    }
    return <XoRoomView key={room._id} initialRoom={room} myUserId={myUserId} />
  }

  if (room.gameType === 'property_tycoon') {
    const tycoonRoom = room as TycoonRoomData
    if (tycoonRoom.gameState?.gameType !== 'property_tycoon') {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid Property Tycoon Room State
          </h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/tycoon')}>
            Return to Property Tycoon
          </GlassButton>
        </GlassCard>
      )
    }
    return (
      <PropertyTycoonRoomView
        key={room._id}
        initialRoom={tycoonRoom}
        myUserId={myUserId}
        initialIsHost={tycoonRoom.hostId === myUserId}
      />
    )
  }

  if (room.gameType === 'blackjack') {
    const bjRoom = room as BlackjackRoomData
    if (!isValidBlackjackState(bjRoom.gameState)) {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid Blackjack Room State
          </h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/blackjack')}>
            Return to Blackjack
          </GlassButton>
        </GlassCard>
      )
    }
    return <BlackjackRoomView key={room._id} initialRoom={bjRoom} myUserId={myUserId} />
  }

  if (room.gameType === 'snakes_ladders') {
    const slRoom = room as SnakesLaddersRoomData
    if (!isValidSnakesLaddersState(slRoom.gameState)) {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid Snakes &amp; Ladders Room State
          </h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/snakes')}>
            Return to Snakes &amp; Ladders
          </GlassButton>
        </GlassCard>
      )
    }
    return <SnakesLaddersRoomView key={room._id} initialRoom={slRoom} myUserId={myUserId} />
  }

  if (room.gameType === 'ludo' || !('gameType' in room)) {
    if (!isValidLudoGameState(room.gameState)) {
      return (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Invalid Ludo Room State
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            This Ludo room state is incomplete or corrupted.
          </p>
          <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/ludo')}>
            Return to Ludo Party
          </GlassButton>
        </GlassCard>
      )
    }
    return <LudoRoomView key={room._id} initialRoom={room as LudoRoomData} myUserId={myUserId} />
  }

  return (
    <GlassCard level="elevated" className="p-8 text-center space-y-3">
      <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
        Unsupported Game Type
      </h2>
      <GlassButton variant="primary" size="sm" onClick={() => router.replace('/playflow/home')}>
        Return to PlayFlow Home
      </GlassButton>
    </GlassCard>
  )
  }

  return (
    <>
      <PlayFlowCommEntryBar />
      {renderGameView()}
    </>
  )
}
