import { StaffActivateClient } from '@/components/admin/StaffActivateClient'

export const dynamic = 'force-dynamic'

export default async function StaffActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  const sp = await searchParams
  return <StaffActivateClient token={sp?.token ?? ''} />
}
