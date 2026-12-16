export interface ContactInquiryEmailInput {
  id: string;
  name: string;
  email: string;
  organization: string | null;
  topic: string;
  message: string;
  submittedAt: Date;
}

export interface BuiltContactInquiryEmail {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeHeaderText(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").trim();
}

export function buildContactInquiryEmail(
  input: ContactInquiryEmailInput
): BuiltContactInquiryEmail {
  const safeName = escapeHtml(input.name);
  const safeEmail = escapeHtml(input.email);
  const safeOrg = input.organization ? escapeHtml(input.organization) : null;
  const safeTopic = escapeHtml(input.topic);
  const safeMessageHtml = escapeHtml(input.message).replace(/\r?\n/g, "<br />");
  const safeSubmittedIso = escapeHtml(input.submittedAt.toISOString());
  const safeId = escapeHtml(input.id);

  const subject = `[IEEE EMBS Contact] ${sanitizeHeaderText(input.topic)} — ${sanitizeHeaderText(input.name)}`;

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTopic}</title>
  </head>
  <body style="margin:0; padding:24px; background-color:#f6f7f9; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color:#1f2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px; margin:0 auto; background-color:#ffffff; border:1px solid #e5e7eb; border-radius:8px; overflow:hidden;">
      <tr>
        <td style="background-color:#772583; padding:24px 32px;">
          <p style="margin:0 0 4px 0; font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:#f5edf7;">
            IEEE EMBS CUSB Website
          </p>
          <p style="margin:0; font-size:20px; font-weight:700; color:#ffffff; line-height:1.3;">
            New Contact Inquiry
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:28px 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse; margin-bottom:20px;">
            <tr>
              <td style="padding:8px 0; font-size:13px; color:#6b7280; width:130px; vertical-align:top;">Topic</td>
              <td style="padding:8px 0; font-size:14px; font-weight:600; color:#002855;">${safeTopic}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; font-size:13px; color:#6b7280; vertical-align:top;">Sender</td>
              <td style="padding:8px 0; font-size:14px; font-weight:600; color:#111827;">${safeName}</td>
            </tr>
            <tr>
              <td style="padding:8px 0; font-size:13px; color:#6b7280; vertical-align:top;">Email</td>
              <td style="padding:8px 0; font-size:14px; color:#00629b;">
                <a href="mailto:${safeEmail}" style="color:#00629b; text-decoration:none;">${safeEmail}</a>
              </td>
            </tr>
            ${
              safeOrg
                ? `<tr>
              <td style="padding:8px 0; font-size:13px; color:#6b7280; vertical-align:top;">Organization</td>
              <td style="padding:8px 0; font-size:14px; color:#111827;">${safeOrg}</td>
            </tr>`
                : ""
            }
            <tr>
              <td style="padding:8px 0; font-size:13px; color:#6b7280; vertical-align:top;">Submitted At</td>
              <td style="padding:8px 0; font-size:13px; color:#4b5563;">${safeSubmittedIso}</td>
            </tr>
          </table>
          <div style="border-top:1px solid #e5e7eb; padding-top:18px;">
            <p style="margin:0 0 8px 0; font-size:12px; font-weight:700; letter-spacing:0.6px; text-transform:uppercase; color:#6b7280;">
              Message
            </p>
            <div style="background-color:#f9fafb; border:1px solid #e5e7eb; border-radius:6px; padding:16px; font-size:14px; line-height:1.6; color:#111827;">
              ${safeMessageHtml}
            </div>
          </div>
          <p style="margin:20px 0 0 0; font-size:12px; color:#6b7280;">
            Reply directly to this email to respond to ${safeName}, or review all inquiries in the HR portal Inquiries tab (ID: ${safeId}).
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textLines = [
    "New Contact Inquiry — IEEE EMBS CUSB Website",
    "",
    `Topic: ${input.topic}`,
    `Sender: ${input.name}`,
    `Email: ${input.email}`,
    ...(input.organization ? [`Organization: ${input.organization}`] : []),
    `Submitted At: ${input.submittedAt.toISOString()}`,
    `Inquiry ID: ${input.id}`,
    "",
    "Message:",
    input.message,
  ];

  return {
    subject,
    html,
    text: textLines.join("\n"),
  };
}
