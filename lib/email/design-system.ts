/**
 * lib/email/design-system.ts
 *
 * Unified LifeFlow Email Design System.
 *
 * Apple-inspired, table-based, inline-CSS HTML email shell + readable plain-text
 * generator compatible with Gmail, Apple Mail, Outlook (Desktop & Web), Yahoo,
 * and mobile mail clients.
 *
 * Design guarantees:
 * - No inline <svg> (stripped by Gmail/Outlook) — uses table-based monogram badge
 * - No tracking pixels, external CSS, or JavaScript
 * - Light-mode safe (<meta name="color-scheme" content="light">)
 * - One primary CTA per email + plain-text fallback URL
 * - Escapes all interpolated user/admin text to prevent HTML injection
 */

export type EmailTone = 'brand' | 'success' | 'warning' | 'danger' | 'neutral'

export interface EmailDetailRow {
  label: string
  value: string
}

export interface EmailCallout {
  title?: string
  body: string
  tone?: EmailTone
}

export interface EmailListItem {
  title: string
  description?: string
  meta?: string
}

export interface LifeFlowEmailOptions {
  subject: string
  preheader?: string
  badge?: {
    text: string
    tone?: EmailTone
  }
  heading: string
  greeting: string
  intro: string
  details?: EmailDetailRow[]
  callout?: EmailCallout
  items?: EmailListItem[]
  cta?: {
    label: string
    url: string
    tone?: EmailTone
  }
  secondaryNote?: string
  /** Only set for digest/non-mandatory emails where unsubscribe is appropriate. */
  unsubscribeUrl?: string
  supportEmail?: string
  footerReason?: string
}

const TONE_STYLES: Record<EmailTone, { bg: string; border: string; text: string; btn: string }> = {
  brand: {
    bg: '#eff6ff',
    border: '#bfdbfe',
    text: '#1d4ed8',
    btn: '#2563eb',
  },
  success: {
    bg: '#ecfdf5',
    border: '#a7f3d0',
    text: '#047857',
    btn: '#059669',
  },
  warning: {
    bg: '#fffbeb',
    border: '#fde68a',
    text: '#b45309',
    btn: '#d97706',
  },
  danger: {
    bg: '#fef2f2',
    border: '#fecaca',
    text: '#b91c1c',
    btn: '#dc2626',
  },
  neutral: {
    bg: '#f8fafc',
    border: '#e2e8f0',
    text: '#334155',
    btn: '#0f172a',
  },
}

export function escapeEmailHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '')
}

export function getSupportEmail(): string {
  return (
    process.env.EMAIL_SUPPORT_ADDRESS ||
    process.env.EMAIL_REPLY_TO ||
    process.env.EMAIL_FROM ||
    'support@lifeflow.app'
  ).replace(/.*<([^>]+)>.*/, '$1').trim()
}

export function renderLifeFlowEmail(opts: LifeFlowEmailOptions): {
  subject: string
  html: string
  text: string
} {
  const supportEmail = opts.supportEmail || getSupportEmail()
  const preheader = opts.preheader || opts.intro
  const badgeTone = opts.badge?.tone || 'brand'
  const badgePalette = TONE_STYLES[badgeTone]
  const ctaPalette = TONE_STYLES[opts.cta?.tone || 'brand']

  const detailsHtml =
    opts.details && opts.details.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:12px;border-collapse:separate;overflow:hidden;background-color:#f8fafc;">
          ${opts.details
            .map(
              (row, i) => `<tr>
                <td style="padding:10px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;font-weight:600;color:#64748b;width:36%;vertical-align:top;${i > 0 ? 'border-top:1px solid #e2e8f0;' : ''}">${escapeEmailHtml(row.label)}</td>
                <td style="padding:10px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;font-weight:600;color:#0f172a;vertical-align:top;${i > 0 ? 'border-top:1px solid #e2e8f0;' : ''}">${escapeEmailHtml(row.value)}</td>
              </tr>`,
            )
            .join('')}
        </table>`
      : ''

  const calloutHtml = opts.callout
    ? (() => {
        const pal = TONE_STYLES[opts.callout.tone || 'neutral']
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:${pal.bg};border:1px solid ${pal.border};border-radius:12px;">
          <tr>
            <td style="padding:14px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
              ${opts.callout.title ? `<div style="font-size:12px;font-weight:700;color:${pal.text};text-transform:uppercase;letter-spacing:0.4px;margin-bottom:4px;">${escapeEmailHtml(opts.callout.title)}</div>` : ''}
              <div style="font-size:14px;line-height:1.55;color:#1e293b;white-space:pre-line;">${escapeEmailHtml(opts.callout.body)}</div>
            </td>
          </tr>
        </table>`
      })()
    : ''

  const itemsHtml =
    opts.items && opts.items.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;">
          ${opts.items
            .map(
              (item) => `<tr>
                <td style="padding:10px 14px;margin-bottom:8px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
                  <div style="font-size:14px;font-weight:600;color:#0f172a;">${escapeEmailHtml(item.title)}</div>
                  ${item.description ? `<div style="font-size:13px;line-height:1.5;color:#475569;margin-top:3px;">${escapeEmailHtml(item.description)}</div>` : ''}
                  ${item.meta ? `<div style="font-size:12px;color:#64748b;margin-top:3px;">${escapeEmailHtml(item.meta)}</div>` : ''}
                </td>
              </tr>
              <tr><td height="8" style="font-size:0;line-height:0;">&nbsp;</td></tr>`,
            )
            .join('')}
        </table>`
      : ''

  const ctaHtml = opts.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 18px;">
        <tr>
          <td align="center" bgcolor="${ctaPalette.btn}" style="border-radius:10px;">
            <a href="${escapeEmailHtml(opts.cta.url)}" target="_blank" rel="noopener noreferrer"
               class="btn-cta"
               style="display:inline-block;padding:13px 26px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
              ${escapeEmailHtml(opts.cta.label)}
            </a>
          </td>
        </tr>
      </table>
      <p class="fallback-url" style="margin:0 0 18px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;">
        If the button does not work, copy and paste this link into your browser:<br />
        <a href="${escapeEmailHtml(opts.cta.url)}" style="color:#2563eb;text-decoration:underline;">${escapeEmailHtml(opts.cta.url)}</a>
      </p>`
    : ''

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${escapeEmailHtml(opts.subject)}</title>
  <!--[if !mso]><!-->
  <style type="text/css">
    body, table, td, a { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
    table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; }
    @media only screen and (max-width:640px) {
      .outer-wrap   { padding:20px 0 28px !important; }
      .email-card   { border-radius:0 !important; border-left:0 !important; border-right:0 !important; }
      .email-header { padding:24px 20px 18px !important; }
      .email-body   { padding:28px 20px 24px !important; }
      .email-footer { padding:18px 20px 22px !important; }
      .btn-cta      { display:block !important; width:100% !important; text-align:center !important; box-sizing:border-box !important; }
    }
  </style>
  <!--<![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#f4f6fa;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">
    ${escapeEmailHtml(preheader)}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="outer-wrap" style="background-color:#f4f6fa;padding:40px 16px 48px;">
    <tr>
      <td align="center" valign="top">
        <table role="presentation" class="email-card" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:18px;border:1px solid #e2e8f0;overflow:hidden;">
          <tr>
            <td class="email-header" style="padding:26px 40px 20px;border-bottom:1px solid #f1f5f9;background-color:#ffffff;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" align="center" width="28" height="28" style="width:28px;height:28px;background-color:#2563eb;border-radius:7px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;font-weight:800;color:#ffffff;text-align:center;line-height:28px;">
                    LF
                  </td>
                  <td valign="middle" style="padding-left:10px;">
                    <span style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:17px;font-weight:700;color:#0f172a;letter-spacing:-0.3px;">LifeFlow</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="email-body" style="padding:32px 40px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
              ${
                opts.badge
                  ? `<div style="margin-bottom:14px;">
                      <span style="display:inline-block;padding:4px 10px;border-radius:999px;background-color:${badgePalette.bg};border:1px solid ${badgePalette.border};font-size:11px;font-weight:700;color:${badgePalette.text};letter-spacing:0.3px;text-transform:uppercase;">
                        ${escapeEmailHtml(opts.badge.text)}
                      </span>
                    </div>`
                  : ''
              }
              <h1 style="margin:0 0 14px;font-size:22px;line-height:1.28;font-weight:700;color:#0f172a;letter-spacing:-0.3px;">
                ${escapeEmailHtml(opts.heading)}
              </h1>
              <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#334155;">
                ${escapeEmailHtml(opts.greeting)}
              </p>
              <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;white-space:pre-line;">
                ${escapeEmailHtml(opts.intro)}
              </p>
              ${detailsHtml}
              ${calloutHtml}
              ${itemsHtml}
              ${ctaHtml}
              ${
                opts.secondaryNote
                  ? `<p style="margin:14px 0 0;font-size:13px;line-height:1.55;color:#64748b;white-space:pre-line;">${escapeEmailHtml(opts.secondaryNote)}</p>`
                  : ''
              }
            </td>
          </tr>
          <tr>
            <td class="email-footer" style="padding:20px 40px 24px;border-top:1px solid #f1f5f9;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.55;color:#64748b;">
              <p style="margin:0 0 4px;">
                <strong style="color:#334155;">LifeFlow</strong> · Plan. Focus. Achieve.
              </p>
              ${
                opts.footerReason
                  ? `<p style="margin:0 0 4px;">${escapeEmailHtml(opts.footerReason)}</p>`
                  : ''
              }
              <p style="margin:0;">
                Need help? Contact <a href="mailto:${escapeEmailHtml(supportEmail)}" style="color:#2563eb;text-decoration:none;">${escapeEmailHtml(supportEmail)}</a>
                ${
                  opts.unsubscribeUrl
                    ? ` &nbsp;·&nbsp; <a href="${escapeEmailHtml(opts.unsubscribeUrl)}" style="color:#64748b;text-decoration:underline;">Unsubscribe</a>`
                    : ''
                }
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

  const textParts: string[] = [
    opts.heading,
    '='.repeat(Math.min(opts.heading.length, 60)),
    '',
    opts.greeting,
    '',
    opts.intro,
  ]

  if (opts.details && opts.details.length > 0) {
    textParts.push('')
    for (const row of opts.details) {
      textParts.push(`${row.label}: ${row.value}`)
    }
  }

  if (opts.callout) {
    textParts.push('')
    if (opts.callout.title) textParts.push(`[${opts.callout.title}]`)
    textParts.push(opts.callout.body)
  }

  if (opts.items && opts.items.length > 0) {
    textParts.push('')
    opts.items.forEach((item, idx) => {
      textParts.push(`${idx + 1}. ${item.title}`)
      if (item.description) textParts.push(`   ${item.description}`)
      if (item.meta) textParts.push(`   ${item.meta}`)
    })
  }

  if (opts.cta) {
    textParts.push('')
    textParts.push(`${opts.cta.label}: ${opts.cta.url}`)
  }

  if (opts.secondaryNote) {
    textParts.push('')
    textParts.push(opts.secondaryNote)
  }

  textParts.push('')
  textParts.push('---')
  textParts.push('LifeFlow · Plan. Focus. Achieve.')
  if (opts.footerReason) textParts.push(opts.footerReason)
  textParts.push(`Support: ${supportEmail}`)
  if (opts.unsubscribeUrl) textParts.push(`Unsubscribe: ${opts.unsubscribeUrl}`)

  return {
    subject: opts.subject,
    html,
    text: textParts.join('\n'),
  }
}
