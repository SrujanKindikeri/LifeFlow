/**
 * lib/legal/documents.ts
 *
 * Single authoritative source of truth for LifeFlow's legal documents across
 * the complete LifeFlow ecosystem:
 * - LifeFlow Personal
 * - LifeFlow Entertainment
 * - PlayFlow
 * Available on Web, Windows Desktop (Electron), and Android.
 *
 * IMPORTANT: Prepared for qualified legal review (aligned with India's Digital
 * Personal Data Protection Act, 2023 (DPDPA) and applicable IT rules).
 * Statements reflect actual implemented system behavior and flag areas
 * requiring formal legal/policy finalization.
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
  lastUpdated: string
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

export const CURRENT_TERMS_VERSION = '1.1.0'
export const CURRENT_PRIVACY_VERSION = '1.1.0'
export const CURRENT_COOKIES_VERSION = '1.1.0'
export const CURRENT_RETENTION_VERSION = '1.1.0'

/**
 * Minimum versions that trigger a renewed-consent prompt for existing users
 * who have no consent record or previously accepted an older version.
 */
export const MINIMUM_REQUIRED_TERMS_VERSION: string = '1.0.0'
export const MINIMUM_REQUIRED_PRIVACY_VERSION: string = '1.0.0'

export const LEGAL_VERSION_HISTORY: LegalVersionHistoryEntry[] = [
  {
    docKey: 'terms',
    version: '1.1.0',
    effectiveDate: '2026-12-26',
    requiresReacceptance: false,
    changeSummary:
      'Expanded Terms & Conditions to cover the unified LifeFlow ecosystem: LifeFlow Personal, LifeFlow Entertainment (Watch Together & Music), and PlayFlow multiplayer games.',
  },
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
    version: '1.1.0',
    effectiveDate: '2026-12-26',
    requiresReacceptance: false,
    changeSummary:
      'Expanded Privacy Policy to cover Entertainment rooms, PlayFlow match/social data, multimodal AI/DLP security logging, and DPDPA 2023 alignment.',
  },
  {
    docKey: 'privacy',
    version: '1.0.0',
    effectiveDate: '2026-12-14',
    requiresReacceptance: true,
    changeSummary:
      'Initial published draft aligned with DPDPA 2023 principles covering data collection, vault storage, retention, and grievance workflow.',
  },
  {
    docKey: 'cookies',
    version: '1.1.0',
    effectiveDate: '2026-12-26',
    requiresReacceptance: false,
    changeSummary:
      'Updated Cookie Policy with exact lifeflow_session cookie details, localStorage preferences, and IndexedDB (Dexie) offline storage disclosures.',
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
    version: '1.1.0',
    effectiveDate: '2026-12-26',
    requiresReacceptance: false,
    changeSummary:
      'Expanded Data Retention Policy across Personal records, Entertainment rooms/history, PlayFlow rooms/matches, uploaded files, and security logs.',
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
  'For Legal Review: Prepared to align with the actual LifeFlow implementation and applicable Indian laws, including the Digital Personal Data Protection Act, 2023 (DPDPA) and Information Technology rules. Certain corporate, governing-jurisdiction, and archive-backup periods are flagged for formal legal sign-off.'

export const LEGAL_DOCUMENTS: Record<LegalDocKey, LegalDocumentDefinition> = {
  terms: {
    key: 'terms',
    slug: '/legal/terms',
    title: 'Terms & Conditions',
    shortTitle: 'Terms & Conditions',
    version: CURRENT_TERMS_VERSION,
    effectiveDate: '2026-12-26',
    lastUpdated: '2026-12-26',
    draftNotice: DRAFT_NOTICE,
    summary:
      'Terms governing your single LifeFlow account across LifeFlow Personal, LifeFlow Entertainment, and PlayFlow on Web, Windows Desktop, and Android.',
    sections: [
      {
        id: 'unified-account',
        heading: '1. Unified LifeFlow Ecosystem & Account Registration',
        paragraphs: [
          'LifeFlow provides three connected experiences under one account: LifeFlow Personal, LifeFlow Entertainment, and PlayFlow. By creating or signing into a LifeFlow account on Web, Windows Desktop, or Android, you agree to these Terms & Conditions and our Privacy Policy.',
          'You must provide accurate registration details, verify your email address, and meet the minimum age requirements under applicable law. Under India’s Digital Personal Data Protection Act, 2023 (DPDPA), users under 18 years of age may use the service only with verifiable parental or legal guardian consent where required. [Flagged for legal review: formal age-verification workflow]',
        ],
      },
      {
        id: 'account-security',
        heading: '2. Account Security & User Responsibilities',
        paragraphs: [
          'You are responsible for safeguarding your password, two-factor authentication (2FA) codes, Document Vault PINs, and active device sessions. You must notify LifeFlow support promptly if you suspect unauthorized access.',
          'LifeFlow administrators will never ask for your password, 2FA secret, or Vault PIN. Automated security controls may revoke sessions or temporarily restrict an account if suspicious activity or policy violations are detected.',
        ],
      },
      {
        id: 'lifeflow-personal',
        heading: '3. LifeFlow Personal (Productivity, Finance, Academic & AI)',
        paragraphs: [
          'LifeFlow Personal includes modules for notes, tasks, habits, routines, calendar events, expenses, budgets, savings goals, group bills, work shifts/payments, academic tracking/verification, Document Vault, and LifeFlow AI.',
        ],
        bullets: [
          'You retain ownership of the notes, tasks, financial entries, academic files, and documents you create or upload.',
          'LifeFlow AI provides general academic, writing, coding, and productivity assistance. AI outputs may contain mistakes and do not constitute professional legal, medical, financial, or academic certification advice.',
          'Academic verification records submitted through LifeFlow may be reviewed by authorized administrators or designated institution verifiers strictly for verification workflows.',
        ],
      },
      {
        id: 'lifeflow-entertainment',
        heading: '4. LifeFlow Entertainment (Watch Together & Music)',
        paragraphs: [
          'LifeFlow Entertainment enables watchlists, watch history, Watch Together rooms, room chat, screen/window sharing, embedded video playback (such as YouTube or Vimeo via official players), and Music Listen Together rooms.',
        ],
        bullets: [
          'You must only share local media, screens, or links that you have the lawful right to play or share with room participants.',
          'Embedded third-party media remains subject to the respective platform’s terms, regional restrictions, and embedding permissions.',
          'Room chat, shared links, and invitations must remain respectful and lawful. Harassment, illegal content, or copyright infringement is prohibited.',
        ],
      },
      {
        id: 'playflow',
        heading: '5. PlayFlow (Multiplayer Games, Rooms & Virtual Coins)',
        paragraphs: [
          'PlayFlow provides solo AI and multiplayer games including Chess Arena, Snakes & Ladders, Ludo Party, X & O, Property Tycoon, and Blackjack, along with private/friends rooms, spectators, match history, leaderboards, and player statistics.',
        ],
        bullets: [
          'Virtual PlayFlow coins used in games such as Blackjack or Property Tycoon are strictly for in-game entertainment. They have no real-world monetary value, cannot be redeemed for cash, and do not constitute real-money gambling.',
          'Cheating, exploiting bugs, automating moves in multiplayer matches, manipulating rankings, or harassing players/spectators is strictly prohibited.',
          'Room hosts control lobby settings, participant admissions, and spectator approvals where enabled.',
        ],
      },
      {
        id: 'ugc-uploads',
        heading: '6. User-Generated Content & Uploaded Files',
        paragraphs: [
          'You are solely responsible for files, images, documents, camera captures, and messages you upload or transmit through LifeFlow. Uploaded files may undergo automated format, size, and safety/DLP checks before storage or processing.',
          'You grant LifeFlow a limited, non-exclusive license to store, process, and transmit your content solely as needed to operate, synchronize, and secure the services you choose to use.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '7. Acceptable Use & Prohibited Conduct',
        paragraphs: [
          'You agree not to misuse LifeFlow or interfere with its normal operation across any experience.',
        ],
        bullets: [
          'Do not attempt prompt-injection attacks, credential extraction, unauthorized API probing, or bypassing authentication, rate limits, or DLP protections.',
          'Do not upload malware, spam users with unsolicited friend/room invitations, or impersonate another user or LifeFlow administrator.',
          'Do not share sensitive third-party credentials, API keys, or confidential secrets in public rooms or AI prompts.',
        ],
      },
      {
        id: 'suspension-termination',
        heading: '8. Suspension, Restriction, Appeals & Termination',
        paragraphs: [
          'LifeFlow may suspend, restrict, or terminate accounts that violate these Terms or trigger high-severity security protections (for example, repeated Data Loss Prevention violations in LifeFlow AI). Active sessions may be revoked immediately when a restriction is applied.',
          'Restricted users may request review or restoration through authorized support/account-recovery flows, where an administrator evaluates security logs before restoring or maintaining a restriction. You may also request account deletion at any time.',
        ],
      },
      {
        id: 'ip-third-party',
        heading: '9. Intellectual Property & Third-Party Services',
        paragraphs: [
          'LifeFlow’s branding, interface design, game engines, and software code remain the property of LifeFlow and its licensors. LifeFlow integrates with third-party infrastructure providers (such as cloud hosting, databases, real-time WebRTC/LiveKit media servers, email delivery, and AI inference providers) and official third-party media embeds.',
        ],
      },
      {
        id: 'availability-liability',
        heading: '10. Service Availability, Updates & Limitation of Liability',
        paragraphs: [
          'LifeFlow is provided on an "as is" and "as available" basis. We may update, modify, or discontinue features across Web, Desktop, and Android without guaranteeing uninterrupted availability.',
          'To the maximum extent permitted by applicable law, LifeFlow is not liable for indirect, incidental, or consequential damages, loss of data resulting from user-initiated deletion, or third-party service outages. [Flagged for legal review: statutory consumer-protection carve-outs under Indian Consumer Protection Act, 2019]',
        ],
      },
      {
        id: 'contact-disputes',
        heading: '11. Contact & Dispute Procedures',
        paragraphs: [
          'For account disputes, appeals, or legal inquiries, please contact LifeFlow Support through the in-app Support module or designated Grievance Officer channel. [Flagged for legal review: insert registered entity name, physical address, and governing court jurisdiction]',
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
    effectiveDate: '2026-12-26',
    lastUpdated: '2026-12-26',
    draftNotice: DRAFT_NOTICE,
    summary:
      'How LifeFlow collects, processes, protects, and deletes personal data across LifeFlow Personal, LifeFlow Entertainment, and PlayFlow.',
    sections: [
      {
        id: 'account-profile',
        heading: '1. Registration & Account Profile Information',
        paragraphs: [
          'When you register or update your profile, we collect your name, email address, securely hashed password, generated LifeFlow ID (publicId), optional profile avatar, regional/payment preferences, and 2FA/OTP verification state.',
          'Your LifeFlow ID and display name are used to identify you across Personal collaboration, Entertainment friend requests, and PlayFlow rooms/leaderboards.',
        ],
      },
      {
        id: 'personal-data',
        heading: '2. LifeFlow Personal Data',
        paragraphs: [
          'When using LifeFlow Personal modules, we store the records you choose to create or import:',
        ],
        bullets: [
          'Productivity & Planning: notes, drafts, tasks, goals, habits, routines, calendar events, and projects.',
          'Finance & Work: expense entries, budgets, money records, savings goals, group bills, work shifts, and payment records.',
          'Academic & Vault: academic profile details, timetables, attendance logs, verification documents, and Document Vault files/folders.',
          'LifeFlow AI: conversation history, chat messages, and uploaded/captured attachments used to generate responses.',
        ],
      },
      {
        id: 'entertainment-data',
        heading: '3. LifeFlow Entertainment Data',
        paragraphs: [
          'When using LifeFlow Entertainment, we process your watchlist items, watch history, friend relationships, Watch Together and Music Listen Together room memberships, room chat messages, shared media URLs, and real-time playback/signaling state.',
          'During Watch Together or Music sessions, real-time audio/video/screen streams are transmitted via WebRTC/LiveKit peer or relay connections and are not permanently recorded by LifeFlow unless explicitly saved by a feature you invoke.',
        ],
      },
      {
        id: 'playflow-data',
        heading: '4. PlayFlow Gaming & Social Data',
        paragraphs: [
          'When using PlayFlow, we store game room participation, player/spectator status, room invitations, in-game moves and states, virtual coin balances within Blackjack/Property Tycoon tables, completed match history, leaderboard rankings, achievements, and per-game player statistics.',
        ],
      },
      {
        id: 'uploads-ai',
        heading: '5. Uploaded Files, Images & AI Processing',
        paragraphs: [
          'Images, screenshots, camera captures (explicitly triggered by you), and documents uploaded to Vault, Academic Verification, or LifeFlow AI are stored in application/vault storage and scanned for file type, size, and sensitive-data/DLP risks.',
          'Text extracted from attachments and AI prompts may be sent to configured AI model providers to generate your requested response. Sensitive credentials detected by our Data Loss Prevention system are redacted before logging security events.',
        ],
      },
      {
        id: 'device-diagnostics',
        heading: '6. Device, Browser, Session & Diagnostic Information',
        paragraphs: [
          'To keep your account secure and diagnose failures, we process session identifiers (`UserSession`), IP addresses, browser/OS user-agent strings, desktop agent registration metadata (when Windows Desktop features are used), analytics/feature-usage events, security events, and error/audit logs.',
        ],
      },
      {
        id: 'notifications-email',
        heading: '7. Notifications & Email Processing',
        paragraphs: [
          'We process your email address, Web Push subscription endpoints, and notification preferences to deliver verification emails, security alerts, room invitations, and requested reminders, as well as to honor unsubscribe/suppression requests.',
        ],
      },
      {
        id: 'purpose-sharing',
        heading: '8. Why We Process Data & Third-Party Service Providers',
        paragraphs: [
          'We process your data strictly to authenticate you, synchronize your modules, host multiplayer/watch rooms, prevent abuse, and fulfill your explicit requests. We do not sell your personal data.',
          'We share data only with essential infrastructure processors (such as MongoDB database hosting, cloud application servers, TURN/LiveKit real-time relay servers, transactional email delivery, and configured AI inference APIs) or when required by applicable law.',
        ],
      },
      {
        id: 'access-security',
        heading: '9. Access Controls & Security Measures',
        paragraphs: [
          'We enforce authenticated sessions (`httpOnly` cookies / bearer tokens), role-based admin access, password hashing, and automated DLP/rate-limiting protections.',
          'Important Transparency Notice: Standard application records stored in our database—such as notes, tasks, chat messages, match records, support tickets, and security logs—are NOT end-to-end encrypted against server administrators and may be accessed by authorized LifeFlow administrators when necessary for technical support, abuse/security investigations, or legal compliance.',
        ],
      },
      {
        id: 'user-rights',
        heading: '10. Your Privacy Rights & Account Deletion (DPDPA 2023)',
        paragraphs: [
          'Subject to applicable law (including India’s Digital Personal Data Protection Act, 2023), you have the right to access, correct, or request erasure of your personal data, withdraw consent, and raise grievances.',
          'You can update your profile directly in-app or request account deletion and data export/erasure through Account Settings or Support. [Flagged for legal review: designate official Data Protection / Grievance Officer contact email and SLA]',
        ],
      },
    ],
  },
  cookies: {
    key: 'cookies',
    slug: '/legal/cookies',
    title: 'Cookie & Browser Storage Policy',
    shortTitle: 'Cookie Policy',
    version: CURRENT_COOKIES_VERSION,
    effectiveDate: '2026-12-26',
    lastUpdated: '2026-12-26',
    draftNotice: DRAFT_NOTICE,
    summary:
      'Exact disclosure of authentication cookies, browser localStorage, IndexedDB offline storage, and desktop/mobile session storage used by LifeFlow.',
    sections: [
      {
        id: 'auth-cookies',
        heading: '1. Authentication & Session Cookies',
        paragraphs: [
          'LifeFlow uses one strictly necessary encrypted session cookie named `lifeflow_session` (managed via `iron-session`) to keep you signed in across LifeFlow Personal, LifeFlow Entertainment, and PlayFlow.',
        ],
        bullets: [
          'Purpose: Authenticates your session and binds it to your server-side `UserSession` record.',
          'Security Attributes: `httpOnly: true` (inaccessible to client-side JavaScript), `sameSite: "lax"`, and `secure: true` on HTTPS deployments.',
          'Duration: Configured for standard session duration (default 7 days unless overridden by environment settings) or an extended "Remember Me" duration when selected at sign-in, and cleared on sign-out.',
        ],
      },
      {
        id: 'security-preferences-cookies',
        heading: '2. Security & Preference Cookies',
        paragraphs: [
          'Session security metadata (such as 2FA verification state and session identifiers) is sealed inside the encrypted `lifeflow_session` cookie rather than exposed in separate unencrypted cookies.',
        ],
      },
      {
        id: 'analytics-cookies',
        heading: '3. Analytics & Advertising Cookies',
        paragraphs: [
          'LifeFlow does NOT set third-party advertising cookies, cross-site tracking pixels, or third-party analytics cookies. Internal feature-usage and error diagnostics are sent directly to LifeFlow’s own authenticated backend APIs.',
        ],
      },
      {
        id: 'local-storage-indexeddb',
        heading: '4. Local Storage & IndexedDB (Not Cookies)',
        paragraphs: [
          'In addition to cookies, LifeFlow uses browser storage APIs on your device. These technologies are distinct from HTTP cookies:',
        ],
        bullets: [
          '`localStorage`: Stores lightweight UI preferences such as your selected theme (`light` / `dark` / `system`) and your last active experience (`lifeflow_last_experience`) so navigation restores smoothly.',
          '`IndexedDB` (via Dexie in `lib/db/offline.ts`): Stores an offline cache and sync outbox for supported Personal modules (such as notes, tasks, and calendar items) so you can view and queue edits while offline.',
        ],
      },
      {
        id: 'desktop-mobile-storage',
        heading: '5. Windows Desktop & Android Storage',
        paragraphs: [
          'The Windows Desktop (Electron) app maintains a persistent application partition for your authenticated session, while the Android app stores bearer session tokens in encrypted device storage (`Expo SecureStore`).',
        ],
      },
      {
        id: 'user-controls',
        heading: '6. Managing Cookies & Browser Storage',
        paragraphs: [
          'You can clear cookies, `localStorage`, and `IndexedDB` data at any time through your browser or device settings. Disabling or clearing the strictly necessary `lifeflow_session` cookie will sign you out and prevent access to authenticated features.',
        ],
      },
    ],
  },
  retention: {
    key: 'retention',
    slug: '/legal/data-retention',
    title: 'Data Retention Policy',
    shortTitle: 'Data Retention',
    version: CURRENT_RETENTION_VERSION,
    effectiveDate: '2026-12-26',
    lastUpdated: '2026-12-26',
    draftNotice: DRAFT_NOTICE,
    summary:
      'How long LifeFlow retains account, Personal, Entertainment, PlayFlow, uploaded file, and security log records, and how deletion works.',
    sections: [
      {
        id: 'account-profile-retention',
        heading: '1. Account & Profile Information',
        paragraphs: [
          'Your core account record (`User`, profile details, LifeFlow ID, and preferences) is retained for as long as your account remains active or suspended/under review, until you complete account deletion or an administrator permanently removes the account.',
        ],
      },
      {
        id: 'personal-records-retention',
        heading: '2. Personal Notes, Tasks, Expenses & Academic Records',
        paragraphs: [
          'Personal productivity, finance, work, and academic records remain stored while your account is active so you can access your history across devices.',
          'Items moved to trash/soft-deleted (`deletedAt` / `TombstoneLog`) remain recoverable until permanently deleted by you or purged upon account deletion. [Policy Decision Required: establish automatic trash auto-purge interval if desired]',
        ],
      },
      {
        id: 'entertainment-retention',
        heading: '3. Entertainment Activity & Watch/Music Rooms',
        paragraphs: [
          'Watchlists (`WatchlistItem`), liked tracks, playlists, and `WatchHistory` are retained while your account is active or until you remove them.',
          'Temporary `WatchRoom` and `ListeningRoom` lobbies, invitations, and room chat messages are governed by room expiration (`expiresAt`) and host closure. [Policy Decision Required: confirm automated cleanup TTL for expired room chat/signal documents]',
        ],
      },
      {
        id: 'playflow-retention',
        heading: '4. PlayFlow Matches, Statistics & Social Records',
        paragraphs: [
          'Completed `GameMatch` history and `PlayerStats` (wins, losses, streaks, achievements) are retained while your account is active to power Match History and Leaderboards.',
          'Active `GameRoom` lobbies and `GameInvitation` records expire automatically via `expiresAt` after inactivity or room closure. Friend connections (`EntertainmentFriend`) persist until removed by either user or account deletion.',
        ],
      },
      {
        id: 'uploads-retention',
        heading: '5. Uploaded Files & AI Attachments',
        paragraphs: [
          'Document Vault files (`VaultDocument`), Academic Verification uploads, and LifeFlow AI attachments (`AiAttachment`) remain stored until deleted by you, cleared with their parent conversation/record, or erased during account deletion.',
        ],
      },
      {
        id: 'logs-security-retention',
        heading: '6. Notifications, Security Events & Audit Logs',
        paragraphs: [
          '`UserSession` records track active and revoked sessions. `Notification` records, `SecurityEvent` alerts (including AI DLP events), and `AuditLog` entries are retained to protect platform integrity, investigate abuse, and document administrative actions. [Policy Decision Required: define fixed archival/purge retention windows for SecurityEvent and AuditLog records consistent with Indian IT/CERT-In requirements]',
        ],
      },
      {
        id: 'backups-deletion',
        heading: '7. Deletion Requests, Backups & Legal Holds',
        paragraphs: [
          'When you request account deletion, active personal data, sessions, and owned files are queued for removal from primary application databases. Residual copies in infrastructure/database snapshots expire according to hosting backup rotation cycles. [Policy Decision Required: specify exact cloud/database backup rotation days]',
          'Certain security, fraud-prevention, or audit records may be retained longer where strictly required by applicable Indian law or active legal disputes.',
        ],
      },
    ],
  },
}

export function getLegalDocument(docKey: LegalDocKey): LegalDocumentDefinition {
  return LEGAL_DOCUMENTS[docKey]
}

export function getAllLegalDocuments(): LegalDocumentDefinition[] {
  return [
    LEGAL_DOCUMENTS.terms,
    LEGAL_DOCUMENTS.privacy,
    LEGAL_DOCUMENTS.cookies,
    LEGAL_DOCUMENTS.retention,
  ]
}
