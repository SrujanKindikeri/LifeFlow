/**
 * Lightweight, dependency-free page skeleton used for route loading.tsx
 * and <Suspense fallback={...}> boundaries across /app/* pages.
 */
export function PageLoadingSkeleton({
  titleWidth = 'w-40',
  cards = 4,
}: {
  titleWidth?: string
  cards?: number
}) {
  return (
    <div
      className="px-4 sm:px-6 lg:px-8 py-6 max-w-6xl mx-auto space-y-5 animate-pulse"
      aria-busy="true"
      aria-label="Loading page content"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <div className={`h-7 ${titleWidth} rounded-xl bg-black/[0.06] dark:bg-white/[0.08]`} />
          <div className="h-3.5 w-60 rounded-lg bg-black/[0.04] dark:bg-white/[0.06]" />
        </div>
        <div className="h-9 w-28 rounded-xl bg-black/[0.06] dark:bg-white/[0.08]" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: cards }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-2xl p-5 border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] space-y-3"
          >
            <div className="h-4 w-2/3 rounded-lg bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="h-3 w-full rounded-lg bg-black/[0.04] dark:bg-white/[0.06]" />
            <div className="h-3 w-4/5 rounded-lg bg-black/[0.04] dark:bg-white/[0.06]" />
          </div>
        ))}
      </div>
    </div>
  )
}
