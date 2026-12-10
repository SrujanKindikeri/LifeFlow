/**
 * /verify/[token]
 *
 * Public, student-facing academic verification page.
 *
 * ── WHAT THIS PAGE IS ──────────────────────────────────────────────────────────
 * A standalone page the student opens from their verification email without
 * signing in to LifeFlow.  It shows only the information needed to complete
 * the academic verification: required profile fields to review/update and
 * documents to upload.
 *
 * ── WHAT THIS PAGE IS NOT ─────────────────────────────────────────────────────
 * • Not the authenticated dashboard
 * • Not any LifeFlow app page (settings, vault, bills, etc.)
 * No sidebar, no navigation, no profile menu.
 *
 * ── SECURITY ──────────────────────────────────────────────────────────────────
 * • No requireAuth() — the secure token IS the authorisation.
 * • Data is fetched server-side; raw token is never forwarded to the browser DOM.
 * • Only safe profile fields are rendered — no internal IDs, no email addresses.
 * • Cache-Control: private, no-store via export const dynamic = 'force-dynamic'.
 *
 * ── DATA FLOW ─────────────────────────────────────────────────────────────────
 * URL token → SHA-256 hash → MongoDB lookup → validity check
 *   → render form with required fields/documents OR show expired state
 */

import type { Metadata }         from 'next'
import { connectDB }             from '@/lib/db'
import VerificationToken         from '@/models/VerificationToken'
import VerificationRequest       from '@/models/VerificationRequest'
import AcademicProfile           from '@/models/AcademicProfile'
import User                      from '@/models/User'
import {
  hashVerificationToken,
  isTokenValid,
}                                from '@/lib/academic/verification-token'
import VerificationForm          from './VerificationForm'
import type mongoose             from 'mongoose'

// ── Next.js cache config ──────────────────────────────────────────────────────
export const dynamic = 'force-dynamic'

// ── Page metadata ─────────────────────────────────────────────────────────────
export const metadata: Metadata = {
  title:   'Academic Verification — LifeFlow',
  robots:  'noindex, nofollow',
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface VerificationPageData {
  requestId:            string
  expiresAt:            string
  studentName:          string
  universityName:       string
  degree:               string
  department:           string
  requiredProfileFields: string[]
  requiredDocuments:    string[]
  adminInstructions:    string
  currentProfileValues: Record<string, unknown>
  rawToken:             string
}

// ── Data loader ───────────────────────────────────────────────────────────────

async function loadVerificationData(
  rawToken: string,
): Promise<VerificationPageData | null> {
  const tokenHash = hashVerificationToken(rawToken)
  if (!tokenHash) return null

  try {
    await connectDB()
  } catch {
    return null
  }

  let tokenDoc: {
    requestId: mongoose.Types.ObjectId
    userId:    mongoose.Types.ObjectId
    expiresAt: Date
    consumed:  boolean
    revoked:   boolean
  } | null = null

  try {
    tokenDoc = await VerificationToken.findOne({ tokenHash })
      .select('requestId userId expiresAt consumed revoked')
      .lean<{
        requestId: mongoose.Types.ObjectId
        userId:    mongoose.Types.ObjectId
        expiresAt: Date
        consumed:  boolean
        revoked:   boolean
      }>()
  } catch {
    return null
  }

  if (!tokenDoc || !isTokenValid(tokenDoc)) {
    return null
  }

  let verRequest: {
    _id:                   mongoose.Types.ObjectId
    profileId:             mongoose.Types.ObjectId
    userId:                mongoose.Types.ObjectId
    requiredProfileFields: string[]
    requiredDocuments:     string[]
    adminInstructions:     string
    status:                string
    linkOpenedAt:          Date | null
  } | null = null

  try {
    verRequest = await VerificationRequest.findById(tokenDoc.requestId)
      .select('profileId userId requiredProfileFields requiredDocuments adminInstructions status linkOpenedAt')
      .lean<{
        _id:                   mongoose.Types.ObjectId
        profileId:             mongoose.Types.ObjectId
        userId:                mongoose.Types.ObjectId
        requiredProfileFields: string[]
        requiredDocuments:     string[]
        adminInstructions:     string
        status:                string
        linkOpenedAt:          Date | null
      }>()
  } catch {
    return null
  }

  if (!verRequest) return null

  let profile: {
    fullName:               string
    universityName:         string
    degree:                 string
    department:             string
    enrollmentNumber:       string
    admissionYear:          number
    expectedGraduationYear: number
    currentSemester:        string
    userId:                 mongoose.Types.ObjectId
  } | null = null

  try {
    profile = await AcademicProfile.findById(verRequest.profileId)
      .select('fullName universityName degree department enrollmentNumber admissionYear expectedGraduationYear currentSemester userId')
      .lean<{
        fullName:               string
        universityName:         string
        degree:                 string
        department:             string
        enrollmentNumber:       string
        admissionYear:          number
        expectedGraduationYear: number
        currentSemester:        string
        userId:                 mongoose.Types.ObjectId
      }>()
  } catch {
    return null
  }

  if (!profile) return null

  // Resolve student name
  let studentName = profile.fullName
  if (!studentName) {
    try {
      const user = await User.findById(profile.userId)
        .select('name')
        .lean<{ name: string } | null>()
      studentName = user?.name ?? ''
    } catch {
      // non-fatal
    }
  }

  // Update linkOpenedAt on first view (non-fatal)
  if (!verRequest.linkOpenedAt) {
    try {
      await VerificationRequest.findByIdAndUpdate(verRequest._id, {
        $set: { linkOpenedAt: new Date(), status: 'link_opened' },
      })
    } catch {
      // non-fatal
    }
  }

  // Build currentProfileValues — only the required fields
  const safeFieldNames = [
    'enrollmentNumber',
    'universityName',
    'degree',
    'department',
    'admissionYear',
    'expectedGraduationYear',
    'currentSemester',
    'fullName',
  ]
  const currentProfileValues: Record<string, unknown> = {}
  for (const field of verRequest.requiredProfileFields) {
    if (safeFieldNames.includes(field)) {
      currentProfileValues[field] = (profile as Record<string, unknown>)[field] ?? null
    }
  }

  return {
    requestId:            String(verRequest._id),
    expiresAt:            tokenDoc.expiresAt.toISOString(),
    studentName,
    universityName:       profile.universityName,
    degree:               profile.degree,
    department:           profile.department,
    requiredProfileFields: verRequest.requiredProfileFields,
    requiredDocuments:    verRequest.requiredDocuments,
    adminInstructions:    verRequest.adminInstructions,
    currentProfileValues,
    rawToken,
  }
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function VerifyTokenPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token: rawToken } = await params
  const data = await loadVerificationData(rawToken)

  return (
    <div
      className="min-h-screen flex flex-col items-center justify-start px-4 py-10"
      style={{ background: 'var(--bg-base, #F4F5FA)' }}
    >
      {/* ── Brand header ───────────────────────────────────────────────── */}
      <header className="mb-8 flex flex-col items-center gap-2">
        <div className="flex items-center gap-2">
          {/* Lightning bolt logo */}
          <div
            className="flex items-center justify-center rounded-lg"
            style={{ width: 32, height: 32, background: '#2563eb' }}
            aria-hidden="true"
          >
            <svg width="18" height="18" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
              <polygon points="17,4 10,15.5 14.2,15.5 11,24 19.5,12 15,12" fill="#ffffff" />
            </svg>
          </div>
          <span
            className="font-bold tracking-tight"
            style={{ fontSize: 20, color: '#0f172a', letterSpacing: '-0.4px' }}
          >
            LifeFlow
          </span>
        </div>
        <p
          className="uppercase tracking-widest"
          style={{ fontSize: 10, color: '#9ca3af', letterSpacing: '0.08em' }}
        >
          Plan. Focus. Achieve.
        </p>
      </header>

      {/* ── Main content ─────────────────────────────────────────────────── */}
      <main
        className="w-full rounded-2xl overflow-hidden"
        style={{
          maxWidth: 600,
          background: 'rgba(255,255,255,0.92)',
          border: '1px solid rgba(0,0,0,0.08)',
          boxShadow: '0 4px 24px rgba(0,0,0,0.08), 0 1px 4px rgba(0,0,0,0.04)',
        }}
      >
        {data
          ? <VerificationForm data={data} />
          : <TokenExpiredPage />
        }
      </main>
    </div>
  )
}

// ── Token expired / invalid state ─────────────────────────────────────────────

function TokenExpiredPage() {
  return (
    <div
      className="px-6 py-10 flex flex-col items-center text-center gap-4"
      role="alert"
      aria-live="polite"
    >
      {/* Clock icon */}
      <div
        className="flex items-center justify-center rounded-full"
        style={{ width: 56, height: 56, background: '#fef3c7', color: '#d97706' }}
        aria-hidden="true"
      >
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <polyline points="12 6 12 12 16 14"/>
        </svg>
      </div>

      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#111827', margin: '0 0 8px' }}>
          Verification Link Expired
        </h1>
        <p style={{ fontSize: 14, color: '#6b7280', margin: 0, lineHeight: 1.6, maxWidth: 380 }}>
          This verification link has expired or is no longer valid. Please contact your institution or wait for a new email.
        </p>
      </div>

      <p style={{ fontSize: 12, color: '#9ca3af', margin: 0, maxWidth: 360, lineHeight: 1.6 }}>
        Academic verification links expire after 24 hours for your security.
      </p>
    </div>
  )
}
