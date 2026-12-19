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

// Lazy email transporter so dotenv.config() has loaded SMTP env vars first
const getTransporter = () => {
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = parseInt((process.env.SMTP_PORT || '587').trim(), 10);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASSWORD?.replace(/\s+/g, '');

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

// Light-theme responsive table email template with Coral Group branding & CID logo
const generateAttendanceReportEmail = (
  recipientName: string,
  employeeId: string,
  attendanceData: any[],
  reportPeriod: { startDate: Date; endDate: Date },
  hasLogo: boolean
) => {
  const presentCount = attendanceData.filter((r) => r.status === 'Present').length;
  const lateCount = attendanceData.filter((r) => r.status === 'Late').length;
  const absentCount = attendanceData.filter((r) => r.status === 'Absent').length;
  const leaveCount = attendanceData.filter((r) => r.status === 'Leave').length;

  const startDate = reportPeriod.startDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const endDate = reportPeriod.endDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const rowsHtml = attendanceData
    .map((record) => {
      const dateStr = new Date(record.date).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const checkIn = record.punchInTime
        ? new Date(record.punchInTime).toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '-';
      const checkOut = record.punchOutTime
        ? new Date(record.punchOutTime).toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
          })
        : '-';
      const hours = record.totalHours ? `${Number(record.totalHours).toFixed(2)}h` : '-';
      const status = record.status || 'Absent';
      const statusColors: Record<string, { bg: string; fg: string; border: string }> = {
        Present: { bg: '#f0fdf4', fg: '#166534', border: '#bbf7d0' },
        Late: { bg: '#fffbeb', fg: '#92400e', border: '#fde68a' },
        Absent: { bg: '#fef2f2', fg: '#991b1b', border: '#fecaca' },
        Leave: { bg: '#eff6ff', fg: '#1e40af', border: '#bfdbfe' },
      };
      const sc = statusColors[status] || statusColors.Absent;

      return `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:12px;color:#27272a;">${dateStr}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:12px;color:#52525b;">${checkIn}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:12px;color:#52525b;">${checkOut}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:12px;color:#52525b;">${hours}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #f4f4f5;font-size:12px;">
            <span style="display:inline-block;padding:2px 8px;border-radius:4px;background-color:${sc.bg};border:1px solid ${sc.border};color:${sc.fg};font-size:11px;font-weight:600;">
              ${status}
            </span>
          </td>
        </tr>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>Attendance Report - Coral Group HRMS</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f4f5;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:4px;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#94cb3d;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:24px 32px;border-bottom:1px solid #f4f4f5;background-color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    ${
                      hasLogo
                        ? `<img src="cid:${LOGO_CID}" alt="Coral Group" height="38" style="display:block;height:38px;width:auto;border:0;" />`
                        : `<span style="font-size:20px;font-weight:700;color:#18181b;">CORAL GROUP</span>`
                    }
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;background-color:#f4fce7;border:1px solid #d9f2b0;border-radius:4px;font-size:11px;font-weight:600;color:#4d7c0f;text-transform:uppercase;">
                      Attendance Report
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:28px 32px;background-color:#ffffff;">
              <h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#18181b;">Attendance Summary</h2>
              <p style="margin:0 0 18px 0;font-size:14px;color:#3f3f46;">
                Hello <strong>${recipientName}</strong>, here is your attendance report for <strong>${startDate} &ndash; ${endDate}</strong>.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px 0;background-color:#fafafa;border:1px solid #e4e4e7;border-left:3px solid #94cb3d;border-radius:4px;">
                <tr>
                  <td style="padding:14px 18px;font-size:13px;color:#3f3f46;">
                    <p style="margin:0 0 4px 0;"><strong>Employee ID:</strong> ${employeeId}</p>
                    <p style="margin:0 0 4px 0;"><strong>Period:</strong> ${startDate} to ${endDate}</p>
                    <p style="margin:0;"><strong>Total Records:</strong> ${attendanceData.length} day(s)</p>
                  </td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
                <tr>
                  <td width="25%" style="padding:4px;">
                    <div style="background-color:#f0fdf4;border:1px solid #bbf7d0;border-radius:4px;padding:12px 8px;text-align:center;">
                      <div style="font-size:22px;font-weight:700;color:#166534;">${presentCount}</div>
                      <div style="font-size:11px;color:#15803d;text-transform:uppercase;">Present</div>
                    </div>
                  </td>
                  <td width="25%" style="padding:4px;">
                    <div style="background-color:#fffbeb;border:1px solid #fde68a;border-radius:4px;padding:12px 8px;text-align:center;">
                      <div style="font-size:22px;font-weight:700;color:#92400e;">${lateCount}</div>
                      <div style="font-size:11px;color:#b45309;text-transform:uppercase;">Late</div>
                    </div>
                  </td>
                  <td width="25%" style="padding:4px;">
                    <div style="background-color:#fef2f2;border:1px solid #fecaca;border-radius:4px;padding:12px 8px;text-align:center;">
                      <div style="font-size:22px;font-weight:700;color:#991b1b;">${absentCount}</div>
                      <div style="font-size:11px;color:#b91c1c;text-transform:uppercase;">Absent</div>
                    </div>
                  </td>
                  <td width="25%" style="padding:4px;">
                    <div style="background-color:#eff6ff;border:1px solid #bfdbfe;border-radius:4px;padding:12px 8px;text-align:center;">
                      <div style="font-size:22px;font-weight:700;color:#1e40af;">${leaveCount}</div>
                      <div style="font-size:11px;color:#1d4ed8;text-transform:uppercase;">Leave</div>
                    </div>
                  </td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e4e4e7;border-radius:4px;border-collapse:collapse;">
                <thead>
                  <tr style="background-color:#fafafa;">
                    <th align="left" style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-size:11px;text-transform:uppercase;color:#71717a;">Date</th>
                    <th align="left" style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-size:11px;text-transform:uppercase;color:#71717a;">Check In</th>
                    <th align="left" style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-size:11px;text-transform:uppercase;color:#71717a;">Check Out</th>
                    <th align="left" style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-size:11px;text-transform:uppercase;color:#71717a;">Hours</th>
                    <th align="left" style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-size:11px;text-transform:uppercase;color:#71717a;">Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                </tbody>
              </table>

              <p style="margin:24px 0 0 0;font-size:13px;color:#52525b;">
                If you notice any discrepancy, please contact the HR department.
              </p>
              <p style="margin:16px 0 0 0;font-size:14px;color:#3f3f46;">
                Regards,<br />
                <strong style="color:#18181b;">Coral Group HR Team</strong>
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:18px 32px;background-color:#fafafa;border-top:1px solid #e4e4e7;text-align:center;color:#71717a;font-size:12px;">
              &copy; ${new Date().getFullYear()} Coral Group. All rights reserved.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

export class EmailService {
  async sendAttendanceReport(
    recipientEmail: string,
    recipientName: string,
    employeeId: string,
    attendanceData: any[],
    reportPeriod: { startDate: Date; endDate: Date }
  ): Promise<boolean> {
    try {
      const logoPath = resolveLogoPath();
      const htmlContent = generateAttendanceReportEmail(
        recipientName,
        employeeId,
        attendanceData,
        reportPeriod,
        Boolean(logoPath)
      );

      const smtpUser = process.env.SMTP_USER?.trim() || '';
      const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim().toLowerCase();
      const fromAddress = host.includes('gmail.com') && smtpUser
        ? smtpUser
        : process.env.SMTP_FROM?.trim() || smtpUser;

      const mailOptions = {
        from: `"Coral Group HRMS" <${fromAddress}>`,
        replyTo: process.env.SMTP_REPLY_TO?.trim() || fromAddress,
        to: recipientEmail,
        subject: `Attendance report (${employeeId}) - Coral Group HRMS`,
        html: htmlContent,
        text: `Attendance Report for ${recipientName} (${employeeId}). Total records: ${attendanceData.length}.`,
        attachments: logoPath
          ? [
              {
                filename: 'coral-group-logo.png',
                path: logoPath,
                cid: LOGO_CID,
                contentDisposition: 'inline' as const,
              },
            ]
          : [],
        headers: {
          'X-Auto-Response-Suppress': 'OOF, AutoReply',
        },
      };

      const transporter = getTransporter();
      await transporter.sendMail(mailOptions);
      console.log(`Email sent successfully to ${recipientEmail}`);
      return true;
    } catch (error) {
      console.error('Error sending email:', error);
      throw error;
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      const transporter = getTransporter();
      await transporter.verify();
      console.log('SMTP connection verified successfully');
      return true;
    } catch (error) {
      console.error('SMTP connection failed:', error);
      return false;
    }
  }
}

export default new EmailService();
