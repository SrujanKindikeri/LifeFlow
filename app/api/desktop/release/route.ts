import { NextResponse } from 'next/server'
import { getLatestDesktopRelease } from '@/lib/desktopRelease'

export async function GET() {
  const metadata = await getLatestDesktopRelease()
  return NextResponse.json(metadata, {
    headers: {
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    },
  })
}
