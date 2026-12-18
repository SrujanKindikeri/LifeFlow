import Link from 'next/link'

export function LegalFooter({ className = '' }: { className?: string }) {
  return (
    <footer
      aria-label="Legal links"
      className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-2 text-center text-[11px] leading-relaxed ${className}`}
      style={{ color: 'var(--text-faint)' }}
    >
      <Link href="/legal/terms" className="whitespace-nowrap hover:underline py-0.5">
        Terms &amp; Conditions
      </Link>
      <span aria-hidden="true">·</span>
      <Link href="/legal/privacy" className="whitespace-nowrap hover:underline py-0.5">
        Privacy Policy
      </Link>
      <span aria-hidden="true">·</span>
      <Link href="/legal/cookies" className="whitespace-nowrap hover:underline py-0.5">
        Cookie Policy
      </Link>
      <span aria-hidden="true">·</span>
      <Link href="/legal/data-retention" className="whitespace-nowrap hover:underline py-0.5">
        Data Retention
      </Link>
    </footer>
  )
}
