'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import {
  LayoutDashboard,
  Film,
  Sparkles,
  CheckSquare,
  Wallet,
  GraduationCap,
  Users,
  Video,
  MessageSquare,
  ArrowRight,
  LogOut,
  Clock,
  Gamepad2,
  Trophy,
  Dices,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import {
  getExperienceLabel,
  getExperienceRoute,
  LAST_EXPERIENCE_STORAGE_KEY,
  normalizeExperience,
  type LifeFlowExperience,
} from '@/lib/experience'

interface ExperienceSelectorClientProps {
  userName: string
  userEmail: string
  userAvatar: string | null
  publicId: string
  lastExperience: LifeFlowExperience
  isDesktopShell?: boolean
}

export function ExperienceSelectorClient({
  userName,
  userEmail,
  userAvatar,
  publicId,
  lastExperience,
  isDesktopShell = false,
}: ExperienceSelectorClientProps) {
  const router = useRouter()
  const [resolvedLastExperience, setResolvedLastExperience] = useState<LifeFlowExperience>(() =>
    normalizeExperience(lastExperience),
  )
  const [selecting, setSelecting] = useState<LifeFlowExperience | null>(null)
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    const normalized = normalizeExperience(lastExperience)
    if (isDesktopShell && typeof window !== 'undefined') {
      const stored = window.localStorage.getItem(LAST_EXPERIENCE_STORAGE_KEY)
      setResolvedLastExperience(stored ? normalizeExperience(stored, normalized) : normalized)
      return
    }
    setResolvedLastExperience(normalized)
  }, [lastExperience, isDesktopShell])

  const initials =
    userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'LF'

  async function handleSelect(experience: LifeFlowExperience) {
    if (selecting) return
    setSelecting(experience)
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(LAST_EXPERIENCE_STORAGE_KEY, experience)
      }
      await fetch('/api/experience', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ experience }),
      }).catch(() => {})
    } finally {
      router.push(getExperienceRoute(experience))
    }
  }

  async function handleLogout() {
    if (signingOut) return
    setSigningOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
      invalidateAuthMeCache()
      broadcastTabAuthEvent({
        type: 'logout',
        reason: 'manual',
        at: Date.now(),
        senderId: 'experience_selector_logout',
      })
      window.location.assign('/login?reason=manual')
    } catch {
      setSigningOut(false)
    }
  }

  return (
    <div className="app-bg min-h-screen w-full flex flex-col">
      {/* Top Bar */}
      <header className="w-full max-w-6xl mx-auto px-4 sm:px-8 pt-5 pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center text-[18px] shrink-0"
            style={{
              background: 'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
              border: '1px solid rgba(37,99,235,0.18)',
              boxShadow: '0 2px 8px rgba(37,99,235,0.12)',
            }}
          >
            ⚡
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[17px] font-bold text-gradient tracking-tight">LifeFlow</span>
              <span
                className="hidden xs:inline-block text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
                style={{
                  background: 'var(--accent-dim)',
                  color: 'var(--accent-text)',
                }}
              >
                Experiences
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className="hidden sm:flex items-center gap-2.5 px-3 py-1.5 rounded-full glass-subtle"
            style={{ border: '1px solid var(--border)' }}
          >
            {userAvatar ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={userAvatar}
                alt={userName}
                className="w-6 h-6 rounded-full object-cover"
              />
            ) : (
              <span
                className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold"
                style={{
                  background: 'var(--accent-dim)',
                  color: 'var(--accent)',
                  border: '1px solid rgba(37,99,235,0.22)',
                }}
              >
                {initials}
              </span>
            )}
            <div className="leading-tight">
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                {userName}
              </p>
              <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {publicId || userEmail}
              </p>
            </div>
          </div>

          <GlassButton
            variant="danger"
            size="sm"
            onClick={() => void handleLogout()}
            loading={signingOut}
            icon={<LogOut size={14} />}
          >
            <span className="hidden xs:inline">Sign Out</span>
          </GlassButton>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-8 py-6 sm:py-10 flex flex-col justify-center">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="text-center mb-8"
        >
          <p
            className="text-xs font-semibold uppercase tracking-[0.14em] mb-2"
            style={{ color: 'var(--accent)' }}
          >
            Welcome back, {userName.split(' ')[0] || 'there'}
          </p>
          <h1
            className="text-2xl sm:text-4xl font-bold tracking-tight mb-2.5"
            style={{ color: 'var(--text-primary)' }}
          >
            Choose Your LifeFlow Experience
          </h1>
          <p
            className="text-sm sm:text-base max-w-xl mx-auto"
            style={{ color: 'var(--text-secondary)' }}
          >
            Switch seamlessly between your personal productivity workspace and your social cinema lounge using one shared account.
          </p>

          <div className="mt-5 flex justify-center">
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => void handleSelect(resolvedLastExperience)}
              disabled={selecting !== null}
              icon={<Clock size={14} style={{ color: 'var(--accent)' }} />}
              iconRight={<ArrowRight size={14} />}
            >
              Resume last used:{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {getExperienceLabel(resolvedLastExperience)}
              </strong>
            </GlassButton>
          </div>
        </motion.div>

        {/* Three Liquid Glass Experience Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6">
          {/* Card 1: LifeFlow Personal */}
          <GlassCard
            hover
            catchlight
            level="elevated"
            padding="lg"
            highlight={resolvedLastExperience === 'personal'}
            onClick={() => void handleSelect('personal')}
            className="flex flex-col justify-between gap-6"
          >
            <div>
              <div className="flex items-start justify-between gap-3 mb-5">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{
                    background: 'var(--accent-dim)',
                    color: 'var(--accent)',
                    border: '1px solid rgba(37,99,235,0.20)',
                  }}
                >
                  <LayoutDashboard size={24} />
                </div>
                {resolvedLastExperience === 'personal' && (
                  <span
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
                    style={{
                      background: 'var(--accent-dim)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    Last Used
                  </span>
                )}
              </div>

              <h2 className="text-xl sm:text-2xl font-bold mb-2" style={{ color: 'var(--text-primary)' }}>
                LifeFlow Personal
              </h2>
              <p className="text-sm mb-5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Your calm, offline-first productivity hub for daily focus, finances, habits, and academic mastery.
              </p>

              <div className="grid grid-cols-2 gap-2.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <CheckSquare size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <span className="truncate">Notes &amp; Tasks</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Wallet size={14} style={{ color: 'var(--success)' }} className="shrink-0" />
                  <span className="truncate">Money &amp; Budgets</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <GraduationCap size={14} style={{ color: 'var(--info)' }} className="shrink-0" />
                  <span className="truncate">Academic Hub</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Sparkles size={14} style={{ color: 'var(--warning)' }} className="shrink-0" />
                  <span className="truncate">Analytics &amp; AI</span>
                </div>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between" style={{ borderTop: '1px solid var(--border)' }}>
              <span className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                {selecting === 'personal' ? 'Opening Personal…' : 'Enter Personal'}
              </span>
              <span
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}
              >
                <ArrowRight size={16} />
              </span>
            </div>
          </GlassCard>

          {/* Card 2: LifeFlow Entertainment */}
          <GlassCard
            hover
            catchlight
            level="elevated"
            padding="lg"
            highlight={resolvedLastExperience === 'entertainment'}
            onClick={() => void handleSelect('entertainment')}
            className="flex flex-col justify-between gap-6"
          >
            <div>
              <div className="flex items-start justify-between gap-3 mb-5">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{
                    background: 'var(--accent-dim)',
                    color: 'var(--accent)',
                    border: '1px solid rgba(37,99,235,0.20)',
                  }}
                >
                  <Film size={24} />
                </div>
                {resolvedLastExperience === 'entertainment' && (
                  <span
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
                    style={{
                      background: 'var(--accent-dim)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    Last Used
                  </span>
                )}
              </div>

              <h2 className="text-xl sm:text-2xl font-bold mb-2" style={{ color: 'var(--text-primary)' }}>
                LifeFlow Entertainment
              </h2>
              <p className="text-sm mb-5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Your social cinema lounge for discovering films, curating watchlists, and watching together live.
              </p>

              <div className="grid grid-cols-2 gap-2.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Film size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <span className="truncate">Movie Discovery</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Users size={14} style={{ color: 'var(--info)' }} className="shrink-0" />
                  <span className="truncate">Watch Together</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <MessageSquare size={14} style={{ color: 'var(--success)' }} className="shrink-0" />
                  <span className="truncate">Group Chat</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Video size={14} style={{ color: 'var(--warning)' }} className="shrink-0" />
                  <span className="truncate">Voice &amp; Video</span>
                </div>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between" style={{ borderTop: '1px solid var(--border)' }}>
              <span className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                {selecting === 'entertainment' ? 'Opening Entertainment…' : 'Enter Entertainment'}
              </span>
              <span
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}
              >
                <ArrowRight size={16} />
              </span>
            </div>
          </GlassCard>

          {/* Card 3: PlayFlow */}
          <GlassCard
            hover
            catchlight
            level="elevated"
            padding="lg"
            highlight={resolvedLastExperience === 'playflow'}
            onClick={() => void handleSelect('playflow')}
            className="flex flex-col justify-between gap-6"
          >
            <div>
              <div className="flex items-start justify-between gap-3 mb-5">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{
                    background: 'var(--accent-dim)',
                    color: 'var(--accent)',
                    border: '1px solid rgba(37,99,235,0.20)',
                  }}
                >
                  <Gamepad2 size={24} />
                </div>
                {resolvedLastExperience === 'playflow' && (
                  <span
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
                    style={{
                      background: 'var(--accent-dim)',
                      color: 'var(--accent-text)',
                    }}
                  >
                    Last Used
                  </span>
                )}
              </div>

              <h2 className="text-xl sm:text-2xl font-bold mb-1" style={{ color: 'var(--text-primary)' }}>
                PlayFlow
              </h2>
              <p className="text-xs font-semibold mb-2" style={{ color: 'var(--accent-text)' }}>
                Play. Compete. Connect.
              </p>
              <p className="text-sm mb-5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Multiplayer board &amp; party games with LifeFlow friends, live rooms, leaderboards, and solo AI.
              </p>

              <div className="grid grid-cols-2 gap-2.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Dices size={14} style={{ color: 'var(--accent)' }} className="shrink-0" />
                  <span className="truncate">Ludo Party</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Users size={14} style={{ color: 'var(--info)' }} className="shrink-0" />
                  <span className="truncate">Play with Friends</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Trophy size={14} style={{ color: 'var(--success)' }} className="shrink-0" />
                  <span className="truncate">Leaderboards</span>
                </div>
                <div className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2">
                  <Sparkles size={14} style={{ color: 'var(--warning)' }} className="shrink-0" />
                  <span className="truncate">Solo AI</span>
                </div>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between" style={{ borderTop: '1px solid var(--border)' }}>
              <span className="text-sm font-semibold" style={{ color: 'var(--accent)' }}>
                {selecting === 'playflow' ? 'Opening PlayFlow…' : 'Enter PlayFlow'}
              </span>
              <span
                className="w-8 h-8 rounded-full flex items-center justify-center"
                style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}
              >
                <ArrowRight size={16} />
              </span>
            </div>
          </GlassCard>
        </div>
      </main>
    </div>
  )
}
