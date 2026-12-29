'use client'

import Link from 'next/link'
import { Mic, MicOff, PhoneOff, Radio, Users, Video, VideoOff } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { usePlayFlowComm } from '@/components/playflow/PlayFlowCommProvider'

export function PlayFlowCommEntryBar() {
  const {
    supported,
    activeRoom,
    commRoom,
    joined,
    audioEnabled,
    videoEnabled,
    connectionStatus,
    joinComm,
    leaveComm,
    toggleAudio,
    toggleVideo,
  } = usePlayFlowComm()

  if (!supported || !activeRoom || activeRoom.isClosed) {
    return null
  }

  const count = commRoom?.participants.length ?? 0

  return (
    <GlassCard
      level="elevated"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
    >
      <div className="flex items-center gap-2.5 text-xs">
        <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
          <Radio className="h-4 w-4" />
        </span>
        <div>
          <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            Voice &amp; Video Comms
          </p>
          <p className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            <Users className="h-3 w-3" />
            <span>{count} connected</span>
            {joined && <span>• {connectionStatus}</span>}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/playflow/voice-video"
          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg glass-subtle hover:opacity-80"
          style={{ color: 'var(--text-secondary)' }}
        >
          Voice &amp; Video Hub
        </Link>
        {!joined ? (
          <>
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => void joinComm('voice')}
            >
              <Mic className="mr-1.5 h-3.5 w-3.5" />
              Join Voice Room
            </GlassButton>
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => void joinComm('video')}
            >
              <Video className="mr-1.5 h-3.5 w-3.5" />
              Join Video Room
            </GlassButton>
          </>
        ) : (
          <>
            <GlassButton
              variant={audioEnabled ? 'secondary' : 'danger'}
              size="sm"
              onClick={() => void toggleAudio()}
            >
              {audioEnabled ? <Mic className="mr-1.5 h-3.5 w-3.5" /> : <MicOff className="mr-1.5 h-3.5 w-3.5" />}
              {audioEnabled ? 'Mute Mic' : 'Unmute Mic'}
            </GlassButton>
            <GlassButton
              variant={videoEnabled ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => void toggleVideo()}
            >
              {videoEnabled ? <Video className="mr-1.5 h-3.5 w-3.5" /> : <VideoOff className="mr-1.5 h-3.5 w-3.5" />}
              {videoEnabled ? 'Disable Camera' : 'Enable Camera'}
            </GlassButton>
            <GlassButton
              variant="danger"
              size="sm"
              onClick={() => void leaveComm()}
            >
              <PhoneOff className="mr-1.5 h-3.5 w-3.5" />
              Leave Comms
            </GlassButton>
          </>
        )}
      </div>
    </GlassCard>
  )
}
