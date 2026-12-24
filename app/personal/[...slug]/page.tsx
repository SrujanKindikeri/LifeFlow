import { redirect } from 'next/navigation'

export default async function PersonalSubrouteRedirect({
  params,
}: {
  params: Promise<{ slug: string[] }>
}) {
  const { slug } = await params
  const path = Array.isArray(slug) && slug.length > 0 ? slug.join('/') : 'dashboard'
  redirect(`/app/${path}`)
}
