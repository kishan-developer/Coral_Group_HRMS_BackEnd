import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';

const LOGO_CID = 'coral-group-logo@coral-group.in';

const resolveLogoPath = (): string | null => {
  const candidates = [
    path.resolve(process.cwd(), 'Coral-Group-Logo.png'),
    path.resolve(__dirname, '../../Coral-Group-Logo.png'),
    path.resolve(process.cwd(), '../Dashboard/public/logo.png'),
    path.resolve(process.cwd(), '../FrontEnd/public/logo.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
};

const getLogoAttachment = () => {
  const logoPath = resolveLogoPath();
  if (!logoPath) return [];
  return [
    {
      filename: 'coral-group-logo.png',
      path: logoPath,
      cid: LOGO_CID,
      contentDisposition: 'inline' as const,
    },
  ];
};

const getTransporter = () => {
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = parseInt((process.env.SMTP_PORT || '587').trim(), 10);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD?.replace(/\s+/g, '');

  console.log('SMTP Config:', {
    host,
    port,
    user,
    hasPassword: !!pass,
  });

  if (!user || !pass) {
    throw new Error('SMTP_USER and SMTP_PASSWORD must be configured in BackEnd/.env');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass,
    },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: process.env.NODE_ENV === 'production',
    },
  });
};

export const verifySMTPConnection = async (): Promise<boolean> => {
  try {
    const transporter = getTransporter();
    await transporter.verify();
    return true;
  } catch {
    return false;
  }
};

const stripHtmlToText = (html: string): string => {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&copy;/g, '(c)')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const sendEmail = async (
  to: string,
  subject: string,
  html: string,
  customText?: string
): Promise<void> => {
  try {
    const transporter = getTransporter();
    const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim().toLowerCase();
    const smtpUser = process.env.SMTP_USER?.trim() || '';
    const configuredFrom = process.env.SMTP_FROM?.trim();

    // When sending via Gmail SMTP, From MUST match the authenticated SMTP_USER
    // so SPF + DKIM alignment passes and the message stays out of Spam.
    const isGmailSmtp = host.includes('gmail.com');
    const fromAddress =
      isGmailSmtp && smtpUser
        ? smtpUser
        : configuredFrom || smtpUser || 'admin@coral-group.in';

    const replyToAddress =
      process.env.SMTP_REPLY_TO?.trim() || configuredFrom || smtpUser || undefined;

    const text = customText || stripHtmlToText(html);
    const attachments = html.includes(`cid:${LOGO_CID}`) ? getLogoAttachment() : [];

    await transporter.sendMail({
      from: `"Coral Group HRMS" <${fromAddress}>`,
      replyTo: replyToAddress,
      to,
      subject,
      html,
      text,
      attachments,
      headers: {
        'X-Auto-Response-Suppress': 'OOF, AutoReply',
      },
    });
    console.log(`Email sent to ${to}`);
  } catch (error) {
    console.error('Error sending email via SMTP:', error);
    throw error;
  }
};

/**
 * Clean Light-Theme Responsive Table Email Template
 * - Inline styles (Gmail/Outlook/Apple Mail safe)
 * - Embedded CID Coral Group logo (no broken localhost URLs)
 * - No external @import fonts or spam-trigger styling
 */
const getBaseEmailTemplate = ({
  title,
  preheader,
  contentHtml,
}: {
  title: string;
  preheader?: string;
  contentHtml: string;
}): string => {
  const year = new Date().getFullYear();
  const hasLogo = Boolean(resolveLogoPath());

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <meta name="supported-color-schemes" content="light" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;-webkit-font-smoothing:antialiased;">
  ${
    preheader
      ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#f4f4f5;">${preheader}</div>`
      : ''
  }
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f4f5;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:4px;overflow:hidden;">
          <!-- Top Brand Accent Bar -->
          <tr>
            <td style="height:4px;background-color:#94cb3d;font-size:0;line-height:0;">&nbsp;</td>
          </tr>

          <!-- Header with Logo -->
          <tr>
            <td style="padding:28px 32px 22px 32px;border-bottom:1px solid #f4f4f5;background-color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    ${
                      hasLogo
                        ? `<img src="cid:${LOGO_CID}" alt="Coral Group" height="40" style="display:block;height:40px;width:auto;border:0;" />`
                        : `<span style="font-size:20px;font-weight:700;color:#18181b;letter-spacing:-0.3px;">CORAL GROUP</span>`
                    }
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;background-color:#f4fce7;border:1px solid #d9f2b0;border-radius:4px;font-size:11px;font-weight:600;color:#4d7c0f;letter-spacing:0.4px;text-transform:uppercase;">
                      HRMS Portal
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:32px;background-color:#ffffff;color:#27272a;font-size:14px;line-height:1.65;">
              ${contentHtml}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;background-color:#fafafa;border-top:1px solid #e4e4e7;text-align:center;color:#71717a;font-size:12px;line-height:1.6;">
              <p style="margin:0 0 4px 0;color:#52525b;font-weight:600;">Coral Group HRMS</p>
              <p style="margin:0 0 6px 0;">&copy; ${year} Coral Group. All rights reserved.</p>
              <p style="margin:0;font-size:11px;color:#a1a1aa;">
                This is a transactional notification related to your Coral Group HRMS account.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

export const sendVerificationOTPEmail = async (
  email: string,
  otp: string
): Promise<void> => {
  const expiryMinutes = process.env.OTP_EXPIRY_MINUTES || '15';
  const subject = `Your Coral Group HRMS verification code: ${otp}`;
  const preheader = `Use verification code ${otp} to verify your Coral Group HRMS email address.`;

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">Verify your email address</h2>
    <p style="margin:0 0 16px 0;color:#3f3f46;">Hello,</p>
    <p style="margin:0 0 20px 0;color:#3f3f46;">
      Thank you for registering with <strong>Coral Group HRMS</strong>. Enter the 6-digit verification code below to confirm your email address:
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="background-color:#f9fdf2;border:1px solid #d9f2b0;border-radius:4px;padding:22px 16px;">
          <div style="font-size:11px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:#4d7c0f;margin-bottom:8px;">
            Verification Code
          </div>
          <div style="font-family:'Courier New',Courier,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:#18181b;margin:4px 0;">
            ${otp}
          </div>
          <div style="font-size:12px;color:#71717a;margin-top:8px;">
            Valid for ${expiryMinutes} minutes &bull; One-time use
          </div>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#fafafa;border-left:3px solid #94cb3d;border-radius:2px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;color:#52525b;">
          <strong style="color:#18181b;">Security reminder:</strong> Never share this code with anyone. Coral Group staff will never ask you for your OTP.
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;font-size:13px;color:#71717a;">
      If you did not request this email, you can safely ignore it.
    </p>
    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: 'Verify Your Email - Coral Group HRMS',
    preheader,
    contentHtml,
  });

  const plainText = [
    'Coral Group HRMS - Verify Your Email',
    '',
    'Hello,',
    '',
    'Thank you for registering with Coral Group HRMS. Use the 6-digit code below to verify your email address:',
    '',
    `Verification Code: ${otp}`,
    `Valid for ${expiryMinutes} minutes (one-time use).`,
    '',
    'If you did not request this email, you can safely ignore it.',
    '',
    'Regards,',
    'Coral Group HRMS Team',
  ].join('\n');

  await sendEmail(email, subject, html, plainText);
};

export const sendPasswordResetOTPEmail = async (
  email: string,
  otp: string
): Promise<void> => {
  const expiryMinutes = process.env.OTP_EXPIRY_MINUTES || '15';
  const subject = `Coral Group HRMS password reset code: ${otp}`;
  const preheader = `Use code ${otp} to reset your Coral Group HRMS password.`;
  const dashboardUrl = (
    process.env.DASHBOARD_URL ||
    process.env.FRONTEND_URL ||
    'http://localhost:3001'
  )
    .trim()
    .replace(/\/+$/, '');
  const isPublicHttps = dashboardUrl.startsWith('https://');
  const resetLink = `${dashboardUrl}/auth/reset-password?email=${encodeURIComponent(email)}&sent=1`;

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">Reset your password</h2>
    <p style="margin:0 0 16px 0;color:#3f3f46;">
      We received a request to reset the password for your <strong>Coral Group HRMS</strong> account (<strong>${email}</strong>).
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;">
      <tr>
        <td align="center" style="background-color:#f9fdf2;border:1px solid #d9f2b0;border-radius:4px;padding:22px 16px;">
          <div style="font-size:11px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:#4d7c0f;margin-bottom:8px;">
            Password Reset OTP
          </div>
          <div style="font-family:'Courier New',Courier,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:#18181b;margin:4px 0;">
            ${otp}
          </div>
          <div style="font-size:12px;color:#71717a;margin-top:8px;">
            Expires in ${expiryMinutes} minutes &bull; Single use
          </div>
        </td>
      </tr>
    </table>

    ${
      isPublicHttps
        ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;">
      <tr>
        <td align="center">
          <a href="${resetLink}" target="_blank" style="display:inline-block;background-color:#94cb3d;color:#ffffff;font-weight:600;padding:12px 28px;border-radius:4px;text-decoration:none;font-size:14px;">
            Open Password Reset Page
          </a>
        </td>
      </tr>
    </table>
    `
        : ''
    }

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#fafafa;border-left:3px solid #94cb3d;border-radius:2px;">
      <tr>
        <td style="padding:14px 16px;font-size:13px;color:#52525b;">
          <p style="margin:0 0 6px 0;font-weight:600;color:#18181b;">How to complete your reset:</p>
          <p style="margin:0;">1. Enter the 6-digit OTP code <strong>${otp}</strong> on the reset password screen.</p>
          <p style="margin:4px 0 0 0;">2. Choose a strong new password. All previous sessions will be signed out automatically.</p>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#fef2f2;border:1px solid #fecaca;border-radius:4px;">
      <tr>
        <td style="padding:12px 16px;font-size:12px;color:#991b1b;">
          If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: 'Reset Your Password - Coral Group HRMS',
    preheader,
    contentHtml,
  });

  const plainText = [
    'Coral Group HRMS - Password Reset',
    '',
    `We received a request to reset the password for ${email}.`,
    '',
    `Password Reset OTP: ${otp}`,
    `Expires in ${expiryMinutes} minutes (single use).`,
    ...(isPublicHttps ? ['', `Reset page: ${resetLink}`] : []),
    '',
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    'Regards,',
    'Coral Group HRMS Team',
  ].join('\n');

  await sendEmail(email, subject, html, plainText);
};

export const sendLeaveApprovalEmail = async (
  email: string,
  employeeName: string,
  leaveType: string,
  status: 'Approved' | 'Rejected',
  reason?: string
): Promise<void> => {
  const subject = `Leave request ${status.toLowerCase()} - Coral Group HRMS`;
  const isApproved = status === 'Approved';
  const badgeBg = isApproved ? '#f0fdf4' : '#fef2f2';
  const badgeBorder = isApproved ? '#bbf7d0' : '#fecaca';
  const badgeColor = isApproved ? '#166534' : '#991b1b';

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">Leave request update</h2>
    <p style="margin:0 0 12px 0;color:#3f3f46;">Dear <strong>${employeeName}</strong>,</p>
    <p style="margin:0 0 20px 0;color:#3f3f46;">Your leave request has been reviewed. Here is the summary:</p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;background-color:#fafafa;border:1px solid #e4e4e7;border-radius:4px;">
      <tr>
        <td style="padding:16px 20px;font-size:13px;color:#3f3f46;">
          <p style="margin:0 0 8px 0;"><strong>Leave Type:</strong> ${leaveType}</p>
          <p style="margin:0;">
            <strong>Status:</strong>
            <span style="display:inline-block;margin-left:6px;padding:3px 10px;background-color:${badgeBg};border:1px solid ${badgeBorder};border-radius:4px;color:${badgeColor};font-size:12px;font-weight:600;">
              ${status}
            </span>
          </p>
          ${reason ? `<p style="margin:10px 0 0 0;"><strong>Remarks:</strong> ${reason}</p>` : ''}
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;color:#52525b;font-size:13px;">
      You can check your updated leave balance anytime in the Coral Group HRMS portal.
    </p>
    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HR Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: `Leave Request ${status} - Coral Group HRMS`,
    preheader: `Your ${leaveType} request has been ${status.toLowerCase()}.`,
    contentHtml,
  });

  await sendEmail(email, subject, html);
};

export const sendLeaveRequestEmail = async (
  managerEmail: string,
  employeeName: string,
  leaveType: string,
  fromDate: string,
  toDate: string
): Promise<void> => {
  const subject = `New leave request from ${employeeName} - Coral Group HRMS`;

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">New leave request pending review</h2>
    <p style="margin:0 0 12px 0;color:#3f3f46;">Dear Manager,</p>
    <p style="margin:0 0 20px 0;color:#3f3f46;">
      <strong>${employeeName}</strong> has submitted a new leave request for your review.
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;background-color:#fafafa;border:1px solid #e4e4e7;border-left:3px solid #94cb3d;border-radius:4px;">
      <tr>
        <td style="padding:16px 20px;font-size:13px;color:#3f3f46;">
          <p style="margin:0 0 6px 0;"><strong>Employee:</strong> ${employeeName}</p>
          <p style="margin:0 0 6px 0;"><strong>Leave Type:</strong> ${leaveType}</p>
          <p style="margin:0 0 6px 0;"><strong>From Date:</strong> ${fromDate}</p>
          <p style="margin:0;"><strong>To Date:</strong> ${toDate}</p>
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;color:#52525b;font-size:13px;">
      Please sign in to the Coral Group HRMS dashboard to approve or reject this request.
    </p>
    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: 'New Leave Request - Coral Group HRMS',
    preheader: `${employeeName} requested ${leaveType} (${fromDate} to ${toDate}).`,
    contentHtml,
  });

  await sendEmail(managerEmail, subject, html);
};

export const sendGenericEmail = async (
  to: string | string[],
  subject: string,
  heading: string,
  message: string,
  actionButton?: { label: string; url: string }
): Promise<void> => {
  const recipients = Array.isArray(to) ? to.join(', ') : to;
  const contentHtml = `
    <h2 style="margin:0 0 14px 0;font-size:20px;font-weight:600;color:#18181b;">${heading}</h2>
    <div style="margin:0 0 20px 0;font-size:14px;line-height:1.7;color:#3f3f46;">
      ${message.replace(/\n/g, '<br />')}
    </div>
    ${
      actionButton
        ? `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;">
      <tr>
        <td align="center">
          <a href="${actionButton.url}" target="_blank" style="display:inline-block;background-color:#94cb3d;color:#ffffff;font-weight:600;padding:12px 26px;border-radius:4px;text-decoration:none;font-size:14px;">
            ${actionButton.label}
          </a>
        </td>
      </tr>
    </table>
    `
        : ''
    }
    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: subject,
    contentHtml,
  });

  await sendEmail(recipients, subject, html);
};

export const sendBulkEmails = async (
  recipients: string[],
  subject: string,
  heading: string,
  message: string,
  actionButton?: { label: string; url: string }
): Promise<{ successCount: number; failureCount: number; errors: any[] }> => {
  let successCount = 0;
  let failureCount = 0;
  const errors: any[] = [];

  for (const email of recipients) {
    try {
      await sendGenericEmail(email, subject, heading, message, actionButton);
      successCount++;
    } catch (err: any) {
      failureCount++;
      errors.push({ email, error: err.message || err });
    }
  }

  return { successCount, failureCount, errors };
};

export const sendLoginSuccessEmail = async (
  email: string,
  userName: string,
  ipAddress: string,
  deviceInfo: string,
  loginTime: string
): Promise<void> => {
  const subject = 'New sign-in to your Coral Group HRMS account';
  const preheader = `Sign-in detected from ${deviceInfo} at ${loginTime}.`;

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">New sign-in detected</h2>
    <p style="margin:0 0 12px 0;color:#3f3f46;">Dear <strong>${userName}</strong>,</p>
    <p style="margin:0 0 20px 0;color:#3f3f46;">
      Your <strong>Coral Group HRMS</strong> account was just accessed. Here are the sign-in details:
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;background-color:#fafafa;border:1px solid #e4e4e7;border-left:3px solid #94cb3d;border-radius:4px;">
      <tr>
        <td style="padding:16px 20px;font-size:13px;color:#3f3f46;">
          <p style="margin:0 0 6px 0;"><strong>Account:</strong> ${email}</p>
          <p style="margin:0 0 6px 0;"><strong>Time:</strong> ${loginTime}</p>
          <p style="margin:0 0 6px 0;"><strong>IP Address:</strong> ${ipAddress}</p>
          <p style="margin:0;"><strong>Device:</strong> ${deviceInfo}</p>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background-color:#fef2f2;border:1px solid #fecaca;border-radius:4px;">
      <tr>
        <td style="padding:12px 16px;font-size:12px;color:#991b1b;">
          If this was not you, please reset your password immediately and inform your HR or IT administrator.
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: 'New Sign-In - Coral Group HRMS',
    preheader,
    contentHtml,
  });

  await sendEmail(email, subject, html);
};

export const sendPasswordResetSuccessEmail = async (
  email: string,
  resetTime: string
): Promise<void> => {
  const subject = 'Your Coral Group HRMS password has been updated';
  const preheader = 'Your Coral Group HRMS password was changed successfully.';

  const contentHtml = `
    <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">Password updated successfully</h2>
    <p style="margin:0 0 20px 0;color:#3f3f46;">
      This email confirms that the password for your <strong>Coral Group HRMS</strong> account (<strong>${email}</strong>) has been changed.
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:4px;">
      <tr>
        <td style="padding:16px 20px;font-size:13px;color:#166534;">
          <p style="margin:0 0 6px 0;"><strong>Account:</strong> ${email}</p>
          <p style="margin:0 0 6px 0;"><strong>Updated At:</strong> ${resetTime}</p>
          <p style="margin:0;"><strong>Security Action:</strong> All previous active sessions were signed out.</p>
        </td>
      </tr>
    </table>

    <p style="margin:20px 0 0 0;font-size:13px;color:#52525b;">
      If you did not make this change, please contact HR or IT support immediately.
    </p>
    <p style="margin:20px 0 0 0;color:#3f3f46;">
      Regards,<br />
      <strong style="color:#18181b;">Coral Group HRMS Team</strong>
    </p>
  `;

  const html = getBaseEmailTemplate({
    title: 'Password Updated - Coral Group HRMS',
    preheader,
    contentHtml,
  });

  await sendEmail(email, subject, html);
};
