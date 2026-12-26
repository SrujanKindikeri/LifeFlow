import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import { isDesktopShellMode } from '@/lib/desktopBridge'
import { normalizeExperience, type LifeFlowExperience } from '@/lib/experience'
import { ExperienceSelectorClient } from './ExperienceSelectorClient'

export const dynamic = 'force-dynamic'

export default async function ExperiencePage() {
  if (isDesktopShellMode()) {
    return (
      <ExperienceSelectorClient
        userName="LifeFlow User"
        userEmail=""
        userAvatar={null}
        publicId=""
        lastExperience="personal"
        isDesktopShell
      />
    )
  }

  let userId = ''
  let fallbackName = 'LifeFlow User'
  let fallbackEmail = ''

  try {
    const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: true })
    userId = auth.userId
    fallbackName = auth.name
    fallbackEmail = auth.email
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('Dynamic server usage')) {
      throw err
    }
    if (
      message === 'UserNotFound' ||
      message === 'AccountDeleted' ||
      message === 'SessionExpired' ||
      message === 'Unauthorized'
    ) {
      redirect('/api/auth/clear-session?reason=session_expired')
    }
    redirect('/login')
  }

  let userName = fallbackName
  let userEmail = fallbackEmail
  let userAvatar: string | null = null
  let publicId = ''
  let lastExperience: LifeFlowExperience = 'personal'

  try {
    await connectDB()
    const user = await User.findById(userId)
      .select('name email avatar publicId lastExperience')
      .lean<{
        name?: string
        email?: string
        avatar?: string | null
        publicId?: string
        lastExperience?: string | null
      } | null>()
    if (user) {
      userName = user.name ?? fallbackName
      userEmail = user.email ?? fallbackEmail
      userAvatar = user.avatar ?? null
      publicId = user.publicId ?? ''
      lastExperience = normalizeExperience(user.lastExperience)
    }
  } catch {
    // Non-fatal fallback to session info
  }

  return (
    <ExperienceSelectorClient
      userName={userName}
      userEmail={userEmail}
      userAvatar={userAvatar}
      publicId={publicId}
      lastExperience={lastExperience}
    />
  )
}
