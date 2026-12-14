/**
 * lib/legal/documents.ts
 *
 * Single authoritative source of truth for LifeFlow's legal documents,
 * active versions, effective dates, and version history across Web,
 * Windows Desktop, and Android APK.
 *
 * IMPORTANT: These documents are structured drafts prepared for qualified
 * legal review (aligned with India's Digital Personal Data Protection Act,
 * 2023 (DPDPA) and applicable Information Technology rules). They do not
 * fabricate corporate registration numbers, addresses, or legal guarantees.
 */

export type LegalDocKey = 'terms' | 'privacy' | 'cookies' | 'retention'

export interface LegalSection {
  id: string
  heading: string
  paragraphs: string[]
  bullets?: string[]
}

export interface LegalDocumentDefinition {
  key: LegalDocKey
  slug: string
  title: string
  shortTitle: string
  version: string
  effectiveDate: string
  draftNotice: string
  summary: string
  sections: LegalSection[]
}

export interface LegalVersionHistoryEntry {
  docKey: LegalDocKey
  version: string
  effectiveDate: string
  requiresReacceptance: boolean
  changeSummary: string
}

export const CURRENT_TERMS_VERSION = '1.0.0'
export const CURRENT_PRIVACY_VERSION = '1.0.0'
export const CURRENT_COOKIES_VERSION = '1.0.0'
export const CURRENT_RETENTION_VERSION = '1.0.0'

/**
 * Minimum versions that trigger a renewed-consent prompt for existing users
 * who have no consent record or previously accepted an older version.
 */
export const MINIMUM_REQUIRED_TERMS_VERSION: string = CURRENT_TERMS_VERSION
export const MINIMUM_REQUIRED_PRIVACY_VERSION: string = CURRENT_PRIVACY_VERSION

export const LEGAL_VERSION_HISTORY: LegalVersionHistoryEntry[] = [
  {
    docKey: 'terms',
    version: '1.0.0',
    effectiveDate: '2026-12-14',
    requiresReacceptance: true,
    changeSummary:
      'Initial published draft covering account eligibility, user content, academic verification, AI assistant limitations, and deletion.',
  },
  {
    docKey: 'privacy',
    version: '1.0.0',
    effectiveDate: '2026-12-14',
    requiresReacceptance: true,
    changeSummary:
      'Initial published draft aligned with DPDPA 2023 principles covering data collection, vault encryption, retention, and grievance workflow.',
  },
  {
    docKey: 'cookies',
    version: '1.0.0',
    effectiveDate: '2026-12-14',
    requiresReacceptance: false,
    changeSummary:
      'Initial published draft documenting strictly necessary session cookies, Electron persistent partitions, and mobile secure storage.',
  },
  {
    docKey: 'retention',
    version: '1.0.0',
    effectiveDate: '2026-12-14',
    requiresReacceptance: false,
    changeSummary:
      'Initial published draft detailing soft-delete recovery windows, permanent deletion, vault erasure, and audit retention.',
  },
]

const DRAFT_NOTICE =
  'Draft for Legal Review: Prepared to align with applicable Indian laws, including the Digital Personal Data Protection Act, 2023 (DPDPA) and Information Technology rules. Final legal compliance requires review by a qualified legal professional.'

export const LEGAL_DOCUMENTS: Record<LegalDocKey, LegalDocumentDefinition> = {
  terms: {
    key: 'terms',
    slug: '/legal/terms',
    title: 'Terms & Conditions',
    shortTitle: 'Terms & Conditions',
    version: CURRENT_TERMS_VERSION,
    effectiveDate: '2026-12-14',
    draftNotice: DRAFT_NOTICE,
    summary:
      'Rules governing your LifeFlow account, personal productivity modules, document vault, academic verification, AI assistant, and acceptable use.',
    sections: [
      {
        id: 'eligibility',
        heading: '1. Account Registration & Eligibility',
        paragraphs: [
          'To use LifeFlow across Web, Windows Desktop, or Android, you must register an account with accurate information, verify your email address, and read and accept these Terms & Conditions and the Privacy Policy.',
          'If you are under the age of majority in your jurisdiction (including under 18 years of age under Indian law), you may use LifeFlow only with verifiable consent from a parent or legal guardian where required.',
        ],
      },
      {
        id: 'responsibilities-security',
        heading: '2. User Responsibilities & Account Security',
        paragraphs: [
          'You are responsible for maintaining the confidentiality of your password, two-factor authentication (2FA) codes, Document Vault PINs, and active sessions across devices.',
          'Notify LifeFlow support immediately if you suspect unauthorized access to your account. LifeFlow administrators and staff will never ask you for your password or 2FA code.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '3. Acceptable Use',
        paragraphs: ['You agree not to misuse LifeFlow or interfere with its security or availability.'],
        bullets: [
          'Do not upload unlawful, malicious, fraudulent, or infringing files or forged academic documents.',
          'Do not attempt to bypass authentication, role-based access controls, signed URL expirations, or rate limits.',
          'Do not access or attempt to access another user’s notes, financial records, vault documents, or academic verification records.',
        ],
      },
      {
        id: 'user-content',
        heading: '4. User-Generated Content (Notes, Tasks, Habits, Money & Vault)',
        paragraphs: [
          'You retain ownership of the notes, tasks, habits, expense/income records, group bills, and files you create or upload to LifeFlow.',
          'You grant LifeFlow a limited, technical license solely to store, encrypt, synchronize across your authorized devices, and display your content back to you.',
        ],
      },
      {
        id: 'academic-verification',
        heading: '5. Academic Verification',
        paragraphs: [
          'When you submit academic details, profile photographs, CVs, mark sheets, or certificates for Academic Verification, authorized administrators review those records strictly to verify your academic profile.',
          'Historical verification submissions and document versions are preserved for auditability. Administrators may approve, reject, revoke a document, or request replacement uploads with recorded reasons.',
        ],
      },
      {
        id: 'ai-limitations',
        heading: '6. AI Assistant Limitations',
        paragraphs: [
          'LifeFlow AI provides productivity, study, and personal financial summaries based on your authorized account data. AI responses may contain inaccuracies and do not constitute legal, medical, financial, tax, or academic-admission advice.',
          'You remain responsible for reviewing any AI-generated output or suggested action before relying on it.',
        ],
      },
      {
        id: 'notifications-payments',
        heading: '7. Notifications, Email & Payments',
        paragraphs: [
          'LifeFlow sends transactional emails (account verification, login OTPs, password resets, academic verification status updates) and optional scheduled reminder emails/push notifications based on your settings.',
          'LifeFlow’s money-tracking and group-bill tools record personal expense/income entries and optional UPI reference identifiers for your convenience; LifeFlow does not process bank transfers or act as a payment gateway.',
        ],
      },
      {
        id: 'availability-termination',
        heading: '8. Service Availability, Suspension & Account Deletion',
        paragraphs: [
          'We strive for reliable availability across Web, Desktop, and Mobile, but scheduled maintenance or network outages may temporarily interrupt remote synchronization. Local offline caches on Windows Desktop and Android continue operating where supported.',
          'Accounts violating these Terms or security policies may be suspended or terminated. You may delete your account at any time in Profile/Settings subject to our Account Deletion & Data Retention Policy.',
        ],
      },
      {
        id: 'ip-liability-changes',
        heading: '9. Intellectual Property, Limitation of Liability & Changes',
        paragraphs: [
          'All LifeFlow software, branding, and UI components remain the property of their respective creators/licensors. To the fullest extent permitted by applicable law, LifeFlow is provided on an "as is" and "as available" basis.',
          'We may update these Terms & Conditions from time to time. Material changes will be published with a new version number and effective date, and where required, you will be asked to review and accept the updated Terms before continuing.',
        ],
      },
      {
        id: 'contact',
        heading: '10. Contact & Grievance Procedure',
        paragraphs: [
          'For support, security reports, or legal/grievance inquiries, contact the LifeFlow support/administration team through the in-app Support channel or your deployment administrator.',
        ],
      },
    ],
  },

  privacy: {
    key: 'privacy',
    slug: '/legal/privacy',
    title: 'Privacy Policy',
    shortTitle: 'Privacy Policy',
    version: CURRENT_PRIVACY_VERSION,
    effectiveDate: '2026-12-14',
    draftNotice: DRAFT_NOTICE,
    summary:
      'How LifeFlow collects, uses, encrypts, retains, and protects your personal, financial, vault, and academic verification data.',
    sections: [
      {
        id: 'data-collected',
        heading: '1. Personal Data We Collect',
        paragraphs: ['We collect only the personal data necessary to provide LifeFlow services:'],
        bullets: [
          'Account & Identity: Name, email address, public LifeFlow ID, hashed password, and 2FA verification metadata.',
          'Productivity & Finance: Notes, tasks, calendar events, habits, expense/income entries, budgets, savings goals, and group bills you enter.',
          'Document Vault: Files you upload (encrypted at rest using AES-256-GCM with per-document keys) and access audit logs.',
          'Academic Profile & Verification: Institution details, enrollment info, photographs, CVs, mark sheets, certificates, and verification communication history.',
          'Consent & Security Logs: Consent version records, UTC timestamps, signup platform (Web, Windows, Android), and authentication security events.',
        ],
      },
      {
        id: 'purpose-dpdpa',
        heading: '2. Purpose & Lawful Basis (Including DPDPA 2023 Principles)',
        paragraphs: [
          'Under India’s Digital Personal Data Protection Act, 2023 (DPDPA) and applicable data protection standards, we process your personal data strictly for specified, legitimate purposes with your explicit consent at signup or for security/legal compliance.',
          'We do not sell your personal data or share your private notes, financial entries, or vault documents with third-party advertisers.',
        ],
      },
      {
        id: 'storage-security',
        heading: '3. Data Storage, Encryption & Cross-Platform Sync',
        paragraphs: [
          'Server data is stored in configured MongoDB and private file storage. Document Vault files are encrypted at rest, and private academic verification documents are served only via authenticated, short-lived signed URLs after strict ownership or authorized admin checks.',
          'Windows Desktop and Android clients maintain encrypted/local offline caches (SQLite) for offline continuity and synchronize with the authoritative backend when online.',
        ],
      },
      {
        id: 'ai-data-handling',
        heading: '4. AI Assistant Data Handling',
        paragraphs: [
          'When you use LifeFlow AI, only the context permitted by your AI permission settings is processed to answer your query. Locked Vault documents and restricted modules excluded by your toggles are not sent to AI providers.',
        ],
      },
      {
        id: 'rights-retention',
        heading: '5. Your Rights: Access, Correction, Consent Withdrawal & Deletion',
        paragraphs: [
          'You may access, export/download, correct, or delete your personal records, review your consent history, and request account deletion directly in LifeFlow. Withdrawal of consent or account deletion may limit or end access to services requiring that data.',
        ],
      },
      {
        id: 'grievance',
        heading: '6. Grievance Redressal & Updates',
        paragraphs: [
          'You may raise privacy or data-protection grievances via the in-app Support module. Material updates to this Privacy Policy will increment its version and effective date.',
        ],
      },
    ],
  },

  cookies: {
    key: 'cookies',
    slug: '/legal/cookies',
    title: 'Cookie & Local Storage Policy',
    shortTitle: 'Cookie Policy',
    version: CURRENT_COOKIES_VERSION,
    effectiveDate: '2026-12-14',
    draftNotice: DRAFT_NOTICE,
    summary:
      'Explains strictly necessary authentication cookies, Electron session partitions, and local offline storage used by LifeFlow.',
    sections: [
      {
        id: 'essential-cookies',
        heading: '1. Strictly Necessary Session Cookies',
        paragraphs: [
          'LifeFlow uses encrypted, HttpOnly session cookies (such as `lifeflow_session` and `lifeflow_admin_session`) strictly to authenticate your session, enforce idle/absolute timeouts, and protect against CSRF.',
          'LifeFlow does not use third-party advertising or cross-site tracking cookies.',
        ],
      },
      {
        id: 'local-storage',
        heading: '2. Local & Offline Storage (Web, Windows & Android)',
        paragraphs: [
          'On Web, theme and UI preferences may be stored in browser storage. On Windows Desktop (`persist:lifeflow` partition and local SQLite) and Android (SecureStore and local SQLite), session tokens and offline records are stored locally to support offline access and background sync.',
        ],
      },
    ],
  },

  retention: {
    key: 'retention',
    slug: '/legal/data-retention',
    title: 'Account Deletion & Data Retention Policy',
    shortTitle: 'Data Retention & Deletion',
    version: CURRENT_RETENTION_VERSION,
    effectiveDate: '2026-12-14',
    draftNotice: DRAFT_NOTICE,
    summary:
      'How long LifeFlow retains personal data, soft-delete recovery windows, permanent erasure, and immutable security audit logs.',
    sections: [
      {
        id: 'active-retention',
        heading: '1. Active Account Retention',
        paragraphs: [
          'Your notes, tasks, habits, financial entries, academic profile, and Document Vault files are retained for as long as your account remains active or until you delete individual items.',
        ],
      },
      {
        id: 'account-deletion',
        heading: '2. Account Deletion & Recovery Window',
        paragraphs: [
          'When you initiate account deletion, your account is immediately deactivated (`accountStatus: deleted`), active sessions are invalidated, and a scheduled permanent deletion timestamp is recorded.',
          'Once the scheduled deletion window elapses (or permanent cleanup executes), personal records and encrypted Vault blobs are permanently erased.',
        ],
      },
      {
        id: 'audit-logs',
        heading: '3. Security, Consent & Verification Audit Records',
        paragraphs: [
          'Append-only security audit logs and legal consent records (recording the versions accepted and UTC timestamps) may be retained as required for security integrity, fraud prevention, and legal compliance.',
        ],
      },
    ],
  },
}

export function getLegalDocument(key: LegalDocKey): LegalDocumentDefinition {
  return LEGAL_DOCUMENTS[key]
}

export function getAllLegalDocuments(): LegalDocumentDefinition[] {
  return [
    LEGAL_DOCUMENTS.terms,
    LEGAL_DOCUMENTS.privacy,
    LEGAL_DOCUMENTS.cookies,
    LEGAL_DOCUMENTS.retention,
  ]
}
