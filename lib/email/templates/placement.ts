import { getAppBaseUrl, renderLifeFlowEmail, type EmailDetailRow } from '@/lib/email/design-system'

export function buildPlacementShortlistedEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  nextStage?: string | null
  interviewOrDeadline?: string | null
  applicationUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const details: EmailDetailRow[] = [
    { label: 'Company', value: params.companyName },
    { label: 'Role', value: params.jobRole },
    { label: 'Application Status', value: 'Shortlisted' },
  ]
  if (params.nextStage) {
    details.push({ label: 'Next Selection Stage', value: params.nextStage })
  }
  if (params.interviewOrDeadline) {
    details.push({ label: 'Schedule / Deadline', value: params.interviewOrDeadline })
  }

  return renderLifeFlowEmail({
    subject: `You're Shortlisted – ${params.companyName} | ${params.jobRole}`,
    preheader: `Good news! You've been shortlisted for ${params.jobRole} at ${params.companyName}.`,
    badge: { text: 'Shortlisted', tone: 'success' },
    heading: `Shortlisted for ${params.jobRole}`,
    greeting: `Hello ${name},`,
    intro: `Congratulations! Your application for ${params.jobRole} at ${params.companyName} has been shortlisted.`,
    details,
    cta: {
      label: 'View Application Details',
      url: params.applicationUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
      tone: 'success',
    },
    secondaryNote: 'Check Drive Tracking regularly for interview timings, instructions, and updates from the placement team.',
    footerReason: 'You received this email because your LifeFlow Campus Placement application status changed.',
  })
}

export function buildPlacementNewOpportunityEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  jobType?: string
  packageOrStipend?: string
  location?: string
  deadlineLabel?: string | null
  opportunityUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const details: EmailDetailRow[] = [
    { label: 'Company', value: params.companyName },
    { label: 'Role', value: params.jobRole },
  ]
  if (params.jobType) details.push({ label: 'Type', value: params.jobType })
  if (params.packageOrStipend) details.push({ label: 'Compensation', value: params.packageOrStipend })
  if (params.location) details.push({ label: 'Location', value: params.location })
  if (params.deadlineLabel) details.push({ label: 'Application Deadline', value: params.deadlineLabel })

  return renderLifeFlowEmail({
    subject: `New Placement Opportunity: ${params.companyName} – ${params.jobRole}`,
    preheader: `${params.companyName} is hiring for ${params.jobRole}.`,
    badge: { text: 'New Opportunity', tone: 'brand' },
    heading: `${params.companyName} — ${params.jobRole}`,
    greeting: `Hello ${name},`,
    intro: `A new placement opportunity matching your academic eligibility is now open on LifeFlow Jobs.`,
    details,
    cta: {
      label: 'View Opportunity & Apply',
      url: params.opportunityUrl || `${getAppBaseUrl()}/app/academic/jobs`,
    },
    footerReason: 'You received this email because you are eligible for Campus Placement notifications in LifeFlow.',
  })
}

export function buildPlacementApplicationSubmittedEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  submittedAtLabel: string
  applicationUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: `Application Submitted – ${params.companyName} | ${params.jobRole}`,
    preheader: `Your application to ${params.companyName} has been recorded.`,
    badge: { text: 'Applied', tone: 'brand' },
    heading: 'Application Submitted',
    greeting: `Hello ${name},`,
    intro: `Your application for ${params.jobRole} at ${params.companyName} has been successfully submitted.`,
    details: [
      { label: 'Company', value: params.companyName },
      { label: 'Role', value: params.jobRole },
      { label: 'Status', value: 'Application Submitted' },
      { label: 'Submitted On', value: params.submittedAtLabel },
    ],
    cta: {
      label: 'Track Application',
      url: params.applicationUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
    },
    footerReason: 'You received this confirmation because you submitted a placement application on LifeFlow.',
  })
}

export function buildPlacementRejectedEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  remarks?: string | null
  jobsUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  return renderLifeFlowEmail({
    subject: `Application Update – ${params.companyName} | ${params.jobRole}`,
    preheader: `Update on your application for ${params.jobRole} at ${params.companyName}.`,
    badge: { text: 'Not Selected', tone: 'neutral' },
    heading: 'Application Status Update',
    greeting: `Hello ${name},`,
    intro: `Thank you for applying for ${params.jobRole} at ${params.companyName}. Unfortunately, your application was not selected to move forward in this drive.`,
    details: [
      { label: 'Company', value: params.companyName },
      { label: 'Role', value: params.jobRole },
      { label: 'Status', value: 'Not Selected' },
    ],
    callout: params.remarks
      ? { title: 'Placement Team Note', body: params.remarks, tone: 'neutral' }
      : undefined,
    cta: {
      label: 'Explore Other Opportunities',
      url: params.jobsUrl || `${getAppBaseUrl()}/app/academic/jobs`,
      tone: 'neutral',
    },
    footerReason: 'You received this email because your LifeFlow Campus Placement application status changed.',
  })
}

export function buildPlacementInterviewScheduledEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  interviewDateLabel: string
  stageName?: string | null
  locationOrLink?: string | null
  applicationUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const details: EmailDetailRow[] = [
    { label: 'Company', value: params.companyName },
    { label: 'Role', value: params.jobRole },
    { label: 'Interview Date & Time', value: params.interviewDateLabel },
  ]
  if (params.stageName) details.push({ label: 'Round / Stage', value: params.stageName })
  if (params.locationOrLink) details.push({ label: 'Location / Meeting Link', value: params.locationOrLink })

  return renderLifeFlowEmail({
    subject: `Interview Scheduled – ${params.companyName} | ${params.jobRole}`,
    preheader: `Your interview with ${params.companyName} is scheduled for ${params.interviewDateLabel}.`,
    badge: { text: 'Interview Scheduled', tone: 'brand' },
    heading: 'Your Interview Is Scheduled',
    greeting: `Hello ${name},`,
    intro: `An interview has been scheduled for your ${params.jobRole} application at ${params.companyName}.`,
    details,
    cta: {
      label: 'View Interview Details',
      url: params.applicationUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
    },
    footerReason: 'You received this email because an interview was scheduled for your LifeFlow placement application.',
  })
}

export function buildPlacementInterviewReminderEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  interviewDateLabel: string
  locationOrLink?: string | null
  applicationUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const details: EmailDetailRow[] = [
    { label: 'Company', value: params.companyName },
    { label: 'Role', value: params.jobRole },
    { label: 'Scheduled Time', value: params.interviewDateLabel },
  ]
  if (params.locationOrLink) details.push({ label: 'Location / Link', value: params.locationOrLink })

  return renderLifeFlowEmail({
    subject: `Interview Reminder – ${params.companyName} | ${params.jobRole}`,
    preheader: `Reminder: Your interview with ${params.companyName} is coming up (${params.interviewDateLabel}).`,
    badge: { text: 'Interview Reminder', tone: 'warning' },
    heading: 'Upcoming Placement Interview',
    greeting: `Hello ${name},`,
    intro: `This is a reminder for your upcoming interview with ${params.companyName} for the ${params.jobRole} role.`,
    details,
    cta: {
      label: 'Open Drive Tracking',
      url: params.applicationUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
      tone: 'warning',
    },
    footerReason: 'You received this reminder based on your LifeFlow Drive Tracking schedule.',
  })
}

export function buildPlacementSelectionConfirmedEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  packageOrStipend?: string | null
  nextSteps?: string | null
  applicationUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const details: EmailDetailRow[] = [
    { label: 'Company', value: params.companyName },
    { label: 'Role', value: params.jobRole },
    { label: 'Status', value: 'Selected' },
  ]
  if (params.packageOrStipend) details.push({ label: 'Package / Stipend', value: params.packageOrStipend })

  return renderLifeFlowEmail({
    subject: `Selection Confirmed – ${params.companyName} | ${params.jobRole}`,
    preheader: `Congratulations! You have been selected for ${params.jobRole} at ${params.companyName}.`,
    badge: { text: 'Selected', tone: 'success' },
    heading: `Congratulations! Selected by ${params.companyName}`,
    greeting: `Hello ${name},`,
    intro: `We are delighted to confirm your selection for ${params.jobRole} at ${params.companyName}.`,
    details,
    callout: params.nextSteps
      ? { title: 'Next Steps', body: params.nextSteps, tone: 'success' }
      : undefined,
    cta: {
      label: 'View Offer & Application',
      url: params.applicationUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
      tone: 'success',
    },
    footerReason: 'You received this email because your LifeFlow Campus Placement selection was confirmed.',
  })
}

export function buildPlacementClosedOrCancelledEmail(params: {
  studentName: string
  companyName: string
  jobRole: string
  reason?: string | null
  actionLabel?: 'removed' | 'closed' | 'cancelled'
  driveTrackingUrl?: string
}) {
  const name = params.studentName.trim() || 'Student'
  const stateWord = params.actionLabel || 'closed'
  return renderLifeFlowEmail({
    subject: `Update Regarding Your Placement Application – ${params.companyName}`,
    preheader: `The ${params.jobRole} opportunity at ${params.companyName} has been ${stateWord}.`,
    badge: { text: 'Placement Closed', tone: 'warning' },
    heading: `Placement Opportunity ${stateWord.charAt(0).toUpperCase() + stateWord.slice(1)}`,
    greeting: `Hello ${name},`,
    intro: `The placement opportunity "${params.jobRole}" at ${params.companyName} is no longer active on LifeFlow.`,
    details: [
      { label: 'Company', value: params.companyName },
      { label: 'Role', value: params.jobRole },
      { label: 'Status', value: `Opportunity ${stateWord}` },
    ],
    callout: params.reason
      ? { title: 'Administrator Note', body: params.reason, tone: 'warning' }
      : undefined,
    cta: {
      label: 'View Your Application History',
      url: params.driveTrackingUrl || `${getAppBaseUrl()}/app/academic/drive-tracking`,
      tone: 'neutral',
    },
    secondaryNote: 'Your application record and historical timeline remain safely preserved in Drive Tracking.',
    footerReason: 'You received this update because you had an active application for this placement opportunity.',
  })
}
