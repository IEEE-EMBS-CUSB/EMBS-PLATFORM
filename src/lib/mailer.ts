import nodemailer from "nodemailer";

export interface EmailAttachment {
  filename: string;
  content: Buffer | string;
  cid?: string;
  contentType?: string;
}

export interface EventEmailOptions {
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: EmailAttachment[];
}

export interface MailTransporter {
  verify(): Promise<unknown>;
  sendMail(options: {
    from?: string;
    to: string;
    replyTo?: string;
    subject: string;
    html: string;
    text?: string;
    attachments?: EmailAttachment[];
  }): Promise<unknown>;
}

let cachedTransporter: MailTransporter | null = null;
const verifiedTransporters = new WeakSet<MailTransporter>();

function isTestingMode(): boolean {
  return process.env.TESTING === "true" || process.env.VITEST === "true";
}

function getDefaultTransporter(): MailTransporter {
  if (cachedTransporter) return cachedTransporter;

  const port = parseInt(process.env.SMTP_PORT || "587", 10);
  cachedTransporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  return cachedTransporter;
}

export interface SendEventEmailConfig {
  maxRetries?: number;
  retryDelayMs?: number;
}

/**
 * Standalone SMTP sender exclusively for the Events module.
 * Completely no-ops (never contacts SMTP or calls `verify()`) when `TESTING="true"`.
 * HR/Portal auth never imports this module, preserving HR's zero-SMTP invariant.
 */
export async function sendEventEmail(
  options: EventEmailOptions,
  transporterOverride?: MailTransporter,
  config: SendEventEmailConfig = {}
): Promise<{ skipped: boolean }> {
  // Explicit TESTING="true" always skips SMTP (even with a mock transporter).
  // In Vitest without an override, also skip to prevent accidental network calls.
  if (
    process.env.TESTING === "true" ||
    (!transporterOverride && isTestingMode())
  ) {
    return { skipped: true };
  }

  const maxRetries = Math.max(0, config.maxRetries ?? 1);
  const retryDelayMs = Math.max(0, config.retryDelayMs ?? 350);
  const transporter = transporterOverride ?? getDefaultTransporter();

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      if (!verifiedTransporters.has(transporter)) {
        const verified = await transporter.verify();
        if (!verified) {
          throw new Error("SMTP transporter is not configured correctly.");
        }
        verifiedTransporters.add(transporter);
      }

      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: options.to,
        ...(options.replyTo ? { replyTo: options.replyTo } : {}),
        subject: options.subject,
        html: options.html,
        text: options.text,
        attachments: options.attachments,
      });
      return { skipped: false };
    } catch (err) {
      verifiedTransporters.delete(transporter);
      lastErr = err;
      if (attempt < maxRetries && retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }

  throw lastErr;
}
