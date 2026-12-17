import { getAppBaseUrl, renderLifeFlowEmail } from '@/lib/email/design-system'
import type { ICorrectionItem } from '@/models/AcademicProfile'

export function buildAcademicRejectionEmail(params: {
  studentName: string
  rejectionReason: string
  documentsRequiringCorrection?: string[]
  instructions?: string
  academicHubUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const reason = params.rejectionReason.trim()
  const hubUrl = params.academicHubUrl || `${getAppBaseUrl()}/app/academic?tab=profile`
  const docItems = (params.documentsRequiringCorrection ?? []).map((doc) => ({
    title: doc,
    description: 'Requires update or clearer replacement upload.',
  }))

  return renderLifeFlowEmail({
    subject: 'Action Required: Academic Verification Needs Updates',
    preheader: `Your academic verification was not approved: ${reason.slice(0, 90)}`,
    badge: { text: 'Verification Rejected', tone: 'danger' },
    heading: 'Academic Verification Needs Updates',
    greeting: `Hello ${name},`,
    intro:
      'Your academic verification submission was reviewed and could not be approved as submitted. Please review the administrator feedback below and upload the necessary updates.',
    details: [
      { label: 'Student Name', value: name },
      { label: 'Verification Status', value: 'Rejected — Updates Required' },
    ],
    callout: {
      title: 'Administrator Reason',
      body: reason,
      tone: 'danger',
    },
    items: docItems.length > 0 ? docItems : undefined,
    cta: {
      label: 'Open Academic Hub',
      url: hubUrl,
      tone: 'danger',
    },
    secondaryNote:
      params.instructions ||
      'Sign in to LifeFlow, open Academic Hub → Profile / Academic Verification, replace the flagged documents, and submit your updated verification.',
    footerReason: 'You received this transactional email because of an update to your LifeFlow Academic Verification.',
  })
}

export function buildAcademicReuploadRequiredEmail(params: {
  studentName: string
  adminReason: string
  requiredDocuments: string[]
  uploadUrl: string
  deadlineLabel?: string | null
}) {
  const name = params.studentName.trim() || 'Student'
  const details = [{ label: 'Student Name', value: name }]
  if (params.deadlineLabel) {
    details.push({ label: 'Submission Deadline', value: params.deadlineLabel })
  }

  return renderLifeFlowEmail({
    subject: 'Action Required – Re-upload Your Academic Documents',
    preheader: `Please re-upload ${params.requiredDocuments.length} academic document(s).`,
    badge: { text: 'Re-upload Required', tone: 'warning' },
    heading: 'Re-upload Your Academic Documents',
    greeting: `Hello ${name},`,
    intro:
      'Our verification team has requested a fresh submission of your academic documents. Please review the reason and upload the listed documents.',
    details,
    callout: {
      title: 'Reason',
      body: params.adminReason.trim(),
      tone: 'warning',
    },
    items: params.requiredDocuments.map((doc) => ({
      title: doc,
      description: 'Upload a clear, current copy (PDF, JPG, JPEG, or PNG).',
    })),
    cta: {
      label: 'Upload Requested Documents',
      url: params.uploadUrl,
      tone: 'warning',
    },
    secondaryNote:
      'You can also sign in to your LifeFlow account and open Academic Hub → Profile / Academic Verification to complete your submission.',
    footerReason: 'You received this transactional email because an administrator requested updated academic documents.',
  })
}

export function buildAcademicApprovedEmail(params: {
  studentName: string
  verifiedAtLabel: string
  academicHubUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const hubUrl = params.academicHubUrl || `${getAppBaseUrl()}/app/academic?tab=profile`

  return renderLifeFlowEmail({
    subject: 'Academic Verification Approved',
    preheader: 'Your LifeFlow academic profile is now verified.',
    badge: { text: 'Verified', tone: 'success' },
    heading: 'Your Academic Profile Is Verified',
    greeting: `Hello ${name},`,
    intro:
      'Congratulations! Your academic verification has been approved by the LifeFlow administration team.',
    details: [
      { label: 'Student Name', value: name },
      { label: 'Verification Status', value: 'Verified' },
      { label: 'Verification Date', value: params.verifiedAtLabel },
    ],
    cta: {
      label: 'View Verified Profile',
      url: hubUrl,
      tone: 'success',
    },
    secondaryNote:
      'Next steps: Your verified status is now active across Campus Placement drives and Academic Hub features. You can apply to eligible placement opportunities directly from the Jobs page.',
    footerReason: 'You received this transactional email because your LifeFlow Academic Verification status changed.',
  })
}

export function buildAcademicChangesRequestedEmail(params: {
  studentName: string
  correctionItems: ICorrectionItem[]
  correctionUrl: string
  summaryNote?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: 'Action Required: Update Your LifeFlow Academic Profile',
    preheader: `${params.correctionItems.length} item(s) need attention on your academic profile.`,
    badge: { text: 'Changes Requested', tone: 'warning' },
    heading: 'Academic Verification Corrections Needed',
    greeting: `Hello ${name},`,
    intro:
      params.summaryNote ||
      'An administrator reviewed your academic verification submission and requested updates to the items listed below.',
    items: params.correctionItems.map((c) => ({
      title: c.label,
      description: `Reason: ${c.reason}${c.instruction ? ` — ${c.instruction}` : ''}`,
      meta: c.additionalNotes ? `Note: ${c.additionalNotes}` : undefined,
    })),
    cta: {
      label: 'Update Academic Profile',
      url: params.correctionUrl,
      tone: 'warning',
    },
    secondaryNote: 'This secure link is valid for 72 hours. Only you can access and update your academic profile.',
    footerReason: 'You received this transactional email because corrections were requested on your LifeFlow Academic Profile.',
  })
}

export function buildAcademicDocumentUploadedEmail(params: {
  studentName: string
  documentLabel: string
  filename: string
  submissionVersion: number
  academicHubUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: 'Academic Document Upload Confirmed',
    preheader: `We received "${params.filename}" for your academic verification.`,
    badge: { text: 'Upload Received', tone: 'brand' },
    heading: 'Document Upload Confirmation',
    greeting: `Hello ${name},`,
    intro: 'Your academic document has been uploaded securely and attached to your verification submission.',
    details: [
      { label: 'Document Type', value: params.documentLabel },
      { label: 'Filename', value: params.filename },
      { label: 'Submission Version', value: `v${params.submissionVersion}` },
    ],
    cta: {
      label: 'View Verification History',
      url: params.academicHubUrl || `${getAppBaseUrl()}/app/academic?tab=verification`,
    },
    footerReason: 'You received this confirmation because a document was uploaded to your LifeFlow Academic Profile.',
  })
}

export function buildAcademicAdminReplyEmail(params: {
  studentName: string
  adminName: string
  messageBody: string
  academicHubUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: 'New Message Regarding Your Academic Verification',
    preheader: `${params.adminName} sent a message about your academic verification.`,
    badge: { text: 'Admin Reply', tone: 'brand' },
    heading: 'Message from Academic Verification Team',
    greeting: `Hello ${name},`,
    intro: `${params.adminName} sent you an update regarding your academic verification:`,
    callout: {
      title: `Message from ${params.adminName}`,
      body: params.messageBody.trim(),
      tone: 'brand',
    },
    cta: {
      label: 'Reply in Academic Hub',
      url: params.academicHubUrl || `${getAppBaseUrl()}/app/academic?tab=profile`,
    },
    footerReason: 'You received this message as part of your LifeFlow Academic Verification review.',
  })
}

export function buildAcademicReverificationEmail(params: {
  studentName: string
  reason: string
  academicHubUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: 'Action Required: Academic Re-verification Requested',
    preheader: 'An administrator requested re-verification of your academic profile.',
    badge: { text: 'Re-verification Required', tone: 'warning' },
    heading: 'Academic Re-verification Requested',
    greeting: `Hello ${name},`,
    intro: 'Your academic profile requires re-verification. Please review the reason below and confirm or update your records.',
    callout: {
      title: 'Administrator Reason',
      body: params.reason.trim(),
      tone: 'warning',
    },
    cta: {
      label: 'Review & Re-submit',
      url: params.academicHubUrl || `${getAppBaseUrl()}/app/academic?tab=profile`,
      tone: 'warning',
    },
    footerReason: 'You received this transactional email because re-verification was initiated on your LifeFlow Academic Profile.',
  })
}

export function buildExamNotificationEmail(params: {
  studentName: string
  kind: 'today' | 'upcoming' | 'schedule_change'
  subjectCode?: string
  subjectName?: string
  examName: string
  examTypeLabel?: string
  date: string
  startTime?: string
  endTime?: string
  reportingTime?: string
  roomNumber?: string
  examStatus?: string
  eligibilityStatus?: string
  instructions?: string
  timezone?: string
  examId?: string
  appUrl?: string
  unsubscribeUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const baseUrl = (params.appUrl || getAppBaseUrl()).replace(/\/$/, '')
  const examUrl = `${baseUrl}/app/academic?module=exams${params.examId ? `&examId=${encodeURIComponent(params.examId)}` : ''}`

  const subjectLine = [params.subjectCode, params.subjectName || params.examName]
    .filter(Boolean)
    .join(' — ')

  const heading =
    params.kind === 'today'
      ? 'Your exam is today'
      : params.kind === 'schedule_change'
        ? 'Exam schedule updated'
        : `Upcoming exam: ${subjectLine}`

  const badgeText =
    params.kind === 'today'
      ? 'LifeFlow · Academic Notifications'
      : params.kind === 'schedule_change'
        ? 'LifeFlow · Schedule Update'
        : 'LifeFlow · Exam Reminder'

  const badgeTone =
    params.eligibilityStatus === 'not_allowed'
      ? 'danger'
      : params.kind === 'today'
        ? 'warning'
        : 'brand'

  const details: Array<{ label: string; value: string }> = []
  if (params.examTypeLabel) details.push({ label: 'Exam Type', value: params.examTypeLabel })
  if (subjectLine) details.push({ label: 'Subject', value: subjectLine })
  if (params.date) {
    details.push({
      label: 'Date',
      value: params.timezone ? `${params.date} (${params.timezone})` : params.date,
    })
  }
  if (params.startTime) {
    const timeVal = params.endTime ? `${params.startTime} – ${params.endTime}` : params.startTime
    details.push({ label: 'Time', value: timeVal })
  }
  if (params.reportingTime) details.push({ label: 'Reporting Time', value: params.reportingTime })
  if (params.roomNumber) details.push({ label: 'Examination Room', value: params.roomNumber })
  if (params.examStatus) details.push({ label: 'Exam Status', value: params.examStatus })
  if (params.eligibilityStatus && params.eligibilityStatus !== 'unknown') {
    const eligLabel =
      params.eligibilityStatus === 'not_allowed'
        ? 'Not Allowed'
        : params.eligibilityStatus === 'awaited'
          ? 'Awaited'
          : 'Allowed'
    details.push({ label: 'Eligibility', value: eligLabel })
  }

  return renderLifeFlowEmail({
    subject:
      params.kind === 'today'
        ? `Exam Today: ${subjectLine}`
        : params.kind === 'schedule_change'
          ? `Exam Updated: ${subjectLine}`
          : `Exam Reminder: ${subjectLine} (${params.date})`,
    preheader: `${heading} — ${[params.date, params.startTime, params.roomNumber ? `Room ${params.roomNumber}` : ''].filter(Boolean).join(' · ')}`,
    badge: { text: badgeText, tone: badgeTone },
    heading,
    greeting: `Hello ${name},`,
    intro:
      params.kind === 'today'
        ? 'Here are your confirmed details for today’s examination.'
        : params.kind === 'schedule_change'
          ? 'An examination on your LifeFlow schedule has been updated.'
          : 'Here is a reminder for your upcoming examination.',
    details,
    callout: params.instructions
      ? {
          title: 'Examination Instructions',
          body: params.instructions,
          tone: 'warning',
        }
      : undefined,
    cta: {
      label: 'View Exam Details',
      url: examUrl,
      tone: 'brand',
    },
    unsubscribeUrl: params.unsubscribeUrl,
    footerReason: 'You received this email because Academic Exam Notifications are enabled in your LifeFlow preferences.',
  })
}

export function buildClassReminderEmail(params: {
  studentName: string
  subjectCode?: string
  subjectName?: string
  date: string
  startTime: string
  endTime?: string
  roomNumber?: string
  facultyName?: string
  timezone?: string
  minsUntil?: number
  isPostClassCheck?: boolean
  appUrl?: string
  unsubscribeUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const baseUrl = (params.appUrl || getAppBaseUrl()).replace(/\/$/, '')
  const subjectLine = [params.subjectCode, params.subjectName].filter(Boolean).join(' — ') || 'Class Session'
  const details: Array<{ label: string; value: string }> = [
    { label: 'Subject', value: subjectLine },
    { label: 'Date', value: params.timezone ? `${params.date} (${params.timezone})` : params.date },
    { label: 'Time', value: params.endTime ? `${params.startTime} – ${params.endTime}` : params.startTime },
  ]
  if (params.roomNumber) details.push({ label: 'Room', value: params.roomNumber })
  if (params.facultyName) details.push({ label: 'Faculty', value: params.facultyName })

  const heading = params.isPostClassCheck
    ? `Attendance check: ${subjectLine}`
    : `Class starts in ${params.minsUntil ?? 30} minutes`

  return renderLifeFlowEmail({
    subject: params.isPostClassCheck
      ? `Attendance Check: ${subjectLine}`
      : `Class in ${params.minsUntil ?? 30}m: ${subjectLine}`,
    preheader: `${heading} · ${params.startTime}${params.roomNumber ? ` · Room ${params.roomNumber}` : ''}`,
    badge: { text: 'LifeFlow · Academic Notifications', tone: 'brand' },
    heading,
    greeting: `Hello ${name},`,
    intro: params.isPostClassCheck
      ? 'Your scheduled class has ended. Confirm your attendance in LifeFlow.'
      : 'Your upcoming class session is starting soon.',
    details,
    cta: {
      label: params.isPostClassCheck ? 'Mark Attendance' : 'Open Timetable',
      url: `${baseUrl}/app/academic?module=${params.isPostClassCheck ? 'attendance' : 'manager'}`,
      tone: 'brand',
    },
    unsubscribeUrl: params.unsubscribeUrl,
    footerReason: 'You received this email because Class Reminders are enabled in your LifeFlow preferences.',
  })
}

export function buildDailyAcademicSummaryEmail(params: {
  studentName: string
  date: string
  timezone?: string
  classes: Array<{ title: string; time: string; room?: string }>
  appUrl?: string
  unsubscribeUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const baseUrl = (params.appUrl || getAppBaseUrl()).replace(/\/$/, '')

  return renderLifeFlowEmail({
    subject: `Today's Academic Schedule (${params.classes.length} classes)`,
    preheader: `You have ${params.classes.length} scheduled class(es) for ${params.date}.`,
    badge: { text: 'LifeFlow · Daily Academic Summary', tone: 'brand' },
    heading: `Today's Schedule (${params.classes.length} classes)`,
    greeting: `Good morning ${name},`,
    intro: `Here is your class schedule for ${params.date}${params.timezone ? ` (${params.timezone})` : ''}.`,
    items: params.classes.map((c) => ({
      title: c.title,
      description: c.room ? `Room ${c.room}` : undefined,
      meta: c.time,
    })),
    cta: {
      label: 'Open Academic Manager',
      url: `${baseUrl}/app/academic?module=manager`,
      tone: 'brand',
    },
    unsubscribeUrl: params.unsubscribeUrl,
    footerReason: 'You received this email because Daily Academic Summaries are enabled in your LifeFlow preferences.',
  })
}

export function buildAcademicAlertEmail(params: {
  studentName: string
  categoryLabel: string
  heading: string
  intro: string
  details?: Array<{ label: string; value: string }>
  ctaLabel: string
  ctaUrl: string
  tone?: 'brand' | 'warning' | 'danger' | 'success'
  unsubscribeUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: params.heading,
    preheader: params.intro.slice(0, 110),
    badge: { text: `LifeFlow · ${params.categoryLabel}`, tone: params.tone ?? 'brand' },
    heading: params.heading,
    greeting: `Hello ${name},`,
    intro: params.intro,
    details: params.details,
    cta: {
      label: params.ctaLabel,
      url: params.ctaUrl,
      tone: params.tone ?? 'brand',
    },
    unsubscribeUrl: params.unsubscribeUrl,
    footerReason: 'You received this email based on your LifeFlow Academic notification preferences.',
  })
}
