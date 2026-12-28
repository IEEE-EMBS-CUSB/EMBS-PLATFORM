import QRCode from "qrcode";
import type { CampaignBrandingConfig } from "@/db/schema/events";
import { resolvePortalBannerLayout } from "@/lib/image-studio";
import type { EmailAttachment } from "@/lib/mailer";

export const ATTENDANCE_QR_CID = "attendance-qr@embs";
const DEFAULT_PRIMARY_PURPLE = "#772583";
const DEFAULT_ACCENT_GOLD = "#FFC627";

export interface BuiltEventEmail {
  subject: string;
  html: string;
  text: string;
  attachments: EmailAttachment[];
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolveAccentColor(branding?: CampaignBrandingConfig): string {
  const accent = branding?.accentColor?.trim();
  if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) {
    return accent;
  }
  return DEFAULT_ACCENT_GOLD;
}

async function buildQrAttachment(checkInUrl: string): Promise<{
  qrHtml: string;
  attachments: EmailAttachment[];
}> {
  const buffer = await QRCode.toBuffer(checkInUrl, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: DEFAULT_PRIMARY_PURPLE,
      light: "#FFFFFF",
    },
  });

  const qrHtml = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td align="center" style="padding: 8px 0 24px;">
          <img src="cid:${ATTENDANCE_QR_CID}" alt="Attendance QR code" width="180" height="180"
               style="display:block; margin:0 auto; border-radius:8px; border:1px solid #e0e0e0; padding:8px; background:#ffffff;" />
          <p class="email-text" style="margin: 12px 0 0 0; font-size: 14px; font-weight: 700;">
            Your Attendance QR Code
          </p>
          <p class="email-muted" style="margin: 4px 0 0 0; font-size: 12px;">
            Present this QR code at the registration desk for check-in.
          </p>
        </td>
      </tr>
    </table>`;

  return {
    qrHtml,
    attachments: [
      {
        filename: "attendance-qr.png",
        content: buffer,
        cid: ATTENDANCE_QR_CID,
        contentType: "image/png",
      },
    ],
  };
}

function renderBaseEmailHtml(input: {
  title: string;
  campaignTitle: string;
  greetingName: string;
  bodyHtmlLines: string[];
  branding?: CampaignBrandingConfig;
  qrHtml?: string;
  footerNote?: string;
}): string {
  const accent = resolveAccentColor(input.branding);
  const safeTitle = escapeHtml(input.title);
  const safeCampaignTitle = escapeHtml(input.campaignTitle);
  const safeGreeting = escapeHtml(input.greetingName);

  const isPosterHeader =
    Boolean(input.branding?.headerImageUrl) &&
    resolvePortalBannerLayout({
      layout: input.branding?.headerImageLayout,
      width: input.branding?.headerImageWidth,
      height: input.branding?.headerImageHeight,
    }) === "poster";

  const headerBlock = input.branding?.headerImageUrl
    ? isPosterHeader
      ? `<div style="background-color:${DEFAULT_PRIMARY_PURPLE}; padding:24px; text-align:center;">
           <img src="${escapeHtml(input.branding.headerImageUrl)}" alt="${safeCampaignTitle}" width="320"
                style="display:block; margin:0 auto; width:100%; max-width:320px; height:auto; border-radius:8px;" />
         </div>`
      : `<img src="${escapeHtml(input.branding.headerImageUrl)}" alt="${safeCampaignTitle}" width="600"
              style="display:block; width:100%; max-width:600px; height:auto;" />`
    : `<div style="background-color:${DEFAULT_PRIMARY_PURPLE}; padding:28px 40px; text-align:left;">
         <p style="margin:0 0 4px 0; font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:#f5edf7;">
           IEEE EMBS CUSB
         </p>
         <p style="margin:0; font-size:24px; font-weight:700; color:#ffffff; line-height:1.25;">
           ${safeCampaignTitle}
         </p>
       </div>`;

  const logoBlock = input.branding?.logoUrl
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
         <tr>
           <td align="center" style="padding: 0 0 18px;">
             <img src="${escapeHtml(input.branding.logoUrl)}" alt="${safeCampaignTitle}" width="220"
                  style="display:block; max-width:220px; width:100%; height:auto; border:0; outline:none;" />
           </td>
         </tr>
       </table>`
    : "";

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light dark; }
    body, table, td { margin: 0; padding: 0; }
    img { border: 0; outline: none; text-decoration: none; }
    body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; background-color: #f9f9f9; }
    .email-wrapper { background-color: #f9f9f9; }
    .email-card { background-color: #ffffff; }
    .email-title { color: #772583; }
    .email-text { color: #333333; }
    .email-muted { color: #666666; }
    .email-footer { color: #888888; }
    @media (prefers-color-scheme: dark) {
      .email-wrapper { background-color: #1a1a1a !important; }
      .email-card { background-color: #2a2a2a !important; }
      .email-title { color: #d696df !important; }
      .email-text { color: #f5f5f5 !important; }
      .email-muted { color: #b5b5b5 !important; }
      .email-footer { color: #888888 !important; }
    }
    [data-ogsc] .email-title { color: #d696df !important; }
    [data-ogsc] .email-text { color: #f5f5f5 !important; }
    [data-ogsc] .email-muted { color: #b5b5b5 !important; }
    [data-ogsb] .email-wrapper { background-color: #1a1a1a !important; }
    [data-ogsb] .email-card { background-color: #2a2a2a !important; }
  </style>
</head>
<body>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-wrapper">
    <tr>
      <td align="center" style="padding: 32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" class="email-card"
               style="max-width:600px; width:100%; border-radius:8px; overflow:hidden; border:1px solid #e5e7eb;">
          <tr><td>${headerBlock}</td></tr>
          <tr><td height="4" style="background-color:${accent}; line-height:4px; font-size:4px;">&nbsp;</td></tr>
          <tr>
            <td style="padding: 32px 36px;">
              <h1 class="email-title" style="margin:0 0 16px 0; font-size:22px; font-weight:700;">
                ${safeTitle}
              </h1>
              ${logoBlock}
              <p class="email-text" style="margin:0 0 16px 0; font-size:15px; line-height:1.6;">
                Dear ${safeGreeting},
              </p>
              ${input.bodyHtmlLines
                .map(
                  (line) =>
                    `<p class="email-text" style="margin:0 0 16px 0; font-size:15px; line-height:1.6;">${line}</p>`
                )
                .join("")}
              ${input.qrHtml ?? ""}
              ${
                input.footerNote
                  ? `<p class="email-muted" style="margin:20px 0 0 0; font-size:13px; line-height:1.6;">${escapeHtml(input.footerNote)}</p>`
                  : ""
              }
            </td>
          </tr>
          <tr>
            <td style="padding: 18px 36px; border-top: 1px solid #eeeeee;">
              <p class="email-footer" style="margin:0; font-size:12px; text-align:center;">
                IEEE EMBS Cairo University Student Branch &mdash; Automated message, please do not reply.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildRegistrationReceivedEmail(input: {
  attendeeName: string;
  campaignTitle: string;
  campaignDateLabel?: string | null;
  locationName?: string | null;
  manageTicketUrl?: string | null;
  branding?: CampaignBrandingConfig;
}): BuiltEventEmail {
  const safeCampaign = escapeHtml(input.campaignTitle);
  const dateClause = input.campaignDateLabel
    ? ` on <strong>${escapeHtml(input.campaignDateLabel)}</strong>`
    : "";
  const locationLine = input.locationName
    ? `<strong>Location:</strong> ${escapeHtml(input.locationName)}`
    : null;
  const statusLine = input.manageTicketUrl
    ? `You can check your registration status anytime here: <a href="${escapeHtml(input.manageTicketUrl)}" style="color:#00629b;font-weight:600;">View My Registration Status</a>`
    : null;

  const html = renderBaseEmailHtml({
    title: "Registration Received",
    campaignTitle: input.campaignTitle,
    greetingName: input.attendeeName,
    branding: input.branding,
    bodyHtmlLines: [
      `Thank you for registering for <strong>${safeCampaign}</strong>${dateClause}. We have received your application!`,
      ...(locationLine ? [locationLine] : []),
      `Our organizing team is currently reviewing your details. Once your registration is accepted, you will receive a follow-up email containing your attendance QR code and session booking access.`,
      ...(statusLine ? [statusLine] : []),
    ],
  });

  const text = `Dear ${input.attendeeName},\n\nThank you for registering for ${input.campaignTitle}${input.campaignDateLabel ? ` on ${input.campaignDateLabel}` : ""}. We have received your application!${input.locationName ? `\nLocation: ${input.locationName}` : ""}\n\nOur organizing team is currently reviewing your details. Once accepted, you will receive an email with your attendance QR code.${input.manageTicketUrl ? `\nCheck your registration status: ${input.manageTicketUrl}` : ""}\n\nIEEE EMBS CUSB`;

  return {
    subject: `Registration Received — ${input.campaignTitle}`,
    html,
    text,
    attachments: [],
  };
}

export async function buildRegistrationConfirmationEmail(input: {
  attendeeName: string;
  campaignTitle: string;
  campaignDateLabel?: string | null;
  locationName?: string | null;
  manageTicketUrl?: string | null;
  checkInUrl: string;
  branding?: CampaignBrandingConfig;
}): Promise<BuiltEventEmail> {
  const { qrHtml, attachments } = await buildQrAttachment(input.checkInUrl);
  const safeCampaign = escapeHtml(input.campaignTitle);
  const dateClause = input.campaignDateLabel
    ? ` on <strong>${escapeHtml(input.campaignDateLabel)}</strong>`
    : "";
  const locationLine = input.locationName
    ? `<strong>Location:</strong> ${escapeHtml(input.locationName)}`
    : null;
  const manageLine = input.manageTicketUrl
    ? `Manage your session sign-ups or view your ticket anytime: <a href="${escapeHtml(input.manageTicketUrl)}" style="color:#00629b;font-weight:600;">Open My Event Ticket</a>`
    : null;

  const html = renderBaseEmailHtml({
    title: "Registration Confirmed",
    campaignTitle: input.campaignTitle,
    greetingName: input.attendeeName,
    branding: input.branding,
    bodyHtmlLines: [
      `Your registration for <strong>${safeCampaign}</strong>${dateClause} has been confirmed.`,
      ...(locationLine ? [locationLine] : []),
      ...(manageLine ? [manageLine] : []),
      `Keep this email handy — you will need your QR code below for on-site check-in.`,
    ],
    qrHtml,
  });

  const text = `Dear ${input.attendeeName},\n\nYour registration for ${input.campaignTitle}${input.campaignDateLabel ? ` on ${input.campaignDateLabel}` : ""} has been confirmed.${input.locationName ? `\nLocation: ${input.locationName}` : ""}${input.manageTicketUrl ? `\nManage your sessions & ticket: ${input.manageTicketUrl}` : ""}\n\nPlease bring the attached QR code for check-in.\n\nIEEE EMBS CUSB`;

  return {
    subject: `Registration Confirmed — ${input.campaignTitle}`,
    html,
    text,
    attachments,
  };
}

export async function buildBookingConfirmationEmail(input: {
  attendeeName: string;
  campaignTitle: string;
  sessionName: string;
  sessionDateLabel: string;
  sessionLocation?: string | null;
  slotTimeLabel?: string | null;
  manageTicketUrl?: string | null;
  branding?: CampaignBrandingConfig;
}): Promise<BuiltEventEmail> {
  const bodyHtmlLines = [
    `Your seat for <strong>${escapeHtml(input.sessionName)}</strong> (${escapeHtml(input.campaignTitle)}) on <strong>${escapeHtml(input.sessionDateLabel)}</strong> is confirmed.`,
  ];

  if (input.sessionLocation) {
    bodyHtmlLines.push(
      `<strong>Location:</strong> ${escapeHtml(input.sessionLocation)}`
    );
  }

  if (input.slotTimeLabel) {
    bodyHtmlLines.push(
      `Your reserved time slot is <strong>${escapeHtml(input.slotTimeLabel)}</strong> (Cairo time). Please arrive a few minutes early so the session stays on schedule.`
    );
  }

  if (input.manageTicketUrl) {
    bodyHtmlLines.push(
      `View your attendance QR code or manage your session sign-ups anytime: <a href="${escapeHtml(input.manageTicketUrl)}" style="color:#00629b;font-weight:600;">Open My Ticket &amp; Sessions</a>`
    );
  }

  const html = renderBaseEmailHtml({
    title: "Session Booking Confirmed",
    campaignTitle: input.campaignTitle,
    greetingName: input.attendeeName,
    branding: input.branding,
    bodyHtmlLines,
    footerNote:
      "Use the same attendance QR code from your registration confirmation email (or your My Ticket page) to check in on-site.",
  });

  const text = `Dear ${input.attendeeName},\n\nYour seat for ${input.sessionName} (${input.campaignTitle}) on ${input.sessionDateLabel}${input.slotTimeLabel ? ` at ${input.slotTimeLabel} (Cairo time)` : ""} is confirmed.${input.sessionLocation ? `\nLocation: ${input.sessionLocation}` : ""}${input.manageTicketUrl ? `\nView your QR code & manage sessions: ${input.manageTicketUrl}` : ""}\n\nUse your attendance QR code from your registration confirmation email for check-in.\n\nIEEE EMBS CUSB`;

  return {
    subject: `Booking Confirmed: ${input.sessionName} — ${input.campaignTitle}`,
    html,
    text,
    attachments: [],
  };
}

export function buildRegistrationRejectionEmail(input: {
  attendeeName: string;
  campaignTitle: string;
  reason?: string | null;
  registerUrl: string;
  branding?: CampaignBrandingConfig;
}): BuiltEventEmail {
  const bodyHtmlLines = [
    `Thank you for applying to <strong>${escapeHtml(input.campaignTitle)}</strong>. Unfortunately, your registration could not be approved at this time.`,
  ];

  if (input.reason && input.reason.trim()) {
    bodyHtmlLines.push(
      `<strong>Note from organizers:</strong> ${escapeHtml(input.reason.trim())}`
    );
  }

  bodyHtmlLines.push(
    `If you would like to correct your details or re-upload documents, you may submit a new registration here: <a href="${escapeHtml(input.registerUrl)}" style="color:#00629b;">${escapeHtml(input.registerUrl)}</a>.`
  );

  const html = renderBaseEmailHtml({
    title: "Registration Update",
    campaignTitle: input.campaignTitle,
    greetingName: input.attendeeName,
    branding: input.branding,
    bodyHtmlLines,
  });

  const text = `Dear ${input.attendeeName},\n\nYour registration for ${input.campaignTitle} could not be approved.${input.reason ? `\n\nNote: ${input.reason.trim()}` : ""}\n\nYou may re-register at: ${input.registerUrl}\n\nIEEE EMBS CUSB`;

  return {
    subject: `Registration Update — ${input.campaignTitle}`,
    html,
    text,
    attachments: [],
  };
}
