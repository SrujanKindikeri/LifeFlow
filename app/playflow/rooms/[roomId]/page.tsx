'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { ChessRoomView, type ChessRoomData } from '@/components/playflow/ChessRoomView'
import { LudoRoomView, type LudoRoomData } from '@/components/playflow/LudoRoomView'
import { XoRoomView, type XoRoomData } from '@/components/playflow/XoRoomView'
import { PropertyTycoonRoomView, type TycoonRoomData } from '@/components/playflow/PropertyTycoonRoomView'
import { isValidLudoGameState } from '@/lib/playflow/ludoEngine'
import { isValidXoGameState } from '@/lib/playflow/tictactoeEngine'

type PlayFlowRoomPayload = LudoRoomData | ChessRoomData | XoRoomData | TycoonRoomData

export default function PlayFlowRoomDispatcherPage() {
  const params = useParams<{ roomId: string }>()
  const roomId = params?.roomId
  const router = useRouter()
  const { error } = useToast()

  const [myUserId, setMyUserId] = useState('')
  const [room, setRoom] = useState<PlayFlowRoomPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [roomError, setRoomError] = useState<string | null>(null)

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?._id) setMyUserId(String(data.user._id))
    })
  }, [])

  useEffect(() => {
    if (!roomId) return
    let cancelled = false
    setRoom(null)
    setRoomError(null)
    setLoading(true)

    void (async () => {
      try {
        const joinRes = await fetch('/api/playflow/rooms/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId }),
        })
        if (joinRes.status === 410) {
          const jd = await joinRes.json().catch(() => ({}))
          error(jd.error || 'This game room has been closed.')
          router.replace('/playflow/home')
          return
        }

        const res = await fetch(`/api/playflow/rooms/${roomId}`, { cache: 'no-store' })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          if (!cancelled) {
            setRoomError(d.error || 'Could not enter game room.')
          }
          return
        }

        const d = await res.json()
        if (!cancelled && d.room) {
          setRoom(d.room)
        }
      } catch {
        if (!cancelled) {
          setRoomError('Network error while loading game room.')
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
