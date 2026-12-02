import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { WindowsDownloadSection } from '@/components/desktop/WindowsDownloadSection'
import { getLatestDesktopRelease } from '@/lib/desktopRelease'

export const dynamic = 'force-dynamic'

export default async function DownloadPage() {
  const initialRelease = await getLatestDesktopRelease()

  return (
    <main className="auth-bg">
      <div className="w-full max-w-[680px] flex flex-col gap-4 my-auto">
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

        <WindowsDownloadSection variant="full" initialRelease={initialRelease} />
      </div>
    </main>
  )
}
