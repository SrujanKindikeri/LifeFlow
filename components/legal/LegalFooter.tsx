import Link from 'next/link'

export function LegalFooter({ className = '' }: { className?: string }) {
  return (
    <footer
      className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] ${className}`}
      style={{ color: 'var(--text-faint)' }}
    >
      <Link href="/legal/terms" className="hover:underline">
        Terms &amp; Conditions
      </Link>
      <span>·</span>
      <Link href="/legal/privacy" className="hover:underline">
        Privacy Policy
      </Link>
      <span>·</span>
      <Link href="/legal/cookies" className="hover:underline">
        Cookie Policy
      </Link>
      <span>·</span>
      <Link href="/legal/data-retention" className="hover:underline">
        Data Retention
      </Link>
    </footer>
  )
}
