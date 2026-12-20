import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

export default function NotificationsLoading() {
  return (
    <div className="px-4 sm:px-6 py-6 max-w-3xl mx-auto">
      <PageLoadingSkeleton cards={5} />
    </div>
  )
}
