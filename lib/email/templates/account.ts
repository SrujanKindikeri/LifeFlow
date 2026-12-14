import { getAppBaseUrl, renderLifeFlowEmail, type EmailDetailRow } from '@/lib/email/design-system'

export function buildStaffActivationEmail(params: {
  name: string
  role: string
  loginId: string
  email: string
  activationUrl: string
  ttlHours: number
}) {
  return renderLifeFlowEmail({
    subject: 'LifeFlow Staff Account Activation',
    preheader: `Complete your LifeFlow ${params.role} account setup within ${params.ttlHours} hours.`,
    badge: { text: 'Account Activation', tone: 'brand' },
    heading: 'Activate Your LifeFlow Staff Account',
    greeting: `Hello ${params.name.trim() || 'Team Member'},`,
    intro: `A LifeFlow staff account has been created for you. Use the button below to set your password and activate your account.`,
    details: [
      { label: 'Role', value: params.role },
      { label: 'Login ID', value: params.loginId },
      { label: 'Registered Email', value: params.email },
      { label: 'Link Validity', value: `${params.ttlHours} hours (single-use)` },
    ],
    cta: {
      label: 'Activate Staff Account',
      url: params.activationUrl,
    },
    secondaryNote:
      'If you did not expect this invitation, please disregard this email or contact your LifeFlow administrator.',
    footerReason: 'This is a mandatory account activation email from LifeFlow.',
  })
}

export function buildNewLoginAlertEmail(params: {
  name: string
  platform: string
  deviceOrBrowser?: string | null
  ipAddress?: string | null
  timeLabel: string
  securitySettingsUrl?: string
}) {
  const details: EmailDetailRow[] = [
    { label: 'Platform', value: params.platform },
    { label: 'Time', value: params.timeLabel },
  ]
  if (params.deviceOrBrowser) details.push({ label: 'Device / Browser', value: params.deviceOrBrowser })
  if (params.ipAddress) details.push({ label: 'IP Address', value: params.ipAddress })

  return renderLifeFlowEmail({
    subject: 'New Sign-in to Your LifeFlow Account',
    preheader: `A new sign-in was detected on ${params.platform} at ${params.timeLabel}.`,
    badge: { text: 'Security Alert', tone: 'warning' },
    heading: 'New Sign-in Detected',
    greeting: `Hello ${params.name.trim() || 'User'},`,
    intro: 'We noticed a new sign-in to your LifeFlow account. If this was you, no action is needed.',
    details,
    cta: {
      label: 'Review Security Settings',
      url: params.securitySettingsUrl || `${getAppBaseUrl()}/app/settings/security`,
      tone: 'warning',
    },
    secondaryNote:
      'If you do not recognize this activity, change your password immediately and revoke active sessions from Security Settings.',
    footerReason: 'You received this mandatory security alert because sign-in notifications are active on your account.',
  })
}
