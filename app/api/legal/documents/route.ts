import { NextRequest, NextResponse } from 'next/server'
import {
  CURRENT_COOKIES_VERSION,
  CURRENT_PRIVACY_VERSION,
  CURRENT_RETENTION_VERSION,
  CURRENT_TERMS_VERSION,
  getAllLegalDocuments,
  getLegalDocument,
  LEGAL_VERSION_HISTORY,
  type LegalDocKey,
} from '@/lib/legal/documents'

export const dynamic = 'force-dynamic'

const VALID_KEYS = new Set<LegalDocKey>(['terms', 'privacy', 'cookies', 'retention'])

export async function GET(req: NextRequest): Promise<NextResponse> {
  const keyParam = (req.nextUrl.searchParams.get('key') ?? '').trim() as LegalDocKey
  if (keyParam) {
    if (!VALID_KEYS.has(keyParam)) {
      return NextResponse.json({ error: 'Unknown legal document key.' }, { status: 404 })
    }
    return NextResponse.json({
      document: getLegalDocument(keyParam),
      versionHistory: LEGAL_VERSION_HISTORY.filter((v) => v.docKey === keyParam),
    })
  }

  return NextResponse.json({
    versions: {
      terms: CURRENT_TERMS_VERSION,
      privacy: CURRENT_PRIVACY_VERSION,
      cookies: CURRENT_COOKIES_VERSION,
      retention: CURRENT_RETENTION_VERSION,
    },
    documents: getAllLegalDocuments(),
    versionHistory: LEGAL_VERSION_HISTORY,
  })
}
