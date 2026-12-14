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
