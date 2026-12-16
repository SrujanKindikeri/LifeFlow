import Link from 'next/link'
import { headers } from 'next/headers'
import { ArrowLeft } from 'lucide-react'
import { UniversalDownloadClient } from '@/components/download/UniversalDownloadClient'
import { detectDownloadPlatform, getLatestUniversalRelease } from '@/lib/desktopRelease'

export const dynamic = 'force-dynamic'

export default async function DownloadPage() {
  const hdrs = await headers()
  const userAgent = hdrs.get('user-agent')
  const initialDetected = detectDownloadPlatform(userAgent)
  const initialRelease = await getLatestUniversalRelease()

  return (
    <main className="auth-bg">
      <div className="w-full max-w-[700px] flex flex-col gap-4 my-auto">
        <div>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium hover:opacity-80 transition-opacity"
            style={{ color: 'var(--text-muted)' }}
          >
            <ArrowLeft size={14} />
            Back to LifeFlow
          </Link>
        </div>

        <UniversalDownloadClient
          initialRelease={initialRelease}
          initialDetected={initialDetected}
        />
      </div>
    </main>
  )
}
