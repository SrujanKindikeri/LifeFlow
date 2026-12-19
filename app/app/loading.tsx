import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

/**
 * app/app/loading.tsx — Authenticated shell loading UI.
 *
 * Renders a layout-matching skeleton while any route under /app/* is compiling or loading.
 */
export default function AppLoading() {
  return <PageLoadingSkeleton cards={6} />
}
