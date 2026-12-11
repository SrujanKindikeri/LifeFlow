import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { requirePlacementAdmin } from '@/lib/admin-auth'
import { OpportunityDetailsClient } from '@/components/academic/OpportunityDetailsClient'

export const dynamic = 'force-dynamic'

export default async function OpportunityDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ placementId: string }>
  searchParams: Promise<{ preview?: string }>
}) {
  const { placementId } = await params
  const sp = await searchParams
  const isPreview = sp?.preview === '1'

  if (isPreview) {
    try {
      await requirePlacementAdmin({ skipActivityUpdate: true })
    } catch {
      redirect(`/login?from=${encodeURIComponent(`/career/opportunities/${placementId}`)}`)
    }
  } else {
    try {
      await requireAuth()
    } catch {
      redirect(`/login?from=${encodeURIComponent(`/career/opportunities/${placementId}`)}`)
    }
  }

  return <OpportunityDetailsClient placementId={placementId} isPreview={isPreview} />
}
